/** Local state engine: browser-side replacement for db.py / api.py / jobs.py.
 *  The method shapes match the former REST API exactly, so the UI is unchanged.
 *  Metadata lives in localStorage; WAV blobs live in IndexedDB (see idb.ts).
 *  Only remote providers send music directions off-device. */
import type {
  AnalysisResponse, InputType, Job, MusicBrief, Project, QualityReport,
  TrackEvent, Version, VideoUnderstanding,
} from '../types'
import { buildBrief, type AnalysisLike } from './brief'
import { refine } from './visual'
import { synthesize } from './synthesis'
import { beatAlignmentScore, qualityReport, tempoStability } from './quality'
import { deleteAudio, ensureAudioUrl, putAudio } from './idb'
import { generateAce } from './ace'
import { checkPhoto } from '../analysis/images'
import { generateRemote, getProvider, isTrial, loadSettings, promptFor, siteProxy } from './providers'

const KEY = 'frametune_state_v1'
const TERMS_VERSION = 'mvp-local-v1'
const TERMS_PROVIDER = 'mvp-upstream-v1'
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
  corrections?: string[]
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
  try { localStorage.setItem(KEY, JSON.stringify(state, (key, value) => key === 'frame_urls' ? [] : value)) } catch { /* quota / private mode: keep in memory */ }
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

function plan(p: ProjectRow, userPrompt: string, correction: string) {
  const a: AnalysisLike = p.analysis ? {
    photos: p.input_type === 'images',
    duration: p.analysis.duration,
    shot_list: p.analysis.shot_list,
    shot_density: p.analysis.shot_density,
    visual_tags: p.analysis.visual_tags,
    scene_summary: p.analysis.scene_summary,
    mood_timeline: p.analysis.mood_timeline,
    accent_cuts: p.analysis.accent_cuts,
  } : {}
  const history = [...(p.corrections || []), correction].filter(Boolean)
  const brief = buildBrief(a, userPrompt, history, loadSettings().provider)
  return { brief, history }
}

export function previewCorrection(pid: string, correction: string) {
  const p = project(pid)
  return plan(p, p.brief_user_prompt, correction).brief
}

function saveBrief(p: ProjectRow, userPrompt: string, correction = ''): MusicBrief {
  const { brief, history } = plan(p, userPrompt, correction)
  p.corrections = history
  p.brief = brief
  p.brief_user_prompt = userPrompt
  save()
  return brief
}

interface Produced {
  blob: Blob
  duration: number
  format: string
  report: QualityReport
  provider: string
  model: string
  cost: number | null
  license: { license_status: string; terms_version: string }
  task?: string
}

/** Remote audio has no waveform-level measurement here; the report records
 *  planning metrics and clearly labels them as such. */
function remoteReport(brief: MusicBrief, format: string, bytes: number, duration: number,
                      extra: Record<string, unknown>): QualityReport {
  const beats = brief.beat_times || []
  const tol = Math.max(0.25, (60 / (brief.bpm || 96)) / 2)
  return {
    audio_quality_checks: {
      valid: true, source: 'upstream', path: 'audio.' + format,
      bytes, duration, note: '上游生成的音频，未做波形级实测；节拍指标为配乐规划值',
    },
    shot_density: brief.shot_density,
    beat_alignment_score: beatAlignmentScore(brief.accent_times || [], beats, tol),
    beat_alignment_tolerance: Math.round(tol * 1000) / 1000,
    tempo_stability: tempoStability(beats),
    bpm: brief.bpm,
    prompt_version: brief.prompt_version,
    generation: extra,
  }
}

async function produce(brief: MusicBrief, providerId: string, latency: number,
                       onProgress?: (p: number, s: string) => void): Promise<Produced> {
  const settings = loadSettings()
  const info = getProvider(providerId)
  const remote = providerId !== 'local'
  const base = isTrial(providerId) ? siteProxy : settings.base
  if (remote && providerId !== 'ace-public' && !base) throw new Error('未配置生成代理地址，请在「生成服务」中设置')

  if (remote) {
    const prompt = promptFor(brief, providerId)
    const r = providerId === 'ace-public'
      ? await generateAce(prompt, brief.cloud_bpm ?? 0, brief.duration, '', n => onProgress?.(n, 'running'))
      : await generateRemote({ base, provider: providerId, brief, prompt, onProgress })
    const extra = { provider: providerId, model: info.label, cost: null, latency,
      task_id: r.taskId, track_id: r.trackId, duration: r.duration, format: r.format }
    return {
      blob: r.blob, duration: r.duration, format: r.format,
      report: remoteReport(brief, r.format, r.blob.size, r.duration, extra),
      provider: providerId, model: info.label, cost: null, task: r.taskId,
      license: { license_status: 'upstream_terms_apply', terms_version: TERMS_PROVIDER },
    }
  }

  const { blob, quality, pcm } = synthesize(brief)
  const report = qualityReport(brief, pcm, quality,
    { provider: 'local', model: 'local-instrumental-v1', cost: 0, latency })
  return {
    blob, duration: quality.duration, format: 'wav', report,
    provider: 'local', model: 'local-instrumental-v1', cost: 0,
    license: { license_status: 'review_terms_before_commercial_use', terms_version: TERMS_VERSION },
  }
}

async function work(jid: string, pid: string, brief: MusicBrief) {
  const p = state.projects[pid]
  const job = p?.jobs[jid]
  if (!p || !job) return
  const started = now()
  job.status = 'running'
  save()
  await sleep(300) // let the UI paint the "generating" state
  try {
    const out = await produce(brief, job.provider, 0, (progress) => {
      job.progress = progress
      save()
    })
    const assetId = newId('ast_')
    await putAudio(assetId, out.blob)
    const versionNo = p.versions.length + 1
    const versionId = newId('ver_')
    const latency = Math.round((now() - started) * 100) / 100
    out.report.generation = { ...(out.report.generation || {}), latency }
    const v: Version = {
      id: versionId, version_no: versionNo, bpm: brief.bpm, duration: out.duration,
      prompt_snapshot: promptFor(brief, job.provider), asset_id: assetId, created_at: now(),
      asset: { id: assetId, size: out.blob.size, format: out.format, duration: out.duration },
      quality_report: out.report, license: out.license,
    }
    p.assets.push({ id: assetId, kind: 'audio', format: out.format, size: out.blob.size,
      duration: out.duration, created_at: now() })
    p.versions.push(v)
    p.quality[versionId] = out.report
    p.license[versionId] = out.license
    job.status = 'succeeded'
    job.latency = latency
    job.cost = out.cost
    p.status = 'ready'
    emit(p, 'generation_completed', {
      version_id: versionId, duration: out.duration, cost: out.cost, latency,
      provider: out.provider, task: out.task, beat_alignment: out.report.beat_alignment_score,
    })
  } catch (e) {
    job.status = 'failed'
    job.error = e instanceof Error ? e.message : String(e)
    job.latency = Math.round((now() - started) * 100) / 100
    p.status = 'failed'
    emit(p, 'generation_failed', { error: job.error, provider: job.provider })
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
    if (p.input_type === 'images') checkPhoto(file)
    else if (!['mp4', 'mov', 'm4v', 'webm'].includes(fmt)) throw new Error('unsupported video format (MP4 / MOV only)')
    if (file.size > 200 * 1024 * 1024) throw new Error('file too large (max 200 MB)')
    if (duration > 300) throw new Error('video too long for MVP (max 300 s)')
    const id = newId('ast_')
    p.assets.push({ id, kind: p.input_type === 'images' ? 'image' : 'video', format: fmt, size: file.size, duration, created_at: now() })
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
    p.corrections = []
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

  generate: async (pid: string, correction = '', provider?: string) => {
    const p = project(pid)
    if (!p.brief) throw new Error('no music brief yet; submit analysis or a text prompt first')
    let brief = p.brief
    if (correction) {
      brief = saveBrief(p, p.brief_user_prompt, correction)
      emit(p, 'regeneration_requested', { comment: correction })
    }
    const providerId = provider || loadSettings().provider || 'local'
    brief = { ...brief, provider: providerId }
    const jid = newId('job_')
    const job: Job = { id: jid, status: 'queued', provider: providerId,
      model: providerId === 'local' ? 'local-instrumental-v1' : getProvider(providerId).id,
      latency: null, cost: null, error: null, progress: 0 }
    p.jobs[jid] = job
    p.status = 'generating'
    emit(p, 'generation_submitted', {
      provider: providerId, model: job.model, prompt_version: brief.prompt_version, correction,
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
