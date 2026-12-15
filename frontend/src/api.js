// One place for all calls to Spring Boot. The token is added automatically.
const TOKEN_KEY = 'lr_token'
const BASE = import.meta.env.VITE_API_URL || ''

export const getToken = () => localStorage.getItem(TOKEN_KEY)
export const setToken = (t) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY))

// ---- Friendly error messages -------------------------------------------------
// Visitors should never see raw JSON or stack traces. The original text still goes to the console.
const WAKING = 'The server is waking up (free hosting sleeps when nobody uses it). Please wait about a minute and try again.'

export function friendlyMessage(status, raw) {
  if (!status || status === 502 || status === 503 || status === 504) return WAKING
  if (status === 401) return 'Your session has expired. Please log in again.'
  if (status === 403) return "You don't have access to this yet. Join the course from the Catalog first."
  if (status === 404) return "We couldn't find this. It may have been removed. Please refresh the page."
  if (status === 429) return 'Too many requests at once. Please wait a moment and try again.'
  if (status >= 500) return 'Something went wrong on our side. Please try again in a moment.'
  return raw || `Request failed (${status})`   // 400s: Spring's own message is already readable
}

// Error events inside the chat stream have no status code, only text
export function friendlyChatError(raw) {
  if (raw) console.warn('[chat] ' + raw)
  if (/502|503|504|timed? ?out|I\/O error|connect|refused|reset|unavailable/i.test(raw || '')) {
    return 'The AI tutor is waking up (free hosting sleeps when idle). Please ask again in about 30 seconds.'
  }
  return 'The answer could not be generated. Please try again.'
}

// Spring sometimes forwards the AI service's JSON as text: '{"error":"NOT_FOUND","message":"..."}'
function extractMessage(data) {
  let msg = data?.message || data?.detail || data?.title || ''
  if (typeof msg === 'string' && msg.trim().startsWith('{')) {
    try { msg = JSON.parse(msg).message || msg } catch { /* keep as is */ }
  }
  return msg
}

function fail(status, raw) {
  if (raw) console.warn(`[api] ${status}: ${raw}`)
  const error = new Error(friendlyMessage(status, raw))
  error.status = status
  error.raw = raw
  return error
}

// fetch() only throws when the server can't be reached at all (asleep, offline, CORS)
async function send(path, options) {
  try {
    return await fetch(`${BASE}/api${path}`, options)
  } catch {
    throw fail(0, 'Server not reachable')
  }
}

// Fire-and-forget call that starts waking a sleeping backend (any answer, even 401, wakes it)
export function wakeUp() {
  fetch(`${BASE}/api/courses/catalog`).catch(() => {})
}
// -----------------------------------------------------------------------------

export async function api(path, { method = 'GET', body, form } = {}) {
  const headers = {}
  const token = getToken()
  if (token) headers.Authorization = `Bearer ${token}`
  if (body) headers['Content-Type'] = 'application/json'

  const res = await send(path, {
    method,
    headers,
    body: form ?? (body ? JSON.stringify(body) : undefined),   // form = FormData for file uploads
  })

  if (res.status === 204) return null
  const data = await res.json().catch(() => null)
  if (!res.ok) throw fail(res.status, extractMessage(data))
  return data
}

export async function apiStream(path, body, onEvent) {
  const token = getToken()
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`

  const res = await send(path, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const data = await res.json().catch(() => null)
    throw fail(res.status, extractMessage(data))
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const events = buffer.split('\n\n')       // a blank line ends one event
    buffer = events.pop()                      // keep the unfinished part for the next round
    for (const e of events) {
      const line = e.split('\n').find((l) => l.startsWith('data:'))
      if (line) onEvent(JSON.parse(line.slice(5)))
    }
  }
}
