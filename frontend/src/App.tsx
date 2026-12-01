import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Activity, AlertTriangle, ArrowDownToLine, ArrowUpRight, Bell, BookOpen, Check, ChevronRight, Database, Droplets, FileUp, Gauge, Home, KeyRound, LogOut, Map as MapIcon, Megaphone, Moon, Pause, Play, Search, ShieldCheck, Sun, Users, X } from 'lucide-react'
import { simulatedSegments } from './sim/segments'
import { Lang, setLang, tr, useLang } from './i18n'
import { LoginView, AccessAdmin, ChangePassword, NewStaff } from './LoginView'
import { Account, AuditEntry, IDLE_LIMIT_MS, LOCK_MS, MAX_ATTEMPTS, PortalTab, Session, checkLogin, hashPassword, isUserId, loadAccounts, loadSession, normalizeId, passwordProblem, portalName, portalOf, roleLabel, saveRegistered, saveSession } from './auth'
import { ApiAudit, ApiUser, SERVER_AUTH, apiAudit, apiChangePassword, apiCreateUser, apiCreateOrder, apiDisable, apiLogin, apiLogout, apiMe, apiOrders, apiRegister, apiStaff, apiUpdateOrder, apiUsers, setUnauthorizedHandler } from './api'
import { SegmentsView, TestLoopView } from './SegmentViews'
import { AboutView, CONTACT, EmployeeDashboard, PortalRole, PortalTask, Grievance, PublicServicesView, TourPanel } from './PortalViews'
import { SimMapView } from './SimMap'
import simulationData from './data/simulation_model.json'

type Source = { id: string; organization: string; title: string; url: string; domain: string; availability: string; usage: string; license: string }
type ImportReview = { id: string; data_domain: string; organization: string; source_reference: string; acquired_at: string; published_at: string | null; license: string; restrictions: string; crs: string; dataset_version: string; source_quality: string; temporal_validity: string; positional_accuracy: string; validation_evidence: string; feature_count: number; dataset_sha256: string; review_status: 'PENDING_REVIEW'; created_at: string }
type Section = 'login' | 'overview' | 'map' | 'segments' | 'testloop' | 'sources' | 'imports' | 'research' | 'simulation' | 'help' | 'about' | 'employee' | 'admin'
const PUBLIC_ONLY = import.meta.env.VITE_PUBLIC_ONLY === 'true'
const STAFF_PAGES: Section[] = ['login', 'employee', 'admin', 'imports']
const api = import.meta.env.VITE_API_BASE_URL ?? (import.meta.env.PROD ? '' : 'http://localhost:8000')

const fallbackSources: Source[] = [
  { id: 'djb', organization: 'Delhi Jal Board', title: 'DJB public portal and GIS references', url: 'https://delhijalboard.delhi.gov.in/', domain: 'Operational assets', availability: 'No public pipeline download identified in this review', usage: 'Authoritative acquisition required', license: 'UNKNOWN' },
  { id: 'ogd', organization: 'Government of India', title: 'Open Government Data Platform India', url: 'https://data.gov.in/', domain: 'Public datasets', availability: 'Portal; no pipeline layer verified', usage: 'Dataset-specific review required', license: 'UNKNOWN' },
  { id: 'osm', organization: 'OpenStreetMap contributors', title: 'OpenStreetMap', url: 'https://www.openstreetmap.org/', domain: 'Context map', availability: 'Public map and community data', usage: 'Context only; never infer buried pipes', license: 'ODbL 1.0' },
  { id: 'geofabrik', organization: 'Geofabrik GmbH / OpenStreetMap contributors', title: 'Geofabrik India extracts', url: 'https://download.geofabrik.de/asia/india.html', domain: 'Context data', availability: 'India PBF and Delhi zone extracts listed', usage: 'OSM context only; no DJB authority', license: 'ODbL 1.0' },
  { id: 'copernicus', organization: 'Copernicus Data Space Ecosystem', title: 'Sentinel earth observation', url: 'https://dataspace.copernicus.eu/', domain: 'Research imagery', availability: 'Search and download services', usage: 'Surface context; not underground asset evidence', license: 'Sentinel data legal notice' },
  { id: 'dst', organization: 'Department of Science & Technology, India', title: 'DST geospatial policy and resources', url: 'https://dst.gov.in/geospatial', domain: 'Policy & standards', availability: 'Public policy and guidance documents', usage: 'Governance reference; not a Delhi pipe dataset', license: 'Document-specific' },
  { id: 'epanet', organization: 'US Environmental Protection Agency', title: 'EPANET', url: 'https://www.epa.gov/water-research/epanet', domain: 'Hydraulic modeling', availability: 'Public-domain application, toolkit and manuals', usage: 'Simulation software; requires a valid network model', license: 'Public domain' },
  { id: 'leakdb', organization: 'KIOS Research and Innovation Center of Excellence', title: 'LeakDB', url: 'https://zenodo.org/records/13985057', domain: 'Research benchmark', availability: 'Public record; 13.9 GB listed', usage: 'Research only; check license before use', license: 'UNKNOWN' },
  { id: 'battledim', organization: 'KIOS Research and Innovation Center of Excellence', title: 'BattLeDIM 2020', url: 'https://zenodo.org/records/4017659', domain: 'Research benchmark', availability: 'Public record; approximately 550 MB listed', usage: 'Research only; check license before redistribution', license: 'UNKNOWN' },
  { id: 'multisource', organization: 'Constantine the Philosopher University in Nitra', title: 'Hourly anomaly scores and leak labels', url: 'https://zenodo.org/records/15096167', domain: 'Research benchmark', availability: '8,737 hourly records; CC BY 4.0; anonymized WDN', usage: 'Research benchmark only; leak-proximity labels and derived anomaly scores', license: 'CC BY 4.0' },
  { id: 'wntr', organization: 'US Environmental Protection Agency', title: 'Water Network Tool for Resilience (WNTR)', url: 'https://github.com/USEPA/WNTR', domain: 'Hydraulic modeling', availability: 'Public Python package and repository', usage: 'Research/simulation library; not a data source', license: 'Revised BSD' },
  { id: 'literature', organization: 'Scientific publishers and patent offices', title: 'Publications and patent records', url: 'https://patents.google.com/', domain: 'Research literature', availability: 'Public search portals; record access varies', usage: 'Discovery only; not legal or novelty opinion', license: 'Record-specific' },
]

const navItems: { id: Section; label: string; icon: typeof Activity; group: string }[] = [
  { id: 'overview', label: 'Home', icon: Home, group: 'WORKSPACE' },
  { id: 'map', label: 'Map & assets', icon: MapIcon, group: 'WORKSPACE' },
  { id: 'segments', label: 'Pipe segments', icon: Gauge, group: 'WORKSPACE' },
  { id: 'testloop', label: 'Test loop', icon: Activity, group: 'WORKSPACE' },
  { id: 'sources', label: 'Data sources', icon: Database, group: 'DATA' },
  { id: 'imports', label: 'Import data', icon: FileUp, group: 'DATA' },
  { id: 'research', label: 'Research bench', icon: BookOpen, group: 'RESEARCH' },
  { id: 'simulation', label: 'Simulation lab', icon: Activity, group: 'RESEARCH' },
]

function loadJson<T>(key: string, fallback: T): T { try { const raw = localStorage.getItem(key); return raw ? (JSON.parse(raw) as T) : fallback } catch { return fallback } }
function saveJson(key: string, value: unknown) { try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* storage unavailable */ } }

function App() {
  const lang: Lang = useLang()
  const [section, setSectionRaw] = useState<Section>('overview')
  const [accounts, setAccounts] = useState<Account[]>(() => SERVER_AUTH ? [] : loadAccounts())
  const [session, setSession] = useState<Session | null>(() => SERVER_AUTH ? null : loadSession())
  const [audit, setAudit] = useState<AuditEntry[]>([])
  const [lockedUntil, setLockedUntil] = useState(0)
  const [fails, setFails] = useState(0)
  const [loginNotice, setLoginNotice] = useState('')
  const role: PortalRole = session && session.role !== 'citizen' ? session.role : 'public'
  const employeeId = session?.role === 'field' ? session.id : ''
  const [staffList, setStaffList] = useState<{ id: string; name: string }[]>([])
  const staff = SERVER_AUTH ? staffList : accounts.filter(item => item.role === 'field' && !item.disabled).map(item => ({ id: item.id, name: item.name }))
  const [tasks, setTasks] = useState<PortalTask[]>(() => SERVER_AUTH ? [] : loadJson('jalsetu-tasks', []))
  const [grievances, setGrievances] = useState<Grievance[]>(() => loadJson('jalsetu-grievances', []))
  const [sources, setSources] = useState<Source[]>(fallbackSources)
  useEffect(() => { if (!SERVER_AUTH) saveJson('jalsetu-tasks', tasks) }, [tasks])
  useEffect(() => saveJson('jalsetu-grievances', grievances), [grievances])
  const [apiState, setApiState] = useState<'loading' | 'connected' | 'offline'>('loading')
  const [query, setQuery] = useState('')
  const [notice, setNotice] = useState('')
  const [reviewRefresh, setReviewRefresh] = useState(0)
  const reduceMotion = useReducedMotion()
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try { const saved = localStorage.getItem('jalsetu-theme'); if (saved === 'light' || saved === 'dark') return saved } catch { /* storage unavailable */ }
    const host = document.documentElement.dataset.theme
    if (host === 'light' || host === 'dark') return host
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  })
  const [textScale, setTextScale] = useState(1)
  const [tickerPaused, setTickerPaused] = useState(false)
  useEffect(() => { document.documentElement.dataset.theme = theme; try { localStorage.setItem('jalsetu-theme', theme) } catch { /* storage unavailable */ } }, [theme])
  const skipToMain = (event: { preventDefault: () => void }) => { event.preventDefault(); document.getElementById('main-content')?.focus() }

  const needs = (target: Section): PortalRole[] | null => target === 'employee' ? ['field', 'supervisor', 'admin'] : target === 'admin' || target === 'imports' ? ['admin'] : null
  const setSection = (next: Section) => {
    if (PUBLIC_ONLY && STAFF_PAGES.includes(next)) { setSectionRaw('overview'); return }
    const required = needs(next)
    if (required && !required.includes(role)) { setLoginNotice(`Sign in with an authorised account to open ${pageLabel[next]}.`); setSectionRaw('login'); return }
    if (next !== 'login') setLoginNotice('')
    setSectionRaw(next)
  }
  const requiredNow = needs(section)
  const view: Section = PUBLIC_ONLY && STAFF_PAGES.includes(section) ? 'overview' : requiredNow && !requiredNow.includes(role) ? 'login' : section
  const stamp = () => new Date().toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
  const log = (id: string, event: AuditEntry['event'], detail?: string) => setAudit(list => [{ at: stamp(), id, event, detail }, ...list].slice(0, 50))
  const sessionFrom = (u: ApiUser): Session => ({ id: u.id, name: u.name, title: u.title, role: u.role, signedInAt: Date.now() })
  const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
  const toAccount = (u: ApiUser): Account => ({ id: u.id, name: u.name, title: u.title, role: u.role, hash: '', disabled: u.disabled, lastSignIn: u.lastSignIn ? when(u.lastSignIn) : undefined, provider: 'password' })
  const toEntry = (e: ApiAudit): AuditEntry => ({ at: when(e.at), id: e.id, event: e.event as AuditEntry['event'], detail: e.detail || undefined })
  async function refreshAdmin() {
    const [users, entries] = await Promise.all([apiUsers(), apiAudit()])
    if (users.ok) setAccounts(users.data.map(toAccount))
    if (entries.ok) setAudit(entries.data.map(toEntry))
  }
  const enter = (user: ApiUser, welcome: string) => {
    setSession(sessionFrom(user)); setLoginNotice('')
    setSectionRaw(user.role === 'admin' ? 'admin' : user.role === 'citizen' ? 'overview' : 'employee')
    setNotice(user.mustChange ? 'Signed in. Your password was set by an administrator: please change it now.' : welcome)
  }
  async function login(id: string, password: string, portal: PortalTab): Promise<{ ok: true } | { ok: false; message: string }> {
    if (SERVER_AUTH) {
      if (!id.trim() || !password) return { ok: false, message: 'Enter your user ID and password.' }
      const res = await apiLogin(id, password, portal)
      if (!res.ok) return { ok: false, message: res.message }
      enter(res.data, `Signed in as ${res.data.name}.`)
      return { ok: true }
    }
    if (Date.now() < lockedUntil) return { ok: false, message: 'Too many failed attempts.' }
    let result
    try { result = await checkLogin(accounts, id, password) } catch (error) { return { ok: false, message: (error as Error).message } }
    const typed = normalizeId(id) || 'unknown'
    if (!result.ok) {
      if (result.reason === 'empty') return { ok: false, message: 'Enter your user ID and password.' }
      if (result.reason === 'disabled') { log(typed, 'Failed attempt', 'Account disabled'); return { ok: false, message: 'This account is disabled. Contact your administrator.' } }
      const count = fails + 1
      log(typed, 'Failed attempt', `Attempt ${count} of ${MAX_ATTEMPTS}`)
      if (count >= MAX_ATTEMPTS) { setFails(0); setLockedUntil(Date.now() + LOCK_MS); log(typed, 'Locked', `${LOCK_MS / 1000} seconds`); return { ok: false, message: 'Too many failed attempts.' } }
      setFails(count)
      return { ok: false, message: `User ID or password is incorrect. ${MAX_ATTEMPTS - count} attempts left.` }
    }
    const account = result.account
    if (portalOf(account.role) !== portal) return { ok: false, message: `This account cannot sign in here. Use the “${portalName[portalOf(account.role)]}” tab.` }
    const next: Session = { id: account.id, name: account.name, title: account.title, role: account.role, signedInAt: Date.now() }
    setSession(next); saveSession(next); setFails(0); setLoginNotice('')
    setAccounts(list => list.map(item => item.id === account.id ? { ...item, lastSignIn: stamp() } : item))
    log(account.id, 'Signed in', roleLabel[account.role])
    setSectionRaw(account.role === 'admin' ? 'admin' : account.role === 'citizen' ? 'overview' : 'employee')
    setNotice(`Signed in as ${account.name}.`)
    return { ok: true }
  }
  const startSession = (account: Account, detail: string) => {
    const next: Session = { id: account.id, name: account.name, title: account.title, role: account.role, signedInAt: Date.now() }
    setSession(next); saveSession(next); setLoginNotice('')
    setAccounts(list => list.map(item => item.id === account.id ? { ...item, lastSignIn: stamp() } : item))
    log(account.id, 'Signed in', detail); setSectionRaw('overview'); setNotice(`Welcome, ${account.name}.`)
  }
  async function register(name: string, userId: string, password: string, email?: string): Promise<{ ok: true } | { ok: false; message: string }> {
    const id = normalizeId(userId)
    if (!isUserId(id)) return { ok: false, message: 'Choose a user ID of 4 to 30 letters, digits, dots, dashes or underscores.' }
    const problem = passwordProblem(password, id); if (problem) return { ok: false, message: problem }
    if (SERVER_AUTH) {
      const res = await apiRegister(name, id, password, email)
      if (!res.ok) return { ok: false, message: res.message }
      enter(res.data, `Welcome, ${res.data.name}.`)
      return { ok: true }
    }
    if (accounts.some(item => item.id === id)) return { ok: false, message: 'That user ID is already taken. Choose another or sign in.' }
    let hash: string
    try { hash = await hashPassword(id, password) } catch (error) { return { ok: false, message: (error as Error).message } }
    const account: Account = { id, name: name.trim(), title: 'Citizen account', role: 'citizen', hash, provider: 'password' }
    setAccounts(list => { const next = [...list, account]; saveRegistered(next); return next })
    log(id, 'Account created', 'Citizen sign-up'); startSession(account, 'New citizen account')
    return { ok: true }
  }
  async function createStaff(staff: NewStaff): Promise<{ ok: true } | { ok: false; message: string }> {
    const id = staff.id.trim().toUpperCase()
    if (!/^[A-Z]{3}-\d{4}$/.test(id)) return { ok: false, message: 'Use a user ID like EMP-3001 (three letters, a dash, four digits).' }
    if (staff.name.trim().length < 2 || staff.title.trim().length < 2) return { ok: false, message: 'Enter the full name and job title.' }
    const problem = passwordProblem(staff.password, id); if (problem) return { ok: false, message: problem }
    if (SERVER_AUTH) {
      const res = await apiCreateUser({ name: staff.name, title: staff.title, role: staff.role, id, password: staff.password })
      if (!res.ok) return { ok: false, message: res.message }
      await refreshAdmin()
      return { ok: true }
    }
    if (accounts.some(item => item.id === id)) return { ok: false, message: 'That user ID already exists.' }
    let hash: string
    try { hash = await hashPassword(id, staff.password) } catch (error) { return { ok: false, message: (error as Error).message } }
    const account: Account = { id, name: staff.name.trim(), title: staff.title.trim(), role: staff.role, hash, provider: 'password' }
    setAccounts(list => { const next = [...list, account]; saveRegistered(next); return next })
    log(session?.id ?? 'admin', 'Account created', `${id} · ${roleLabel[staff.role]}`)
    return { ok: true }
  }
  const logout = (reason: 'Signed out' | 'Session expired' = 'Signed out') => {
    if (SERVER_AUTH) { void apiLogout(); setTasks([]); setAccounts([]); setAudit([]); setStaffList([]) } else if (session) log(session.id, reason)
    setSession(null); saveSession(null); setSectionRaw('overview')
    setNotice(reason === 'Signed out' ? 'You have signed out.' : 'Your session ended after 20 minutes without activity. Please sign in again.')
  }
  const logoutRef = useRef(logout); logoutRef.current = logout
  const lastActive = useRef(Date.now())
  useEffect(() => {
    if (!session) return
    const bump = () => { lastActive.current = Date.now() }
    const events = ['pointerdown', 'keydown', 'scroll'] as const
    events.forEach(name => window.addEventListener(name, bump, { passive: true }))
    const timer = setInterval(() => { if (Date.now() - lastActive.current > IDLE_LIMIT_MS) logoutRef.current('Session expired') }, 15000)
    return () => { events.forEach(name => window.removeEventListener(name, bump)); clearInterval(timer) }
  }, [session])
  async function changePassword(current: string, next: string): Promise<{ ok: true } | { ok: false; message: string }> {
    if (!session) return { ok: false, message: 'Sign in first.' }
    if (SERVER_AUTH) {
      const res = await apiChangePassword(current, next)
      if (!res.ok) return { ok: false, message: res.message }
      return { ok: true }
    }
    const account = accounts.find(item => item.id === session.id)
    if (!account) return { ok: false, message: 'Account not found.' }
    try {
      if (account.hash !== await hashPassword(account.id, current)) return { ok: false, message: 'The current password is not correct.' }
      const problem = passwordProblem(next, account.id); if (problem) return { ok: false, message: problem }
      if (next === current) return { ok: false, message: 'Choose a password different from the current one.' }
      const hash = await hashPassword(account.id, next)
      setAccounts(list => { const updated = list.map(item => item.id === account.id ? { ...item, hash } : item); saveRegistered(updated); return updated })
      log(account.id, 'Account changed', 'Password changed')
      return { ok: true }
    } catch (error) { return { ok: false, message: (error as Error).message } }
  }
  const toggleAccount = (id: string) => {
    const target = accounts.find(item => item.id === id); if (!target) return
    if (SERVER_AUTH) { void apiDisable(id, !target.disabled).then(res => { if (!res.ok) setNotice(res.message); void refreshAdmin() }); return }
    log(session?.id ?? 'admin', 'Account changed', `${id} ${target.disabled ? 'enabled' : 'disabled'}`)
    setAccounts(list => { const next = list.map(item => item.id === id ? { ...item, disabled: !item.disabled } : item); saveRegistered(next); return next })
  }
  const visibleNav = navItems.filter(item => role === 'admin' || ['overview', 'map', 'segments', 'testloop', 'sources', 'research', 'simulation'].includes(item.id) || (role === 'supervisor' && item.id === 'research'))
  const patchTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({})
  const pendingPatch = useRef<Record<string, Partial<PortalTask>>>({})
  const loadOrders = () => { if (SERVER_AUTH) void apiOrders().then(res => { if (res.ok) setTasks(res.data.map(o => ({ ...o, ...pendingPatch.current[o.id] }))) }) }
  const updateTask = (id: string, patch: Partial<PortalTask>) => {
    setTasks(current => current.map(task => task.id === id ? { ...task, ...patch } : task))
    if (!SERVER_AUTH) return
    pendingPatch.current[id] = { ...pendingPatch.current[id], ...patch }
    clearTimeout(patchTimers.current[id])
    patchTimers.current[id] = setTimeout(() => {
      const send = pendingPatch.current[id]; delete pendingPatch.current[id]
      const { status, progress, report, remarks } = send
      void apiUpdateOrder(id, { status, progress, report, remarks }).then(res => { if (!res.ok) { setNotice(res.message); loadOrders() } })
    }, 600)
  }
  const assignTask = (task: Omit<PortalTask, 'id'>) => {
    if (!SERVER_AUTH) { setTasks(current => [{ ...task, id: `WO-${String(Date.now()).slice(-6)}` }, ...current]); return }
    void apiCreateOrder({ title: task.title, zone: task.zone, employee_id: task.employeeId, due: task.due, priority: task.priority }).then(res => {
      if (res.ok) setTasks(current => [res.data, ...current]); else setNotice(res.message)
    })
  }
  useEffect(() => {
    if (!SERVER_AUTH || !session || session.role === 'citizen') return
    loadOrders()
    const timer = setInterval(() => { if (Object.keys(pendingPatch.current).length === 0) loadOrders() }, 30000)
    return () => clearInterval(timer)
  }, [session?.id, session?.role])

  const sessionRef = useRef(session); sessionRef.current = session
  useEffect(() => {
    if (!SERVER_AUTH) return
    void apiMe().then(res => { if (res.ok) setSession(sessionFrom(res.data)) })
    setUnauthorizedHandler(() => { if (!sessionRef.current) return; setSession(null); setTasks([]); setAccounts([]); setAudit([]); setStaffList([]); setSectionRaw('overview'); setNotice('Your session ended. Please sign in again.') })
    return () => setUnauthorizedHandler(null)
  }, [])
  useEffect(() => {
    if (!SERVER_AUTH || !session) return
    if (session.role === 'admin') void refreshAdmin()
    if (session.role === 'admin' || session.role === 'supervisor') void apiStaff().then(res => { if (res.ok) setStaffList(res.data) })
  }, [session?.id, session?.role])
  useEffect(() => {
    if (!SERVER_AUTH || !session) return
    const timer = setInterval(() => { if (Date.now() - lastActive.current < IDLE_LIMIT_MS) void apiMe() }, 4 * 60 * 1000)  // keeps the server session alive while the person is active
    return () => clearInterval(timer)
  }, [session?.id])

  useEffect(() => {
    fetch(`${api}/api/sources`).then(r => { if (!r.ok) throw new Error('API unavailable'); return r.json() })
      .then((data: Source[]) => { setSources(data); setApiState('connected') }).catch(() => setApiState('offline'))
  }, [])

  const filtered = useMemo(() => sources.filter(s => `${s.title} ${s.organization} ${s.domain}`.toLowerCase().includes(query.toLowerCase())), [sources, query])

  return <div className="experience-shell" style={{ zoom: textScale }}>
    <a className="skip-link" href="#main-content" onClick={skipToMain}>{tr('Skip to main content')}</a>
    <div className="flag-strip" aria-hidden="true"><i/><i/><i/></div>
    <div className="util-bar"><div className="gov-wrap util-inner">
      <div className="util-tools">
        <a className="util-link" href="#main-content" onClick={skipToMain}>{tr('Skip to main content')}</a>
        <span className="util-sep" aria-hidden="true"/>
        <div className="text-size" role="group" aria-label="Text size">{([['A-', .92, 'Decrease text size'], ['A', 1, 'Normal text size'], ['A+', 1.12, 'Increase text size']] as const).map(([label, scale, hint]) => <button key={label} aria-label={hint} aria-pressed={textScale === scale} className={textScale === scale ? 'on' : ''} onClick={() => setTextScale(scale)}>{label}</button>)}</div>
        <span className="util-sep" aria-hidden="true"/>
        <button className="theme-toggle" onClick={() => setLang(lang === 'hi' ? 'en' : 'hi')} aria-label="Language / भाषा"><span>{lang === 'hi' ? 'English' : 'हिन्दी'}</span></button>
        <button className="theme-toggle" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}>{theme === 'dark' ? <Sun size={14}/> : <Moon size={14}/>}<span>{tr(theme === 'dark' ? 'Light mode' : 'Dark mode')}</span></button>
      </div>
    </div></div>
    <header className="gov-header"><div className="gov-wrap header-inner">
      <button className="brand" onClick={() => setSection('overview')} aria-label="JalSetu home"><span className="emblem"><Droplets size={30}/></span><span className="brand-text"><small>Water Infrastructure Intelligence · Delhi</small><strong>JalSetu</strong><em>Delhi Water Pipeline Monitoring &amp; Simulation</em></span></button>
      <div className="header-side">
        {session ? <div className="user-chip"><span className="avatar" aria-hidden="true">{session.name.split(' ').map(part => part[0]).slice(0, 2).join('')}</span><span className="user-meta"><b>{session.name}</b><small>{session.id} · {roleLabel[session.role]}</small></span><button className="signout" onClick={() => logout()}><LogOut size={15}/> {tr('Sign out')}</button></div> : PUBLIC_ONLY ? null : <button className="signin-btn" onClick={() => setSection('login')}><KeyRound size={15}/> Sign in</button>}
        <div className={`api-status ${apiState}`}><i/>{apiState === 'connected' ? 'API connected' : apiState === 'offline' ? 'Local catalog' : 'Connecting'}</div>
        <TourPanel/>
      </div>
    </div></header>
    <nav className="gov-nav" aria-label="Main navigation"><div className="gov-wrap nav-inner">{visibleNav.map(item => { const Icon = item.icon; return <motion.button key={item.id} data-nav={item.id} className={`nav-item ${section === item.id ? 'active' : ''}`} onClick={() => setSection(item.id)} aria-current={section === item.id ? 'page' : undefined} whileTap={reduceMotion ? undefined : { scale: .97 }}><Icon size={15}/><span>{tr(item.label)}</span>{section === item.id && <motion.i className="nav-indicator" layoutId="nav-indicator" transition={{ type: 'spring', stiffness: 420, damping: 34 }}/>}</motion.button> })}{role !== 'public' && <><button className={`nav-item ${['employee', 'overview'].includes(section) && role !== 'admin' ? 'active' : ''}`} onClick={() => setSection('employee')}><Users size={15}/><span>{tr('My dashboard')}</span></button>{role === 'admin' && <button className={`nav-item ${section === 'admin' ? 'active' : ''}`} onClick={() => setSection('admin')}><ShieldCheck size={15}/><span>{tr('Admin')}</span></button>}</>}<button className={`nav-item ${section === 'help' ? 'active' : ''}`} onClick={() => setSection('help')}><Search size={15}/><span>{tr('Help & FAQs')}</span></button><button className={`nav-item ${section === 'about' ? 'active' : ''}`} onClick={() => setSection('about')}><ShieldCheck size={15}/><span>About & legal</span></button></div></nav>
    <div className="ticker" role="region" aria-label="Latest updates"><div className="gov-wrap ticker-inner">
      <span className="ticker-label"><Megaphone size={14}/> {tr('Latest updates')}</span>
      <div className="ticker-viewport"><div className={`ticker-track ${tickerPaused ? 'paused' : ''}`}>{[0, 1].map(copy => <div key={copy} className="ticker-group" aria-hidden={copy === 1}>{tickerItems(sources.length).map(text => <span key={text}>{text}</span>)}</div>)}</div></div>
      <button className="ticker-toggle" onClick={() => setTickerPaused(value => !value)} aria-label={tickerPaused ? 'Resume scrolling updates' : 'Pause scrolling updates'}>{tickerPaused ? <Play size={13}/> : <Pause size={13}/>}</button>
    </div></div>
    <main id="main-content" tabIndex={-1} className="main-area"><div className="gov-wrap">
      {view !== 'overview' && <nav className="breadcrumb" aria-label="Breadcrumb"><button onClick={() => setSection('overview')}><Home size={13}/> {tr('Home')}</button><ChevronRight size={13}/><span aria-current="page">{tr(pageLabel[view])}</span></nav>}
      <AnimatePresence mode="wait" initial={false}><motion.section key={view} className={`page-content page-${view}`} initial={reduceMotion ? { opacity: 1 } : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -6 }} transition={{ duration: reduceMotion ? .01 : .22, ease: [0.22, 1, 0.36, 1] }}>
        {view === 'overview' && role !== 'public' ? <EmployeeDashboard role={role} employeeId={employeeId} staff={staff} tasks={tasks} onTaskUpdate={updateTask} onAssign={assignTask}/> : null}
        {view === 'overview' && role === 'public' && <Overview sourceCount={sources.length} go={setSection} />}
        {view === 'map' && <MapView onOpenIntake={() => setSection(role === 'admin' ? 'imports' : 'help')}/>}
        {view === 'segments' && <SegmentsView/>}
        {view === 'testloop' && <TestLoopView/>}
        {view === 'sources' && <SourcesView sources={filtered} query={query} onQuery={setQuery}/>}
        {view === 'imports' && <><ImportView onNotice={setNotice} onStaged={() => setReviewRefresh(value => value + 1)}/><ImportReviewQueue refresh={reviewRefresh}/></>}
        {view === 'research' && <ResearchView sources={sources.filter(s => s.domain === 'Research benchmark')}/>}
        {view === 'simulation' && <SimulationView/>}
        {view === 'help' && <PublicServicesView readOnly={PUBLIC_ONLY} grievances={grievances} onSubmit={item => setGrievances(current => [item, ...current])}/>}
        {view === 'employee' && role !== 'public' && <><EmployeeDashboard role={role} employeeId={employeeId} staff={staff} tasks={tasks} onTaskUpdate={updateTask} onAssign={assignTask}/><ChangePassword onChange={changePassword}/></>}
        {view === 'admin' && role === 'admin' && session && <><EmployeeDashboard role="admin" employeeId={employeeId} staff={staff} tasks={tasks} onTaskUpdate={updateTask} onAssign={assignTask}/><AccessAdmin accounts={accounts} audit={audit} session={session} onToggle={toggleAccount} onCreate={createStaff}/><ChangePassword onChange={changePassword}/></>}
        {view === 'about' && <AboutView/>}
        {view === 'login' && (session ? <div className="portal-card already-in"><h2>{tr('You are signed in')}</h2><p>{session.name} · {session.id} · {roleLabel[session.role]}</p><button className="gov-btn primary" onClick={() => setSection(session.role === 'admin' ? 'admin' : session.role === 'citizen' ? 'overview' : 'employee')}>{session.role === 'citizen' ? 'Go to home' : 'Open my dashboard'}</button></div> : <LoginView notice={loginNotice} lockedUntil={lockedUntil} onLogin={login} onRegister={register} onPublic={() => { setLoginNotice(''); setSectionRaw('overview') }}/>)}
      </motion.section></AnimatePresence>
    </div></main>
    <footer className="gov-footer">
      <div className="gov-wrap footer-grid">
        <div><h3>JalSetu</h3><p>An evidence-first platform for monitoring and simulating Delhi’s water network. Every reading is tagged with its source and time, so measured and simulated values are easy to tell apart.</p></div>
        <div><h3>{tr('Explore')}</h3><ul><li><button onClick={() => setSection('overview')}>Home</button></li><li><button onClick={() => setSection('map')}>Map & assets</button></li><li><button onClick={() => setSection('sources')}>Data sources</button></li><li><button onClick={() => setSection('research')}>Research bench</button></li><li><button onClick={() => setSection('simulation')}>Simulation lab</button></li></ul></div>
        <div><h3>{tr('Citizen services')}</h3><ul><li><button onClick={() => setSection('help')}>Help & FAQs</button></li>{!PUBLIC_ONLY && <><li><button onClick={() => setSection('help')}>Raise a service request</button></li><li><button onClick={() => setSection('login')}>Staff sign-in</button></li></>}<li><button onClick={() => setSection('about')}>About, privacy & terms</button></li></ul></div>
        <div><h3>{tr('System status')}</h3><dl className="footer-status"><div><dt>Pipe segments</dt><dd>14 monitored</dd></div><div><dt>Sensor intake</dt><dd>API ready</dd></div><div><dt>Source catalog</dt><dd>{sources.length} references</dd></div></dl><p className="footer-contact">Contact: <a href={`mailto:${CONTACT}`}>{CONTACT}</a></p></div>
      </div>
      <div className="footer-base"><div className="gov-wrap footer-base-inner"><span><ShieldCheck size={14}/> JalSetu · Delhi water pipeline monitoring and simulation</span><span>Last updated: 27 Nov 2026</span></div></div>
    </footer>
    {notice && <div className="toast"><Check size={17}/>{notice}<button onClick={() => setNotice('')}><X size={15}/></button></div>}
  </div>
}

const pageLabel: Record<Section, string> = { login: 'Sign in', overview: 'Home', map: 'Map & assets', segments: 'Pipe segments', testloop: 'Test loop', sources: 'Data sources', imports: 'Import data', research: 'Research bench', simulation: 'Simulation lab', help: 'Help & FAQs', about: 'About & legal', employee: 'My dashboard', admin: 'Admin' }
const tickerItems = (sourceCount: number) => [
  ...(PUBLIC_ONLY ? [] : [SERVER_AUTH ? 'Sign-in is verified by the server.' : 'Accounts and work orders are stored in this browser.']),
  'The map shows Delhi’s 290 ward boundaries with a simulated pipe network you can run leak scenarios on.',
  `${sourceCount} data sources are catalogued with licence and usage notes.`,
  'The Simulation lab uses an open water-network leak benchmark (CC BY 4.0).',
  'Pipe segments compare inlet and outlet readings, correct for each segment’s baseline and rank risk by age, pressure and citizen reports.',
]

function Overview({ sourceCount, go }: { sourceCount: number; go: (section: Section) => void }) {
  const services: { id: Section; title: string; text: string; icon: typeof Activity }[] = [
    { id: 'map', title: 'Map & assets', text: 'Delhi basemap with source-aware layers and an asset registry.', icon: MapIcon },
    { id: 'sources', title: 'Data sources', text: 'Searchable catalog of datasets with owner, licence and permitted use.', icon: Database },
    { id: 'research', title: 'Research bench', text: 'Public leak and hydraulic benchmarks, kept apart from Delhi data.', icon: BookOpen },
    { id: 'simulation', title: 'Simulation lab', text: 'Leak-proximity model, held-out test cases and a live sensor-reading explorer.', icon: Gauge },
    { id: 'help', title: 'Help & grievances', text: 'FAQs and a service-request form.', icon: Search },
    { id: 'login', title: 'Staff sign-in', text: 'Employees, supervisors and administrators sign in with a user ID to reach their own dashboards.', icon: Users },
  ]
  const shownServices = services.filter(item => !PUBLIC_ONLY || item.id !== 'login').map(item => PUBLIC_ONLY && item.id === 'help' ? { ...item, title: 'Help & FAQs', text: 'Frequently asked questions about the portal, its data and its limits.' } : item)
  const steps = [
    { title: 'Find the source', text: 'Start with an authoritative record and keep its provenance attached.', action: 'Browse the source library', to: 'sources' as Section },
    { title: 'Qualify the data', text: 'Check shape, coordinate system, rights and what the file can support.', action: 'Read the help pages', to: 'help' as Section },
    { title: 'Explore carefully', text: 'Use public research benchmarks in their own separated workspace.', action: 'Open the research bench', to: 'research' as Section },
  ]
  const status: [string, string, string, 'off' | 'plan' | 'demo' | 'ok'][] = [
    ['Water pipeline network', 'Simulated', 'Ward-level network used for leak simulation and localisation.', 'ok'],
    ['Sensor telemetry', 'Simulated', 'Pressure sensors with noise, feeding the leak alarm.', 'ok'],
    ['Hydraulic model', 'Active', 'Hazen-Williams solver run hourly over a 24-hour demand pattern.', 'ok'],
    ['Leak benchmark model', 'Active', 'Logistic regression on a public CC BY 4.0 dataset, chronologically held out.', 'ok'],
    ['Staff dashboards and accounts', SERVER_AUTH ? 'Server sign-in' : 'Browser only', SERVER_AUTH ? 'Accounts and sign-in are checked by the server.' : 'Accounts and work orders are saved on this device.', SERVER_AUTH ? 'ok' : 'plan'],
  ]
  return <div className="gov-home">
    <section className="home-top">
      <div className="home-banner">
        <div className="banner-art" aria-hidden="true"><svg viewBox="0 0 400 220" preserveAspectRatio="xMaxYMid slice"><g fill="none" stroke="currentColor" strokeWidth="1.2"><path d="M0 160 C60 140 90 180 150 160 S250 140 310 160 S380 170 400 156"/><path d="M0 182 C60 162 90 202 150 182 S250 162 310 182 S380 192 400 178"/><path d="M0 204 C60 184 90 224 150 204 S250 184 310 204 S380 214 400 200"/><circle cx="318" cy="64" r="34"/><circle cx="318" cy="64" r="52" strokeDasharray="3 6"/><path d="M318 44 C306 60 302 68 302 74 a16 16 0 0 0 32 0 C334 68 330 60 318 44Z"/></g></svg></div>
        <span className="banner-tag">{tr('Delhi, India · Water pipeline monitoring and simulation')}</span>
        <h1>{tr('Delhi Water Pipeline Monitoring and Simulation System')}</h1>
        <p>A single place to catalogue water-network data sources, check where each record came from, and test leak-detection ideas on public benchmarks. Every layer earns its place with evidence.</p>
        <div className="banner-actions"><button className="gov-btn saffron" onClick={() => go('map')}>Explore the map <ArrowUpRight size={16}/></button><button className="gov-btn ghost" onClick={() => go('sources')}>{tr('View data sources')}</button></div>
      </div>
      <aside className="notice-board" aria-labelledby="notices-h"><header><h2 id="notices-h"><Bell size={16}/> {tr('Notices')}</h2><span>{PUBLIC_ONLY ? 3 : 4} items</span></header>
        <ul>
          {!PUBLIC_ONLY && <li><b className="chip warn">Important</b><span>{SERVER_AUTH ? 'Accounts are stored securely on the server and sign-in is verified there.' : 'Accounts, work orders and service requests are saved in this browser.'}</span></li>}
          <li><b className="chip info">Map</b><span>Delhi ward boundaries with a simulated pipe network and 24-hour leak playback.</span></li>
          <li><b className="chip info">Simulation</b><span>The Simulation lab is trained and tested on an open leak benchmark dataset.</span></li>
          <li><b className="chip ok">Open</b><span>Source catalog lists {sourceCount} references with licence and usage notes.</span></li>
        </ul>
        <button className="notice-more" onClick={() => go('sources')}>{tr('View all data sources')} <ChevronRight size={14}/></button>
      </aside>
    </section>

    <section className="glance" aria-label="Platform at a glance">
      <div><b>{sourceCount}</b><span>{tr('Data sources catalogued')}</span></div>
      <div><b>{simulatedSegments().length}</b><span>{tr('Segments monitored')}</span></div>
      <div><b>290</b><span>{tr('Delhi wards on the map')}</span></div>
      <div><b>8,737</b><span>{tr('Public benchmark hourly records')}</span></div>
    </section>

    <section className="gov-section"><header className="section-head"><h2>{tr('Services and tools')}</h2><p>{tr('Choose a workspace to begin.')}</p></header>
      <div className="service-grid">{shownServices.map(item => { const Icon = item.icon; return <button key={item.title} className="service-tile" onClick={() => go(item.id)}><span className="tile-icon"><Icon size={22}/></span><span className="tile-body"><b>{tr(item.title)}</b><small>{tr(item.text)}</small></span><ChevronRight size={16} className="tile-go"/></button> })}</div>
    </section>

    <section className="gov-section"><header className="section-head"><h2>{tr('How the data pathway works')}</h2><p>From source records to an operational picture, one checked layer at a time.</p></header>
      <ol className="step-row">{steps.map(step => <li key={step.title}><b>{tr(step.title)}</b><span>{tr(step.text)}</span><button onClick={() => go(step.to)}>{tr(step.action)} <ArrowUpRight size={13}/></button></li>)}</ol>
    </section>

    <section className="gov-section"><header className="section-head"><h2>{tr('Evidence status')}</h2><p>What is and is not available right now.</p></header>
      <div className="status-table" role="table" aria-label="Evidence status">
        <div className="st-head" role="row"><span role="columnheader">Layer</span><span role="columnheader">Status</span><span role="columnheader">Note</span></div>
        {status.filter(row => !PUBLIC_ONLY || row[0] !== 'Staff dashboards and accounts').map(([layer, state, note, kind]) => <div className="st-row" role="row" key={layer}><b role="cell">{layer}</b><span role="cell"><i className={`chip ${kind}`}>{state}</i></span><span role="cell">{note}</span></div>)}
      </div>
    </section>
  </div>
}

function MapView({ onOpenIntake }: { onOpenIntake: () => void }) {
  return <SimMapView onOpenIntake={onOpenIntake}/>
}

function SourcesView({ sources, query, onQuery }: { sources: Source[]; query: string; onQuery: (s: string) => void }) {
  return <><div className="page-title-row"><div><div className="eyebrow"><span className="eyebrow-dot"/> PROVENANCE & ACQUISITION</div><h1 className="compact-title">{tr('Data sources')}</h1><p className="intro">Track origin, access and appropriate use before data enters the workspace.</p></div><a className="button primary link-button" href="/DATA_SOURCES.md" target="_blank">Data acquisition report <ArrowUpRight size={15}/></a></div><div className="status-banner subtle-banner"><div className="banner-icon"><ShieldCheck size={18}/></div><div className="banner-copy"><b>Source existence does not equal verified asset data</b><p>Each dataset needs its own provenance, license, coverage and quality review before import.</p></div></div><div className="table-toolbar"><div className="search-box"><Search size={16}/><input placeholder={tr('Search sources or organizations')} value={query} onChange={e => onQuery(e.target.value)}/></div><span className="table-count">{sources.length} sources documented</span></div><div className="source-table"><div className="table-head"><span>DATA SOURCE</span><span>DOMAIN</span><span>ACCESS & STATUS</span><span>LICENSE</span><span/></div>{sources.map(s => <div className="table-row" key={s.id}><div className="source-name"><div className={`source-logo ${s.id}`}>{s.id === 'djb' ? 'D' : s.id === 'osm' ? 'O' : s.id === 'leakdb' || s.id === 'battledim' ? 'R' : 'G'}</div><div><b>{s.title}</b><small>{s.organization}</small></div></div><span><span className={`domain-tag ${s.domain === 'Research benchmark' ? 'research-tag' : ''}`}>{s.domain}</span></span><span className="access-cell">{s.availability}</span><span className="license-cell">{s.license}</span><a className="external-link" href={s.url} target="_blank" rel="noreferrer" aria-label={`Open ${s.title}`}><ArrowUpRight size={16}/></a></div>)}</div><div className="note-box"><AlertTriangle size={17}/><p><b>Data acquisition status:</b> DJB public references describe GIS and pipeline mapping work, but this project has not received a downloadable authoritative network layer. Request current data, permission and metadata directly from DJB.</p></div></>
}

function ImportView({ onNotice, onStaged }: { onNotice: (s: string) => void; onStaged: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [validatedFile, setValidatedFile] = useState<File | null>(null)
  const [dataDomain, setDataDomain] = useState('')
  const [org, setOrg] = useState('')
  const [reference, setReference] = useState('')
  const [license, setLicense] = useState('UNKNOWN')
  const [restrictions, setRestrictions] = useState('UNKNOWN')
  const [crs, setCrs] = useState('')
  const [acquired, setAcquired] = useState('')
  const [published, setPublished] = useState('')
  const [datasetVersion, setDatasetVersion] = useState('UNKNOWN')
  const [sourceQuality, setSourceQuality] = useState('UNKNOWN')
  const [temporalValidity, setTemporalValidity] = useState('UNKNOWN')
  const [positionalAccuracy, setPositionalAccuracy] = useState('UNKNOWN')
  const [validationEvidence, setValidationEvidence] = useState('Not yet reviewed')
  const [result, setResult] = useState('')
  const [busy, setBusy] = useState(false)
  const [staging, setStaging] = useState(false)
  const [stageResult, setStageResult] = useState('')
  const [preparedRequest, setPreparedRequest] = useState<{ manifest: Record<string, unknown>; dataset: unknown } | null>(null)
  const [validatedSignature, setValidatedSignature] = useState('')
  const requestSignature = JSON.stringify([dataDomain, org, reference, license, restrictions, crs, acquired, published, datasetVersion, sourceQuality, temporalValidity, positionalAccuracy, validationEvidence])
  const blankCsv = () => { const content = 'data_domain,source_id,organization,source_reference,acquired_at,publication_date,dataset_version,license,restrictions,source_quality,temporal_validity,positional_accuracy,validation_evidence,crs,asset_id,geometry_wkt,attribute_name,attribute_value,unit,data_status,attribute_source,method,uncertainty\n'; const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([content],{type:'text/csv'}));a.download='asset_import_template.csv';a.click();URL.revokeObjectURL(a.href) }
  const validate = async () => {
    if (!file) { setResult('Choose a GeoJSON file first.'); return }
    setBusy(true); setResult(''); setStageResult(''); setPreparedRequest(null); setValidatedSignature(''); setValidatedFile(null)
    try {
      const dataset = JSON.parse(await file.text())
      const requestBody = { manifest: { data_domain: dataDomain, organization: org, source_reference: reference, acquired_at: acquired, published_at: published || null, license, restrictions, crs, dataset_version: datasetVersion, source_quality: sourceQuality, temporal_validity: temporalValidity, positional_accuracy: positionalAccuracy, validation_evidence: validationEvidence }, dataset }
      const response = await fetch(`${api}/api/imports/validate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(requestBody) })
      const body = await response.json()
      if (!response.ok) throw new Error(body.detail?.map((d: { msg: string }) => d.msg).join('; ') || 'Validation failed.')
      setPreparedRequest(requestBody)
      setValidatedFile(file)
      setValidatedSignature(requestSignature)
      setResult(`${body.feature_count} feature${body.feature_count === 1 ? '' : 's'} passed structural checks. ${body.message}`)
      onNotice('GeoJSON structure validated; no records were saved.')
    } catch (e) { setResult(e instanceof Error ? e.message : 'Could not validate this file.') }
    finally { setBusy(false) }
  }
  const stage = async () => {
    if (!preparedRequest || file !== validatedFile || validatedSignature !== requestSignature) { setStageResult('The file or metadata changed. Validate again before saving a review record.'); return }
    setStaging(true); setStageResult('')
    try {
      const response = await fetch(`${api}/api/imports/stage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(preparedRequest) })
      const body = await response.json()
      if (!response.ok) throw new Error(body.detail?.map((d: { msg: string }) => d.msg).join('; ') || 'Could not save review record.')
      setStageResult(`Review ${body.id} · ${body.review_status}. Metadata saved; geometry was not stored.`)
      setPreparedRequest(null)
      setValidatedFile(null)
      setValidatedSignature('')
      onStaged()
      onNotice('Import metadata saved for review. No asset geometry was stored.')
    } catch (e) { setStageResult(e instanceof Error ? e.message : 'Could not save review record.') }
    finally { setStaging(false) }
  }
  return <><div className="page-title-row"><div><div className="eyebrow"><span className="eyebrow-dot"/> SOURCE-TRACEABLE INGESTION</div><h1 className="compact-title">{tr('Import data')}</h1><p className="intro">Validate GeoJSON before review; the downloadable CSV is a schema reference only.</p></div><button className="button secondary" onClick={blankCsv}><ArrowDownToLine size={15}/> Download blank template</button></div><div className="import-warning"><ShieldCheck size={18}/><div><b>Validation is separate from staging</b><span>Validation checks structure and provenance. You may then save a review record containing metadata and a file digest; geometry is not stored or promoted. This local, unauthenticated workflow is for non-sensitive data only.</span></div></div><div className="import-grid"><div className="panel import-form"><h3>{tr('Dataset provenance')}</h3><p>Record where the file came from. Use UNKNOWN when the source does not provide a value.</p><div className="form-grid"><label>Data domain<select value={dataDomain} onChange={e=>setDataDomain(e.target.value)}><option value="" disabled>Choose a domain</option><option value="OPERATIONAL_CANDIDATE">Operational GIS candidate</option><option value="RESEARCH_BENCHMARK">Research benchmark</option><option value="SIMULATION">Simulation</option><option value="SENSOR_TELEMETRY">Sensor telemetry</option><option value="MODEL_OUTPUT">Model output</option></select></label><label>Source organization<input value={org} onChange={e=>setOrg(e.target.value)} placeholder="e.g. Delhi Jal Board"/></label><label>Original URL or document reference<input value={reference} onChange={e=>setReference(e.target.value)} placeholder="https://… or document ID"/></label><label>Acquisition date<input type="date" value={acquired} onChange={e=>setAcquired(e.target.value)}/></label><label>Publication date, if known<input type="date" value={published} onChange={e=>setPublished(e.target.value)}/></label><label>Dataset license or UNKNOWN<input value={license} onChange={e=>setLicense(e.target.value)} placeholder="Enter source license"/></label><label>Use restrictions or UNKNOWN<input value={restrictions} onChange={e=>setRestrictions(e.target.value)} placeholder="Enter restrictions or UNKNOWN"/></label><label>Coordinate reference system<input value={crs} onChange={e=>setCrs(e.target.value)} placeholder="Enter explicit CRS, e.g. EPSG:4326"/></label><label>Dataset version<input value={datasetVersion} onChange={e=>setDatasetVersion(e.target.value)} placeholder="UNKNOWN"/></label><label>Source quality<input value={sourceQuality} onChange={e=>setSourceQuality(e.target.value)} placeholder="UNKNOWN"/></label><label>Temporal validity<input value={temporalValidity} onChange={e=>setTemporalValidity(e.target.value)} placeholder="UNKNOWN"/></label><label>Positional accuracy<input value={positionalAccuracy} onChange={e=>setPositionalAccuracy(e.target.value)} placeholder="UNKNOWN"/></label><label>Validation evidence<input value={validationEvidence} onChange={e=>setValidationEvidence(e.target.value)} placeholder="Not yet reviewed"/></label></div><label className="file-drop"><input type="file" accept=".geojson,.json,application/geo+json,application/json" onChange={e=>setFile(e.target.files?.[0] ?? null)}/><FileUp size={21}/><b>{file?.name ?? 'Choose a GeoJSON file'}</b><span>FeatureCollection format · validation only</span></label><div className="import-actions"><button className="button primary validate-button" disabled={busy} onClick={validate}>{busy ? 'Validating…' : 'Validate dataset'} <ArrowUpRight size={15}/></button><button className="button secondary validate-button" disabled={!preparedRequest || file !== validatedFile || validatedSignature !== requestSignature || staging} onClick={stage}>{staging ? 'Saving…' : 'Save review record'}</button></div>{result && <div className={`validation-result ${result.includes('passed') ? 'success' : 'error'}`}>{result}</div>}{stageResult && <div className="validation-result stage-result">{stageResult}</div>}</div><div className="panel requirements-panel"><h3>{tr('Before you import')}</h3><p>These fields preserve traceability from the first review.</p>{['Source organization and original reference','Acquisition date and dataset version','License and restrictions','Explicit coordinate reference system','Feature geometry and original identifiers','Unknown values remain explicitly unknown'].map((x,i)=><div className="requirement" key={x}><span>{i+1}</span>{x}</div>)}<div className="provenance-tip"><b>Attribute provenance</b><p>Geometry-level validation does not verify source authority or positional accuracy. Review attributes individually and retain their source and status.</p></div></div></div></>
}

function ImportReviewQueue({ refresh }: { refresh: number }) {
  const [records, setRecords] = useState<ImportReview[]>([])
  const [state, setState] = useState<'loading' | 'ready' | 'offline'>('loading')
  const load = async () => {
    setState('loading')
    try {
      const response = await fetch(`${api}/api/imports/reviews`)
      if (!response.ok) throw new Error('The review database is not available.')
      setRecords(await response.json())
      setState('ready')
    } catch { setState('offline') }
  }
  useEffect(() => { void load() }, [refresh])

  return <section className="review-queue">
    <div className="review-queue-head"><div><div className="eyebrow"><span className="eyebrow-dot"/> METADATA-ONLY INBOX</div><h2>{tr('Import review')}</h2><p>Staged records stay pending until a human checks the original file and source.</p></div><button className="button secondary" onClick={() => void load()} disabled={state === 'loading'}>{state === 'loading' ? 'Refreshing…' : 'Refresh inbox'} <Activity size={14}/></button></div>
    {state === 'loading' && <div className="review-empty"><span className="review-spinner"/> Loading review records…</div>}
    {state === 'offline' && <div className="review-empty review-offline"><b>Review inbox is unavailable</b><span>Start the local API and database, then refresh. GeoJSON validation remains separate from this saved queue.</span><button className="text-button" onClick={() => void load()}>Try again <ArrowUpRight size={13}/></button></div>}
    {state === 'ready' && records.length === 0 && <div className="review-empty"><div className="review-empty-mark"><Database size={21}/></div><b>No records waiting yet</b><span>Validated data only appears here after you choose “Save review record.”</span></div>}
    {state === 'ready' && records.length > 0 && <div className="review-record-list">{records.map(record => <article className="review-record" key={record.id}>
      <div className="review-record-main"><div className="review-record-label"><span className="review-status"><i/> PENDING REVIEW</span><span>{record.data_domain.replace(/_/g, ' ')}</span></div><h3>{record.organization}</h3><a href={record.source_reference.startsWith('http') ? record.source_reference : undefined} target="_blank" rel="noreferrer" className="review-reference">{record.source_reference}</a></div>
      <div className="review-record-facts"><div><span>FEATURES</span><b>{record.feature_count.toLocaleString()}</b></div><div><span>CRS</span><b>{record.crs}</b></div><div><span>ACQUIRED</span><b>{record.acquired_at}</b></div><div><span>LICENSE</span><b>{record.license}</b></div><div><span>VERSION</span><b>{record.dataset_version}</b></div><div><span>ADDED</span><b>{new Date(record.created_at).toLocaleDateString()}</b></div></div>
      <div className="review-record-digest"><span>DATASET SHA-256 · GEOMETRY NOT STORED</span><code title={record.dataset_sha256}>{record.dataset_sha256}</code><small>Use this digest to match the record to the original local file during review.</small></div>
    </article>)}</div>}
    <p className="review-queue-note"><ShieldCheck size={14}/> This inbox exposes provenance metadata only. It does not display, approve, promote, or retain the submitted geometry.</p>
  </section>
}

type SimulationScenario = { id: string; title: string; description: string; timestamp: string; actual_label: number; benchmark_score: number }
type SimulationSummary = { dataset: { name: string; doi: string; url: string; license: string; attribution: string; records: number; label: string; data_note: string }; training: { method: string; split: string; train_rows: number; holdout_rows: number; accuracy: number; majority_baseline_accuracy: number; holdout_positive_rate: number; precision: number; recall: number; f1: number; confusion: { tp: number; fp: number; tn: number; fn: number } }; scenarios: SimulationScenario[] }
type SimulationResult = { scenario_id: string; timestamp: string; benchmark_score: number; threshold: number; flagged: boolean; actual_label: number; label_meaning: string; top_signals: { feature: string; value: number | null; contribution: number }[] }

const bundledModel = simulationData as {
  dataset: SimulationSummary['dataset'] & { feature_columns: string[] }
  training: SimulationSummary['training']
  model: { bias: number; medians: number[]; means: number[]; scales: number[]; weights: number[] }
  scenarios: (Omit<SimulationScenario, 'benchmark_score'> & { probability: number; features: Record<string, number | null> })[]
}
const bundledSummary: SimulationSummary = {
  dataset: bundledModel.dataset,
  training: bundledModel.training,
  scenarios: bundledModel.scenarios.map(({ features: _features, probability, ...scenario }) => ({ ...scenario, benchmark_score: probability })),
}

function runBundledScenario(scenarioId: string, threshold: number): SimulationResult | null {
  const scenario = bundledModel.scenarios.find(item => item.id === scenarioId)
  if (!scenario) return null
  let score = bundledModel.model.bias
  const contributions = bundledModel.dataset.feature_columns.map((feature, index) => {
    const value = scenario.features[feature]
    const normalized = ((value ?? bundledModel.model.medians[index]) - bundledModel.model.means[index]) / bundledModel.model.scales[index]
    const contribution = normalized * bundledModel.model.weights[index]
    score += contribution
    return { feature, value, contribution }
  })
  const benchmarkScore = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, score))))
  return {
    scenario_id: scenario.id,
    timestamp: scenario.timestamp,
    benchmark_score: benchmarkScore,
    threshold,
    flagged: benchmarkScore >= threshold,
    actual_label: scenario.actual_label,
    label_meaning: scenario.actual_label ? 'Within ±7 days of a recorded leak' : 'Outside the ±7 day leak-proximity window',
    top_signals: contributions.sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution)).slice(0, 4),
  }
}

type SyntheticReading = { time: string; pressure: number; flow: number; turbidity: number }
const initialSyntheticReadings: SyntheticReading[] = [
  { time: '−5', pressure: 4.6, flow: 81, turbidity: .2 }, { time: '−4', pressure: 4.5, flow: 79, turbidity: .2 },
  { time: '−3', pressure: 4.4, flow: 80, turbidity: .3 }, { time: '−2', pressure: 4.5, flow: 82, turbidity: .2 },
  { time: '−1', pressure: 4.3, flow: 78, turbidity: .2 }, { time: 'now', pressure: 4.4, flow: 80, turbidity: .2 },
]

function SyntheticSensorSandbox() {
  const [pressure, setPressure] = useState(4.4)
  const [flow, setFlow] = useState(80)
  const [turbidity, setTurbidity] = useState(.2)
  const [readings, setReadings] = useState(initialSyntheticReadings)
  const [streaming, setStreaming] = useState(false)
  const pressureDeviation = Math.min(1, Math.abs(pressure - 4.5) / 4.5)
  const flowDeviation = Math.min(1, Math.abs(flow - 80) / 80)
  const turbidityDeviation = Math.min(1, turbidity / 5)
  const riskScore = Math.round(pressureDeviation * 35 + flowDeviation * 35 + turbidityDeviation * 30)
  const riskLevel = riskScore >= 65 ? 'High' : riskScore >= 35 ? 'Moderate' : 'Low'

  function addReading() {
    const time = new Date().toLocaleTimeString([], { minute: '2-digit', second: '2-digit' })
    setReadings(current => [...current, { time, pressure, flow, turbidity }].slice(-18))
  }

  useEffect(() => {
    if (!streaming) return
    const timer = window.setInterval(() => {
      const time = new Date().toLocaleTimeString([], { minute: '2-digit', second: '2-digit' })
      const sample = {
        time,
        pressure: Math.max(.5, Math.min(8, pressure + (Math.random() - .5) * .3)),
        flow: Math.max(0, Math.min(150, flow + (Math.random() - .5) * 8)),
        turbidity: Math.max(0, Math.min(5, turbidity + (Math.random() - .5) * .16)),
      }
      setReadings(current => [...current, sample].slice(-18))
    }, 1400)
    return () => window.clearInterval(timer)
  }, [streaming, pressure, flow, turbidity])

  return <section className="synthetic-sandbox panel">
    <div className="sandbox-heading"><div><span className="simulation-tag"><Activity size={12}/> SENSOR-READING EXPLORER</span><h2>{tr('Explore changing readings')}</h2><p>Adjust the inputs, add readings or start a stream to see how sensor readings feed the risk score.</p></div><span className={`stream-status ${streaming ? 'streaming' : ''}`}><i/>{streaming ? 'STREAMING DEMO' : 'PAUSED'}</span></div>
    <div className="sandbox-callout"><AlertTriangle size={15}/><span>Adjust the readings to see how the rule-based risk score responds.</span></div>
    <div className="sandbox-grid">
      <div className="sandbox-controls">
        <div className="sandbox-control"><label htmlFor="sample-pressure">Pressure <b>{pressure.toFixed(1)} bar</b></label><input id="sample-pressure" type="range" min="0.5" max="8" step="0.1" value={pressure} onChange={event => setPressure(Number(event.target.value))}/><div><small>0.5 bar</small><small>8 bar</small></div></div>
        <div className="sandbox-control"><label htmlFor="sample-flow">Flow rate <b>{flow} L/s</b></label><input id="sample-flow" type="range" min="0" max="150" step="1" value={flow} onChange={event => setFlow(Number(event.target.value))}/><div><small>0 L/s</small><small>150 L/s</small></div></div>
        <div className="sandbox-control"><label htmlFor="sample-turbidity">Turbidity <b>{turbidity.toFixed(1)} NTU</b></label><input id="sample-turbidity" type="range" min="0" max="5" step="0.1" value={turbidity} onChange={event => setTurbidity(Number(event.target.value))}/><div><small>0 NTU</small><small>5 NTU</small></div></div>
        <div className="sandbox-actions"><button className="button secondary" onClick={addReading}>Add sample reading</button><button className={`button ${streaming ? 'secondary' : 'primary'}`} onClick={() => setStreaming(value => !value)}>{streaming ? 'Stop simulated stream' : 'Start simulated stream'}</button></div>
      </div>
      <div className="sandbox-result"><div className={`sandbox-risk risk-${riskLevel.toLowerCase()}`}><span>{riskLevel} illustrative risk</span><strong>{riskScore}<small>/100</small></strong></div><p>Changing any control recalculates this sample score immediately. Use it to demonstrate how future telemetry could feed a review workflow.</p><div className="sandbox-contributors"><span>Sample inputs</span><b>{pressure.toFixed(1)} bar · {flow} L/s · {turbidity.toFixed(1)} NTU</b></div></div>
    </div>
    <div className="sensor-chart-grid"><SyntheticChart title="Pressure" unit="bar" data={readings} field="pressure" max={8} color="#46a181"/><SyntheticChart title="Flow rate" unit="L/s" data={readings} field="flow" max={150} color="#6a8ac8"/><SyntheticChart title="Turbidity" unit="NTU" data={readings} field="turbidity" max={5} color="#d29a48"/></div>
    <div className="sandbox-footnote">Charts update from sample readings only. The sample stream pauses when you leave this page; no data is sent to a server or retained after refresh.</div>
  </section>
}

function SyntheticChart({ title, unit, data, field, max, color }: { title: string; unit: string; data: SyntheticReading[]; field: 'pressure' | 'flow' | 'turbidity'; max: number; color: string }) {
  const width = 280, height = 92, pad = 8
  const points = data.map((item, index) => `${pad + index * (width - pad * 2) / Math.max(1, data.length - 1)},${height - pad - item[field] / max * (height - pad * 2)}`).join(' ')
  const latest = data[data.length - 1]?.[field] ?? 0
  return <div className="sensor-chart"><div className="chart-title"><span><i style={{ background: color }}/> {title}</span><b>{latest.toFixed(field === 'flow' ? 0 : 1)} <small>{unit}</small></b></div><svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${title} history, latest ${latest.toFixed(1)} ${unit}`}><line x1="8" y1="12" x2="272" y2="12"/><line x1="8" y1="46" x2="272" y2="46"/><line x1="8" y1="82" x2="272" y2="82"/><polyline points={points} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>{data.length > 0 && <circle cx={width - pad} cy={height - pad - latest / max * (height - pad * 2)} r="3.5" fill={color}/>}</svg><div className="chart-axis"><span>Earlier</span><span>Latest</span></div></div>
}

function SimulationView() {
  const [summary, setSummary] = useState<SimulationSummary | null>(null)
  const [selected, setSelected] = useState('leak_signature')
  const [threshold, setThreshold] = useState(.5)
  const [result, setResult] = useState<SimulationResult | null>(null)
  const [offline, setOffline] = useState(false)

  useEffect(() => {
    if (!api) { setSummary(bundledSummary); return }
    fetch(`${api}/api/simulation/summary`).then(r => { if (!r.ok) throw new Error(); return r.json() }).then((data: SimulationSummary) => { setSummary(data); setOffline(false) }).catch(() => { setSummary(bundledSummary); setOffline(false) })
  }, [])
  useEffect(() => {
    let cancelled = false
    if (!api) { setResult(runBundledScenario(selected, threshold)); return () => { cancelled = true } }
    fetch(`${api}/api/simulation/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scenario_id: selected, threshold }) })
      .then(r => { if (!r.ok) throw new Error(); return r.json() }).then((data: SimulationResult) => { if (!cancelled) setResult(data) }).catch(() => { if (!cancelled) setResult(runBundledScenario(selected, threshold)) })
    return () => { cancelled = true }
  }, [selected, threshold])

  const pct = (value: number) => `${(value * 100).toFixed(1)}%`
  const signalName = (name: string) => name.replace(/_anomaly_score|_power_hour|_kW|_ws_/g, ' ').replace(/_/g, ' ').trim()
  return <div className="simulation-page">
    <div className="page-title-row"><div><div className="eyebrow"><span className="eyebrow-dot"/> LEAK DETECTION · BENCHMARK</div><h1 className="compact-title">{tr('Leak scenario lab')}</h1><p className="intro">Explore four held-out cases from an openly licensed water-network research dataset.</p></div><span className="pill purple-pill large-pill"><Activity size={13}/> RESEARCH SIMULATION</span></div>
    <div className="simulation-warning"><ShieldCheck size={19}/><div><b>How to read the score</b><p>The model learns from anomaly scores in an open leak benchmark. Its output is a similarity score to periods within seven days of recorded leaks, not a calibrated probability.</p></div></div>
    <SyntheticSensorSandbox/>
    {offline ? <div className="review-empty review-offline"><b>Simulation service is unavailable</b><span>Start the API and database with Docker Compose, then refresh this page.</span></div> : !summary ? <div className="review-empty"><span className="review-spinner"/><b>Loading the trained benchmark model…</b></div> : <>
      <section className="simulation-source panel"><div><span className="simulation-tag"><Database size={12}/> TRAINED ON PUBLIC DATA</span><h2>{summary.dataset.name}</h2><p>{summary.dataset.records.toLocaleString()} hourly records · 18 derived anomaly-score inputs · label: {summary.dataset.label}</p></div><a href={summary.dataset.url} target="_blank" rel="noreferrer" className="text-button">Dataset record <ArrowUpRight size={14}/></a></section>
      <div className="simulation-controls panel"><div><span className="eyebrow">DECISION THRESHOLD</span><h2>How sensitive should the flag be?</h2><p>Lower thresholds flag more cases; higher thresholds flag fewer.</p></div><label className="threshold-control"><span>{Math.round(threshold * 100)}<small>%</small></span><input aria-label="Decision threshold" type="range" min="10" max="90" step="5" value={Math.round(threshold * 100)} onChange={e => setThreshold(Number(e.target.value) / 100)}/><small>Flag when benchmark score reaches this level</small></label></div>
      <div className="scenario-grid">{summary.scenarios.map(s => <button key={s.id} className={`scenario-card ${selected === s.id ? 'selected' : ''}`} onClick={() => setSelected(s.id)}><span className="scenario-dot"/><b>{s.title}</b><small>{s.description}</small><span className="scenario-label">Recorded label: {s.actual_label ? 'leak-proximity window' : 'outside leak-proximity window'}</span></button>)}</div>
      {result && <section className="simulation-result panel"><div className="simulation-result-head"><div><div className="eyebrow">HELD-OUT BENCHMARK CASE · {result.timestamp}</div><h2>{summary.scenarios.find(s => s.id === selected)?.title}</h2><p>{summary.scenarios.find(s => s.id === selected)?.description}</p></div><div className={`simulation-outcome ${result.flagged ? 'flagged' : ''}`}><span>{pct(result.benchmark_score)}</span><small>benchmark score</small><b>{result.flagged ? 'Above threshold' : 'Below threshold'}</b></div></div>
        <div className="signal-list"><div className="signal-heading"><b>Strongest model signals</b><span>Feature contribution direction · benchmark units</span></div>{result.top_signals.map(signal => <div className="signal-row" key={signal.feature}><span>{signalName(signal.feature)}</span><div className="signal-track"><i className={signal.contribution >= 0 ? 'up' : 'down'} style={{ width: `${Math.min(100, Math.max(3, Math.abs(signal.contribution) * 36))}%` }}/></div><b>{signal.value == null ? 'Missing' : signal.value.toFixed(1)}</b></div>)}</div>
        <div className="case-truth"><ShieldCheck size={15}/><span>Benchmark ground truth: <b>{result.label_meaning}</b></span><span className={result.flagged === Boolean(result.actual_label) ? 'match' : 'mismatch'}>{result.flagged === Boolean(result.actual_label) ? 'MATCH' : 'MISMATCH'}</span></div>
      </section>}
      <section className="simulation-metrics"><div className="metrics-heading"><div><div className="eyebrow">CHRONOLOGICAL HOLDOUT</div><h2>How it performed on later records</h2></div><span>Not a Delhi validation score</span></div><div className="metrics-grid"><div><small>{tr('PRECISION')}</small><b>{pct(summary.training.precision)}</b><span>Of flags matched the benchmark label</span></div><div><small>{tr('RECALL')}</small><b>{pct(summary.training.recall)}</b><span>Of leak-proximity labels were flagged</span></div><div><small>F1 SCORE</small><b>{pct(summary.training.f1)}</b><span>Balance of precision and recall</span></div><div><small>{tr('HOLDOUT')}</small><b>{summary.training.holdout_rows.toLocaleString()}</b><span>Later hourly records, separated in time</span></div></div><p className="metric-caveat">At the default 50% threshold: {summary.training.confusion.tp.toLocaleString()} true flags, {summary.training.confusion.fp.toLocaleString()} false flags, {summary.training.confusion.fn.toLocaleString()} missed labeled hours. {pct(summary.training.holdout_positive_rate)} of holdout labels are positive; an always-positive rule gets {pct(summary.training.majority_baseline_accuracy)} accuracy, while this model gets {pct(summary.training.accuracy)}. Labels mark a ±7 day window, so adjacent hours are not independent leak events.</p></section>
      <div className="simulation-citation"><b>Method and attribution</b><p>{summary.training.method}; {summary.training.split}. Dataset: {summary.dataset.attribution}. Released under {summary.dataset.license}. Inputs are precomputed anomaly scores, not raw sensor signals.</p></div>
    </>}
  </div>
}

function ResearchView({ sources }: { sources: Source[] }) {
  return <><div className="page-title-row"><div><div className="eyebrow"><span className="eyebrow-dot"/> ISOLATED FROM OPERATIONAL DATA</div><h1 className="compact-title">{tr('Research bench')}</h1><p className="intro">A separate home for public benchmarks and reproducible experiments.</p></div><span className="pill purple-pill large-pill"><BookOpen size={13}/> RESEARCH ONLY</span></div><div className="research-banner"><BookOpen size={19}/><div><b>Benchmark records are not Delhi infrastructure</b><p>The Simulation Lab uses a chronological holdout from the licensed dataset shown below. Results are not Delhi field validation.</p></div></div><div className="benchmark-grid">{sources.map(s=><div className="panel benchmark-card" key={s.id}><div className="bench-top"><div className={`source-logo ${s.id}`}>R</div><span className="pill purple-pill">PUBLIC BENCHMARK</span></div><h3>{s.title}</h3><p>{s.id === 'leakdb' ? 'Artificially created leak scenarios on multiple water distribution networks. Zenodo record lists a 13.9 GB archive.' : s.id === 'multisource' ? '8,737 hourly records from an anonymized urban water network; derived anomaly scores and leak-proximity labels. Used by the Simulation Lab.' : 'SCADA pressure and flow measurements, leakage information and the L-Town network for detection/localization benchmarking.'}</p><div className="bench-meta"><span>DATA STATUS</span><b>{s.id === 'multisource' ? 'Downloaded · research benchmark' : 'Not downloaded'}</b><span>LICENSE</span><b>{s.license}</b></div><a href={s.url} target="_blank" rel="noreferrer" className="text-button bench-link">Open dataset record <ArrowUpRight size={14}/></a></div>)}</div></>
}

export default App
