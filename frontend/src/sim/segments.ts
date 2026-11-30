// Pipe-segment calculations from the patent (Eqs. 1 to 8) and the age-weighted risk level.
// The same formulas are implemented on the server in backend/app/risk.py; keep both in step.
import net from '../data/sim_network.json'
import { gaussian, rng } from './hydraulics'

export const WEIGHTS = { flow: 0.45, pressure: 0.2, age: 0.2, reports: 0.15 }
export const FLOW_FULL = 0.1       // corrected loss of 10 % of inlet flow = full flow evidence
export const PRESSURE_FULL = 0.5   // fall of 0.5 bar below baseline = full pressure evidence
export const AGE_FULL = 60         // years
export const REPORTS_FULL = 5      // citizen reports at the same location

const clip01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x)

export const flowLpm = (f: number, k: number) => (f / k) * 60                                                  // Eq. (1)
export const pressureFromVoltage = (v: number, vMin: number, vMax: number, pMin: number, pMax: number) => pMin + ((v - vMin) * (pMax - pMin)) / (vMax - vMin) // Eq. (2)
export const imbalance = (qIn: number, qOut: number) => qIn - qOut                                              // Eq. (3)
export const correctedImbalance = (qIn: number, qOut: number, base: number) => imbalance(qIn, qOut) - base      // Eq. (4)
export const pressureChange = (p: number, base: number) => p - base                                            // Eq. (5)
export function prf(tp: number, fp: number, fn: number) {                                                       // Eqs. (6) to (8)
  const p = tp + fp ? tp / (tp + fp) : 0, r = tp + fn ? tp / (tp + fn) : 0
  return { precision: p, recall: r, f1: p + r ? (2 * p * r) / (p + r) : 0 }
}

export type RiskLevel = 'Low' | 'Moderate' | 'High' | 'Critical'
export function riskOf(dqC: number, qIn: number, dp: number, ageYears: number, reports: number) {
  const parts = { flow: qIn > 0 ? clip01(dqC / qIn / FLOW_FULL) : 0, pressure: clip01(-dp / PRESSURE_FULL), age: clip01(ageYears / AGE_FULL), reports: clip01(reports / REPORTS_FULL) }
  const score = 100 * (WEIGHTS.flow * parts.flow + WEIGHTS.pressure * parts.pressure + WEIGHTS.age * parts.age + WEIGHTS.reports * parts.reports)
  let level: RiskLevel = score < 25 ? 'Low' : score < 50 ? 'Moderate' : score < 75 ? 'High' : 'Critical'
  if (parts.flow >= 1 && (level === 'Low' || level === 'Moderate')) level = 'High' // a clear measured loss is never low or moderate
  return { score: Math.round(score * 10) / 10, level, parts }
}

export type SegmentRow = {
  id: string; name: string; ageYears: number; material: string; reports: number
  qIn: number; qOut: number; pIn: number; pOut: number; dqBase: number; pBase: number
  dq: number; dqC: number; dp: number; risk: ReturnType<typeof riskOf>
  source: 'sensor' | 'simulated'; missing: number; lastSeq: number; updated: string
  series: number[] // corrected imbalance for the last readings, oldest first
}

const toTitle = (s: string) => s.replace(/\b([a-z])([a-z]*)/gi, (_, a, b) => a.toUpperCase() + b.toLowerCase())
const MATERIALS = ['Cast iron', 'Ductile iron', 'Mild steel', 'PVC', 'HDPE', 'AC (asbestos cement)']

/** Simulated segments, so the page works before sensors are connected. They are tagged "simulated" everywhere. */
export function simulatedSegments(count = 14, seed = 11): SegmentRow[] {
  const r = rng(seed)
  const wardOf = Object.fromEntries(net.nodes.map(n => [n.id, n.ward]))
  const step = Math.floor(net.pipes.length / count)
  const leaking = new Set([2, 6, 11]) // three segments with a developing leak
  return Array.from({ length: count }, (_, i) => {
    const p = net.pipes[i * step]
    const age = Math.round(4 + r() * 62), qIn = Math.round(180 + r() * 620) / 1, pBase = 2.4 + r() * 1.6
    const dqBase = qIn * (0.002 + r() * 0.006)
    const loss = leaking.has(i) ? qIn * (0.05 + r() * 0.09) : 0
    const series = Array.from({ length: 24 }, (_, k) => {
      const noise = gaussian(r) * qIn * 0.0025
      return noise + (loss && k >= 14 ? loss * Math.min(1, (k - 13) / 4) : 0)
    })
    const dqC = series[23]
    const qOut = qIn - dqBase - dqC
    const dp = loss ? -(0.25 + (loss / qIn) * 4.2) : gaussian(r) * 0.03
    const pIn = pBase + dp / 2 + 0.05, pOut = pBase + dp / 2 - 0.05
    const reports = loss ? 1 + Math.floor(r() * 4) : r() < 0.2 ? 1 : 0
    const missing = r() < 0.35 ? 1 + Math.floor(r() * 3) : 0
    const row = {
      id: `SEG-${String(i + 1).padStart(3, '0')}`, name: `${toTitle(wardOf[p.from])} to ${toTitle(wardOf[p.to])}`, ageYears: age,
      material: MATERIALS[Math.floor(r() * MATERIALS.length)], reports, qIn, qOut, pIn, pOut, dqBase, pBase,
      dq: imbalance(qIn, qOut), dqC: correctedImbalance(qIn, qOut, dqBase), dp: pressureChange((pIn + pOut) / 2, pBase),
      source: 'simulated' as const, missing, lastSeq: 2000 + i * 37, updated: 'Simulated hour 23:00', series,
    }
    return { ...row, risk: riskOf(row.dqC, qIn, row.dp, age, reports) }
  })
}

type ApiSegment = { id: string; name: string; age_years: number; material: string; reports: number; missing_readings: number; baseline_set: boolean
  inlet: { flow_lpm: number; pressure_bar: number; ts: string; seq: number } | null; outlet: { flow_lpm: number; pressure_bar: number } | null
  dq?: number; dq_c?: number; dp?: number; source?: 'sensor' | 'simulated'; risk?: { score: number; level: RiskLevel; parts: { flow: number; pressure: number; age: number; reports: number } } }

/** Convert a segment stored by the server (real ESP32 readings) into a table row. */
export function fromApi(s: ApiSegment): SegmentRow | null {
  if (!s.inlet || !s.outlet || s.risk === undefined || s.dq === undefined || s.dq_c === undefined || s.dp === undefined) return null
  const pNow = (s.inlet.pressure_bar + s.outlet.pressure_bar) / 2
  return { id: s.id, name: s.name || s.id, ageYears: s.age_years, material: s.material || '—', reports: s.reports, qIn: s.inlet.flow_lpm, qOut: s.outlet.flow_lpm,
    pIn: s.inlet.pressure_bar, pOut: s.outlet.pressure_bar, dqBase: s.dq - s.dq_c, pBase: pNow - s.dp, dq: s.dq, dqC: s.dq_c, dp: s.dp, risk: s.risk,
    source: s.source ?? 'sensor', missing: s.missing_readings, lastSeq: s.inlet.seq, updated: new Date(s.inlet.ts).toLocaleString(), series: [s.dq_c] }
}
