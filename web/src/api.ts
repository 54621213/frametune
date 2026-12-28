import type { AnalysisResponse, InputType, Job, MusicBrief, Project, TrackEvent, Version, VideoUnderstanding } from './types'

async function req<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const r = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error((data as { error?: string }).error || `请求失败 (${r.status})`)
  return data as T
}

const sessionId = (() => {
  const k = 'frametune_session'
  let v = localStorage.getItem(k)
  if (!v) { v = 'sess_' + Math.random().toString(36).slice(2, 12); localStorage.setItem(k, v) }
  return v
})()

export const api = {
  health: () => req<{ product: string; version: string }>('/api/health'),
  createProject: (inputType: InputType, title: string) =>
    req<Project>('/api/projects', 'POST', { session_id: sessionId, input_type: inputType, title }),
  addAsset: (pid: string, file: File, duration: number) =>
    req('/api/projects/' + pid + '/assets', 'POST', {
      filename: file.name, format: (file.name.split('.').pop() || '').toLowerCase(),
      size: file.size, duration,
    }),
  submitAnalysis: (pid: string, a: VideoUnderstanding, userPrompt: string, correction = '') =>
    req<AnalysisResponse>('/api/projects/' + pid + '/analysis', 'POST', { ...a, user_prompt: userPrompt, correction }),
  rebuildBrief: (pid: string, userPrompt: string, correction: string) =>
    req<MusicBrief>('/api/projects/' + pid + '/brief', 'POST', { user_prompt: userPrompt, correction }),
  generate: (pid: string, correction = '', provider?: string) =>
    req<{ job_id: string; status: string; brief: MusicBrief }>('/api/projects/' + pid + '/generations', 'POST',
      { correction, provider }),
  job: (jid: string) => req<Job>('/api/jobs/' + jid),
  project: (pid: string) => req<Project>('/api/projects/' + pid),
  versions: (pid: string) => req<{ versions: Version[] }>('/api/projects/' + pid + '/versions'),
  events: (pid: string) => req<{ events: TrackEvent[] }>('/api/projects/' + pid + '/events'),
  feedback: (pid: string, event: Record<string, unknown>) =>
    req('/api/projects/' + pid + '/feedback', 'POST', event),
  deleteProject: (pid: string) => req('/api/projects/' + pid, 'DELETE'),
}

export async function downloadAudio(pid: string, v: Version) {
  const r = await fetch('/api/audio/' + v.asset_id)
  if (!r.ok) throw new Error('音频文件不可用')
  const blob = await r.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `FrameTune-v${v.version_no}.wav`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 3000)
  await api.feedback(pid, { event_type: 'download_clicked', version_id: v.id, format: 'wav' })
}
