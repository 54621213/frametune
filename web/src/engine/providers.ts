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
  { id: 'kie', label: 'Kie.ai · 站点试用', description: 'V6 器乐生成', notes: '将原文和修改要求作为风格描述发送给 Kie.ai。每次提交预留 1 次全站共享额度，无需填写密钥。' },
  { id: 'musicgpt', label: 'MusicGPT · 站点试用', description: 'MusicAI 器乐生成', notes: '将原文和修改要求发送给 MusicGPT，时长由模型决定。每次提交预留 1 次全站共享额度。' },
  { id: 'ace-public', label: 'ACE-Step 1.5 · 免费额度', description: 'Hugging Face 官方公开空间', notes: '仅发送配乐提示词与音乐参数。免费额度、排队和访问限制由 Hugging Face 决定，失败不会自动转到付费服务。' },
  { id: 'suno-gateway', label: 'Suno 网关', description: '经代理调用授权 REST 网关', notes: '需自备授权网关，费用按服务商条款执行' },
  { id: 'ace-step', label: 'ACE-Step · 自部署网关', description: '经代理调用 ACE-Step 模型', notes: '需另行部署代理并配置上游服务' },
]

export const getProvider = (id: string) => PROVIDERS.find(p => p.id === id) || PROVIDERS[0]
export const isTrial = (id: string) => id === 'kie' || id === 'musicgpt'
export const siteProxy = 'https://frametune-proxy.vercel.app'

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
export async function probeProxy(base: string, provider: string): Promise<{ ok: boolean; message: string }> {
  if (!base) return { ok: false, message: '未配置代理地址' }
  try {
    const r = await fetch(baseOf(base) + '/health', { signal: AbortSignal.timeout(8000) })
    if (!r.ok) return { ok: false, message: `代理返回 HTTP ${r.status}` }
    const d = await r.json() as { providers?: Record<string,boolean>; remaining?: Record<string,number>; enabled?: Record<string,boolean>; configured?: boolean }
    if (isTrial(provider)) {
      const n = d.remaining?.[provider] ?? 0
      if (d.providers?.[provider] && n > 0) return { ok: true, message: '全站试用还剩 ' + n + ' 次，最终以提交时为准。' }
      const reason = d.enabled?.[provider] ? '试用次数已用完' : '暂未开放试用'
      return { ok: false, message: getProvider(provider).label.split(' · ')[0] + ' ' + reason + '。可切换到 ACE-Step 或本地合成。' }
    }
    const ok = !!(d.providers?.[provider] ?? d.configured)
    return { ok, message: ok ? '代理就绪，服务已配置' : '代理在线，所选服务未配置' }
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : '代理不可达' }
  }
}

const STYLE_EN: Record<string, string> = {
  default: 'light acoustic underscore', ambient: 'ambient, spacious evolving textures',
  piano: 'intimate piano score', jazz: 'jazz, syncopated swing, rich seventh chords',
  lofi: 'lo-fi hip hop, mellow dusty texture', electronic: 'electronic, pulsing arpeggios',
  folk: 'acoustic folk, intimate live room', cinematic: 'cinematic orchestral score, wide dynamics',
  rock: 'rock, gritty riffs', classical: 'chamber classical, expressive legato',
  guofeng: 'traditional Chinese instrumental, pentatonic ornaments',
  bossa: 'bossa nova, gentle syncopation', synthwave: 'retro synthwave, analog textures',
  funk: 'funk, tight syncopated groove', pop: 'modern pop, clear melodic motif',
}
const EN: Record<string, string> = {
  钢琴:'piano', 电钢琴:'electric piano', 木吉他:'acoustic guitar', 电吉他:'electric guitar',
  古筝:'guzheng', 古琴:'guqin', 二胡:'erhu', 琵琶:'pipa', 笛子:'dizi', 弦乐:'strings',
  小提琴:'violin', 大提琴:'cello', 低音提琴:'double bass', 萨克斯:'saxophone', 笛:'flute',
  贝斯:'bass', 轻打击:'light percussion', 轻鼓点:'subtle drums', 鼓组:'drums and percussion',
  电子鼓:'drum machine', 柔和鼓组:'soft drums', 刷镲:'brushed cymbals', 定音鼓:'timpani',
  合成器:'synth', 铺底合成器:'synth pad', 低音合成器:'synth bass', 长笛:'flute',
  铜管:'brass', 木管:'woodwinds', 竖琴:'harp', 氛围音景:'soundscape', 琶音器:'arpeggiator',
  拨弦:'plucked strings', 黑胶噪点:'vinyl texture', 静谧:'serene', 空灵:'ethereal',
  明亮:'bright', 温暖:'warm', 冷色调:'cool', 暗调:'dark', 治愈:'soothing', 阳光:'sunny',
  悲伤:'sad', 忧伤:'melancholic', 怀旧:'nostalgic', 安静:'quiet', 轻快:'upbeat', 开阔:'expansive',
  自然:'organic', 希望:'hopeful', 鲜活:'vivid', 孤独:'lonely', 轻松:'relaxed', 舒缓:'calm',
  高反差:'dramatic', 紧张:'tense', 动感:'energetic', 悬疑:'suspenseful', 低饱和:'muted',
}
const translate = (x: string) => EN[x] || x
export function promptFor(b: MusicBrief, provider: string) {
  if (provider === 'local' || !b.cloud_prompt) return b.generation_prompt
  if (provider === 'ace-public') return ['Original instrumental background score', b.cloud_prompt,
    ...b.exclusions.map(x => 'no ' + translate(x)), 'no vocals'].join('\n')
  return b.cloud_prompt
}
export function captionFor(b: MusicBrief) {
  const contour = { build: 'sparse intro, gradual crescendo into the second half',
    ease: 'gradually thin out and soften in the second half', steady: 'steady dynamics with space for dialogue' }
  return ['Original instrumental background score', STYLE_EN[b.style], ...b.details, b.instrumentation.map(translate).join(', '),
    b.mood.split('、').map(translate).join(', '), b.bpm + ' BPM', b.mode + ' key',
    b.energy < 0.45 ? 'delicate' : b.energy > 0.7 ? 'energetic' : 'balanced dynamics',
    contour[b.contour], b.accent_times.length ? 'subtle transitions near ' + b.accent_times.join('s, ') + 's' : '',
    'natural resolving ending', 'no vocals', ...b.exclusions.map(x => 'no ' + translate(x)),
  ].filter(Boolean).join(', ')
}

export function briefToRequest(brief: MusicBrief, prompt: string) {
  const duration = Math.round(brief.duration)
  const tags = captionFor(brief)
  return {
    prompt: prompt || brief.generation_prompt,
    tags: tags.slice(0,400),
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
const POLL_MS = 3000

/** Submit, poll and download the finished audio as a Blob. */
export async function generateRemote(o: GenerateOptions): Promise<RemoteResult> {
  const base = baseOf(o.base)
  if (!base) throw new Error('未配置代理地址')
  const trial = isTrial(o.provider)
  if (trial && o.prompt.length > 999) throw new Error('完整提示词超过 999 个字符，请精简描述后再试。未提交生成。')
  const payload = trial
    ? { prompt: o.prompt, duration: Math.round(o.brief.duration), exclude: o.brief.exclusions.map(translate) }
    : briefToRequest(o.brief, o.prompt)
  const submitted = await req<{ task_id: string }>(base + '/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: o.provider, ...payload }),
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
