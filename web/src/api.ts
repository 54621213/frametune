/** API facade kept identical to the former REST client, but backed by the
 *  in-browser engine. This is what makes the static GitHub Pages build work:
 *  no origin server, no API key, no CORS. */
import type { AnalysisResponse, InputType, Job, MusicBrief, Project, TrackEvent, Version, VideoUnderstanding } from './types'
import { store } from './engine/store'
import { audioUrl, ensureAudioUrl, getAudio } from './engine/idb'

const sessionId = (() => {
  const k = 'frametune_session'
  let v = localStorage.getItem(k)
  if (!v) { v = 'sess_' + Math.random().toString(36).slice(2, 12); localStorage.setItem(k, v) }
  return v
})()
// Kept for parity with the persisted session id on the former server build.
void sessionId

export const api = {
  health: () => store.health(),
  createProject: (inputType: InputType, title: string): Promise<Project> => store.createProject(inputType, title),
  addAsset: (pid: string, file: File, duration: number) => store.addAsset(pid, file, duration),
  submitAnalysis: (pid: string, a: VideoUnderstanding, userPrompt: string, correction = ''): Promise<AnalysisResponse> =>
    store.submitAnalysis(pid, a, userPrompt, correction),
  rebuildBrief: (pid: string, userPrompt: string, correction: string): Promise<MusicBrief> =>
    store.rebuildBrief(pid, userPrompt, correction),
  generate: (pid: string, correction = '', provider?: string) => store.generate(pid, correction, provider),
  job: (jid: string): Promise<Job> => store.job(jid),
  project: (pid: string): Promise<Project> => store.project(pid),
  versions: (pid: string): Promise<{ versions: Version[] }> => store.versions(pid),
  events: (pid: string): Promise<{ events: TrackEvent[] }> => store.events(pid),
  feedback: (pid: string, event: Record<string, unknown>) => store.feedback(pid, event),
  deleteProject: (pid: string) => store.deleteProject(pid),
}

/** Synchronous player src: versions() pre-warms the object URL cache. */
export const audioSrc = (assetId: string) => audioUrl(assetId)

export async function downloadAudio(pid: string, v: Version) {
  let url = await ensureAudioUrl(v.asset_id)
  if (!url) {
    const blob = await getAudio(v.asset_id)
    if (!blob) throw new Error('音频文件不可用')
    url = URL.createObjectURL(blob)
  }
  const a = document.createElement('a')
  a.href = url
  a.download = `FrameTune-v${v.version_no}.${v.asset?.format || 'wav'}`
  document.body.appendChild(a)
  a.click()
  a.remove()
  await api.feedback(pid, { event_type: 'download_clicked', version_id: v.id, format: v.asset?.format || 'wav' })
}
