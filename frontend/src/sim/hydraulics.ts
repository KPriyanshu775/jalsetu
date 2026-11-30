// Steady-state hydraulic solver (Hazen-Williams, Todini-Pilati global gradient method, as used by EPANET)
// plus a leak-detection and localisation routine. It runs only on the SYNTHETIC network in sim_network.json.

export type SimNode = { id: string; ward: string; lon: number; lat: number; type: 'junction' | 'source'; elev: number; demand: number; head?: number; sensor?: boolean }
export type SimPipe = { id: string; from: string; to: string; km: number; dia: number; c: number }
export type SimNetwork = { nodes: SimNode[]; pipes: SimPipe[]; pattern: number[]; sensorSigma: number; demandUncertainty: number; detectSigma: number }
export type HydState = { head: Record<string, number>; pressure: Record<string, number>; flow: Record<string, number>; velocity: Record<string, number>; leakFlow: Record<string, number>; converged: boolean; iterations: number }
export type Leak = { node: string; ce: number } // emitter coefficient: Q[L/s] = ce * sqrt(pressure[m])

const N_EXP = 1.852

function gauss(A: number[][], b: number[]): number[] {
  const n = b.length
  for (let col = 0; col < n; col++) {
    let piv = col
    for (let r = col + 1; r < n; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r
    if (piv !== col) { [A[col], A[piv]] = [A[piv], A[col]]; [b[col], b[piv]] = [b[piv], b[col]] }
    const d = A[col][col] || 1e-12
    for (let r = col + 1; r < n; r++) {
      const f = A[r][col] / d
      if (f === 0) continue
      for (let k = col; k < n; k++) A[r][k] -= f * A[col][k]
      b[r] -= f * b[col]
    }
  }
  const x = new Array(n).fill(0)
  for (let r = n - 1; r >= 0; r--) { let s = b[r]; for (let k = r + 1; k < n; k++) s -= A[r][k] * x[k]; x[r] = s / (A[r][r] || 1e-12) }
  return x
}

export function solve(net: SimNetwork, multiplier: number, leaks: Leak[] = [], warm?: Record<string, number>): HydState {
  const idx = new Map<string, number>(); const junctions: SimNode[] = []
  net.nodes.forEach(n => { if (n.type === 'junction') { idx.set(n.id, junctions.length); junctions.push(n) } })
  const byId = new Map(net.nodes.map(n => [n.id, n]))
  const m = junctions.length
  const R = net.pipes.map(p => 10.67 * (p.km * 1000) / (Math.pow(p.c, N_EXP) * Math.pow(p.dia / 1000, 4.871)))
  const Q = net.pipes.map((p, k) => warm?.[p.id] ?? 0.4 * Math.PI * Math.pow(p.dia / 1000, 2) / 4 * (k % 2 ? 1 : 1))
  const H = junctions.map(() => (Math.max(...net.nodes.filter(s => s.type === 'source').map(s => s.head ?? 0)) - 5))
  const leakCe = new Map(leaks.map(l => [l.node, l.ce]))
  const leakQ = new Array(m).fill(0)
  let converged = false, it = 0
  for (; it < 80; it++) {
    const A = Array.from({ length: m }, () => new Array(m).fill(0)); const F = new Array(m).fill(0)
    for (let i = 0; i < m; i++) F[i] = -(junctions[i].demand * multiplier + leakQ[i]) / 1000 // water leaves the network at the node
    const p = new Array(net.pipes.length); const y = new Array(net.pipes.length)
    net.pipes.forEach((pipe, k) => {
      const aq = Math.max(Math.abs(Q[k]), 1e-7)
      p[k] = 1 / (N_EXP * R[k] * Math.pow(aq, N_EXP - 1)); y[k] = Q[k] * (1 - 1 / N_EXP)
      const a = byId.get(pipe.from)!, b = byId.get(pipe.to)!
      const ia = a.type === 'junction' ? idx.get(a.id)! : -1, ib = b.type === 'junction' ? idx.get(b.id)! : -1
      if (ia >= 0) { A[ia][ia] += p[k]; F[ia] -= y[k]; if (ib < 0) F[ia] += p[k] * (b.head ?? 0) }
      if (ib >= 0) { A[ib][ib] += p[k]; F[ib] += y[k]; if (ia < 0) F[ib] += p[k] * (a.head ?? 0) }
      if (ia >= 0 && ib >= 0) { A[ia][ib] -= p[k]; A[ib][ia] -= p[k] }
    })
    const Hn = gauss(A, F)
    let dq = 0, sq = 0
    net.pipes.forEach((pipe, k) => {
      const a = byId.get(pipe.from)!, b = byId.get(pipe.to)!
      const ha = a.type === 'junction' ? Hn[idx.get(a.id)!] : (a.head ?? 0), hb = b.type === 'junction' ? Hn[idx.get(b.id)!] : (b.head ?? 0)
      const qn = y[k] + p[k] * (ha - hb); dq += Math.abs(qn - Q[k]); sq += Math.abs(qn); Q[k] = qn
    })
    let lk = 0
    for (let i = 0; i < m; i++) { H[i] = Hn[i]; const ce = leakCe.get(junctions[i].id); const nq = ce ? ce * Math.sqrt(Math.max(H[i] - junctions[i].elev, 0)) : 0; lk += Math.abs(nq - leakQ[i]); leakQ[i] = leakQ[i] * .3 + nq * .7 }
    if (dq / Math.max(sq, 1e-9) < 1e-6 && lk < 1e-4) { converged = true; break }
  }
  const head: Record<string, number> = {}, pressure: Record<string, number> = {}, flow: Record<string, number> = {}, velocity: Record<string, number> = {}, leakFlow: Record<string, number> = {}
  net.nodes.forEach(n => { const h = n.type === 'junction' ? H[idx.get(n.id)!] : (n.head ?? 0); head[n.id] = h; pressure[n.id] = h - n.elev })
  net.pipes.forEach((pipe, k) => { flow[pipe.id] = Q[k] * 1000; velocity[pipe.id] = Q[k] / (Math.PI * Math.pow(pipe.dia / 1000, 2) / 4) })
  junctions.forEach((n, i) => { if (leakQ[i] > 0) leakFlow[n.id] = leakQ[i] })
  return { head, pressure, flow, velocity, leakFlow, converged, iterations: it + 1 }
}

// Small deterministic noise so a run is reproducible (mulberry32 + Box-Muller).
export function rng(seed: number) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 } }
export function gaussian(r: () => number) { return Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r()) }

export type Scenario = { id: string; label: string; text: string; leak: { node: string; ce: number; startHour: number } | null }
export type Detection = { hour: number | null; score: number[]; observed: Record<string, number[]>; baseline: Record<string, number[]>; sourceExcess: number[]; ranking: { node: string; score: number; km: number }[]; estimatedLeak: number | null; hoursSimulated: number }

export function haversineKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const R = 6371, dLat = (b.lat - a.lat) * Math.PI / 180, dLon = (b.lon - a.lon) * Math.PI / 180
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(s))
}

// Run 24 hours of baseline + observed (with leak) and look for pressure residuals at the sensors.
export function runDay(net: SimNetwork, leak: Scenario['leak'], seed = 7): { base: HydState[]; obs: HydState[]; detection: Detection } {
  const r = rng(seed), sigma = net.sensorSigma, dsig = net.detectSigma
  const sensors = net.nodes.filter(n => n.sensor)
  const base: HydState[] = [], obs: HydState[] = []
  // The "real" network differs from the model: each node's true demand is off by a random factor that day.
  const truth: SimNetwork = { ...net, nodes: net.nodes.map(n => n.type === 'junction' ? { ...n, demand: n.demand * (1 + net.demandUncertainty * gaussian(r)) } : n) }
  for (let h = 0; h < 24; h++) {
    base.push(solve(net, net.pattern[h]))
    obs.push(solve(truth, net.pattern[h], leak && h >= leak.startHour ? [{ node: leak.node, ce: leak.ce }] : []))
  }
  const observed: Record<string, number[]> = {}, baseline: Record<string, number[]> = {}
  sensors.forEach(s => { baseline[s.id] = base.map(b => b.pressure[s.id]); observed[s.id] = obs.map(o => o.pressure[s.id] + sigma * gaussian(r)) })
  // Residual statistic per hour: mean negative residual in sigma units over the sensors, and the worst sensor.
  const resid = (h: number) => sensors.map(s => observed[s.id][h] - baseline[s.id][h])
  const score = Array.from({ length: 24 }, (_, h) => { const x = resid(h); const mean = x.reduce((a, b) => a + b, 0) / x.length; return -mean / (dsig / Math.sqrt(x.length)) })
  let hour: number | null = null
  for (let h = 1; h < 24; h++) if (score[h] > 5 && score[h - 1] > 5) { hour = h - 1; break }
  // Flow balance at the sources versus the expected demand
  const sourceExcess = Array.from({ length: 24 }, (_, h) => {
    const into = net.pipes.reduce((acc, p) => { const a = net.nodes.find(n => n.id === p.from)!, b = net.nodes.find(n => n.id === p.to)!; const q = obs[h].flow[p.id]; return acc + (a.type === 'source' ? q : 0) - (b.type === 'source' ? q : 0) }, 0)
    const baseInto = net.pipes.reduce((acc, p) => { const a = net.nodes.find(n => n.id === p.from)!, b = net.nodes.find(n => n.id === p.to)!; const q = base[h].flow[p.id]; return acc + (a.type === 'source' ? q : 0) - (b.type === 'source' ? q : 0) }, 0)
    return into - baseInto
  })
  let ranking: Detection['ranking'] = [], estimatedLeak: number | null = null
  if (hour !== null) {
    // Sensitivity matching: compare the observed residual pattern with the pattern a unit leak at each candidate node would cause.
    const h0 = Math.min(23, hour + 2)
    const win = [h0, Math.min(23, h0 + 1)]
    const obsVec = sensors.map(s => win.reduce((a, h) => a + (observed[s.id][h] - baseline[s.id][h]), 0) / win.length)
    const cands = net.nodes.filter(n => n.type === 'junction')
    const out = cands.map(c => {
      const t = solve(net, net.pattern[win[0]], [{ node: c.id, ce: 1.5 }])
      const b = base[win[0]]
      const sens = sensors.map(s => t.pressure[s.id] - b.pressure[s.id])
      const dot = sens.reduce((a, v, i) => a + v * obsVec[i], 0), nn = Math.sqrt(sens.reduce((a, v) => a + v * v, 0)), no = Math.sqrt(obsVec.reduce((a, v) => a + v * v, 0))
      return { node: c.id, score: nn && no ? dot / (nn * no) : -1 }
    }).sort((a, b) => b.score - a.score)
    const truth = leak ? net.nodes.find(n => n.id === leak.node)! : null
    ranking = out.slice(0, 3).map(o => ({ ...o, km: truth ? haversineKm(truth, net.nodes.find(n => n.id === o.node)!) : 0 }))
    estimatedLeak = Math.max(0, sourceExcess.slice(h0, h0 + 2).reduce((a, b) => a + b, 0) / 2)
  }
  return { base, obs, detection: { hour, score, observed, baseline, sourceExcess, ranking, estimatedLeak, hoursSimulated: 24 } }
}
