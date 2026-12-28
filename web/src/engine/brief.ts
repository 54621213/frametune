/** MusicBrief builder, ported from server/music_brief.py (PRD 8.1 stage 3).
 *  Turns shot density, mood words and important cuts into a natural-language
 *  music instruction. No professional parameters are exposed to the user. */
import type { MusicBrief, Shot } from '../types'

export const PROMPT_VERSION = 'v2.0-mvp'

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

export function buildBrief(analysis: AnalysisLike = {}, userPrompt = '', correction = '', provider = 'local'): MusicBrief {
  const duration = clamp(Number(analysis.duration) || 30, 15, 60)
  const shots = analysis.shot_list || []
  const density = Number(analysis.shot_density) || (shots.length / Math.max(duration, 1))
  const label = densityLabel(density)
  const text = [userPrompt, correction, analysis.scene_summary || '', (analysis.visual_tags || []).join(' ')].join(' ')

  const scenes = hits(text, SCENES)
  const bright = hits(text, BRIGHT), melan = hits(text, MELAN), drive = hits(text, DRIVE)
  let mode = bright.length >= melan.length ? 'major' : 'minor'
  const mood = [...bright, ...melan, ...drive].slice(0, 3).join('、') || (mode === 'major' ? '开阔、自然' : '内敛、叙事')

  let bpm = ({ '慢节奏': 76, '适中': 96, '快速': 120 } as Record<string, number>)[label]
  let energy = ({ '慢节奏': 0.42, '适中': 0.58, '快速': 0.76 } as Record<string, number>)[label]
  let brightness = mode === 'major' ? 0.68 : 0.42
  let percussion = ({ '慢节奏': 0.24, '适中': 0.48, '快速': 0.78 } as Record<string, number>)[label]

  // Natural-language revision (PRD 5.1): only whole-feeling words.
  if (/更轻快|快一点|节奏再快|更欢快|活泼/.test(correction)) { bpm += 12; energy += 0.1 }
  if (/不要太忧伤|明亮一点|温暖一点|开心一点|别太沉重/.test(correction)) {
    mode = 'major'; brightness = 0.78; energy += 0.06
  }
  if (/更安静|柔和一点|轻一点|不要太吵|收敛/.test(correction)) {
    energy -= 0.14; percussion -= 0.2; bpm -= 8
  }
  if (/更有推进感|后半段|更有力量|更燃|高潮/.test(correction)) { energy += 0.1; if (!drive.length) drive.push('推进感') }
  if (/电影感|史诗|宏大/.test(correction)) { brightness = 0.55; energy += 0.05 }

  bpm = Math.round(clamp(bpm, 60, 150))
  energy = clamp(energy, 0.2, 0.95)
  brightness = clamp(brightness, 0.25, 0.9)
  percussion = clamp(percussion, 0.08, 0.9)

  // Important cuts only, merged when too close (PRD 6.3).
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
  const energyText = drive.length ? '后半段能量逐步抬升' : '整体能量平稳，避免喧宾夺主'

  const normalized = JSON.stringify({
    content: sceneText, mood, mode, bpm, energy: Math.round(energy * 100) / 100,
    shot_density: label, important_cuts: accents, duration: Math.round(duration * 10) / 10,
    user_prompt: userPrompt, correction,
  })

  const generationPrompt =
    `为一段 ${duration.toFixed(1)} 秒的视频生成纯器乐背景音乐。画面内容：${sceneText}。情绪基调：${mood}（${mode === 'major' ? '明亮大调' : '内敛小调'}）。` +
    `${densityText}；${energyText}。${accentText}。不要人声，不要突兀的强鼓点堆叠，保持可作为背景的克制质感，` +
    `结尾自然收束，可做淡出。整体节奏感受：${label}。`

  return {
    normalized_brief: normalized,
    generation_prompt: generationPrompt,
    bpm, mode, mood,
    energy: Math.round(energy * 100) / 100,
    brightness: Math.round(brightness * 100) / 100,
    percussion: Math.round(percussion * 100) / 100,
    duration: Math.round(duration * 10) / 10,
    shot_density_label: label,
    shot_density: Math.round(density * 1000) / 1000,
    accent_times: accents,
    beat_times: beatTimes,
    provider,
    prompt_version: PROMPT_VERSION,
    scene_text: sceneText,
  }
}
