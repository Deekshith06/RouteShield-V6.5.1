export interface OperatorSession {
  access_token: string
  username: string
  role: string
  expires_at?: number
}

const SESSION_KEY = 'routeshield_operator_session_v1'
const SESSION_EVENT = 'routeshield-session-change'

export function getAuthSession(): OperatorSession | null {
  try {
    if (typeof sessionStorage === 'undefined') return null
    const raw = sessionStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<OperatorSession>
    if (!parsed || typeof parsed.access_token !== 'string' || typeof parsed.username !== 'string' || typeof parsed.role !== 'string') {
      return null
    }
    if (typeof parsed.expires_at === 'number' && parsed.expires_at * 1000 <= Date.now()) {
      sessionStorage.removeItem(SESSION_KEY)
      return null
    }
    return parsed as OperatorSession
  } catch {
    return null
  }
}

export function setAuthSession(session: OperatorSession): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(session))
    }
  } finally {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(SESSION_EVENT))
    }
  }
}

export function clearAuthSession(): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(SESSION_KEY)
    }
  } finally {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(SESSION_EVENT))
    }
  }
}

export function onAuthSessionChange(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener(SESSION_EVENT, callback)
  return () => window.removeEventListener(SESSION_EVENT, callback)
}
