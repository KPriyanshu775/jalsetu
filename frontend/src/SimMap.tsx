import { useEffect, useMemo, useState } from 'react'
import { CircleMarker, GeoJSON, MapContainer, Marker, Polyline, TileLayer, Tooltip, ZoomControl } from 'react-leaflet'
import L from 'leaflet'
import { Activity, ArrowUpRight, Database, FileUp, Info, Layers3, Pause, Play, RotateCcw, ShieldCheck } from 'lucide-react'
import geo from './data/delhi_geo.json'
import netData from './data/sim_network.json'
import { SimNetwork, SimNode, runDay, Scenario } from './sim/hydraulics'

const net = netData as unknown as SimNetwork
const junctions = net.nodes.filter(n => n.type === 'junction')
const nodeById = new Map(net.nodes.map(n => [n.id, n]))
const wardFeatures = (geo as any).wards.features as any[]
const plainWards = { type: 'FeatureCollection', features: wardFeatures.filter(f => !f.properties.ndmc) } as any
const ndmcWards = { type: 'FeatureCollection', features: wardFeatures.filter(f => f.properties.ndmc) } as any
const outline = (geo as any).outline as any
const yamuna = ((geo as any).yamuna as number[][]).map(([lon, lat]) => [lat, lon] as [number, number])
const landmarks = (geo as any).landmarks as { name: string; lat: number; lon: number }[]

const SIZE_TO_CE = 1 / 5.5 // a leak of X L/s at a typical 30 m of pressure
const scenarios: (Scenario & { size: number })[] = [
  { id: 'normal', label: 'Normal day', text: 'No leak. Shows the model matching the network and no alarm.', leak: null, size: 0 },
  { id: 'medium', label: 'Medium leak · New Delhi', text: 'About 20 L/s leaking in NDMC Charge 1 from 10:00.', leak: { node: 'J01', ce: 3.5, startHour: 10 }, size: 20 },
  { id: 'burst', label: 'Large burst · Kashmere Gate', text: 'About 35 L/s bursting at Kashmere Gate from 10:00.', leak: { node: 'J33', ce: 6, startHour: 10 }, size: 35 },
  { id: 'small', label: 'Small leak · Kondli', text: 'About 7 L/s. Usually too small to stand out from sensor noise.', leak: { node: 'J09', ce: 1.2, startHour: 10 }, size: 7 },
  { id: 'blind', label: 'Blind spot · Mukherjee Nagar', text: 'About 36 L/s, but far from sensors and near a source, so it stays hidden.', leak: { node: 'J36', ce: 6, startHour: 10 }, size: 36 },
  { id: 'custom', label: 'Custom', text: 'Choose a node on the map, then set size and start time.', leak: null, size: 20 },
]

const pressureColor = (p: number) => p < 5 ? '#b3261e' : p < 12 ? '#e0662b' : p < 20 ? '#e0a82b' : p < 30 ? '#4aa564' : p < 40 ? '#2b8aa0' : '#3c5fc4'
const changeColor = (d: number) => d < -1 ? '#8e1b14' : d < -.5 ? '#c93d2a' : d < -.2 ? '#e8814a' : d < -.08 ? '#efc08a' : '#8d99ad'
const velocityColor = (v: number) => { const a = Math.abs(v); return a < .15 ? '#9bb4d6' : a < .35 ? '#6c93c9' : a < .6 ? '#3f70b8' : a < .85 ? '#23529a' : '#12306b' }
const hh = (h: number) => `${String(h).padStart(2, '0')}:00`
const toTitle = (s: string) => s.replace(/Ndmc/g, 'NDMC')
const leakIcon = L.divIcon({ className: 'leak-pulse', html: '<span></span><b></b>', iconSize: [38, 38], iconAnchor: [19, 19] })
const rankIcon = (n: number) => L.divIcon({ className: 'rank-pin', html: `<span>${n}</span>`, iconSize: [24, 24], iconAnchor: [12, 12] })
const sourceIcon = L.divIcon({ className: 'source-pin', html: '<span></span>', iconSize: [20, 20], iconAnchor: [10, 10] })

type Metric = 'pressure' | 'change' | 'velocity'
type LayerKey = 'wards' | 'ndmc' | 'river' | 'landmarks' | 'pipes' | 'sensors' | 'osm'

function LineChart({ series, threshold, marks, cursor, yTitle, yMin, yMax, label }: { series: { name: string; values: number[]; cls: string }[]; threshold?: number; marks: { x: number; text: string; cls: string }[]; cursor: number; yTitle: string; yMin?: number; yMax?: number; label: string }) {
  const W = 320, H = 156, L0 = 38, R0 = 10, T0 = 22, B0 = 24
  const all = series.flatMap(s => s.values).concat(threshold !== undefined ? [threshold] : [])
  const lo = yMin ?? Math.floor(Math.min(...all) - 1), hi = yMax ?? Math.ceil(Math.max(...all) + 1)
  const x = (i: number) => L0 + (i / 23) * (W - L0 - R0), y = (v: number) => T0 + (1 - (v - lo) / (hi - lo || 1)) * (H - T0 - B0)
  const ticks = [0, 1, 2, 3, 4].map(i => lo + (i / 4) * (hi - lo))
  return <svg className="sim-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
    {ticks.map(t => <g key={t}><line x1={L0} x2={W - R0} y1={y(t)} y2={y(t)} className="grid"/><text x={L0 - 5} y={y(t) + 3} textAnchor="end" className="tick">{Math.abs(hi - lo) > 12 ? Math.round(t) : t.toFixed(1)}</text></g>)}
    {[0, 6, 12, 18, 23].map(t => <text key={t} x={x(t)} y={H - 8} textAnchor="middle" className="tick">{String(t).padStart(2, '0')}h</text>)}
    <text x={6} y={9} className="tick axis-title">{yTitle}</text>
    {threshold !== undefined && <g><line x1={L0} x2={W - R0} y1={y(threshold)} y2={y(threshold)} className="threshold"/><text x={L0 + 4} y={y(threshold) - 4} textAnchor="start" className="tick warn" style={{ paintOrder: 'stroke', stroke: 'var(--g-surface, #fff)', strokeWidth: 3 }}>alarm threshold</text></g>}
    {marks.map((m, k) => <g key={m.text}><line x1={x(m.x)} x2={x(m.x)} y1={T0} y2={H - B0} className={`mark ${m.cls}`}/><text x={k % 2 ? x(m.x) + 3 : x(m.x) - 3} textAnchor={k % 2 ? 'start' : 'end'} y={T0 + 9 + (k % 2) * 11} className={`tick ${m.cls}`} style={{ paintOrder: 'stroke', stroke: 'var(--g-surface, #fff)', strokeWidth: 3 }}>{m.text}</text></g>)}
    {series.map(s => <polyline key={s.name} className={`series ${s.cls}`} fill="none" points={s.values.map((v, i) => `${x(i)},${y(Math.max(lo, Math.min(hi, v)))}`).join(' ')}/>)}
    <line x1={x(cursor)} x2={x(cursor)} y1={T0} y2={H - B0} className="cursor"/>
  </svg>
}

export function SimMapView({ onOpenIntake }: { onOpenIntake: () => void }) {
  const [tab, setTab] = useState<'sim' | 'layers' | 'about'>('sim')
  const [scenarioId, setScenarioId] = useState('medium')
  const [custom, setCustom] = useState({ node: 'J01', size: 20, start: 10 })
  const [seed, setSeed] = useState(21)
  const [hour, setHour] = useState(13)
  const [playing, setPlaying] = useState(false)
  const [selected, setSelected] = useState<string>('J01')
  const [metric, setMetric] = useState<Metric>('pressure')
  const [layers, setLayers] = useState<Record<LayerKey, boolean>>({ wards: true, ndmc: true, river: true, landmarks: true, pipes: true, sensors: true, osm: false })

  const scenario = scenarios.find(s => s.id === scenarioId)!
  const leak = useMemo(() => scenarioId === 'custom' ? { node: custom.node, ce: Math.max(.1, custom.size * SIZE_TO_CE), startHour: custom.start } : scenario.leak, [scenarioId, scenario, custom])
  const day = useMemo(() => runDay(net, leak, seed), [leak, seed])
  const det = day.detection
  const alarmHour = det.hour === null ? null : det.hour + 1
  const rankReady = alarmHour !== null && hour >= Math.min(23, det.hour! + 3)
  const base = day.base[hour], obs = day.obs[hour]
  const leakNode = leak ? nodeById.get(leak.node)! : null
  const leakActive = !!leak && hour >= leak.startHour
  const trueLeakFlow = leak ? Math.max(...Object.values(day.obs[23].leakFlow), 0) : 0

  useEffect(() => { if (!playing) return; const t = window.setInterval(() => setHour(h => (h + 1) % 24), 900); return () => window.clearInterval(t) }, [playing])
  const toggle = (k: LayerKey) => setLayers(l => ({ ...l, [k]: !l[k] }))
  const pressures = junctions.map(n => obs.pressure[n.id])
  const minP = Math.min(...pressures), meanP = pressures.reduce((a, b) => a + b, 0) / pressures.length
  const inflow = net.pipes.reduce((acc, p) => { const a = nodeById.get(p.from)!, b = nodeById.get(p.to)!; return acc + (a.type === 'source' ? obs.flow[p.id] : 0) - (b.type === 'source' ? obs.flow[p.id] : 0) }, 0)
  const selNode = nodeById.get(selected) ?? junctions[0]
  const status = !leak ? { cls: 'ok', text: alarmHour !== null && hour >= alarmHour ? `False alarm at ${hh(alarmHour)}` : 'No anomaly' } : alarmHour !== null && hour >= alarmHour ? { cls: 'bad', text: `Leak alarm since ${hh(alarmHour)}` } : leakActive ? { cls: 'warn', text: 'Leak active, not yet flagged' } : { cls: 'ok', text: 'No anomaly' }

  const nodeColor = (n: SimNode) => metric === 'change' ? changeColor(obs.pressure[n.id] - base.pressure[n.id]) : pressureColor(obs.pressure[n.id])
  const chartSeries = net.nodes.find(n => n.id === selNode.id)?.sensor
    ? [{ name: 'Model baseline', values: det.baseline[selNode.id], cls: 's-base' }, { name: 'Sensor reading', values: det.observed[selNode.id], cls: 's-obs' }]
    : [{ name: 'Model baseline', values: day.base.map(b => b.pressure[selNode.id]), cls: 's-base' }, { name: 'Simulated reality', values: day.obs.map(o => o.pressure[selNode.id]), cls: 's-obs' }]

  return <div className="sim-map-page">
    <div className="page-title-row"><div><div className="eyebrow"><span className="eyebrow-dot"/> OPERATIONAL GEOGRAPHY · NEW DELHI</div><h1 className="compact-title">Map & assets</h1><p className="intro">Delhi ward boundaries with a simulated water network. Place a leak, run the 24-hour playback and watch detection and localisation.</p></div><span className="pill amber large-pill"><Activity size={13}/> SIMULATED NETWORK</span></div>
    <div className="sim-grid">
      <section className="sim-map-card" aria-label="Map of Delhi with simulated water network">
        <div className="sim-map-top">
          <span className="map-chip"><Layers3 size={14}/> Offline vector basemap · {wardFeatures.length} wards</span>
          <div className="seg" role="group" aria-label="Colour nodes by">{([['pressure', 'Pressure'], ['change', 'Change vs model'], ['velocity', 'Pipe velocity']] as [Metric, string][]).map(([k, t]) => <button key={k} className={metric === k ? 'on' : ''} aria-pressed={metric === k} onClick={() => setMetric(k)}>{t}</button>)}</div>
        </div>
        <MapContainer center={[28.63, 77.17]} zoom={11} minZoom={9} maxZoom={15} zoomControl={false} className="sim-map" maxBounds={[[28.2, 76.6], [29.1, 77.6]]} scrollWheelZoom>
          {layers.osm && <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"/>}
          <GeoJSON data={outline} interactive={false} style={() => ({ className: 'delhi-outline' })}/>
          {layers.wards && <GeoJSON data={plainWards} style={() => ({ className: 'ward-path', weight: .7 })} onEachFeature={(f, l) => l.bindTooltip(toTitle(String(f.properties.name)), { sticky: true, className: 'ward-tip' })}/>}
          {layers.ndmc && <GeoJSON data={ndmcWards} style={() => ({ className: 'ward-path ndmc', weight: 1 })} onEachFeature={(f, l) => l.bindTooltip(`${toTitle(String(f.properties.name))} · New Delhi (NDMC)`, { sticky: true, className: 'ward-tip' })}/>}
          {layers.river && <Polyline positions={yamuna} pathOptions={{ className: 'yamuna' }} interactive={false}><Tooltip permanent direction="right" className="lm-label river-label" offset={[8, -30]}>Yamuna (schematic)</Tooltip></Polyline>}
          {layers.pipes && net.pipes.map(p => { const a = nodeById.get(p.from)!, b = nodeById.get(p.to)!; return <Polyline key={p.id} positions={[[a.lat, a.lon], [b.lat, b.lon]]} pathOptions={{ color: velocityColor(obs.velocity[p.id]), weight: 1.5 + p.dia / 220, opacity: .85, lineCap: 'round' }}><Tooltip sticky>{p.id} · {p.dia} mm · {Math.abs(obs.flow[p.id]).toFixed(0)} L/s · {Math.abs(obs.velocity[p.id]).toFixed(2)} m/s</Tooltip></Polyline> })}
          {layers.landmarks && landmarks.map(l => <CircleMarker key={l.name} center={[l.lat, l.lon]} radius={3.5} pathOptions={{ className: 'lm-dot', weight: 1.5 }}><Tooltip permanent direction="right" offset={[5, 0]} className="lm-label">{l.name}</Tooltip></CircleMarker>)}
          {net.nodes.filter(n => n.type === 'source').map(s => <Marker key={s.id} position={[s.lat, s.lon]} icon={sourceIcon}><Tooltip direction="top">{s.ward}<br/>Fixed head {s.head} m</Tooltip></Marker>)}
          {junctions.map(n => <CircleMarker key={n.id} center={[n.lat, n.lon]} radius={selected === n.id ? 9 : layers.sensors && n.sensor ? 7 : 5.5} pathOptions={{ color: selected === n.id ? '#111' : layers.sensors && n.sensor ? '#fff' : '#fff', fillColor: nodeColor(n), fillOpacity: 1, weight: selected === n.id ? 3 : layers.sensors && n.sensor ? 3 : 1.2, className: layers.sensors && n.sensor ? 'sensor-node' : 'plain-node' }} eventHandlers={{ click: () => setSelected(n.id) }}>
            <Tooltip direction="top">{n.id} · {toTitle(n.ward)}<br/>Pressure {obs.pressure[n.id].toFixed(1)} m{layers.sensors && n.sensor ? ' · sensor' : ''}</Tooltip></CircleMarker>)}
          {leakNode && leakActive && <Marker position={[leakNode.lat, leakNode.lon]} icon={leakIcon} interactive={false}/>}
          {rankReady && det.ranking.map((r, i) => { const n = nodeById.get(r.node)!; return <Marker key={r.node} position={[n.lat, n.lon]} icon={rankIcon(i + 1)}><Tooltip direction="right">Match {i + 1}: {toTitle(n.ward)} ({r.node}) · similarity {r.score.toFixed(2)}</Tooltip></Marker> })}
          <ZoomControl position="bottomright"/>
        </MapContainer>
        <div className="sim-legend" aria-label="Legend">
          {metric === 'pressure' && <><b>Pressure (m)</b>{[['<5', '#b3261e'], ['5-12', '#e0662b'], ['12-20', '#e0a82b'], ['20-30', '#4aa564'], ['30-40', '#2b8aa0'], ['>40', '#3c5fc4']].map(([t, c]) => <span key={t}><i style={{ background: c }}/>{t}</span>)}</>}
          {metric === 'change' && <><b>Change vs model (m)</b>{[['< -1', '#8e1b14'], ['-1 to -0.5', '#c93d2a'], ['-0.5 to -0.2', '#e8814a'], ['-0.2 to -0.08', '#efc08a'], ['about 0', '#8d99ad']].map(([t, c]) => <span key={t}><i style={{ background: c }}/>{t}</span>)}</>}
          {metric === 'velocity' && <><b>Pipe velocity (m/s)</b>{[['<0.15', '#9bb4d6'], ['0.15-0.35', '#6c93c9'], ['0.35-0.6', '#3f70b8'], ['0.6-0.85', '#23529a'], ['>0.85', '#12306b']].map(([t, c]) => <span key={t}><i style={{ background: c }}/>{t}</span>)}</>}
          <span className="lg-sep"><i className="lg-sensor"/>Sensor</span><span><i className="lg-source"/>Source (fixed head)</span><span><i className="lg-rank">1</i>Leak match</span>
        </div>
        <div className="sim-clock">
          <button className="play" onClick={() => setPlaying(p => !p)} aria-label={playing ? 'Pause playback' : 'Play 24-hour simulation'}>{playing ? <Pause size={16}/> : <Play size={16}/>}</button>
          <div className="clock-body"><label htmlFor="sim-hour"><b>{hh(hour)}</b> <span>demand ×{net.pattern[hour].toFixed(2)}</span></label><input id="sim-hour" type="range" min={0} max={23} value={hour} onChange={e => { setPlaying(false); setHour(Number(e.target.value)) }} aria-valuetext={hh(hour)}/></div>
          <span className={`status-chip ${status.cls}`} role="status">{status.text}</span>
        </div>
        <p className="map-note"><Info size={13}/> Boundaries: DataMeet municipal wards. Pipes are schematic links between nodes placed at ward centres; elevations, demands and sensor readings are simulated. {layers.osm ? 'OpenStreetMap tiles load only where network access allows.' : ''}</p>
      </section>

      <aside className="sim-side" aria-label="Simulation controls and results">
        <div className="tabs" role="tablist">{([['sim', 'Simulation'], ['layers', 'Layers'], ['about', 'About']] as const).map(([k, t]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t}</button>)}</div>
        {tab === 'sim' && <div className="tab-body">
          <fieldset className="scen"><legend>Scenario</legend>
            {scenarios.map(s => <label key={s.id} className={`scen-opt ${scenarioId === s.id ? 'on' : ''}`}><input type="radio" name="scenario" checked={scenarioId === s.id} onChange={() => { setScenarioId(s.id); if (s.leak) setSelected(s.leak.node) }}/><span><b>{s.label}</b><small>{s.text}</small></span></label>)}
          </fieldset>
          {scenarioId === 'custom' && <div className="custom-box">
            <div className="row"><span>Leak at</span><b>{toTitle(nodeById.get(custom.node)!.ward)} ({custom.node})</b><button className="mini" onClick={() => setCustom(c => ({ ...c, node: selected }))}>Use selected node</button></div>
            <label htmlFor="cust-size">Leak size <b>≈ {custom.size} L/s</b></label><input id="cust-size" type="range" min={3} max={45} value={custom.size} onChange={e => setCustom(c => ({ ...c, size: Number(e.target.value) }))}/>
            <label htmlFor="cust-start">Starts at <b>{hh(custom.start)}</b></label><input id="cust-start" type="range" min={1} max={20} value={custom.start} onChange={e => setCustom(c => ({ ...c, start: Number(e.target.value) }))}/>
          </div>}
          <button className="mini wide" onClick={() => setSeed(s => s + 1)}><RotateCcw size={13}/> New random day (different sensor noise and demand)</button>

          <div className="kpis">
            <div><span>Lowest pressure</span><b>{minP.toFixed(1)} m</b></div>
            <div><span>Average pressure</span><b>{meanP.toFixed(1)} m</b></div>
            <div><span>Total supply</span><b>{inflow.toFixed(0)} L/s</b></div>
            <div><span>Leak flow now</span><b>{leakActive ? `${Object.values(obs.leakFlow).reduce((a, b) => a + b, 0).toFixed(0)} L/s` : '0 L/s'}</b></div>
          </div>

          <h3 className="sub">Detection score over the day</h3>
          <LineChart label="Detection score by hour" yTitle="score" series={[{ name: 'Score', values: det.score, cls: 's-obs' }]} threshold={5} yMin={-4} yMax={Math.max(10, Math.ceil(Math.max(...det.score) + 1))} cursor={hour} marks={[...(leak ? [{ x: leak.startHour, text: 'leak', cls: 'm-leak' }] : []), ...(alarmHour !== null ? [{ x: alarmHour, text: 'alarm', cls: 'm-alarm' }] : [])]}/>
          <p className="chart-cap">Score = how far the average sensor pressure sits below the model's expectation, in noise units. Two hours above 5 raise an alarm.</p>

          <div className={`result ${leak ? (alarmHour !== null ? 'good' : 'miss') : 'idle'}`} aria-live="polite">
            {!leak && <><b>No leak in this scenario.</b><span>{alarmHour === null ? 'No alarm was raised, as expected.' : `A false alarm appeared at ${hh(alarmHour)}.`}</span></>}
            {leak && alarmHour === null && <><b>Leak not detected.</b><span>About {trueLeakFlow.toFixed(0)} L/s is leaking in {toTitle(leakNode!.ward)}, but the pressure change is smaller than the noise the model can tolerate. Real systems also miss leaks like this.</span></>}
            {leak && alarmHour !== null && <><b>Alarm at {hh(alarmHour)}, {alarmHour - leak.startHour} h after the leak began.</b><span>{rankReady ? <>Best match: {toTitle(nodeById.get(det.ranking[0].node)!.ward)} ({det.ranking[0].node}), {det.ranking[0].km.toFixed(1)} km from the true leak. Estimated size {det.estimatedLeak?.toFixed(0)} L/s against {trueLeakFlow.toFixed(0)} L/s actual.</> : 'Matching the pressure pattern to candidate leak locations. Move the clock forward.'}</span></>}
          </div>
          {rankReady && <ol className="ranking">{det.ranking.map((r, i) => <li key={r.node}><i>{i + 1}</i><span>{toTitle(nodeById.get(r.node)!.ward)} <small>{r.node}</small></span><b>{r.score.toFixed(2)}</b><em>{r.km.toFixed(1)} km off</em></li>)}</ol>}

          <h3 className="sub">Selected node</h3>
          <div className="node-card"><div className="node-head"><b>{toTitle(selNode.ward)}</b><span>{selNode.id}{selNode.sensor ? ' · pressure sensor' : ''}</span></div>
            <dl><div><dt>Pressure now</dt><dd>{obs.pressure[selNode.id].toFixed(1)} m</dd></div><div><dt>Model expects</dt><dd>{base.pressure[selNode.id].toFixed(1)} m</dd></div><div><dt>Ground level</dt><dd>{selNode.elev.toFixed(0)} m</dd></div><div><dt>Demand now</dt><dd>{(selNode.demand * net.pattern[hour]).toFixed(0)} L/s</dd></div></dl>
            <LineChart label={`Pressure at ${selNode.id}`} yTitle="metres" series={chartSeries} cursor={hour} marks={leak ? [{ x: leak.startHour, text: 'leak', cls: 'm-leak' }] : []}/>
            <div className="chart-key"><span><i className="k-base"/>Model baseline</span><span><i className="k-obs"/>{chartSeries[1].name}</span></div>
          </div>
        </div>}

        {tab === 'layers' && <div className="tab-body">
          <fieldset className="layer-list"><legend>Map layers</legend>
            {([['wards', 'Ward boundaries (290)'], ['ndmc', 'New Delhi (NDMC) wards highlighted'], ['river', 'Yamuna course (schematic)'], ['landmarks', 'Landmarks for orientation'], ['pipes', 'Simulated pipes (88)'], ['sensors', 'Simulated pressure sensors (14)'], ['osm', 'OpenStreetMap tiles (needs network access)']] as [LayerKey, string][]).map(([k, t]) => <label key={k}><input type="checkbox" checked={layers[k]} onChange={() => toggle(k)}/> {t}</label>)}
          </fieldset>
          <div className="registry-box"><div className="registry-icon"><Database size={20}/></div><b>Verified asset registry: 0 assets</b><p>Real DJB pipelines, valves and sensors appear here only after an authorized, source-backed dataset is validated and approved. Nothing on this map is a real pipe.</p><button className="button secondary" onClick={onOpenIntake}><FileUp size={15}/> Start an import <ArrowUpRight size={13}/></button></div>
        </div>}

        {tab === 'about' && <div className="tab-body about">
          <h3 className="sub">How the simulation works</h3>
          <ul>
            <li><b>Network:</b> {junctions.length} demand nodes placed at real ward centres, 4 sources, {net.pipes.length} straight pipes sized from peak flow. Layout and diameters are modelled.</li>
            <li><b>Hydraulics:</b> steady-state Hazen-Williams solver (global gradient method, as in EPANET), solved each hour with a daily demand pattern. Leaks are emitters: flow rises with the square root of pressure.</li>
            <li><b>Sensors:</b> {junctions.filter(j => j.sensor).length} pressure sensors with {net.sensorSigma} m noise. True demands differ from the model by about {Math.round(net.demandUncertainty * 100)}% per node each day.</li>
            <li><b>Detection:</b> alarm when the mean sensor pressure drops below the model's baseline by more than 5 standard errors for two hours in a row. The threshold was set so 20 leak-free days raised no false alarm.</li>
            <li><b>Localisation:</b> compare the observed pressure drops with the pattern a leak at each node would cause, and rank by similarity.</li>
          </ul>
          <div className="warn-box"><ShieldCheck size={16}/><span>Results show how the method behaves on an invented network. They say nothing about the condition of Delhi's real pipes or where real leaks are.</span></div>
          <h3 className="sub">Sources</h3>
          <p className="small">Ward boundaries: DataMeet Municipal Spatial Data (Delhi wards); check its licence before reuse. Landmarks and the Yamuna line are approximate and for orientation only.</p>
        </div>}
      </aside>
    </div>
  </div>
}

