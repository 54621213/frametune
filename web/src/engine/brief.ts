/** MusicBrief builder (PRD 8.1 stage 3).
 *  Video understanding + user wording -> explicit generation parameters.
 *  The natural-language layer resolves duration, style, instrumentation and
 *  tempo before the synthesizer is called, so prompt changes are audible. */
import type { MusicBrief, Shot } from '../types'
import { resolveIntent, STYLE_LABELS, type StyleKey } from './intent'
import { getPreset } from './styles'

export const PROMPT_VERSION = 'v2.1-static'

const BRIGHT = ['轻快', '欢快', '明亮', '温暖', '希望', '治愈', '阳光', '开朗', '愉悦', '自由', '轻松', '可爱', '鲜活']
const MELAN = ['忧伤', '安静', '孤独', '沉思', '电影感', '氛围', '舒缓', '深情', '怀旧', '克制', '空灵', '低落']
const DRIVE = ['紧张', '激烈', '运动', '快剪', '推进', '燃', '有力', '冲击', '节奏感', '能量', '动感']
const SCENES = ['海边', '旅行', '山景', '天空', '日落', '城市', '漫步', '咖啡', '做饭', '探店',
  '开箱', '宠物', '人物', '慢镜头', '延时', '食物', '室内', '森林', '夜景', '公路']

export interface AnalysisLike {
  duration?: number
  shot_list?: Shot[]
  shot_density?: number
  visual_tags?: string[]
  scene_summary?: string
  mood_timeline?: { t: number; mood: string; label: string }[]
  accent_cuts?: number[]
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
const hits = (text: string, words: string[]) => words.filter(w => text.includes(w))
const densityLabel = (d: number) => d < 0.15 ? '慢节奏' : d < 0.45 ? '适中' : '快速'
const r2 = (x: number) => Math.round(x * 100) / 100

function inferStyle(text: string, density: number, fallback: 'major' | 'minor'): StyleKey {
  if (/(电影感|史诗|宏大|磅礴|叙事)/.test(text)) return 'cinematic'
  if (/(空灵|氛围|孤独|冥想|留白)/.test(text)) return 'ambient'
  if (density >= 0.45 && DRIVE.some(w => text.includes(w))) return 'electronic'
  if (/(忧伤|怀旧|深情|低落)/.test(text) && density < 0.45) return 'piano'
  if (hits(text, BRIGHT).length >= 2 && density < 0.3) return 'folk'
  return fallback === 'minor' ? 'lofi' : 'default'
}

export function buildBrief(analysis: AnalysisLike = {}, userPrompt = '', correction = '', provider = 'local'): MusicBrief {
  const intent = resolveIntent(userPrompt, correction)
  const shots = analysis.shot_list || []
  const density = Number(analysis.shot_density) || (shots.length / Math.max(analysis.duration || 30, 1))
  const label = densityLabel(density)
  // Style inference uses the original description only; a later correction
  // changes style solely when it explicitly names one (via parseIntent).
  const baseText = [userPrompt, analysis.scene_summary || '', (analysis.visual_tags || []).join(' ')].join(' ')
  const text = [baseText, correction].join(' ')

  // --- duration: explicit wording > video duration > 30 s default ---
  const videoDuration = Number(analysis.duration) || 0
  let duration: number, durationSource: MusicBrief['duration_source']
  if (intent.duration !== undefined) { duration = intent.duration; durationSource = 'user' }
  else if (videoDuration > 0) { duration = videoDuration; durationSource = 'video' }
  else { duration = 30; durationSource = 'default' }
  duration = r2(clamp(duration, 10, 180))

  const scenes = hits(text, SCENES)
  const bright = hits(text, BRIGHT), melan = hits(text, MELAN), drive = hits(text, DRIVE)
  const moodMode = bright.length >= melan.length ? 'major' : 'minor'
  const mood = [...bright, ...melan, ...drive].slice(0, 3).join('、') || (moodMode === 'major' ? '开阔、自然' : '内敛、叙事')

  // --- style & mode ---
  const inferred = inferStyle(baseText, density, moodMode)
  const style: StyleKey = intent.style || inferred
  const preset = getPreset(style)
  const mode = intent.mode || (intent.style ? preset.mode : moodMode)

  // --- tempo: explicit BPM > style baseline + density/tempo wording ---
  const densityBpmAdj = label === '慢节奏' ? -8 : label === '快速' ? 12 : 0
  const tempoAdj = intent.tempo === 'faster' ? 12 : intent.tempo === 'slower' ? -10 : 0
  const bpm = Math.round(clamp(intent.bpm ?? (preset.bpm + densityBpmAdj + tempoAdj), 40, 200))

  const densityEnergyAdj = label === '慢节奏' ? -0.05 : label === '快速' ? 0.08 : 0
  const energy = clamp(preset.energy + densityEnergyAdj + (intent.energyDelta || 0), 0.15, 0.95)
  const brightness = clamp(preset.brightness + (mode === 'major' ? 0.05 : -0.04), 0.2, 0.95)
  const noDrums = !!intent.noDrums
  const percussion = noDrums ? 0 : clamp(preset.percussion + (label === '快速' ? 0.08 : 0), 0, 0.98)
  const swing = preset.swing
  const instrumentation = intent.instrumentation && intent.instrumentation.length
    ? intent.instrumentation
    : preset.instruments.filter(x => !(noDrums && /鼓|镲/.test(x)))

  // --- important cuts, merged when too close (PRD 6.3) ---
  const cuts = (analysis.accent_cuts || []).map(Number).filter(x => x > 0 && x < duration).sort((a, b) => a - b)
  const merged: number[] = []
  for (const t of cuts) {
    if (!merged.length || t - merged[merged.length - 1] >= Math.max(1.6, 60 / bpm * 2)) merged.push(Math.round(t * 100) / 100)
  }
  const accents = merged.slice(0, 8)
  const beat = 60.0 / bpm
  const beatTimes = Array.from({ length: Math.floor(duration / beat) + 1 }, (_, i) => Math.round(i * beat * 100) / 100)

  const sceneText = scenes.slice(0, 4).join('、') || analysis.scene_summary || '画面内容'
  const densityText = ({
    '慢节奏': '镜头舒缓、留白较多，音乐保持连贯舒展',
    '适中': '镜头切换适中，音乐以稳定的律动铺底',
    '快速': '镜头切换密集，音乐需要更清晰的脉动与推进',
  } as Record<string, string>)[label]
  const accentText = accents.length
    ? '在约 ' + accents.map(t => t.toFixed(1) + 's').join('、') + ' 处形成轻微的能量或音色呼应，保持音乐自然连贯'
    : '无需刻意强调切镜，保持整体连贯'
  const energyText = drive.length || energy > 0.75 ? '后半段能量逐步抬升' : '整体能量平稳，避免喧宾夺主'

  const normalized = JSON.stringify({
    content: sceneText, mood, mode, bpm, energy: r2(energy), shot_density: label,
    style, style_label: STYLE_LABELS[style], instrumentation,
    duration, important_cuts: accents, user_prompt: userPrompt, correction,
  })

  const generationPrompt =
    `为一段 ${duration.toFixed(1)} 秒的视频生成纯器乐背景音乐，风格为${STYLE_LABELS[style]}，主要配器：${instrumentation.join('、')}。` +
    `画面内容：${sceneText}。情绪基调：${mood}（${mode === 'major' ? '明亮大调' : '内敛小调'}），速度 ${bpm} BPM。` +
    `${densityText}；${energyText}。${accentText}。不要人声，结尾自然收束，可做淡出。整体节奏感受：${label}。`

  return {
    normalized_brief: normalized,
    generation_prompt: generationPrompt,
    bpm, mode, mood,
    energy: r2(energy), brightness: r2(brightness), percussion: r2(percussion),
    duration, shot_density_label: label,
    shot_density: Math.round(density * 1000) / 1000,
    accent_times: accents, beat_times: beatTimes,
    provider, prompt_version: PROMPT_VERSION, scene_text: sceneText,
    style, style_label: STYLE_LABELS[style], instrumentation,
    intent_matched: [...new Set(intent.matched)],
    no_drums: noDrums, swing, duration_source: durationSource,
  }
}
