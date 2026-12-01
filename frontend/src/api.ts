// Client for the server-side sign-in API. When VITE_API_URL is not set the portal falls back to browser-only accounts.
import type { AccountRole, PortalTab } from './auth'
import type { PortalTask } from './PortalViews'

export const AUTH_API = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(/\/$/, '')
// Server mode: VITE_API_URL points at a separate API, or VITE_SERVER_MODE=true when the API serves this site from the same address.
export const SERVER_AUTH = AUTH_API !== '' || import.meta.env.VITE_SERVER_MODE === 'true'

export type ApiUser = { id: string; name: string; title: string; role: AccountRole; disabled: boolean; lastSignIn: string | null; mustChange: boolean }
export type ApiAudit = { at: string; id: string; event: string; detail: string }
type Result<T> = { ok: true; data: T } | { ok: false; status: number; message: string }

let onUnauthorized: (() => void) | null = null
export const setUnauthorizedHandler = (fn: (() => void) | null) => { onUnauthorized = fn }

async function call<T>(path: string, init?: { method?: string; body?: unknown }): Promise<Result<T>> {
  try {
    const res = await fetch(`${AUTH_API}${path}`, {
      method: init?.method ?? (init?.body ? 'POST' : 'GET'),
      credentials: 'include',
      headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
      body: init?.body ? JSON.stringify(init.body) : undefined,
    })
    const text = await res.text()
    const data = text ? JSON.parse(text) : null
    if (res.ok) return { ok: true, data: data as T }
    const detail = data?.detail
    const message = typeof detail === 'string' ? detail : Array.isArray(detail) ? 'Please check the details you entered.' : 'Something went wrong. Try again.'
    if (res.status === 401 && !path.startsWith('/api/auth/login') && path !== '/api/auth/me') onUnauthorized?.()
    return { ok: false, status: res.status, message }
  } catch {
    return { ok: false, status: 0, message: 'Cannot reach the server. Check that the API is running and try again.' }
  }
}

export const apiMe = () => call<ApiUser>('/api/auth/me')
export const apiLogin = (identifier: string, password: string, portal: PortalTab) => call<ApiUser>('/api/auth/login', { body: { identifier, password, portal } })
export const apiRegister = (name: string, userId: string, password: string, email?: string) => call<ApiUser>('/api/auth/register', { body: { name, user_id: userId, password, email: email || null } })
export const apiForgot = (identifier: string) => call<{ ok: boolean; message: string }>('/api/auth/forgot', { body: { identifier } })
export const apiResetWithToken = (token: string, password: string) => call<{ ok: boolean; message: string }>('/api/auth/reset', { body: { token, password } })
export const apiSetEmail = (email: string) => call<{ ok: boolean; email: string | null }>('/api/auth/email', { body: { email } })
export const apiLogout = () => call<{ ok: boolean }>('/api/auth/logout', { method: 'POST', body: {} })
export const apiChangePassword = (current: string, next: string) => call<ApiUser>('/api/auth/change-password', { body: { current, new: next } })
export const apiUsers = () => call<ApiUser[]>('/api/admin/users')
export const apiCreateUser = (u: { name: string; title: string; role: string; id: string; password: string }) => call<ApiUser>('/api/admin/users', { body: u })
export const apiDisable = (id: string, disabled: boolean) => call<ApiUser>('/api/admin/users/disable', { body: { id, disabled } })
export const apiAudit = () => call<ApiAudit[]>('/api/admin/audit?limit=100')
export const apiStaff = () => call<{ id: string; name: string }[]>('/api/staff')
export const apiSensorSegments = () => call<unknown[]>('/api/sensors/segments')

export const apiOrders = () => call<PortalTask[]>('/api/work-orders')
export const apiCreateOrder = (o: { title: string; zone: string; employee_id: string; due: string; priority: string }) => call<PortalTask>('/api/work-orders', { body: o })
export const apiUpdateOrder = (id: string, patch: Partial<PortalTask>) => call<PortalTask>(`/api/work-orders/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch })
export const apiResetPassword = (id: string, password: string) => call<ApiUser>('/api/admin/users/reset-password', { body: { id, password } })
export const apiImportSegments = (format: 'csv' | 'geojson' | 'inp', content: string) => call<{ created: number; updated: number; error_count: number; errors: { row: number; reason: string }[] }>('/api/sensors/segments/import', { body: { format, content } })
