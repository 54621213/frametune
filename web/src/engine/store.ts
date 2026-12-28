/** Local state engine: browser-side replacement for db.py / api.py / jobs.py.
 *  The method shapes match the former REST API exactly, so the UI is unchanged.
 *  Metadata lives in localStorage; WAV blobs live in IndexedDB (see idb.ts).
 *  Nothing ever leaves the device. */
import type {
  AnalysisResponse, InputType, Job, MusicBrief, Project, QualityReport,
  TrackEvent, Version, VideoUnderstanding,
} from '../types'
import { buildBrief, type AnalysisLike } from './brief'
import { refine } from './visual'
import { synthesize } from './synthesis'
import { qualityReport } from './quality'
import { deleteAudio, ensureAudioUrl, putAudio } from './idb'

const KEY = 'frametune_state_v1'
const TERMS_VERSION = 'mvp-local-v1'
const EVENTS = new Set(['preview_played', 'version_selected', 'regeneration_requested',
  'download_clicked', 'rating_submitted', 'analysis_corrected'])

interface AssetRow { id: string; kind: string; format: string; size: number; duration: number; created_at: number }
interface AnalysisRow {
  id: string
  shot_list: VideoUnderstanding['shot_list']
  shot_density: number
  visual_tags: string[]
  scene_summary: string
  mood_timeline: { t: number; mood: string; label: string }[]
  accent_cuts: number[]
  duration: number
  frame_urls: string[]
  created_at: number
}
interface ProjectRow {
  id: string; title: string; input_type: InputType; status: string; created_at: number
  assets: AssetRow[]
  analysis: AnalysisRow | null
  brief: MusicBrief | null
  brief_user_prompt: string
  jobs: Record<string, Job>
  versions: Version[]
  events: TrackEvent[]
  quality: Record<string, QualityReport>
  license: Record<string, { license_status: string; terms_version: string }>
}
interface State { projects: Record<string, ProjectRow> }

const now = () => Date.now() / 1000
const newId = (p: string) => p + Math.random().toString(36).slice(2, 12)
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

function load(): State {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) { const s = JSON.parse(raw) as State; if (s && s.projects) return s }
  } catch { /* corrupted / blocked storage */ }
  return { projects: {} }
}
let state: State = load()
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)) } catch { /* quota / private mode: keep in memory */ }
}
function project(pid: string): ProjectRow {
  const p = state.projects[pid]
  if (!p) throw new Error('project not found')
  return p
}
function emit(p: ProjectRow, eventType: string, extra: Record<string, unknown> = {}) {
  const { version_id, rating, comment, ...payload } = extra
  const e: TrackEvent = {
    id: newId('ev_'), event_type: eventType,
    version_id: version_id == null ? null : String(version_id),
    rating: rating == null ? null : Number(rating),
    comment: comment == null ? null : String(comment),
    created_at: now(), payload,
  }
  p.events.push(e)
  save()
  return e
}

function detail(p: ProjectRow): Project {
  return {
    id: p.id, title: p.title, input_type: p.input_type, status: p.status, created_at: p.created_at,
    assets: p.assets, analysis: p.analysis, brief: p.brief,
    jobs: Object.values(p.jobs), versions: p.versions, events: p.events,
  }
}

function saveBrief(p: ProjectRow, userPrompt: string, correction = ''): MusicBrief {
  const a: AnalysisLike = p.analysis ? {
    duration: p.analysis.duration,
    shot_list: p.analysis.shot_list,
    shot_density: p.analysis.shot_density,
    visual_tags: p.analysis.visual_tags,
    scene_summary: p.analysis.scene_summary,
    mood_timeline: p.analysis.mood_timeline,
    accent_cuts: p.analysis.accent_cuts,
  } : {}
  const brief = buildBrief(a, userPrompt, correction, 'local')
  p.brief = brief
  p.brief_user_prompt = userPrompt
  save()
  return brief
}

async function work(jid: string, pid: string, brief: MusicBrief) {
  const p = state.projects[pid]
  const job = p?.jobs[jid]
  if (!p || !job) return
  const started = now()
  job.status = 'running'
  save()
  await sleep(300) // let the UI paint the "generating" state before CPU work
  try {
    const { blob, quality, pcm } = synthesize(brief)
    const assetId = newId('ast_')
    await putAudio(assetId, blob)
    const versionNo = p.versions.length + 1
    const versionId = newId('ver_')
    const latency = Math.round((now() - started) * 100) / 100
    const report = qualityReport(brief, pcm, quality,
      { provider: 'local', model: 'local-instrumental-v1', cost: 0, latency })
    const v: Version = {
      id: versionId, version_no: versionNo, bpm: brief.bpm, duration: quality.duration,
      prompt_snapshot: brief.generation_prompt, asset_id: assetId, created_at: now(),
      asset: { id: assetId, size: quality.bytes, format: 'wav', duration: quality.duration },
      quality_report: report,
      license: { license_status: 'review_terms_before_commercial_use', terms_version: TERMS_VERSION },
    }
    p.assets.push({ id: assetId, kind: 'audio', format: 'wav', size: quality.bytes,
      duration: quality.duration, created_at: now() })
    p.versions.push(v)
    p.quality[versionId] = report
    p.license[versionId] = v.license!
    job.status = 'succeeded'
    job.latency = latency
    job.cost = 0
    p.status = 'ready'
    emit(p, 'generation_completed', {
      version_id: versionId, duration: quality.duration, cost: 0, latency,
      provider: 'local', beat_alignment: report.beat_alignment_score,
    })
  } catch (e) {
    job.status = 'failed'
    job.error = e instanceof Error ? e.message : String(e)
    job.latency = Math.round((now() - started) * 100) / 100
    p.status = 'failed'
    emit(p, 'generation_failed', { error: job.error })
    save()
  }
}

export const store = {
  health: async () => ({ product: 'FrameTune', version: '2.0-mvp', mode: 'static-browser' }),

  createProject: async (inputType: InputType, title: string): Promise<Project> => {
    const p: ProjectRow = {
      id: newId('pr_'), title: title || '未命名配乐', input_type: inputType,
      status: 'created', created_at: now(), assets: [], analysis: null, brief: null,
      brief_user_prompt: '', jobs: {}, versions: [], events: [], quality: {}, license: {},
    }
    state.projects[p.id] = p
    emit(p, 'project_created', { input_type: inputType })
    return detail(p)
  },

  addAsset: async (pid: string, file: File, duration: number) => {
    const p = project(pid)
    const fmt = (file.name.split('.').pop() || '').toLowerCase()
    if (!['mp4', 'mov', 'm4v', 'webm'].includes(fmt)) throw new Error('unsupported video format (MP4 / MOV only)')
    if (file.size > 200 * 1024 * 1024) throw new Error('file too large (max 200 MB)')
    if (duration > 300) throw new Error('video too long for MVP (max 300 s)')
    const id = newId('ast_')
    p.assets.push({ id, kind: 'video', format: fmt, size: file.size, duration, created_at: now() })
    p.status = 'uploaded'
    emit(p, 'upload_completed', { duration, size: file.size, format: fmt })
    return { id, duration, format: fmt, size: file.size }
  },

  submitAnalysis: async (pid: string, a: VideoUnderstanding, userPrompt: string, correction = ''): Promise<AnalysisResponse> => {
    const p = project(pid)
    const refined = refine(a)
    const rhythm = { shot_density: a.shot_density,
      accent_cuts: a.accent_cuts || [], important_cuts: a.accent_cuts || [] }
    const row: AnalysisRow = {
      id: newId('an_'), shot_list: a.shot_list || [], shot_density: a.shot_density || 0,
      visual_tags: a.visual_tags || [], scene_summary: refined.scene_summary,
      mood_timeline: refined.mood_timeline, accent_cuts: a.accent_cuts || [],
      // Text-only input has no real video duration: let the planner use its
      // 30 s default (or an explicit "N 秒" from the prompt) instead.
      duration: (a.shot_list && a.shot_list.length) ? (a.duration || 30) : 0,
      // Data URLs render directly in <img>; no server-side frame storage needed.
      frame_urls: a.frames || [], created_at: now(),
    }
    p.analysis = row
    const brief = saveBrief(p, userPrompt, correction)
    p.status = 'analyzed'
    emit(p, 'analysis_completed', {
      shot_count: row.shot_list.length, shot_density: a.shot_density,
      analysis_version: 'v2.0-mvp', provider: refined.provider,
    })
    return {
      analysis: {
        id: row.id, scene_summary: refined.scene_summary, mood: refined.mood,
        mood_timeline: refined.mood_timeline, shot_list: row.shot_list,
        frame_urls: row.frame_urls, rhythm, confidence: refined.confidence,
      },
      brief,
    }
  },

  rebuildBrief: async (pid: string, userPrompt: string, correction: string): Promise<MusicBrief> => {
    const p = project(pid)
    const brief = saveBrief(p, userPrompt, correction)
    emit(p, 'analysis_corrected', { comment: correction })
    return brief
  },

  generate: async (pid: string, correction = '', _provider?: string) => {
    const p = project(pid)
    if (!p.brief) throw new Error('no music brief yet; submit analysis or a text prompt first')
    let brief = p.brief
    if (correction) {
      brief = saveBrief(p, p.brief_user_prompt, correction)
      emit(p, 'regeneration_requested', { comment: correction })
    }
    const jid = newId('job_')
    const job: Job = { id: jid, status: 'queued', provider: 'local',
      model: 'local-instrumental-v1', latency: null, cost: 0, error: null }
    p.jobs[jid] = job
    p.status = 'generating'
    emit(p, 'generation_submitted', {
      provider: 'local', model: job.model, prompt_version: brief.prompt_version, correction,
    })
    void work(jid, pid, brief)
    return { job_id: jid, status: 'queued', brief }
  },

  job: async (jid: string): Promise<Job> => {
    for (const p of Object.values(state.projects)) if (p.jobs[jid]) return p.jobs[jid]
    throw new Error('job not found')
  },

  project: async (pid: string): Promise<Project> => detail(project(pid)),

  versions: async (pid: string): Promise<{ versions: Version[] }> => {
    const p = project(pid)
    await Promise.all(p.versions.map(v => ensureAudioUrl(v.asset_id)))
    return { versions: p.versions }
  },

  events: async (pid: string): Promise<{ events: TrackEvent[] }> => ({ events: project(pid).events }),

  feedback: async (pid: string, event: Record<string, unknown>) => {
    const p = project(pid)
    const et = String(event.event_type || '')
    if (!EVENTS.has(et)) throw new Error('unknown event_type')
    emit(p, et, event)
    return { ok: true }
  },

  deleteProject: async (pid: string) => {
    const p = project(pid)
    await deleteAudio(p.versions.map(v => v.asset_id))
    delete state.projects[pid]
    save()
    return { deleted: pid }
  },
}
