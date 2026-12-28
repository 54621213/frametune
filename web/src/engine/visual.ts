/** Scene/mood summary adapter, ported from server/providers/visual.py.
 *  The browser already does frame sampling and shot detection; this turns the
 *  structured result into readable prose. Heuristic, no API key required. */
import type { AnalysisLike } from './brief'

const MOOD_WORDS: Record<string, string> = {
  '海边': '开阔、自由', '旅行': '轻快、有旅途感', '山景': '开阔、沉静',
  '日落': '温暖、带希望感', '天空': '舒展、空灵', '城市': '流动、都市感',
  '咖啡': '温暖、生活化', '做饭': '轻松、日常', '探店': '轻快、好奇',
  '开箱': '明快、有期待', '宠物': '俏皮、柔软', '人物': '叙事、亲切',
  '慢镜头': '舒缓、延展', '延时': '流动、渐进', '食物': '温暖、愉悦',
  '室内': '私密、安静', '森林': '自然、沉静', '夜景': '静谧、微光', '公路': '推进、自由',
}

export interface Refined {
  scene_summary: string
  mood: string
  mood_timeline: { t: number; mood: string; label: string }[]
  provider: string
  confidence: number
}

export function refine(analysis: AnalysisLike): Refined {
  const tags = analysis.visual_tags || []
  const moods: string[] = []
  for (const t of tags) {
    for (const [k, v] of Object.entries(MOOD_WORDS)) {
      if (t.includes(k) && !moods.includes(v)) moods.push(v)
    }
  }
  const mood = moods.slice(0, 3).join('、') || '自然、克制'
  const shots = analysis.shot_list || []
  const density = analysis.shot_density || (shots.length / Math.max(analysis.duration || 30, 1))
  const pace = density < 0.15 ? '舒缓' : density > 0.45 ? '密集' : '适中'
  let summary = analysis.scene_summary || ''
  if (!summary) {
    summary = `画面以${tags.slice(0, 4).join('、') || '日常画面'}为主，共 ${shots.length} 个镜头，切换节奏${pace}；整体氛围${mood}。`
  }
  const timeline = (analysis.mood_timeline || []).length
    ? analysis.mood_timeline!
    : [{ t: 0, mood, label: '整体氛围' }]
  return { scene_summary: summary, mood, mood_timeline: timeline, provider: 'local', confidence: 0.72 }
}
