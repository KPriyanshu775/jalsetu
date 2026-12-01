import { useEffect, useMemo, useState } from 'react'
import { Activity, Gauge, Waves } from 'lucide-react'
import { PageHeading } from './PortalViews'
import { tr } from './i18n'
import { SERVER_AUTH, apiSensorSegments } from './api'
import { AGE_FULL, FLOW_FULL, PRESSURE_FULL, REPORTS_FULL, WEIGHTS, correctedImbalance, flowLpm, fromApi, imbalance, pressureChange, pressureFromVoltage, prf, riskOf, simulatedSegments } from './sim/segments'
import type { RiskLevel, SegmentRow } from './sim/segments'
import './segments.css'

const f = (x: number, d = 2) => x.toFixed(d)
const chip = (l: RiskLevel) => l === 'Critical' || l === 'High' ? 'warn' : l === 'Moderate' ? 'info' : 'ok'

function Spark({ data, threshold }: { data: number[]; threshold: number }) {
  if (data.length < 2) return <p className="seg-muted">Not enough readings for a trend yet.</p>
  const w = 520, h = 140, pad = 26, max = Math.max(threshold * 1.4, ...data), min = Math.min(0, ...data)
  const x = (i: number) => pad + (i * (w - pad - 8)) / (data.length - 1), y = (v: number) => h - 18 - ((v - min) / (max - min || 1)) * (h - 34)
  return <svg className="seg-spark" viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Corrected imbalance over the last readings">
    <line x1={pad} x2={w - 8} y1={y(threshold)} y2={y(threshold)} className="seg-thr"/>
    <text x={w - 10} y={y(threshold) - 4} textAnchor="end" className="seg-lab">{FLOW_FULL * 100}% of inlet flow</text>
    <polyline points={data.map((v, i) => `${x(i)},${y(v)}`).join(' ')} className="seg-line"/>
    <text x={pad} y={h - 3} className="seg-lab">older</text><text x={w - 8} y={h - 3} textAnchor="end" className="seg-lab">latest reading</text>
    <text x={4} y={y(0) + 4} className="seg-lab">0</text>
  </svg>
}

export function SegmentsView() {
  const sim = useMemo(() => simulatedSegments(), [])
  const [live, setLive] = useState<SegmentRow[]>([])
  const [awaiting, setAwaiting] = useState<{ id: string; name: string }[]>([])
  const [updated, setUpdated] = useState<Date | null>(null)
  const [sel, setSel] = useState(0)
  useEffect(() => {
    if (!SERVER_AUTH) return
    const load = () => apiSensorSegments().then(r => { if (r.ok) { setAwaiting((r.data as { id: string; name: string; dq?: number }[]).filter(s => s.dq === undefined).map(s => ({ id: s.id, name: s.name || '' }))); setLive((r.data as Parameters<typeof fromApi>[0][]).map(fromApi).filter((x): x is SegmentRow => x !== null)); setUpdated(new Date()) } })
    void load()
    const timer = setInterval(() => { if (!document.hidden) void load() }, 15000)  // live readings refresh while the page is open
    return () => clearInterval(timer)
  }, [])
  const rows = [...live, ...sim]
  const s = rows[Math.min(sel, rows.length - 1)]
  const hi = rows.filter(r => r.risk.level === 'High' || r.risk.level === 'Critical').length
  return <>
    <PageHeading eyebrow="SEGMENT MONITORING" title="Pipe segments" intro="Each segment has a sensing node at both ends. The portal compares what enters with what leaves, corrects for the baseline of that segment, and combines the result with pipe age, pressure change and citizen reports." badge={live.length ? 'SENSOR + SIMULATED READINGS' : 'SIMULATED READINGS'}/>
    {updated && <p className="seg-updated" role="status">Live readings refreshed at {updated.toLocaleTimeString()} and every 15 seconds while this page is open.</p>}
    <div className="seg-tiles">
      <div><span>{tr('Segments monitored')}</span><b>{rows.length}</b></div>
      <div><span>{tr('High or critical')}</span><b>{hi}</b></div>
      <div><span>{tr('Sensor-measured')}</span><b>{live.length}</b></div>
      <div><span>{tr('Missing readings')}</span><b>{rows.reduce((a, r) => a + r.missing, 0)}</b></div>
    </div>
    <div className="seg-layout">
      <section className="panel seg-table-card"><div className="table-scroll"><table className="seg-table">
        <thead><tr><th>Segment</th><th>Age</th><th>Inlet L/min</th><th>Outlet L/min</th><th>ΔQ<sub>c</sub></th><th>ΔP bar</th><th>Reports</th><th>Risk</th><th>Source</th></tr></thead>
        <tbody>{rows.map((r, i) => <tr key={r.id} className={i === sel ? 'sel' : ''} onClick={() => setSel(i)} tabIndex={0} onKeyDown={e => { if (e.key === 'Enter') setSel(i) }}>
          <td><b>{r.id}</b><small>{r.name}</small></td><td>{r.ageYears} y</td><td>{f(r.qIn, 1)}</td><td>{f(r.qOut, 1)}</td><td>{f(r.dqC)}</td><td>{f(r.dp)}</td><td>{r.reports}</td>
          <td><b className={`chip ${chip(r.risk.level)}`}>{r.risk.level}</b> <small>{r.risk.score}</small></td><td><span className={`seg-src ${r.source}`}>{r.source === 'sensor' ? 'Sensor' : 'Simulated'}</span></td></tr>)}</tbody>
      </table></div></section>
    {awaiting.length > 0 && <p className="seg-updated">Registered and waiting for the first sensor readings: {awaiting.map(a => a.name ? `${a.id} (${a.name})` : a.id).join(', ')}.</p>}
      {s && <section className="panel seg-detail" aria-live="polite">
        <h2>{s.id} <small>{s.name}</small></h2>
        <p className="seg-muted">{s.material} · {s.ageYears} years · last reading {s.updated} · sequence {s.lastSeq} · <span className={`seg-src ${s.source}`}>{s.source === 'sensor' ? 'Sensor' : 'Simulated'}</span>{s.missing > 0 && <> · <b>{s.missing} missing reading{s.missing > 1 ? 's' : ''}</b> in the sequence</>}</p>
        <ol className="seg-steps">
          <li><b>Eq. (3)</b> flow imbalance ΔQ = Q<sub>in</sub> − Q<sub>out</sub> = {f(s.qIn, 1)} − {f(s.qOut, 1)} = <b>{f(s.dq)} L/min</b></li>
          <li><b>Eq. (4)</b> corrected ΔQ<sub>c</sub> = ΔQ − ΔQ<sub>base</sub> = {f(s.dq)} − {f(s.dqBase)} = <b>{f(s.dqC)} L/min</b> ({f((s.dqC / s.qIn) * 100, 1)}% of inlet flow)</li>
          <li><b>Eq. (5)</b> pressure change ΔP = P(t) − P<sub>base</sub> = {f((s.pIn + s.pOut) / 2)} − {f(s.pBase)} = <b>{f(s.dp)} bar</b></li>
          <li><b>Risk</b> = 100 × (0.45·flow + 0.20·pressure + 0.20·age + 0.15·reports) = <b>{s.risk.score} → {s.risk.level}</b></li>
        </ol>
        <div className="seg-bars">{(['flow', 'pressure', 'age', 'reports'] as const).map(k => <div key={k}><span>{k === 'flow' ? 'Flow imbalance' : k === 'pressure' ? 'Pressure fall' : k === 'age' ? 'Pipe age' : 'Citizen reports'} <small>weight {WEIGHTS[k] * 100}%</small></span><i><u style={{ width: `${s.risk.parts[k] * 100}%` }}/></i><em>{f(s.risk.parts[k])}</em></div>)}</div>
        <h3>{tr('Corrected imbalance over the last readings')}</h3>
        <Spark data={s.series} threshold={s.qIn * FLOW_FULL}/>
      </section>}
    </div>
    <p className="seg-note"><Gauge size={14}/><span>Scales: a loss of {FLOW_FULL * 100}% of inlet flow, a pressure fall of {PRESSURE_FULL} bar, a pipe age of {AGE_FULL} years and {REPORTS_FULL} citizen reports each count as full evidence. Rows tagged <b>Sensor</b> come from stored ESP32 readings; <b>Simulated</b> rows are generated on the Delhi ward network.</span></p>
  </>
}

function Field({ label, value, onChange, unit }: { label: string; value: number; onChange: (v: number) => void; unit?: string }) {
  return <label className="tl-field"><span>{label}</span><input type="number" step="any" value={Number.isFinite(value) ? value : ''} onChange={e => onChange(parseFloat(e.target.value))}/>{unit && <em>{unit}</em>}</label>
}

export function TestLoopView() {
  const [k, setK] = useState(450), [fr, setFr] = useState(75)
  const [v, setV] = useState(2.5), [vmin, setVmin] = useState(0.5), [vmax, setVmax] = useState(4.5), [pmin, setPmin] = useState(0), [pmax, setPmax] = useState(10)
  const [qin, setQin] = useState(10), [qout, setQout] = useState(8.8), [base, setBase] = useState(0.3), [pt, setPt] = useState(2.7), [pb, setPb] = useState(3)
  const [liters, setLiters] = useState(0.9), [mins, setMins] = useState(1), [thr, setThr] = useState(0.5)
  const [tp, setTp] = useState(1219), [fp, setFp] = useState(140), [fn, setFn] = useState(1013)
  const dq = imbalance(qin, qout), dqc = correctedImbalance(qin, qout, base), dp = pressureChange(pt, pb), known = liters / mins, m = prf(tp, fp, fn)
  const r = riskOf(dqc, qin, dp, 0, 0)
  return <>
    <PageHeading eyebrow="CALIBRATION RIG" title="Test loop and equations" intro="A small recirculating loop is used to calibrate the sensors and fix the alert threshold: tank, low-pressure pump, test pipe, a flow and a pressure sensor at each end, an adjustable outlet valve and a graduated catch container." badge="PATENT METHOD"/>
    <section className="panel tl-diagram"><svg viewBox="0 0 760 250" style={{ maxWidth: 900, margin: "0 auto", display: "block" }} role="img" aria-label="Water test loop: tank, pump, inlet sensors, test pipe, outlet sensors, adjustable valve and catch container">
      <rect x="20" y="70" width="90" height="110" rx="6" className="tl-box"/><text x="65" y="130" textAnchor="middle" className="tl-t">Water tank</text>
      <circle cx="170" cy="125" r="26" className="tl-box"/><text x="170" y="129" textAnchor="middle" className="tl-t">Pump</text>
      <line x1="110" y1="125" x2="144" y2="125" className="tl-pipe"/><line x1="196" y1="125" x2="250" y2="125" className="tl-pipe"/>
      <rect x="250" y="95" width="70" height="60" rx="5" className="tl-sensor"/><text x="285" y="122" textAnchor="middle" className="tl-t">Inlet</text><text x="285" y="140" textAnchor="middle" className="tl-s">flow, pressure</text>
      <line x1="320" y1="125" x2="470" y2="125" className="tl-pipe thick"/><text x="395" y="112" textAnchor="middle" className="tl-t">Test pipe segment</text>
      <rect x="470" y="95" width="70" height="60" rx="5" className="tl-sensor"/><text x="505" y="122" textAnchor="middle" className="tl-t">Outlet</text><text x="505" y="140" textAnchor="middle" className="tl-s">flow, pressure</text>
      <line x1="540" y1="125" x2="590" y2="125" className="tl-pipe"/><polygon points="590,112 616,125 590,138 616,112" className="tl-box"/><text x="603" y="102" textAnchor="middle" className="tl-t">Leak valve</text>
      <line x1="616" y1="125" x2="650" y2="125" className="tl-pipe"/><rect x="650" y="88" width="80" height="80" rx="5" className="tl-box"/><text x="690" y="132" textAnchor="middle" className="tl-t">Catch</text><text x="690" y="148" textAnchor="middle" className="tl-s">graduated</text>
      <path d="M690 168 V215 H65 V180" className="tl-pipe dashed"/><text x="380" y="232" textAnchor="middle" className="tl-s">collected water returns to the tank</text>
      <rect x="225" y="26" width="340" height="40" rx="5" className="tl-esp"/><text x="395" y="55" textAnchor="middle" className="tl-s">ESP32 board → backend (device id, sequence no., timestamp)</text>
      <line x1="285" y1="95" x2="285" y2="70" className="tl-pipe thin"/><line x1="505" y1="95" x2="505" y2="70" className="tl-pipe thin"/>
    </svg></section>
    <div className="tl-grid">
      <section className="panel tl-card"><h2><Waves size={16}/> Eq. (1) Pulses to flow</h2><p className="seg-muted">Q = (f / K) × 60</p>
        <Field label="Calibration factor K" value={k} onChange={setK} unit="pulses/L"/><Field label="Pulses per second f" value={fr} onChange={setFr} unit="Hz"/>
        <p className="tl-out">Flow = <b>{f(flowLpm(fr, k))} L/min</b></p></section>
      <section className="panel tl-card"><h2><Gauge size={16}/> Eq. (2) Voltage to pressure</h2><p className="seg-muted">P = Pmin + (V − Vmin)(Pmax − Pmin)/(Vmax − Vmin)</p>
        <Field label="Measured voltage V" value={v} onChange={setV} unit="V"/><Field label="Vmin" value={vmin} onChange={setVmin} unit="V"/><Field label="Vmax" value={vmax} onChange={setVmax} unit="V"/><Field label="Pmin" value={pmin} onChange={setPmin} unit="bar"/><Field label="Pmax" value={pmax} onChange={setPmax} unit="bar"/>
        <p className="tl-out">Pressure = <b>{f(pressureFromVoltage(v, vmin, vmax, pmin, pmax))} bar</b></p></section>
      <section className="panel tl-card"><h2><Activity size={16}/> Eqs. (3) to (5) Imbalance and pressure</h2>
        <Field label="Inlet flow" value={qin} onChange={setQin} unit="L/min"/><Field label="Outlet flow" value={qout} onChange={setQout} unit="L/min"/><Field label="Baseline imbalance" value={base} onChange={setBase} unit="L/min"/><Field label="Pressure now" value={pt} onChange={setPt} unit="bar"/><Field label="Baseline pressure" value={pb} onChange={setPb} unit="bar"/>
        <p className="tl-out">ΔQ = <b>{f(dq)}</b> · ΔQ<sub>c</sub> = <b>{f(dqc)} L/min</b> · ΔP = <b>{f(dp)} bar</b> · flow risk <b className={`chip ${chip(r.level)}`}>{r.level}</b></p></section>
      <section className="panel tl-card"><h2>{tr('Threshold from a known leak')}</h2><p className="seg-muted">Open the valve, collect the leaked water and compare it with ΔQ<sub>c</sub>.</p>
        <Field label="Water collected" value={liters} onChange={setLiters} unit="litres"/><Field label="Collection time" value={mins} onChange={setMins} unit="min"/><Field label="Alert threshold" value={thr} onChange={setThr} unit="L/min"/>
        <p className="tl-out">Known leak = <b>{f(known)} L/min</b> · measured ΔQ<sub>c</sub> = <b>{f(dqc)}</b> · {dqc >= thr ? 'above' : 'below'} the threshold · agreement <b>{known > 0 ? f((dqc / known) * 100, 0) : '0'}%</b></p></section>
      <section className="panel tl-card"><h2>Eqs. (6) to (8) Evaluation</h2><p className="seg-muted">The counts from the held-out benchmark run are pre-filled (2,454 hours).</p>
        <Field label="True positives" value={tp} onChange={setTp}/><Field label="False positives" value={fp} onChange={setFp}/><Field label="False negatives" value={fn} onChange={setFn}/>
        <p className="tl-out">Precision <b>{f(m.precision * 100, 1)}%</b> · Recall <b>{f(m.recall * 100, 1)}%</b> · F1 <b>{f(m.f1 * 100, 1)}%</b></p></section>
    </div>
  </>
}
