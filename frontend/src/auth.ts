// Browser-side authentication. Accounts and sessions live in this browser, so this is not a substitute for server-side security:
// anyone with access to the page can read or change them. Real deployments need a server (hashed passwords, signed sessions, HTTPS).
import type { PortalRole } from './PortalViews'

export type AccountRole = 'citizen' | Exclude<PortalRole, 'public'>
export type Account = { id: string; name: string; title: string; role: AccountRole; hash: string; disabled?: boolean; lastSignIn?: string; provider?: 'password' | 'google' }
export type Session = { id: string; name: string; title: string; role: AccountRole; signedInAt: number }
export type AuditEntry = { at: string; id: string; event: 'Signed in' | 'Signed out' | 'Failed attempt' | 'Locked' | 'Session expired' | 'Account changed' | 'Account created'; detail?: string }

const SALT = 'jalsetu-demo-v1'
/** Bootstrap administrator. Sign in once, change the password, then create real staff accounts from the Admin page. */
export const seedAccounts: Account[] = [
  { id: 'ADM-0001', name: 'System Administrator', title: 'Administrator', role: 'admin', hash: '1bf0c05e80599d0446577ff5fc40f677ef9f5df5c0ed3907433b32fd9012dd86', provider: 'password' },
]

export type PortalTab = 'public' | 'staff' | 'admin'
export const portalOf = (role: AccountRole): PortalTab => role === 'citizen' ? 'public' : role === 'admin' ? 'admin' : 'staff'
export const portalName: Record<PortalTab, string> = { public: 'Citizen', staff: 'Staff', admin: 'Administrator' }

export const roleLabel: Record<PortalRole | AccountRole, string> = { public: 'Public', citizen: 'Citizen', field: 'Employee', supervisor: 'Supervisor', admin: 'Administrator' }
export const IDLE_LIMIT_MS = 20 * 60 * 1000
export const MAX_ATTEMPTS = 5
export const LOCK_MS = 30 * 1000

export async function hashPassword(id: string, password: string) {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error('Secure hashing is unavailable in this browser context.')
  const bytes = new TextEncoder().encode(`${SALT}:${id}:${password}`)
  const digest = await subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('')
}

const STAFF_ID = /^[A-Za-z]{2,5}-\d{3,6}$/
export const normalizeId = (id: string) => { const t = id.trim(); return STAFF_ID.test(t) ? t.toUpperCase() : t.toLowerCase() }
/** A citizen's chosen ID: 4 to 30 letters, digits, dot, dash or underscore; it cannot look like a staff ID. */
export const isUserId = (v: string) => /^[a-z0-9][a-z0-9._-]{3,29}$/.test(v) && !STAFF_ID.test(v)
/** Returns a problem with the password, or '' when it is acceptable. */
export function passwordProblem(pw: string, id: string) {
  if (pw.length < 8) return 'Use at least 8 characters.'
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Include at least one letter and one number.'
  if (pw.toLowerCase().includes(id.split('@')[0].toLowerCase()) && id.length > 2) return 'The password should not contain your user ID.'
  return ''
}
export function passwordStrength(pw: string) { let n = 0; if (pw.length >= 8) n++; if (pw.length >= 12) n++; if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) n++; if (/\d/.test(pw)) n++; if (/[^A-Za-z0-9]/.test(pw)) n++; return Math.min(4, n) }

export type LoginResult = { ok: true; account: Account } | { ok: false; reason: 'invalid' | 'disabled' | 'empty' }
export async function checkLogin(accounts: Account[], id: string, password: string): Promise<LoginResult> {
  const cleanId = normalizeId(id)
  if (!cleanId || !password) return { ok: false, reason: 'empty' }
  const hash = await hashPassword(cleanId, password)
  const account = accounts.find(a => a.id === cleanId)
  // Same message for an unknown ID and a wrong password, so IDs cannot be guessed from the response.
  if (!account || account.hash !== hash) return { ok: false, reason: 'invalid' }
  if (account.disabled) return { ok: false, reason: 'disabled' }
  return { ok: true, account }
}

const KEY = 'jalsetu-session'
export function loadSession(): Session | null {
  try { const raw = sessionStorage.getItem(KEY); if (!raw) return null; const s = JSON.parse(raw) as Session; return Date.now() - s.signedInAt < 8 * 60 * 60 * 1000 ? s : null } catch { return null }
}
export function saveSession(s: Session | null) { try { s ? sessionStorage.setItem(KEY, JSON.stringify(s)) : sessionStorage.removeItem(KEY) } catch { /* storage unavailable */ } }

const REG_KEY = 'jalsetu-registered'
/** Accounts created through sign-up or by an administrator, plus any password changes. Only salted hashes are stored, and only in this browser. */
/** Seed accounts merged with anything saved in this browser; saved copies win. */
export function loadAccounts(): Account[] { const saved = loadRegistered(); return [...seedAccounts.filter(s => !saved.some(x => x.id === s.id)), ...saved] }
export function loadRegistered(): Account[] { try { const raw = localStorage.getItem(REG_KEY); return raw ? (JSON.parse(raw) as Account[]) : [] } catch { return [] } }
export function saveRegistered(all: Account[]) { try { localStorage.setItem(REG_KEY, JSON.stringify(all)) } catch { /* storage unavailable */ } }
