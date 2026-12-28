/** MusicBrief builder (PRD 8.1 stage 3).
 *  Video understanding + user wording -> explicit generation parameters.
 *  The natural-language layer resolves duration, style, instrumentation and
 *  tempo before the synthesizer is called, so prompt changes are audible. */
import type { MusicBrief, Shot } from '../types'
import { positive, drum, resolveIntent, STYLE_LABELS, type StyleKey } from './intent'
import { getPreset } from './styles'

export const PROMPT_VERSION = 'v4-cloud'

const BRIGHT = ['轻快', '欢快', '明亮', '温暖', '希望', '治愈', '阳光', '开朗', '愉悦', '自由', '轻松', '可爱', '鲜活']
const MELAN = ['忧伤', '安静', '孤独', '沉思', '电影感', '氛围', '舒缓', '深情', '怀旧', '克制', '空灵', '低落', '暗调', '静谧', '冷色调', '悲伤', '悬疑', '低饱和']
const DRIVE = ['紧张', '激烈', '运动', '快剪', '推进', '燃', '有力', '冲击', '节奏感', '能量', '动感', '高反差']
const SCENES = ['海边', '旅行', '山景', '天空', '日落', '城市', '漫步', '咖啡', '做饭', '探店',
  '开箱', '宠物', '人物', '慢镜头', '延时', '食物', '室内', '森林', '夜景', '公路']

export interface AnalysisLike {
  photos?: boolean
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
  if (/悬疑|高反差/.test(text)) return 'cinematic'
  if (/冷色调|静谧/.test(text) && density < 0.35) return 'ambient'
  if (/低饱和|咖啡/.test(text)) return 'lofi'
  if (/鲜活/.test(text)) return 'pop'
  if (/(电影感|史诗|宏大|磅礴|叙事)/.test(text)) return 'cinematic'
  if (/(空灵|氛围|孤独|冥想|留白)/.test(text)) return 'ambient'
  if (density >= 0.45 && DRIVE.some(w => text.includes(w))) return 'electronic'
  if (/(忧伤|怀旧|深情|低落)/.test(text) && density < 0.45) return 'piano'
  if (hits(text, BRIGHT).length >= 2 && density < 0.3) return 'folk'
  return fallback === 'minor' ? 'lofi' : 'default'
}

export function buildBrief(analysis: AnalysisLike = {}, userPrompt = '', correction: string | string[] = '', provider = 'local'): MusicBrief {
  const edits = [correction].flat()
  const intent = resolveIntent(userPrompt, edits, analysis.duration || 30)
  const shots = analysis.shot_list || []
  const source = analysis.duration || 30
  const duration = r2(clamp(intent.duration ?? source, 10, 180))
  const durationSource = intent.duration ? 'user' : analysis.photos ? 'images' : analysis.duration ? 'video' : 'default'
  const scale = analysis.photos ? duration / source : 1
  const density = (analysis.shot_density ?? Math.max(0, shots.length - 1) / source) / scale
  const label = densityLabel(density)
  const instructions = [userPrompt, ...edits].map(positive)
  const visuals = (analysis.visual_tags || []).join(' ')
  const baseText = instructions[0] + ' ' + visuals
  const text = [...instructions, visuals].join(' ')
  const scenes = hits(text, SCENES)
  const moodWords = [...BRIGHT, ...MELAN, ...DRIVE]
  const moodText = [...instructions].reverse().find(line => hits(line, moodWords).length) || visuals
  const bright = hits(moodText, BRIGHT), melan = hits(moodText, MELAN), drive = hits(moodText, DRIVE)
  const moodMode = bright.length >= melan.length ? 'major' : 'minor'
  const candidate = inferStyle(baseText, density, moodMode)
  const inferred = candidate === 'piano' && intent.excluded.includes('钢琴') ? 'ambient' : candidate
  const style = intent.style || (intent.excludedStyles.includes(inferred) ? 'default' : inferred)
  const preset = getPreset(style)
  const mode = intent.mode || (bright.length || melan.length ? moodMode : preset.mode)
  const mood = [...bright, ...melan, ...drive].slice(0, 3).join('、') || (mode === 'major' ? '开阔、自然' : '内敛、叙事')

  const densityBpmAdj = label === '慢节奏' ? -8 : label === '快速' ? 12 : 0
  const bpm = Math.round(clamp(intent.bpm ?? (preset.bpm + densityBpmAdj + intent.tempoDelta), 40, 200))
  const densityEnergyAdj = label === '慢节奏' ? -0.05 : label === '快速' ? 0.08 : 0
  const energy = clamp(preset.energy + densityEnergyAdj + intent.energyDelta + (drive.length ? 0.08 : 0), 0.15, 0.95)
  const brightness = clamp(preset.brightness + (mode === 'major' ? 0.05 : -0.04), 0.2, 0.95)
  const noDrums = intent.noDrums
  const percussion = noDrums ? 0 : clamp(preset.percussion + (label === '快速' ? 0.08 : 0), 0, 0.98)
  const swing = preset.swing
  const allowed = (x: string) => !(noDrums && drum.test(x)) && !intent.excluded.some(w => x.includes(w))
  let instrumentation = (intent.instrumentation || preset.instruments).filter(allowed)
  if (!instrumentation.length) instrumentation = preset.instruments.filter(allowed)
  if (!instrumentation.length) instrumentation = ['拨弦']
  const exclusions = intent.excluded
  const textures: [RegExp, string][] = [
    [/雨声|rainfall/i, 'soft rainfall texture'], [/海浪|海边/, 'ocean-like swells'],
    [/黑胶|vinyl/i, 'vinyl texture'], [/复古|vintage/i, 'vintage production'],
    [/梦幻|dreamy/i, 'dreamlike shimmer'], [/混响|reverb/i, 'spacious reverb'],
    [/八十年代|80年代|80s/i, '1980s production'], [/胶片|磁带/i, 'analog tape warmth'],
    [/广告|旁白|口播/, 'restrained midrange for voiceover'], [/旅行|公路/, 'open road atmosphere'],
    [/赛博|霓虹/, 'neon retro-futuristic textures'], [/水墨|山景/, 'misty mountain atmosphere'],
    [/香颂|chanson/i, 'French chanson'], [/r&b|节奏布鲁斯/i, 'contemporary R&B'],
    [/雷鬼|reggae/i, 'reggae offbeats'], [/trap/i, 'trap'], [/house/i, 'house'],
    [/techno/i, 'techno'], [/金属|metal/i, 'heavy metal'], [/蓝调|blues/i, 'blues'],
  ]
  const details = textures.filter(([re]) => re.test(text)).map(([,name]) => name)

  const contour = intent.contour ?? (visuals.includes('由亮转暗') ? 'ease'
    : visuals.includes('由暗转亮') || drive.length || energy > 0.75 ? 'build' : 'steady')

  // --- important cuts, merged when too close (PRD 6.3) ---
  const cuts = (analysis.accent_cuts || []).map(t => t * scale).filter(x => x > 0 && x < duration).sort((a, b) => a - b)
  const merged: number[] = []
  for (const t of cuts) {
    if (!merged.length || t - merged[merged.length - 1] >= Math.max(1.6, 60 / bpm * 2)) merged.push(Math.round(t * 100) / 100)
  }
  const accents = merged.slice(0, 8)
  const beat = 60.0 / bpm
  const beatTimes = Array.from({ length: Math.floor(duration / beat) + 1 }, (_, i) => Math.round(i * beat * 100) / 100)

  const sceneText = [scenes.slice(0, 4).join('、'), analysis.photos ? analysis.scene_summary : ''].filter(Boolean).join('。') || (shots.length ? analysis.scene_summary : '') || '自由配乐'
  const densityText = ({
    '慢节奏': '镜头舒缓、留白较多，音乐保持连贯舒展',
    '适中': '镜头切换适中，音乐以稳定的律动铺底',
    '快速': '镜头切换密集，音乐需要更清晰的脉动与推进',
  } as Record<string, string>)[label]
  const accentText = accents.length
    ? '在约 ' + accents.map(t => t.toFixed(1) + 's').join('、') + ' 处形成轻微的能量或音色呼应，保持音乐自然连贯'
    : '无需刻意强调切镜，保持整体连贯'
  const energyText = contour === 'ease' ? '后半段渐弱，减少配器' : contour === 'build' ? '从简约前奏开始，后半段渐强' : '整体能量平稳，保持留白'

  const normalized = JSON.stringify({
    content: sceneText, mood, mode, bpm, energy: r2(energy), shot_density: label,
    style, style_label: STYLE_LABELS[style], instrumentation, details, exclusions, contour,
    duration, important_cuts: accents, user_prompt: userPrompt, correction,
  })

  const generationPrompt =
    `生成 ${duration.toFixed(1)} 秒的原创纯器乐背景音乐，风格为${STYLE_LABELS[style]}，主要配器：${instrumentation.join('、')}。` +
    `画面内容：${sceneText.replace(/。$/, '')}。情绪基调：${mood}（${mode === 'major' ? '明亮大调' : '内敛小调'}），速度 ${bpm} BPM。` +
    `${densityText}；${energyText}。${accentText}。${exclusions.length ? '不使用' + exclusions.join('、') + '。' : ''}不要人声，结尾自然收束，可做淡出。整体节奏感受：${label}。`

  // The local preset is a rendering choice, not a constraint on the model.
  const revisions = edits.map(x => x.trim()).filter(Boolean)
  const cloudBpm = intent.bpm || (intent.tempoDelta ? bpm : undefined)
  const cloudPrompt = [
    '原创纯器乐配乐，约 ' + Math.round(duration) + ' 秒，无人声，结尾自然收束。',
    userPrompt.trim(),
    revisions.length ? '依次修改，冲突时以最后一次为准。' : '',
    ...revisions.map((x, i) => (i + 1) + '. ' + x),
    cloudBpm ? '目标速度 ' + cloudBpm + ' BPM。' : '',
    shots.length && visuals ? '画面参考（以创作要求为先）' + visuals + '。' : '',
    shots.length > 1 ? densityText + '。' + accentText + '。' : '',
    !userPrompt.trim() && !revisions.length ? energyText + '。' : '',
  ].filter(Boolean).join('\n')

  return {
    normalized_brief: normalized,
    cloud_prompt: cloudPrompt, cloud_bpm: cloudBpm,
    generation_prompt: generationPrompt,
    bpm, mode, mood,
    energy: r2(energy), brightness: r2(brightness), percussion: r2(percussion),
    duration, shot_density_label: label,
    shot_density: Math.round(density * 1000) / 1000,
    accent_times: accents, beat_times: beatTimes,
    provider, prompt_version: PROMPT_VERSION, scene_text: sceneText,
    style, style_label: STYLE_LABELS[style], instrumentation,
    intent_matched: [...new Set(intent.matched)],
    no_drums: noDrums, contour, exclusions, details, swing, duration_source: durationSource,
  }
}
