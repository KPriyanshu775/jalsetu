import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { AlertTriangle, Check, Eye, EyeOff, Info, KeyRound, Users } from 'lucide-react'
import { tr } from './i18n'
import { Account, AccountRole, AuditEntry, PortalTab, Session, isUserId, normalizeId, passwordProblem, passwordStrength, portalName, roleLabel } from './auth'
import { SERVER_AUTH, apiForgot, apiResetPassword, apiResetWithToken } from './api'

type Result = { ok: true } | { ok: false; message: string }
type Mode = 'signin' | 'signup' | 'forgot' | 'reset'
const resetToken = () => { try { return new URLSearchParams(window.location.search).get('reset') ?? '' } catch { return '' } }

const authorities = [
  { role: 'Public', who: 'Citizens · no account needed', can: ['Delhi water-network overview and map', 'Open data sources and research benchmarks', 'Help, FAQs and a service-request form'] },
  { role: 'Employee', who: 'Field technicians and engineers', can: ['Own work orders only', 'Update progress, reports and remarks', 'Map and simulation lab'] },
  { role: 'Supervisor', who: 'Zone supervisors', can: ['Whole team work-order register', 'Assign work to field staff', 'Pipe-segment look-up and risk levels'] },
  { role: 'Administrator', who: 'System administrators', can: ['Everything a supervisor sees', 'Data import and review queue', 'Create accounts, sign-in audit log'] },
]

export function LoginView({ notice, lockedUntil, onLogin, onRegister, onPublic }: { notice: string; lockedUntil: number; onLogin: (id: string, password: string, portal: PortalTab) => Promise<Result>; onRegister: (name: string, userId: string, password: string, email?: string) => Promise<Result>; onPublic: () => void }) {
  const [mode, setMode] = useState<Mode>(() => SERVER_AUTH && resetToken() ? 'reset' : 'signin')
  const [email, setEmail] = useState('')
  const [info, setInfo] = useState('')
  const [portal, setPortal] = useState<PortalTab>('public')
  const [id, setId] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [userId, setUserId] = useState('')
  const [pw2, setPw2] = useState('')
  const [show, setShow] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(Date.now())
  useEffect(() => { if (lockedUntil <= Date.now()) return; const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t) }, [lockedUntil])
  const secondsLeft = Math.max(0, Math.ceil((lockedUntil - now) / 1000))
  const locked = secondsLeft > 0
  const switchMode = (next: Mode) => { setMode(next); setError(''); setInfo(''); setPassword(''); setPw2('') }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (locked || busy) return
    setError('')
    if (mode === 'signup') {
      if (name.trim().length < 2) return setError('Enter your full name.')
      if (!isUserId(normalizeId(userId))) return setError('Choose a user ID of 4 to 30 letters, digits, dots, dashes or underscores.')
      const problem = passwordProblem(password, userId.trim().toLowerCase()); if (problem) return setError(problem)
      if (password !== pw2) return setError('The two passwords do not match.')
    }
    if (mode === 'forgot') {
      if (!id.trim()) return setError('Enter your user ID or email address.')
      setBusy(true); const res = await apiForgot(id.trim()); setBusy(false)
      if (res.ok) setInfo(res.data.message); else setError(res.message)
      return
    }
    if (mode === 'reset') {
      const problem = passwordProblem(password, ''); if (problem) return setError(problem)
      if (password !== pw2) return setError('The two passwords do not match.')
      setBusy(true); const res = await apiResetWithToken(resetToken(), password); setBusy(false)
      if (res.ok) { try { window.history.replaceState({}, '', window.location.pathname) } catch { /* ignore */ } setInfo(res.data.message); setMode('signin'); setPassword(''); setPw2('') } else setError(res.message)
      return
    }
    setBusy(true)
    const result = mode === 'signin' ? await onLogin(id, password, portal) : await onRegister(name, userId, password, email)
    setBusy(false)
    if (!result.ok) { setError(result.message); setPassword(''); setPw2('') }
  }
  const strength = passwordStrength(password)
  const strengthText = ['Too weak', 'Weak', 'Fair', 'Good', 'Strong'][strength]

  return <div className="login-page">
    <div className="login-grid">
      <section className="login-card" aria-labelledby="login-h">
        <div className="auth-tabs" role="tablist" aria-label="Account">
          <button role="tab" id="tab-signin" aria-selected={mode === 'signin'} className={mode === 'signin' ? 'on' : ''} onClick={() => switchMode('signin')}>{tr('Sign in')}</button>
          <button role="tab" id="tab-signup" aria-selected={mode === 'signup'} className={mode === 'signup' ? 'on' : ''} onClick={() => switchMode('signup')}>{tr('Create citizen account')}</button>
        </div>
        <header><span className="login-icon"><KeyRound size={22}/></span><div><h1 id="login-h">{tr(mode === 'signin' ? 'Sign in' : mode === 'forgot' ? 'Forgot your password?' : mode === 'reset' ? 'Choose a new password' : 'Create your account')}</h1><p>{mode === 'signin' ? tr('Citizens and authorised staff.') : mode === 'forgot' || mode === 'reset' ? 'Recover access to your account.' : 'For citizens. Staff accounts are created by an administrator.'}</p></div></header>
        {notice && <p className="login-notice" role="status"><Info size={15}/> {notice}</p>}
        {info && <p className="login-notice" role="status"><Info size={15}/> {info}</p>}
        <form onSubmit={submit} noValidate aria-labelledby={mode === 'signin' ? 'tab-signin' : 'tab-signup'}>
          {mode === 'forgot' ? <>
            <label htmlFor="fg-id">User ID or email<input id="fg-id" autoCapitalize="off" spellCheck={false} value={id} onChange={e => setId(e.target.value)}/></label>
            <p className="login-help">We email a single-use link, valid for 30 minutes, to the address saved on the account.</p>
          </> : mode === 'reset' ? <>
            <label htmlFor="rs-new">New password<input id="rs-new" type={show ? 'text' : 'password'} autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)}/></label>
            <label htmlFor="rs-new2">Confirm new password<input id="rs-new2" type={show ? 'text' : 'password'} autoComplete="new-password" value={pw2} onChange={e => setPw2(e.target.value)}/></label>
          </> : mode === 'signin' ? <>
            <div className="portal-tabs" role="radiogroup" aria-label="Sign in as">
              {(['public', 'staff', 'admin'] as PortalTab[]).map(p => <button type="button" key={p} role="radio" aria-checked={portal === p} className={portal === p ? 'on' : ''} onClick={() => { setPortal(p); setError('') }}>{tr(portalName[p])}</button>)}
            </div>
            <label htmlFor="login-id">{tr('User ID')}<input id="login-id" name="username" autoComplete="username" autoCapitalize="off" spellCheck={false} value={id} onChange={e => setId(e.target.value)} placeholder={portal === 'public' ? 'your.user.id' : portal === 'staff' ? 'EMP-0001' : 'ADM-0001'} aria-invalid={!!error}/></label>
            <label htmlFor="login-pw">{tr('Password')}<span className="pw-field"><input id="login-pw" name="password" type={show ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} aria-invalid={!!error}/><button type="button" className="pw-toggle" onClick={() => setShow(v => !v)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}>{show ? <EyeOff size={17}/> : <Eye size={17}/>}</button></span></label>
          </> : <>
            <label htmlFor="su-name">{tr('Full name')}<input id="su-name" name="name" autoComplete="name" value={name} onChange={e => setName(e.target.value)}/></label>
            <label htmlFor="su-id">Choose a user ID<input id="su-id" name="username" autoComplete="username" autoCapitalize="off" spellCheck={false} value={userId} onChange={e => setUserId(e.target.value)} placeholder="e.g. asha.verma"/><small>4 to 30 letters, digits, dots, dashes or underscores. You will use it to sign in.</small></label>
            <label htmlFor="su-em">Email (optional, for password recovery)<input id="su-em" name="email" type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)}/></label>
            <label htmlFor="su-pw">{tr('Password')}<span className="pw-field"><input id="su-pw" name="new-password" type={show ? 'text' : 'password'} autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)}/><button type="button" className="pw-toggle" onClick={() => setShow(v => !v)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}>{show ? <EyeOff size={17}/> : <Eye size={17}/>}</button></span></label>
            <div className="strength" aria-live="polite"><span className={`bar s${strength}`}><i/><i/><i/><i/></span><small>{password ? strengthText : '8+ characters with a letter and a number'}</small></div>
            <label htmlFor="su-pw2">{tr('Confirm password')}<input id="su-pw2" name="confirm-password" type={show ? 'text' : 'password'} autoComplete="new-password" value={pw2} onChange={e => setPw2(e.target.value)}/></label>
            <p className="login-help">{SERVER_AUTH ? 'Your password is stored securely on the server. Use a password you do not use anywhere else.' : 'Your account is currently stored in this browser only. Do not reuse a password from another site.'}</p>
          </>}
          {(error || locked) && <p className="login-error" role="alert"><AlertTriangle size={15}/> {locked ? `Too many failed attempts. Try again in ${secondsLeft} s.` : error}</p>}
          <button className="gov-btn primary" type="submit" disabled={locked || busy}>{busy ? 'Please wait…' : tr(mode === 'signin' ? 'Sign in' : mode === 'forgot' ? 'Send reset link' : mode === 'reset' ? 'Set new password' : 'Create account')}</button>
        </form>
        {mode === 'signin' && <p className="login-help">{portal === 'public' ? 'Staff and administrators: choose the Staff or Administrator tab. Staff and administrators have their own tabs.' : 'Staff and administrator accounts are created by an administrator. If you cannot recover access, ask them to reset it.'}{SERVER_AUTH && <> <button type="button" className="link-btn" onClick={() => switchMode('forgot')}>{tr('Forgot password?')}</button></>}</p>}
        {(mode === 'forgot' || mode === 'reset') && <p className="login-help"><button type="button" className="link-btn" onClick={() => switchMode('signin')}>{tr('Back to sign in')}</button></p>}
        <div className="citizen-note"><Users size={16}/><span>{tr('You can browse without an account.')}</span><button type="button" onClick={onPublic}>{tr('Continue as guest')}</button></div>
      </section>

      <aside className="login-side" aria-labelledby="auth-h">
        <h2 id="auth-h">A dashboard for each authority</h2>
        <ul>{authorities.map(a => <li key={a.role}><b>{a.role}</b><small>{a.who}</small><ul>{a.can.map(c => <li key={c}><Check size={13}/>{c}</li>)}</ul></li>)}</ul>
      </aside>
    </div>

  </div>
}

export type NewStaff = { id: string; name: string; title: string; role: Exclude<AccountRole, 'citizen'>; password: string }

export function AccessAdmin({ accounts, audit, session, onToggle, onCreate }: { accounts: Account[]; audit: AuditEntry[]; session: Session; onToggle: (id: string) => void; onCreate: (staff: NewStaff) => Promise<Result> }) {
  const [form, setForm] = useState<NewStaff>({ id: '', name: '', title: '', role: 'field', password: '' })
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [resetId, setResetId] = useState<string | null>(null)
  const [resetPw, setResetPw] = useState('')
  async function doReset(event: FormEvent) {
    event.preventDefault()
    if (!resetId) return
    const res = await apiResetPassword(resetId, resetPw)
    if (res.ok) { setMsg({ ok: true, text: `Password for ${resetId} reset. They must choose a new one at next sign-in; share the temporary password through a secure channel.` }); setResetId(null); setResetPw('') }
    else setMsg({ ok: false, text: res.message })
  }
  const set = (patch: Partial<NewStaff>) => setForm(f => ({ ...f, ...patch }))
  async function create(event: FormEvent) {
    event.preventDefault()
    const result = await onCreate(form)
    if (result.ok) { setMsg({ ok: true, text: `Account ${form.id.trim().toUpperCase()} created. Share the temporary password through a secure channel.` }); setForm({ id: '', name: '', title: '', role: 'field', password: '' }) }
    else setMsg({ ok: false, text: result.message })
  }
  return <section className="portal-card access-admin" aria-labelledby="access-h">
    <div className="portal-card-heading"><div><span className="eyebrow">USER ACCESS</span><h2 id="access-h">Accounts and sign-in log</h2><p>Create staff accounts, or disable one to stop it signing in. Accounts are stored in this browser until the server is connected.</p></div></div>
    <div className="table-scroll"><table className="demo-table"><thead><tr><th>User ID</th><th>Name</th><th>Dashboard</th><th>Status</th><th>Last sign-in</th><th><span className="sr-only">Action</span></th></tr></thead><tbody>
      {accounts.map(a => <tr key={a.id}><td><code>{a.id}</code></td><td>{a.name}<small>{a.title}</small></td><td>{roleLabel[a.role]}</td><td><i className={`chip ${a.disabled ? 'off' : 'ok'}`}>{a.disabled ? 'Disabled' : 'Active'}</i></td><td>{a.lastSignIn ?? '—'}</td><td>{a.id === session.id ? <small>You</small> : <><button type="button" className="mini-btn" onClick={() => onToggle(a.id)}>{a.disabled ? 'Enable' : 'Disable'}</button>{SERVER_AUTH && <button type="button" className="mini-btn" onClick={() => { setResetId(a.id); setResetPw('') }}>Reset password</button>}</>}</td></tr>)}
    </tbody></table></div>
    {resetId && <form className="staff-form" onSubmit={doReset} noValidate><label htmlFor="rs-pw">New temporary password for {resetId}<input id="rs-pw" type="text" autoComplete="off" value={resetPw} onChange={e => setResetPw(e.target.value)}/></label><button className="gov-btn primary" type="submit">Reset password</button><button className="gov-btn" type="button" onClick={() => setResetId(null)}>Cancel</button></form>}
    <h3 className="audit-h">Create a staff account</h3>
    <form className="staff-form" onSubmit={create} noValidate>
      <label htmlFor="st-id">{tr('User ID')}<input id="st-id" value={form.id} onChange={e => set({ id: e.target.value })} placeholder="EMP-3001" autoCapitalize="characters"/></label>
      <label htmlFor="st-name">{tr('Full name')}<input id="st-name" value={form.name} onChange={e => set({ name: e.target.value })}/></label>
      <label htmlFor="st-title">Job title<input id="st-title" value={form.title} onChange={e => set({ title: e.target.value })} placeholder="Field Technician"/></label>
      <label htmlFor="st-role">Dashboard<select id="st-role" value={form.role} onChange={e => set({ role: e.target.value as NewStaff['role'] })}><option value="field">Employee</option><option value="supervisor">Supervisor</option><option value="admin">Administrator</option></select></label>
      <label htmlFor="st-pw">Temporary password<input id="st-pw" type="text" autoComplete="off" value={form.password} onChange={e => set({ password: e.target.value })}/></label>
      <button className="gov-btn primary" type="submit">Create account</button>
    </form>
    {msg && <p className={msg.ok ? 'login-notice' : 'login-error'} role="status">{msg.text}</p>}
    <h3 className="audit-h">Recent activity</h3>
    {audit.length === 0 ? <p className="audit-empty">No activity yet.</p> : <ol className="audit-list">{audit.slice(0, 10).map((e, i) => <li key={i}><time>{e.at}</time><code>{e.id}</code><span className={`chip ${e.event === 'Signed in' || e.event === 'Account created' ? 'ok' : e.event === 'Failed attempt' || e.event === 'Locked' ? 'warn' : 'info'}`}>{e.event}</span>{e.detail && <small>{e.detail}</small>}</li>)}</ol>}
  </section>
}

export function ChangePassword({ onChange }: { onChange: (current: string, next: string) => Promise<Result> }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (next !== again) return setMsg({ ok: false, text: 'The new passwords do not match.' })
    const result = await onChange(current, next)
    if (result.ok) { setMsg({ ok: true, text: 'Password changed.' }); setCurrent(''); setNext(''); setAgain('') } else setMsg({ ok: false, text: result.message })
  }
  return <section className="portal-card access-admin" aria-labelledby="pw-h">
    <div className="portal-card-heading"><div><span className="eyebrow">YOUR ACCOUNT</span><h2 id="pw-h">Change password</h2><p>Use at least 8 characters with a letter and a number.</p></div></div>
    <form className="staff-form" onSubmit={submit} noValidate>
      <label htmlFor="cp-cur">Current password<input id="cp-cur" type="password" autoComplete="current-password" value={current} onChange={e => setCurrent(e.target.value)}/></label>
      <label htmlFor="cp-new">New password<input id="cp-new" type="password" autoComplete="new-password" value={next} onChange={e => setNext(e.target.value)}/></label>
      <label htmlFor="cp-again">Confirm new password<input id="cp-again" type="password" autoComplete="new-password" value={again} onChange={e => setAgain(e.target.value)}/></label>
      <button className="gov-btn primary" type="submit">Change password</button>
    </form>
    {msg && <p className={msg.ok ? 'login-notice' : 'login-error'} role="status">{msg.text}</p>}
  </section>
}
