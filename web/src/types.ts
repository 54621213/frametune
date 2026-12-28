export type Stage = 'landing' | 'create' | 'analysis' | 'generation' | 'result'
export type InputType = 'video' | 'images' | 'text'

export interface Shot { index: number; start: number; end: number; confidence: number }
export interface VideoUnderstanding {
  duration: number
  shot_list: Shot[]
  shot_density: number
  visual_tags: string[]
  scene_summary: string
  mood_timeline: { t: number; mood: string; label: string }[]
  accent_cuts: number[]
  frames: string[]
  width?: number
  height?: number
}
export interface MusicBrief {
  normalized_brief: string
  generation_prompt: string
  cloud_prompt?: string
  cloud_bpm?: number
  bpm: number
  mode: string
  mood: string
  energy: number
  brightness: number
  percussion: number
  duration: number
  shot_density_label: string
  shot_density: number
  accent_times: number[]
  beat_times: number[]
  provider: string
  prompt_version: string
  scene_text: string
  style: string
  style_label: string
  instrumentation: string[]
  intent_matched: string[]
  contour: 'build' | 'ease' | 'steady'
  exclusions: string[]
  details: string[]
  no_drums: boolean
  swing: number
  duration_source: 'user' | 'video' | 'images' | 'default'
}
export interface AnalysisResponse {
  analysis: {
    id: string; scene_summary: string; mood: string
    mood_timeline: { t: number; mood: string; label: string }[]
    shot_list: Shot[]; frame_urls: string[]
    rhythm: { shot_density: number; accent_cuts: number[] }
    confidence: number
  }
  brief: MusicBrief
}
export interface QualityReport {
  audio_quality_checks: Record<string, unknown>
  shot_density: number
  beat_alignment_score: number
  beat_alignment_tolerance: number
  tempo_stability: number
  bpm: number
  prompt_version: string
  generation?: Record<string, unknown>
}
export interface Version {
  id: string; version_no: number; bpm: number; duration: number
  prompt_snapshot: string; asset_id: string; created_at: number
  asset?: { id: string; size: number; format: string; duration: number }
  quality_report?: QualityReport
  license?: { license_status: string; terms_version: string }
}
export interface Job {
  id: string; status: 'queued' | 'running' | 'succeeded' | 'failed'
  provider: string; model: string; latency: number | null; cost: number | null; error: string | null
  progress?: number
}
export interface TrackEvent {
  id: string; event_type: string; version_id: string | null
  rating: number | null; comment: string | null; created_at: number
  payload: Record<string, unknown>
}
export interface Project {
  id: string; title: string; input_type: InputType; status: string; created_at: number
  assets: unknown[]; analysis: unknown; brief: unknown; jobs: Job[]
  versions: Version[]; events: TrackEvent[]
}
