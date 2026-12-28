import type { RemoteResult } from './providers'

const SPACE = 'https://ace-music-ace-step-v1-5.hf.space'
const API = SPACE + '/gradio_api'
const CALL = API + '/call/generation_wrapper'
// User-supplied Spaces token. Memory only and scoped to the fixed HF origin.
let access = ''
export function setSpaceToken(token: string) { access = token.trim() }

const quota = 'ACE-Step 免费额度不足或请求过多，请稍后重试或切换本地合成。'
const unavailable = 'ACE-Step 空间未完成生成。可能是匿名额度受限或服务繁忙，可在「生成服务」中填写个人 Spaces 令牌或切换本地合成。'

async function request(url: string, signal: AbortSignal, init?: RequestInit) {
  if (new URL(url).origin !== SPACE) throw new Error('无效的 Hugging Face 地址')
  const headers = new Headers(init?.headers)
  if (access) headers.set('X-HF-Authorization', 'Bearer ' + access)
  const response = await fetch(url, { ...init, headers, signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' })
  if (response.status === 401 || response.status === 403) throw new Error('请检查 Hugging Face 令牌及 Spaces 调用权限。')
  if ([429, 402].includes(response.status)) throw new Error(quota)
  if (!response.ok) throw new Error(unavailable + ' HTTP ' + response.status)
  return response
}

type Parameter = { label: string; parameter_default: unknown }
async function schema(signal: AbortSignal): Promise<Parameter[]> {
  const info = await (await request(API + '/info', signal)).json()
  const params = info.named_endpoints?.['/generation_wrapper']?.parameters
  if (!Array.isArray(params) || !params.some(p => p.label === 'Prompt') ||
    !params.some(p => p.label === 'Audio Duration (seconds)')) throw new Error('ACE-Step 接口已变更，暂时无法生成。')
  return params
}

export async function probeAce() {
  try {
    await schema(AbortSignal.timeout(15000))
    return { ok: true, message: '公开接口可访问。剩余额度以实际提交为准。' }
  } catch { return { ok: false, message: unavailable } }
}

// Resolve the live Gradio schema by label. Do not depend on generated param_N names.
export function aceInputs(params: Parameter[], caption: string, bpm: number, duration: number, mode: string) {
  const fields: Record<string, unknown> = {
    'Song Description': '', Prompt: caption, Lyrics: '[Instrumental]',
    'BPM (optional)': bpm, 'Key Signature (optional)': mode ? (mode === 'minor' ? 'A minor' : 'C major') : '',
    'Time Signature (optional)': '', 'Audio Duration (seconds)': duration, 'batch size': 1,
    'Audio Codes': '', 'Audio Format': 'mp3', Thinking: false,
  }
  for (const label of ['Prompt', 'Lyrics', 'BPM (optional)', 'Audio Duration (seconds)', 'batch size', 'Audio Format']) {
    if (!params.some(p => p.label === label)) throw new Error('ACE-Step 接口已变更，未提交生成。')
  }
  return params.map(p => Object.prototype.hasOwnProperty.call(fields, p.label) ? fields[p.label] : p.parameter_default)
}

export async function readEvents(res: Response, progress?: (n: number) => void) {
  if (!res.body) throw new Error(unavailable)
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = '', result = '', count = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      buffer += value || ''
      const parts = buffer.split(/\r?\n\r?\n/)
      buffer = done ? '' : parts.pop()!
      for (const block of parts) {
        const event = block.match(/^event:\s*(\w+)/m)?.[1]
        const data = block.match(/^data: *(.*)$/m)?.[1] || ''
        if (event === 'error') throw new Error(/quota|exceeded|limit/i.test(data) ? quota : unavailable)
        if (event === 'generating' || event === 'complete') {
          const outputs = JSON.parse(data)
          const audio = outputs?.[0]?.value ?? outputs?.[0]
          if (audio?.url) result = audio.url
          if (/quota|exceeded|limit/i.test(String(outputs?.[10]))) throw new Error(quota)
          if (event === 'complete') {
            if (!result) throw new Error('ACE-Step 未返回音频，请检查公共空间的可用额度。')
            return result
          }
        }
        progress?.(Math.min(88, 24 + ++count * 3))
      }
      if (done) throw new Error('ACE-Step 连接中断，未收到完成通知。')
    }
  } finally { await reader.cancel().catch(() => {}) }
}

export async function generateAce(caption: string, bpm: number, duration: number, mode: string,
                                  progress?: (n: number) => void): Promise<RemoteResult> {
  const signal = AbortSignal.timeout(360000)
  try {
    progress?.(5)
    const data = aceInputs(await schema(signal), caption, bpm, duration, mode)
    const submitted = await request(CALL, signal, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data }),
    })
    const { event_id: taskId } = await submitted.json()
    if (!taskId) throw new Error(unavailable)
    progress?.(20)
    const events = await request(CALL + '/' + encodeURIComponent(taskId), signal)
    const url = new URL(await readEvents(events, progress), SPACE)
    if (url.origin !== SPACE || !url.pathname.startsWith('/gradio_api/file=')) throw new Error('音频地址无效。')
    progress?.(92)
    const audio = await request(url.href, signal)
    const blob = await audio.blob()
    if (blob.size < 1024 || /text|json/i.test(blob.type)) throw new Error('返回的音频文件无效。')
    const ctx = new OfflineAudioContext(1, 1, 44100)
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer())
    if (!decoded.duration) throw new Error('音频解码失败。')
    progress?.(100)
    return { blob, duration: Math.round(decoded.duration * 100) / 100, format: 'mp3', taskId, trackId: taskId }
  } catch (e) {
    if (signal.aborted) throw new Error('ACE-Step 排队或生成超时，请稍后重试。')
    if (e instanceof TypeError) throw new Error('无法连接 Hugging Face，请检查网络或改用本地合成。')
    throw e
  }
}
