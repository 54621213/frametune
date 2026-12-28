/** FrameTune generation proxy - platform-neutral Web-standard handler.
 *
 *  Deployed as a Cloudflare Worker (worker.js) or a Vercel function
 *  (vercel/api/frame.js). Upstream credentials live only in environment
 *  variables; the browser never receives them.
 *
 *  Provider-agnostic protocol:
 *    GET  /health            -> { configured, provider }
 *    POST /generate          -> { task_id }
 *    GET  /task?id=...       -> { status, progress?, tracks?, error? }
 *    GET  /audio?id=...      -> audio bytes
 *
 *  Upstream adapters are configured by environment variables so the proxy
 *  works with any REST gateway that uses a Bearer key and an async task API.
 *  No browser-session cookies, no headless automation, no captcha bypass. */

import { availability, cloudRoute, isCloud, limitFor } from './cloud.js'

const JSON_HEADERS = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8' }

function cors(env) {
  return {
    'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
  }
}
const json = (body, status, env) => new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...cors(env) } })

const b64 = o => btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const unb64 = s => {
  try { return JSON.parse(decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))))) }
  catch { return null }
}

/** One adapter shape for every licensed upstream gateway. */
function config(provider, env) {
  if (provider === 'suno-gateway') return {
    base: (env.SUNO_API_BASE || 'https://api.reapi.ai/v1').replace(/\/+$/, ''),
    key: env.SUNO_API_KEY,
    submit: env.SUNO_SUBMIT_PATH || '/audio/generations',
    query: env.SUNO_QUERY_PATH || '/tasks/{id}',
    model: env.SUNO_MODEL || 'suno-music',
    audioPath: env.SUNO_AUDIO_PATH || '',
  }
  if (provider === 'ace-step') return {
    base: (env.ACE_STEP_BASE || '').replace(/\/+$/, ''),
    key: env.ACE_STEP_KEY,
    submit: env.ACE_STEP_SUBMIT_PATH || '/generate',
    query: env.ACE_STEP_QUERY_PATH || '/task/{id}',
    model: env.ACE_STEP_MODEL || 'ace-step',
    audioPath: env.ACE_STEP_AUDIO_PATH || '',
  }
  return null
}

function headers(c) {
  const h = { 'Content-Type': 'application/json', 'Accept': 'application/json' }
  if (c.key) h.Authorization = 'Bearer ' + c.key
  return h
}

/** Pull common fields out of differing gateway schemas. */
const first = (...v) => v.find(x => x !== undefined && x !== null && x !== '')
const obj = v => (v && typeof v === 'object' && !Array.isArray(v)) ? v : {}
function taskId(d, c) {
  return String(first(d.task_id, d.taskId, d.id, d.job_id, obj(d.data).task_id, obj(d.data).id, obj(d.data).job_id) || '')
}
function statusOf(d) {
  const raw = String(first(d.status, d.state, obj(d.data).status, obj(d.data).state, d.task_status) || '').toLowerCase()
  if (['succeeded', 'success', 'completed', 'complete', 'finished', 'done', 'success'].includes(raw)) return 'succeeded'
  if (['failed', 'error', 'failure', 'cancelled', 'canceled', 'rejected'].includes(raw)) return 'failed'
  if (['running', 'processing', 'in_progress', 'generating', 'pending', 'started'].includes(raw)) return 'running'
  return 'queued'
}
function tracksOf(d) {
  const root = obj(d)
  const inner = obj(root.data)
  const arr = first(root.tracks, root.clips, root.songs, root.output, root.results,
    inner.tracks, inner.clips, inner.songs, inner.output, inner.results,
    Array.isArray(root.data) ? root.data : null, Array.isArray(root.output) ? root.output : null) || []
  return (Array.isArray(arr) ? arr : [arr]).map(t => {
    const x = obj(t)
    return {
      id: String(first(x.id, x.clip_id, x.custom_id, x.track_id, x.task_id) || ''),
      audio: String(first(x.audio_url, x.audioUrl, x.audio, x.url, x.stream_url, x.play_url, x.source_audio_url) || ''),
      duration: Number(first(x.duration, x.audio_duration, x.length) || 0) || undefined,
      title: String(first(x.title, x.name) || ''),
    }
  }).filter(t => t.id || t.audio)
}
function errorOf(d) {
  const s = String(first(d.error, d.message, d.detail, obj(d.data).error, obj(d.data).message) || '')
  return s.length > 200 ? s.slice(0, 200) : s
}

/** Only allow audio hosts belonging to configured upstreams or an allowlist. */
function audioAllowed(url, c, env) {
  let host = ''
  try { host = new URL(url).hostname } catch { return false }
  let baseHost = ''
  try { baseHost = new URL(c.base).hostname } catch { /* base may be a path template */ }
  const extra = (env.AUDIO_HOSTS || '').split(',').map(s => s.trim()).filter(Boolean)
  return (baseHost && host === baseHost) || extra.includes(host) || extra.includes('*')
}

const rate = new Map()
function limited(ip, env) {
  const cap = Number(env.RATE_LIMIT_PER_MIN || 30)
  const now = Date.now()
  const rec = rate.get(ip) || { n: 0, t: now }
  if (now - rec.t > 60000) { rec.n = 0; rec.t = now }
  rec.n++
  rate.set(ip, rec)
  if (rate.size > 5000) for (const [k, v] of rate) if (now - v.t > 60000) rate.delete(k)
  return rec.n > cap
}

async function upstreamFetch(c, path, init = {}) {
  const url = /^https?:\/\//.test(path) ? path : c.base + (path.startsWith('/') ? path : '/' + path)
  const r = await fetch(url, { ...init, headers: { ...headers(c), ...(init.headers || {}) }, signal: AbortSignal.timeout(30000) })
  if (!r.ok) throw new Error('upstream HTTP ' + r.status)
  return r.json()
}

function submitBody(c, body) {
  const tags = String(body.tags || [body.style, body.mood, (body.instrumentation || []).join(' '),
    body.instrumental ? 'instrumental' : ''].filter(Boolean).join(', ')).slice(0, 400)
  return {
    model: c.model,
    prompt: String(body.prompt || '').slice(0, 2000),
    tags,
    style: String(body.style || '').slice(0, 200),
    duration: Math.max(5, Math.min(240, Number(body.duration) || 30)),
    instrumental: body.instrumental !== false,
    bpm: Number(body.bpm) || undefined,
    custom_mode: true,
  }
}

/** @param {Request} request @param {object} env */
export async function handle(request, env = {}, ledger = null) {
  const url = new URL(request.url)
  const path = url.pathname.replace(/\/+$/, '') || '/'
  const suffix = path.split('/').pop()
  const C = cors(env)

  const origin = request.headers.get('origin')
  if (origin && env.ALLOWED_ORIGIN && env.ALLOWED_ORIGIN !== '*' && env.ALLOWED_ORIGIN !== origin) {
    return json({ error: 'origin not allowed' }, 403, env)
  }
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: C })
  const ip = (request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'local').split(',')[0]
  if (limited(ip, env)) return json({ error: 'rate limit exceeded' }, 429, env)

  if (suffix === 'health' || path === '/health') {
    const suno = config('suno-gateway', env)
    const ace = config('ace-step', env)
    let remaining
    try { remaining = await availability(env, ledger) }
    catch { return json({ error: '无法读取试用额度，已暂停提交。' }, 503, env) }
    const providers = { kie: remaining.kie > 0, musicgpt: remaining.musicgpt > 0,
      'suno-gateway': Boolean(suno.key && suno.base), 'ace-step': Boolean(ace.key && ace.base) }
    return json({ product: 'frametune-proxy', configured: Object.values(providers).some(Boolean),
      providers, remaining, enabled: { kie: !!limitFor('kie', env, ledger), musicgpt: !!limitFor('musicgpt', env, ledger) } }, 200, env)
  }

  if (suffix === 'generate' && request.method === 'POST') {
    let body
    try { body = await request.json() } catch { return json({ error: 'invalid JSON body' }, 400, env) }
    if (!body || typeof body.provider !== 'string') return json({ error: 'missing provider' }, 400, env)
    if (isCloud(body.provider)) {
      if (!origin || origin !== env.ALLOWED_ORIGIN || !request.headers.get('content-type')?.startsWith('application/json')) {
        return json({ error: 'origin or content type not allowed' }, 403, env)
      }
      return cloudRoute('generate', body, env, ledger, C)
    }
    const c = config(body.provider, env)
    if (!c || !c.key || !c.base) return json({ error: 'provider not configured' }, 400, env)
    try {
      const d = await upstreamFetch(c, c.submit, { method: 'POST', body: JSON.stringify(submitBody(c, body)) })
      const id = taskId(d, c)
      if (!id) return json({ error: 'upstream returned no task id' }, 502, env)
      return json({ task_id: b64({ p: body.provider, u: id }) }, 200, env)
    } catch (e) { return json({ error: 'submit failed: ' + (e.message || 'upstream error') }, 502, env) }
  }

  const id = url.searchParams.get('id') || ''
  if ((suffix === 'task' || suffix === 'audio') && id.startsWith('ft-')) {
    return cloudRoute(suffix, id, env, ledger, C)
  }

  if (suffix === 'task') {
    const t = unb64(url.searchParams.get('id') || '')
    if (!t || !t.p || !t.u) return json({ error: 'invalid task id' }, 400, env)
    const c = config(t.p, env)
    if (!c || !c.key || !c.base) return json({ error: 'provider not configured' }, 400, env)
    try {
      const d = await upstreamFetch(c, c.query.replace('{id}', encodeURIComponent(t.u)), { method: 'GET' })
      const status = statusOf(d)
      const tracks = status === 'succeeded' ? tracksOf(d) : []
      return json({ task_id: url.searchParams.get('id'), status, tracks: tracks.map(x => ({
        id: b64({ p: t.p, u: x.audio || x.id, d: x.duration || 0, a: Boolean(x.audio) }),
        duration: x.duration, title: x.title,
      })), error: status === 'failed' ? (errorOf(d) || 'upstream generation failed') : undefined }, 200, env)
    } catch (e) { return json({ error: 'poll failed: ' + (e.message || 'upstream error') }, 502, env) }
  }

  if (suffix === 'audio') {
    const t = unb64(url.searchParams.get('id') || '')
    if (!t || !t.p || !t.u) return json({ error: 'invalid audio id' }, 400, env)
    const c = config(t.p, env)
    if (!c || !c.key || !c.base) return json({ error: 'provider not configured' }, 400, env)
    let target = t.u
    if (!/^https?:\/\//.test(target)) {
      const tmpl = c.audioPath || '/audio/{id}'
      target = c.base + tmpl.replace('{id}', encodeURIComponent(t.u))
    }
    if (!audioAllowed(target, c, env)) return json({ error: 'audio host not allowed' }, 403, env)
    try {
      const r = await fetch(target, { redirect: 'error', headers: c.key && new URL(target).origin === new URL(c.base).origin ? { Authorization: 'Bearer ' + c.key } : {}, signal: AbortSignal.timeout(60000) })
      if (!r.ok) throw new Error('upstream HTTP ' + r.status)
      const buf = await r.arrayBuffer()
      return new Response(buf, { status: 200, headers: {
        'Content-Type': r.headers.get('Content-Type') || 'audio/mpeg',
        'Content-Length': String(buf.byteLength),
        'Cache-Control': 'private, max-age=3600', ...C,
      } })
    } catch (e) { return json({ error: 'audio fetch failed' }, 502, env) }
  }

  return json({ error: 'not found' }, 404, env)
}
