// Kie and MusicGPT have different request schemas and authentication conventions.
// Only server-constructed URLs receive credentials. No request is retried here.
const KIE = 'https://api.kie.ai/api/v1'
const MUSICGPT = 'https://api.musicgpt.com/api/public'
const exhausted = '试用次数已用完，已停止云端提交。可选择其他可用服务。'
const disabled = '站点尚未开通该服务的试用额度。'
const invalid = '上游返回了无法识别的任务信息。'
const isKie = p => p === 'kie'
export const isCloud = p => p === 'kie' || p === 'musicgpt'
const keyFor = (p, env) => isKie(p) ? env.KIE_API_KEY : env.MUSICGPT_API_KEY

class CloudError extends Error {
  constructor(message, status = 502) { super(message); this.status = status }
}

export function limitFor(provider, env, ledger) {
  if (!isCloud(provider) || !ledger || !keyFor(provider, env)?.trim()) return 0
  const limit = Number(isKie(provider) ? env.KIE_TRIAL_LIMIT : env.MUSICGPT_TRIAL_LIMIT)
  return Number.isInteger(limit) && limit > 0 && limit <= (isKie(provider) ? 6 : 10) ? limit : 0
}

export async function availability(env, ledger) {
  const remaining = { kie: 0, musicgpt: 0 }
  for (const provider of Object.keys(remaining)) {
    const limit = limitFor(provider, env, ledger)
    if (limit) remaining[provider] = Math.max(0, limit - await ledger.used(provider))
  }
  return remaining
}

async function api(provider, env, path, payload) {
  const key = keyFor(provider, env)
  if (!key) throw new CloudError(disabled, 503)
  const base = isKie(provider) ? KIE : MUSICGPT
  const res = await fetch(base + path, {
    method: payload ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(25000),
    headers: { Authorization: isKie(provider) ? 'Bearer ' + key : key, 'Content-Type': 'application/json' },
    body: payload ? JSON.stringify(payload) : undefined,
  })
  const data = await res.json().catch(() => null)
  const code = Number(data?.code || res.status)
  if (code === 402 || data?.error_code === 'INSUFFICIENT_CREDITS') throw new CloudError(exhausted, 402)
  if ([401, 403].includes(code)) throw new CloudError('服务认证失败，请联系站点管理员。')
  if (code === 429) throw new CloudError('服务繁忙，请稍后再试。', 429)
  if (!res.ok || !data || data.success === false || data.is_flagged || code >= 400) {
    throw new CloudError('上游未接受请求，请检查描述和服务配置。')
  }
  return data
}

async function submit(provider, input, env, ledger) {
  const limit = limitFor(provider, env, ledger)
  if (!limit) throw new CloudError(disabled, 503)
  const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : ''
  if (!prompt || prompt.length > 999) throw new CloudError('云端描述需为 1–999 个字符，请精简后再试。', 400)
  const duration = Math.round(Number(input.duration))
  if (!(duration >= 10 && duration <= 180)) throw new CloudError('配乐时长应为 10–180 秒。', 400)
  const negative = ['vocals', 'singing', ...(Array.isArray(input.exclude) ? input.exclude.filter(x => typeof x === 'string') : [])].join(', ').slice(0, 180)

  if (await ledger.used(provider) >= limit) throw new CloudError(exhausted, 402)
  if (isKie(provider)) {
    const balance = await api(provider, env, '/chat/credit')
    if (balance.code !== 200 || typeof balance.data !== 'number' || balance.data < 12) {
      throw new CloudError('Kie.ai 积分不足或无法核实余额，未提交生成。', 402)
    }
  }
  // Reserve before sending. A timeout can mean the upstream already accepted the job.
  if (!(await ledger.reserve(provider, limit))) throw new CloudError(exhausted, 402)
  const data = isKie(provider)
    ? await api(provider, env, '/jobs/createTask', {
        model: 'ai-music-api/generate',
        input: { model: 'V6', custom_mode: true, instrumental: true, title: 'FrameTune',
          style: prompt, duration, negative_tags: negative, max_mode: false, variety: 1 },
      })
    : await api(provider, env, '/v2/MusicAI', {
        prompt, make_instrumental: true, negative_tags: negative,
      })
  const id = isKie(provider) ? data.data?.taskId : data.task_id
  if (typeof id !== 'string' || !id) throw new CloudError(invalid)
  const task = 'ft-' + crypto.randomUUID()
  await ledger.save(task, { provider, id, created: Date.now() })
  return { task_id: task }
}

function parseKie(data) {
  const job = data.data
  if (!job) throw new CloudError(invalid)
  const state = String(job.state || job.status || '').toLowerCase()
  if (state !== 'success' && state !== 'completed') return { state }
  let parsed = job.response
  if (!parsed && job.resultJson) parsed = typeof job.resultJson === 'string' ? JSON.parse(job.resultJson) : job.resultJson
  const tracks = parsed?.data || parsed?.sunoData || parsed?.resultObject?.data || parsed?.resultUrls || parsed?.resultObject || parsed
  return { state, files: Array.isArray(tracks) ? tracks.map(t => ({
    url: typeof t === 'string' ? t : t.audio_url || t.audioUrl, duration: t.duration,
  })) : [] }
}

function parseMusicGPT(data) {
  const job = data.conversion || data.data?.conversion || data.data || data
  const state = String(job.status || '').toLowerCase()
  return { state, files: [
    { url: job.conversion_path_1 || job.audio_url || job.conversion_path, duration: job.conversion_duration_1 || job.duration },
    { url: job.conversion_path_2, duration: job.conversion_duration_2 },
  ] }
}

async function status(task, env, ledger) {
  if (!/^ft-[0-9a-f-]{36}$/.test(task)) throw new CloudError('任务编号无效。', 400)
  const job = await ledger?.load(task)
  if (!job || !isCloud(job.provider) || Date.now() - job.created > 86400000) throw new CloudError('找不到任务或任务已过期。', 404)
  const id = encodeURIComponent(job.id)
  const { state, files } = isKie(job.provider)
    ? parseKie(await api(job.provider, env, '/jobs/recordInfo?taskId=' + id))
    : parseMusicGPT(await api(job.provider, env, '/v1/byId?conversionType=MUSIC_AI&task_id=' + id))
  if (/fail|error|cancel|reject|blocked/.test(state)) return { status: 'failed', error: '上游生成失败，未自动重试。' }
  if (!state) throw new CloudError(invalid)
  if (state !== 'success' && state !== 'completed') return { status: 'running' }
  const tracks = files.filter(t => typeof t.url === 'string' && t.url.startsWith('https://')).slice(0, 2)
  if (!tracks.length) throw new CloudError('任务完成，但没有可用的音频。')
  return { status: 'succeeded', tracks }
}

// Re-resolve the selected file from the authenticated task, never a URL from the client.
async function audio(track, env, ledger, cors) {
  const [task, index] = track.split('.')
  if (!/^[01]$/.test(index)) throw new CloudError('音频编号无效。', 400)
  const result = await status(task, env, ledger)
  const file = result.tracks?.[Number(index)]
  if (!file) throw new CloudError('找不到这版音频。', 404)
  const target = new URL(file.url)
  if (target.protocol !== 'https:' || target.port || target.username || target.password ||
      !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(target.hostname) || /\.(internal|local|localhost)$/i.test(target.hostname)) {
    throw new CloudError('上游音频地址无效。')
  }
  const res = await fetch(target, { redirect: 'error', signal: AbortSignal.timeout(60000) })
  const type = res.headers.get('content-type') || ''
  if (!res.ok || !res.body || !/^(audio\/|application\/octet-stream)/i.test(type)) throw new CloudError('音频取回失败。')
  return new Response(res.body, { headers: { ...cors, 'Content-Type': type, 'Cache-Control': 'private, no-store' } })
}

export async function cloudRoute(route, input, env, ledger, cors) {
  const json = (value, status = 200) => Response.json(value, { status, headers: { ...cors, 'Cache-Control': 'no-store' } })
  try {
    if (route === 'generate') return json(await submit(input.provider, input, env, ledger))
    if (route === 'audio') return await audio(input, env, ledger, cors)
    const result = await status(input, env, ledger)
    return json({ ...result, task_id: input, tracks: result.tracks?.map((t,i) => ({
      id: input + '.' + i, duration: Number(t.duration) || undefined,
    })) })
  } catch (e) {
    return e instanceof CloudError ? json({ error: e.message }, e.status)
      : json({ error: '云端连接或额度存储异常。为防止重复扣减，未自动重试。' }, 503)
  }
}
