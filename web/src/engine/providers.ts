/** Remote music-generation provider layer.
 *
 *  The browser never holds an upstream API key. It talks to a small
 *  serverless proxy (see proxy/) over a provider-agnostic protocol:
 *
 *    POST {base}/generate  -> { task_id }
 *    GET  {base}/task?id=  -> { status, progress?, tracks?, error? }
 *    GET  {base}/audio?id= -> audio bytes
 *
 *  The proxy translates that protocol to whichever licensed upstream REST
 *  gateway is configured in its own environment variables. */
import type { MusicBrief } from '../types'

export interface ProviderInfo {
  id: string
  label: string
  description: string
  /** Shown in the UI; factual, not promotional. */
  notes: string
}

export const PROVIDERS: ProviderInfo[] = [
  { id: 'local', label: '本地程序化合成', description: '浏览器内生成，无网络请求', notes: '离线可用；音色为程序化器乐模板' },
  { id: 'suno-gateway', label: 'Suno 网关', description: '经代理调用授权 REST 网关', notes: '需配置网关密钥；按次计费，注册额度可用于联调' },
  { id: 'ace-step', label: 'ACE-Step', description: '经代理调用 ACE-Step 模型', notes: 'Apache 2.0 可商用；支持精确时长，按秒计费' },
]

export const getProvider = (id: string) => PROVIDERS.find(p => p.id === id) || PROVIDERS[0]

export interface RemoteTask {
  task_id: string
  status: 'queued' | 'running' | 'succeeded' | 'failed'
  progress?: number
  tracks?: { id: string; duration?: number; title?: string }[]
  error?: string
}

export interface RemoteResult {
  blob: Blob
  duration: number
  format: string
  taskId: string
  trackId: string
}

export interface GenerateOptions {
  base: string
  provider: string
  brief: MusicBrief
  prompt: string
  onProgress?: (p: number, status: string) => void
  signal?: AbortSignal
}

const SETTINGS_KEY = 'frametune_provider_v1'
export interface ProviderSettings { base: string; provider: string }

export function loadSettings(): ProviderSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    if (raw) {
      const s = JSON.parse(raw) as ProviderSettings
      if (s && typeof s.base === 'string' && typeof s.provider === 'string') return s
    }
  } catch { /* storage blocked */ }
  return { base: '', provider: 'local' }
}

export function saveSettings(s: ProviderSettings) {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)) } catch { /* storage blocked */ }
}

const baseOf = (base: string) => base.replace(/\/+$/, '')
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init)
  if (!r.ok) {
    let msg = `HTTP ${r.status}`
    try {
      const body = await r.json() as { error?: string; message?: string }
      if (body.error || body.message) msg = body.error || body.message || msg
    } catch { /* non-JSON error */ }
    throw new Error(msg)
  }
  return r.json() as Promise<T>
}

/** Health check used by the settings panel; never exposes upstream keys. */
export async function probeProxy(base: string): Promise<{ ok: boolean; provider?: string; message: string }> {
  if (!base) return { ok: false, message: '未配置代理地址' }
  try {
    const r = await fetch(baseOf(base) + '/health', { signal: AbortSignal.timeout(8000) })
    if (!r.ok) return { ok: false, message: `代理返回 HTTP ${r.status}` }
    const d = await r.json() as { provider?: string; configured?: boolean }
    return { ok: true, provider: d.provider, message: d.configured ? '代理就绪，密钥已配置' : '代理在线，但未配置上游密钥' }
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : '代理不可达' }
  }
}

const STYLE_EN: Record<string, string> = {
  default: 'soft instrumental, ambient pad, gentle arpeggio',
  ambient: 'ambient, atmospheric, slow evolving textures',
  piano: 'solo piano, minimal, intimate',
  jazz: 'jazz, brushed drums, walking bass, warm piano',
  lofi: 'lo-fi hip hop, mellow keys, dusty drums',
  electronic: 'electronic, synth arpeggio, driving beat',
  folk: 'acoustic folk, fingerstyle guitar, warm',
  cinematic: 'cinematic score, strings, gradual build',
  rock: 'rock, electric guitar, steady drums',
  classical: 'chamber classical, strings, piano',
}

/** Turn a MusicBrief into upstream-neutral generation parameters.
 *  Style, mood, tempo and duration all come from the resolved intent, so
 *  prompt changes reach the upstream model instead of only the local engine. */
export function briefToRequest(brief: MusicBrief, prompt: string) {
  const duration = Math.max(5, Math.min(240, Math.round(brief.duration)))
  const text = [
    prompt || brief.generation_prompt,
    `风格 ${brief.style_label}，情绪 ${brief.mood}，${brief.bpm} BPM，时长 ${duration} 秒`,
    `配器：${(brief.instrumentation || []).join('、') || '器乐'}`,
    '纯器乐，无人声，用于视频配乐',
  ].join('；')
  return {
    prompt: text,
    tags: [STYLE_EN[brief.style] || STYLE_EN.default, brief.mood, 'instrumental',
      'background score'].filter(Boolean).join(', ').slice(0, 400),
    style: brief.style_label,
    style_key: brief.style,
    mood: brief.mood,
    bpm: brief.bpm,
    duration,
    instrumental: true,
    instrumentation: brief.instrumentation,
    energy: brief.energy,
    accent_times: brief.accent_times,
    shot_density: brief.shot_density,
  }
}

const MAX_POLLS = 180
const POLL_MS = 2000

/** Submit, poll and download the finished audio as a Blob. */
export async function generateRemote(o: GenerateOptions): Promise<RemoteResult> {
  const base = baseOf(o.base)
  if (!base) throw new Error('未配置代理地址')
  const submitted = await req<{ task_id: string }>(base + '/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: o.provider, ...briefToRequest(o.brief, o.prompt) }),
    signal: o.signal,
  })
  const taskId = submitted.task_id
  if (!taskId) throw new Error('代理未返回任务 ID')

  let task: RemoteTask = { task_id: taskId, status: 'queued' }
  for (let i = 0; i < MAX_POLLS; i++) {
    if (o.signal?.aborted) throw new Error('生成已取消')
    task = await req<RemoteTask>(base + '/task?id=' + encodeURIComponent(taskId), { signal: o.signal })
    o.onProgress?.(task.progress ?? Math.min(95, Math.round((i / MAX_POLLS) * 100)), task.status)
    if (task.status === 'succeeded') break
    if (task.status === 'failed') throw new Error(task.error || '上游生成失败')
    await sleep(POLL_MS)
  }
  if (task.status !== 'succeeded') throw new Error('生成超时，请稍后重试')

  const track = (task.tracks || [])[0]
  if (!track) throw new Error('上游未返回音频')
  const audio = await fetch(base + '/audio?id=' + encodeURIComponent(track.id), { signal: o.signal })
  if (!audio.ok) throw new Error(`音频取回失败 HTTP ${audio.status}`)
  const blob = await audio.blob()
  if (blob.size < 1024) throw new Error('音频文件异常')

  const type = audio.headers.get('Content-Type') || ''
  const format = type.includes('wav') ? 'wav' : type.includes('mpeg') || type.includes('mp3') ? 'mp3'
    : type.includes('mp4') || type.includes('m4a') ? 'm4a' : 'mp3'
  return { blob, duration: track.duration || o.brief.duration, format, taskId, trackId: track.id }
}
