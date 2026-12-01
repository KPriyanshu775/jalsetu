import { useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { tr } from './i18n'
import { simulatedSegments } from './sim/segments'
import { SERVER_AUTH, apiImportSegments } from './api'
import { Activity, AlertTriangle, Check, Search, ShieldCheck, X } from 'lucide-react'

export type PortalRole = 'public' | 'field' | 'supervisor' | 'admin'
export type PortalTask = { id: string; title: string; zone: string; assignedTo: string; employeeId: string; due: string; status: 'Assigned' | 'In progress' | 'Completed' | 'Needs review'; progress: number; report: string; remarks: string; priority: 'Routine' | 'High' }
export type Grievance = { id: string; category: string; area: string; description: string; status: string }
export type StaffMember = { id: string; name: string }

const faqs = [
  { q: 'How do I submit a water service grievance?', a: 'Choose a category, enter the locality and describe the problem. Online submission to Delhi Jal Board is not connected yet, so the request is saved on this device only. For anything urgent, contact the Delhi Jal Board through its official channels.' },
  { q: 'How can I track my grievance?', a: 'Each saved request gets a reference number and appears in your list on this page. Status updates from a department will be available once the grievance system is connected.' },
  { q: 'Does the map show Delhi water pipes?', a: 'The map shows Delhi’s ward boundaries with a simulated pipe network used for leak simulation and localisation. It is not Delhi Jal Board’s own pipe register.' },
  { q: 'What are the risk and leak scores?', a: 'They come from the Simulation lab, which uses an open benchmark dataset and the simulated network.' },
  { q: 'Who can see staff dashboards?', a: 'Employees see their own work orders, supervisors see the whole team and can assign work, and administrators manage accounts and data intake. Staff accounts are created by an administrator.' },
]


export function Notice({ children }: { children: string }) {
  return <div className="demo-notice"><ShieldCheck size={16}/><span>{children}</span></div>
}

export function PublicServicesView({ grievances, onSubmit, readOnly = false }: { grievances: Grievance[]; onSubmit: (item: Grievance) => void; readOnly?: boolean }) {
  const [faqQuery, setFaqQuery] = useState('')
  const [category, setCategory] = useState('Supply interruption')
  const [area, setArea] = useState('')
  const [description, setDescription] = useState('')
  const [sent, setSent] = useState<Grievance | null>(null)
  const matchingFaqs = useMemo(() => faqs.filter(item => `${item.q} ${item.a}`.toLowerCase().includes(faqQuery.toLowerCase())), [faqQuery])

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!area.trim() || !description.trim()) return
    const grievance = { id: `GR-${String(Date.now()).slice(-6)}`, category, area: area.trim(), description: description.trim(), status: 'Saved on this device' }
    onSubmit(grievance)
    setSent(grievance)
    setArea('')
    setDescription('')
  }

  return <div className="portal-page">
    <PageHeading eyebrow="PUBLIC SERVICES" title={readOnly ? "Help & FAQs" : "Help & grievances"} intro={readOnly ? "Find information about the portal, its data and its limits." : "Find service information or raise a water service request."} badge="PUBLIC VIEW"/>
    <Notice>{readOnly ? 'This public site does not accept service requests. For supply problems or leaks, use the official Delhi Jal Board channels at delhijalboard.delhi.gov.in.' : 'Online submission to Delhi Jal Board is not connected yet. Requests are saved on this device only and are not delivered to any department.'}</Notice>
    <div className="public-service-grid" style={readOnly ? { gridTemplateColumns: '1fr' } : undefined}>
      {!readOnly && <section className="portal-card grievance-card"><div className="portal-card-heading"><div><span className="eyebrow">SERVICE REQUEST</span><h2>{tr('Submit a grievance')}</h2><p>Describe the problem and where it is.</p></div><span className="portal-icon"><Activity size={18}/></span></div>
        <form className="grievance-form" onSubmit={submit}>
          <label>Issue category<select value={category} onChange={e => setCategory(e.target.value)}><option>Supply interruption</option><option>Low pressure</option><option>Water quality concern</option><option>Leak or overflow</option><option>Other service issue</option></select></label>
          <label>Area or locality<input value={area} onChange={e => setArea(e.target.value)} placeholder="Locality or colony name" required/></label>
          <label>What happened?<textarea value={description} onChange={e => setDescription(e.target.value)} placeholder="Describe the problem" rows={4} required/></label>
          <button className="button primary" type="submit">Submit request</button>
        </form>
        {sent && <div className="grievance-receipt"><Check size={16}/><div><b>Request saved: {sent.id}</b><span>{sent.status}. It has not been sent to a government system.</span></div></div>}
        {grievances.length > 0 && <div className="grievance-history"><b>Your saved requests</b>{grievances.map(item => <div key={item.id}><span>{item.id}</span><small>{item.category} · {item.area}</small><em>{item.status}</em></div>)}</div>}
      </section>}
      <section className="portal-card faq-card"><div className="portal-card-heading"><div><span className="eyebrow">QUICK ANSWERS</span><h2>{tr('Frequently asked questions')}</h2><p>Search guidance about the platform and its services.</p></div><span className="portal-icon"><Search size={18}/></span></div>
        <div className="faq-search"><Search size={15}/><input value={faqQuery} onChange={e => setFaqQuery(e.target.value)} placeholder="Search questions or topics" aria-label="Search FAQs"/>{faqQuery && <button onClick={() => setFaqQuery('')} aria-label="Clear search"><X size={14}/></button>}</div>
        <div className="faq-list">{matchingFaqs.length ? matchingFaqs.map(item => <details key={item.q}><summary>{item.q}</summary><p>{item.a}</p></details>) : <div className="faq-no-results">No matching answers. Try a different search.</div>}</div>
      </section>
    </div>
  </div>
}

export function EmployeeDashboard({ role, employeeId, staff, tasks, onTaskUpdate, onAssign }: { role: Exclude<PortalRole, 'public'>; employeeId: string; staff: StaffMember[]; tasks: PortalTask[]; onTaskUpdate: (id: string, patch: Partial<PortalTask>) => void; onAssign: (task: Omit<PortalTask, 'id'>) => void }) {
  const [title, setTitle] = useState('')
  const [zone, setZone] = useState('')
  const [assignee, setAssignee] = useState('')
  const canManage = role === 'supervisor' || role === 'admin'
  const visibleTasks = role === 'field' ? tasks.filter(task => task.employeeId === employeeId) : tasks
  const completed = visibleTasks.filter(task => task.status === 'Completed').length

  function assignTask(event: FormEvent) {
    event.preventDefault()
    if (!title.trim()) return
    const employee = staff.find(item => item.id === assignee) || staff[0]
    if (!employee) return
    onAssign({ title: title.trim(), zone, assignedTo: employee.name, employeeId: employee.id, due: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10), status: 'Assigned', progress: 0, report: '', remarks: '', priority: 'Routine' })
    setTitle(''); setZone('')
  }

  return <div className="portal-page">
    <PageHeading eyebrow={role === 'admin' ? 'ADMINISTRATION' : role === 'supervisor' ? 'TEAM OPERATIONS' : 'STAFF WORKSPACE'} title={role === 'admin' ? 'Administrator dashboard' : role === 'supervisor' ? 'Supervisor dashboard' : 'Employee dashboard'} intro={role === 'field' ? `Your assigned work · ${employeeId}` : 'Review work orders, progress updates and team activity.'} badge={role.toUpperCase()}/>
    {role === 'supervisor' && <SupervisorPipelineLookup/>}
    <div className="ops-stat-grid"><div><small>{role === 'field' ? 'MY TASKS' : 'WORK ORDERS'}</small><b>{visibleTasks.length}</b><span>{role === 'field' ? 'assigned to you' : 'across the team'}</span></div><div><small>COMPLETED</small><b>{completed}</b><span>marked complete</span></div><div><small>FIELD STAFF</small><b>{role === 'field' ? '1' : staff.length}</b><span>{role === 'field' ? 'your profile' : 'accounts that can receive work'}</span></div><div><small>PIPE SEGMENTS</small><b>{simulatedSegments().length}</b><span>monitored in the portal</span></div></div>
    {canManage && <section className="portal-card assignment-card"><div className="portal-card-heading"><div><span className="eyebrow">TASK CONTROL</span><h2>{tr('Assign a work order')}</h2><p>New work appears on the selected employee's dashboard.</p></div></div><form className="assignment-form" onSubmit={assignTask}><label>Task description<input value={title} onChange={e => setTitle(e.target.value)} placeholder="Example: inspect valve chamber" required/></label><label>Zone or locality<input value={zone} onChange={e => setZone(e.target.value)} placeholder="Example: Rohini Sector 7" required/></label><label>Assign to<select value={assignee || staff[0]?.id || ''} onChange={e => setAssignee(e.target.value)} disabled={staff.length === 0}>{staff.length === 0 ? <option value="">No field staff yet</option> : staff.map(person => <option key={person.id} value={person.id}>{person.name} · {person.id}</option>)}</select></label><button className="button primary" type="submit" disabled={staff.length === 0}>{tr('Assign work order')}</button></form></section>}
    <section className="task-section"><div className="task-section-heading"><div><span className="eyebrow">WORK ORDERS</span><h2>{role === 'field' ? 'My assigned tasks' : 'Team task register'}</h2></div><span className="pill slate">{visibleTasks.length} {visibleTasks.length === 1 ? 'RECORD' : 'RECORDS'}</span></div>
      <div className="task-list">{visibleTasks.length === 0 && <div className="empty-register"><span className="empty-register-mark"><Check size={19}/></span><div><b>{role === 'field' ? 'No work orders assigned to you' : 'No work orders yet'}</b><span>{role === 'field' ? 'New assignments from your supervisor will appear here.' : 'Assign a work order to a field employee to start the register.'}</span></div></div>}{visibleTasks.map(task => <TaskCard key={task.id} task={task} canEdit={role === 'field' ? task.employeeId === employeeId : canManage} onUpdate={patch => onTaskUpdate(task.id, patch)}/>)}</div>
    </section>
    {role === 'admin' && <AdminPipelineSummary/>}
    {role === 'admin' && SERVER_AUTH && <SegmentImport/>}
    <p className="storage-note"><ShieldCheck size={14}/> Work orders are saved in this browser.</p>
  </div>
}

function SupervisorPipelineLookup() {
  const [query, setQuery] = useState('')
  const rows = useMemo(() => simulatedSegments(), [])
  const q = query.trim().toLowerCase()
  const hits = q ? rows.filter(r => `${r.id} ${r.name} ${r.material}`.toLowerCase().includes(q)) : [...rows].sort((a, b) => b.risk.score - a.risk.score).slice(0, 5)
  return <section className="portal-card supervisor-pipeline-lookup">
    <div className="portal-card-heading"><div><span className="eyebrow">PIPELINE MONITORING</span><h2>{tr('Find a pipe segment')}</h2><p>Search by segment ID, locality or material. With no search, the five highest-risk segments are shown.</p></div><span className="pill amber">{rows.length} SEGMENTS</span></div>
    <label className="pipeline-search"><Search size={16}/><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search segment ID, locality or material" aria-label="Search pipe segments"/><span>LOOKUP</span>{query && <button type="button" onClick={() => setQuery('')} aria-label="Clear pipeline search"><X size={14}/></button>}</label>
    {hits.length === 0 ? <div className="pipeline-search-empty"><AlertTriangle size={17}/><div><b>No segment matches “{query}”</b><span>Try a segment ID such as SEG-003 or a locality name.</span></div></div> :
      <div className="pipeline-detail-preview">{hits.map(r => <div key={r.id}><b>{r.id} · {r.risk.level} ({r.risk.score})</b><small>{r.name} · {r.material} · {r.ageYears} y · ΔQc {r.dqC.toFixed(1)} L/min · ΔP {r.dp.toFixed(2)} bar · {r.reports} report{r.reports === 1 ? '' : 's'} · {r.source === 'sensor' ? 'Sensor' : 'Simulated'}</small></div>)}</div>}
  </section>
}

function TaskCard({ task, canEdit, onUpdate }: { task: PortalTask; canEdit: boolean; onUpdate: (patch: Partial<PortalTask>) => void }) {
  return <article className="task-card"><div className="task-card-top"><div><span className={`task-priority ${task.priority === 'High' ? 'priority-high' : ''}`}>{task.priority} priority</span><h3>{task.title}</h3><p>{task.id} · {task.zone} · Due {task.due}</p></div><span className={`task-status ${task.status.toLowerCase().replace(' ', '-')}`}>{task.status}</span></div>
    <div className="task-assignee"><span>ASSIGNED TO</span><b>{task.assignedTo}</b><code>{task.employeeId}</code></div>
    <div className="task-progress"><div><span>Progress</span><b>{task.progress}%</b></div><div className="progress-track"><i style={{ width: `${task.progress}%` }}/></div>{canEdit && <input aria-label={`Progress for ${task.id}`} type="range" min="0" max="100" step="10" value={task.progress} onChange={e => { const progress = Number(e.target.value); onUpdate({ progress, status: progress === 100 ? 'Completed' : progress > 0 ? 'In progress' : 'Assigned' }) }}/>}</div>
    <div className="task-notes"><label>Work report<textarea value={task.report} onChange={e => onUpdate({ report: e.target.value })} placeholder={canEdit ? 'Add a work report' : 'No report submitted'} readOnly={!canEdit} rows={2}/></label><label>Remarks<textarea value={task.remarks} onChange={e => onUpdate({ remarks: e.target.value })} placeholder={canEdit ? 'Add remarks or blockers' : 'No remarks'} readOnly={!canEdit} rows={2}/></label></div>
    {canEdit && <div className="task-edit-note"><Check size={13}/> Changes are saved automatically.</div>}
  </article>
}

function SegmentImport() {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  async function onFile(file: File | undefined) {
    if (!file) return
    const lower = file.name.toLowerCase()
    const format = lower.endsWith('.csv') ? 'csv' : lower.endsWith('.inp') ? 'inp' : 'geojson'
    if (file.size > 2_000_000) return setMsg({ ok: false, text: 'The file is larger than 2 MB.' })
    setBusy(true); setMsg(null)
    const res = await apiImportSegments(format, await file.text())
    setBusy(false)
    if (!res.ok) return setMsg({ ok: false, text: res.message })
    const d = res.data
    setMsg({ ok: d.error_count === 0, text: `${d.created} segment${d.created === 1 ? '' : 's'} added, ${d.updated} updated${d.error_count ? `, ${d.error_count} row${d.error_count === 1 ? '' : 's'} skipped (${d.errors.slice(0, 3).map(e => `row ${e.row}: ${e.reason}`).join('; ')})` : ''}.` })
  }
  return <section className="portal-card"><div className="portal-card-heading"><div><span className="eyebrow">PIPELINE REGISTER</span><h2>{tr('Import pipe segments')}</h2><p>Upload a CSV with the columns id, name, age_years, material, reports, a GeoJSON file whose feature properties carry the same fields, or an EPANET .inp network (its pipes are read; age is not in that format, so it starts at 0). Existing segments with the same ID are updated.</p></div></div>
    <label className="gov-btn" style={{ display: 'inline-block', cursor: 'pointer' }}>{busy ? 'Importing…' : 'Choose a CSV, GeoJSON or EPANET file'}<input type="file" accept=".csv,.geojson,.json,.inp,application/json,text/csv,text/plain" hidden disabled={busy} onChange={e => { void onFile(e.target.files?.[0]); e.target.value = '' }}/></label>
    {msg && <p className={msg.ok ? 'login-notice' : 'login-error'} role="status">{msg.text}</p>}
  </section>
}

function AdminPipelineSummary() {
  const rows = simulatedSegments()
  const hi = rows.filter(r => r.risk.level === 'High' || r.risk.level === 'Critical')
  return <section className="portal-card pipeline-admin-card"><div className="portal-card-heading"><div><span className="eyebrow">PIPELINE REGISTER</span><h2>{tr('Infrastructure records')}</h2><p>Pipe segments with age, material and current risk level.</p></div><span className="pill amber">{rows.length} SEGMENTS</span></div><div className="table-scroll"><table className="seg-table"><thead><tr><th>Segment</th><th>Material</th><th>Age</th><th>Risk</th><th>Source</th></tr></thead><tbody>{(hi.length ? hi : rows.slice(0, 5)).map(r => <tr key={r.id}><td><b>{r.id}</b><small>{r.name}</small></td><td>{r.material}</td><td>{r.ageYears} y</td><td>{r.risk.level} ({r.risk.score})</td><td>{r.source === 'sensor' ? 'Sensor' : 'Simulated'}</td></tr>)}</tbody></table></div></section>
}

export function TourPanel() {
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState(0)
  const tour = [
    { title: 'Overview', tag: '01 · START HERE', text: 'The home page explains the platform and shows what data is and is not connected. Verified Delhi Jal Board pipeline data has not been loaded yet.' },
    { title: 'Map & assets', tag: '02 · GEOGRAPHY', text: 'Delhi ward boundaries with a simulated pipe network. Run a 24-hour simulation, create leaks and watch the detection system respond.' },
    { title: 'Help & grievances', tag: '03 · PUBLIC SERVICE', text: 'Search the FAQs and raise a service request. Requests are saved on this device only until the grievance system is connected.' },
    { title: 'Data sources', tag: '04 · EVIDENCE', text: 'The catalog records source links, access notes and licence status. A source listing is not proof that data is complete, current or approved for operational use.' },
    { title: 'Import review', tag: '05 · DATA INTAKE', text: 'Administrators check GeoJSON structure and record provenance for review. Only review metadata is stored; geometry is not approved or added to the map.' },
    { title: 'Staff dashboards', tag: '06 · SIGNED-IN STAFF', text: 'Employees see their own work orders, supervisors manage the team and assign work, and administrators manage accounts and data intake. Staff accounts are created by an administrator.' },
    { title: 'Research bench', tag: '07 · BENCHMARK', text: 'Public research references, kept separate from Delhi operational assets.' },
    { title: 'Simulation lab', tag: '08 · MODEL + SENSOR SANDBOX', text: 'A leak model trained on an anonymized public dataset, plus a sandbox for adjusting fictional pressure, flow and turbidity readings. Neither predicts Delhi conditions.' },
    { title: 'Accounts and security', tag: '09 · IMPORTANT', text: 'Accounts are currently stored in this browser. Production use needs server-side authentication and permissions, audit logs and privacy controls.' },
  ]
  const active = tour[step]
  return <>
    <button className="tour-open-button" onClick={() => { setOpen(true); setStep(0) }}><span className="tour-open-mark">?</span><span>Take a tour</span></button>
    <AnimatePresence>{open && <motion.div className="tour-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={e => { if (e.target === e.currentTarget) setOpen(false) }}>
      <motion.section className="tour-panel" role="dialog" aria-modal="true" aria-labelledby="tour-title" initial={{ opacity: 0, y: 20, scale: .98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10, scale: .98 }}>
        <div className="tour-panel-top"><div><span className="eyebrow">JALSETU WALKTHROUGH · {String(step + 1).padStart(2, '0')} / {String(tour.length).padStart(2, '0')}</span><div className="tour-progress">{tour.map((_, i) => <i key={i} className={i <= step ? 'done' : ''}/>)}</div></div><button className="tour-close" onClick={() => setOpen(false)} aria-label="Close tour"><X size={18}/></button></div>
        <AnimatePresence mode="wait"><motion.div key={step} className="tour-step" initial={{ opacity: 0, x: 14 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -10 }} transition={{ duration: .2 }}><span className="tour-step-tag">{active.tag}</span><h2 id="tour-title">{active.title}</h2><p>{active.text}</p></motion.div></AnimatePresence>
        <div className="tour-panel-bottom"><button className="button secondary" onClick={() => setStep(value => Math.max(0, value - 1))} disabled={step === 0}>Back</button><span>{step + 1} of {tour.length}</span>{step < tour.length - 1 ? <button className="button primary" onClick={() => setStep(value => Math.min(tour.length - 1, value + 1))}>Next</button> : <button className="button primary" onClick={() => setOpen(false)}>Finish <Check size={14}/></button>}</div>
      </motion.section>
    </motion.div>}</AnimatePresence>
  </>
}

export function PageHeading({ eyebrow, title, intro, badge }: { eyebrow: string; title: string; intro: string; badge: string }) {
  return <div className="page-title-row"><div><div className="eyebrow"><span className="eyebrow-dot"/> {eyebrow}</div><h1 className="compact-title">{title}</h1><p className="intro">{intro}</p></div><span className="pill purple-pill large-pill"><Activity size={13}/> {badge}</span></div>
}

export const CONTACT = import.meta.env.VITE_CONTACT_EMAIL ?? 'poddarpriyanshu308@gmail.com'

export function AboutView() {
  const blocks: { h: string; items: string[] }[] = [
    { h: 'About JalSetu', items: [
      'JalSetu is an independent project for monitoring and simulating Delhi’s water network: a map, a hydraulic leak simulation and a benchmark leak-detection model.',
      'The network on the map is simulated on Delhi’s ward boundaries.' ] },
    { h: 'Privacy', items: [
      'Browsing the portal needs no account. If you create one, we store your name, the user ID you choose, a hashed password and, only if you give it, an email address used for password recovery.',
      'Sign-in uses a secure session cookie. Your browser also stores your theme, text size and language choices. There are no advertising or analytics cookies.',
      'The page loads the Noto Sans font from Google Fonts, so your browser contacts Google to fetch it.' ] },
    { h: 'Terms of use', items: [
      'Use the portal for information and research only. Do not use it for operational, safety or emergency decisions.',
      'Simulation results come from the simulated network and an open benchmark dataset.',
      'The site is provided as is, without warranty of accuracy or availability.' ] },
    { h: 'Data and credits', items: [
      'Ward boundaries: DataMeet open Delhi ward data.',
      'Leak benchmark: public anonymized dataset, Zenodo record 15096167, licence CC BY 4.0.',
      'Source catalog entries link to their owners and show each licence as stated by the source.' ] },
    { h: 'Accessibility', items: [
      'The portal supports light and dark themes, adjustable text size (A-, A, A+), keyboard navigation and a skip-to-content link. Tell us about any barrier you find.' ] },
    { h: 'Contact', items: [`Questions, corrections or data offers: ${CONTACT}`] },
  ]
  return <div className="portal-page">
    <PageHeading eyebrow="ABOUT" title="About, privacy and terms" intro="What this site is, what it collects and how to use it responsibly." badge="PUBLIC VIEW"/>
    <div className="public-service-grid">{blocks.map(b => <section key={b.h} className="portal-card"><div className="portal-card-heading"><div><h2>{b.h}</h2></div></div><ul className="about-list">{b.items.map(t => <li key={t}>{t}</li>)}</ul></section>)}</div>
  </div>
}
