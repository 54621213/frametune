/** Natural-language intent parsing for music controls.
 *  The user's wording is translated into explicit generation parameters, so a
 *  change in the prompt produces a measurable change in the WAV. */
export type StyleKey = 'ambient' | 'piano' | 'jazz' | 'lofi' | 'electronic' |
  'folk' | 'cinematic' | 'rock' | 'classical' | 'default'

export const STYLE_LABELS: Record<StyleKey, string> = {
  ambient: '氛围环境', piano: '钢琴独奏', jazz: '爵士', lofi: 'Lo-fi 嘻哈',
  electronic: '电子', folk: '民谣木吉他', cinematic: '电影配乐',
  rock: '摇滚', classical: '古典室内乐', default: '轻器乐铺底',
}

interface StyleRule {
  key: StyleKey
  words: string[]
  instruments: string[]
}
const STYLE_RULES: StyleRule[] = [
  { key: 'jazz', words: ['爵士', 'jazz', '波萨诺瓦', 'bossa', 'swing', '摇摆', '蓝调', 'blues'],
    instruments: ['电钢琴', '低音提琴', '刷镲', '萨克斯'] },
  { key: 'lofi', words: ['lofi', 'lo-fi', '低保真', '嘻哈', 'hiphop', 'hip-hop', 'chill', '黑胶', '放松节拍'],
    instruments: ['电钢琴', '柔和鼓组', '贝斯', '黑胶噪点'] },
  { key: 'electronic', words: ['电子', 'edm', 'house', 'techno', 'synth', '合成器', '舞曲', 'electro', 'trance', '未来感', '赛博'],
    instruments: ['合成器', '电子鼓', '低音合成器', '琶音器'] },
  { key: 'piano', words: ['钢琴', 'piano', '独奏', '纯钢琴', '琴声'],
    instruments: ['钢琴'] },
  { key: 'folk', words: ['民谣', '木吉他', '吉他', 'folk', 'acoustic', '弹唱', '乡村', 'country', '尤克里里'],
    instruments: ['木吉他', '贝斯', '轻打击'] },
  { key: 'cinematic', words: ['电影', '史诗', '宏大', '管弦', '交响', 'cinematic', 'epic', '预告片', '磅礴'],
    instruments: ['弦乐', '定音鼓', '铜管', '铺底合成器'] },
  { key: 'classical', words: ['古典', 'classical', '巴洛克', '室内乐', '弦乐', '小提琴', '大提琴', '竖琴'],
    instruments: ['弦乐', '钢琴', '木管'] },
  { key: 'rock', words: ['摇滚', 'rock', '乐队', '电吉他', '朋克', 'punk', '金属'],
    instruments: ['电吉他', '鼓组', '贝斯'] },
  { key: 'ambient', words: ['氛围', '环境音', 'ambient', '空灵', '冥想', 'drone', '极简', '留白', '安静铺底'],
    instruments: ['铺底合成器', '氛围音景'] },
]

const INSTRUMENT_WORDS = ['钢琴', '电钢琴', '木吉他', '电吉他', '弦乐', '小提琴', '大提琴',
  '萨克斯', '鼓组', '电子鼓', '柔和鼓组', '定音鼓', '刷镲', '贝斯', '低音提琴',
  '合成器', '琶音器', '竖琴', '长笛', '木管', '铜管', '人声']

export interface Intent {
  duration?: number
  durationDelta?: number
  style?: StyleKey
  instrumentation?: string[]
  noDrums?: boolean
  bpm?: number
  tempo?: 'slower' | 'faster'
  mode?: 'major' | 'minor'
  energyDelta?: number
  matched: string[]
}

const has = (t: string, words: string[]) => words.find(w => t.toLowerCase().includes(w.toLowerCase()))

/** Parse a single piece of text; `matched` is used by the UI to show what was understood. */
export function parseIntent(text: string): Intent {
  const t = (text || '').trim()
  const low = t.toLowerCase()
  const out: Intent = { matched: [] }
  if (!t) return out

  // --- duration: absolute first, then relative adjustments ---
  let d: number | undefined
  let m = t.match(/(\d+)\s*[:：]\s*(\d{1,2})/)                       // 1:30
  if (m) d = Number(m[1]) * 60 + Number(m[2])
  if (d === undefined) {
    m = t.match(/(\d+(?:\.\d+)?)\s*分(?:钟)?\s*(?:(\d+(?:\.\d+)?)\s*秒)?/) // 1分30秒
    if (m) d = Number(m[1]) * 60 + (m[2] ? Number(m[2]) : 0)
  }
  if (d === undefined && /半分钟/.test(t)) d = 30
  if (d === undefined && /一分半/.test(t)) d = 90
  if (d === undefined) {
    m = t.match(/(\d+(?:\.\d+)?)\s*(?:秒|seconds?|secs?|s\b)/i)
    if (m) d = Number(m[1])
  }
  if (d === undefined) {
    m = t.match(/时长[^\d]{0,6}(\d+(?:\.\d+)?)/)
    if (m) d = Number(m[1])
  }
  if (d !== undefined && d > 0) {
    out.duration = Math.max(10, Math.min(180, d))
    out.matched.push(`时长 ${out.duration} 秒`)
  } else {
    const longer = has(t, ['加长', '延长', '长一点', '长一些', '更久', '再长', '拉长'])
    const shorter = has(t, ['缩短', '减短', '短一点', '短一些', '再短', '短些', '剪短'])
    if (longer) { out.durationDelta = 15; out.matched.push('时长加长') }
    else if (shorter) { out.durationDelta = -15; out.matched.push('时长缩短') }
  }

  // --- style ---
  for (const rule of STYLE_RULES) {
    const w = has(low, rule.words)
    if (w) {
      out.style = rule.key
      out.matched.push(`风格 ${STYLE_LABELS[rule.key]}`)
      break
    }
  }

  // --- explicit instrumentation overrides the style's default voices ---
  const inst = INSTRUMENT_WORDS.filter(w => t.includes(w))
  if (inst.length) { out.instrumentation = inst; out.matched.push('配器 ' + inst.join('、')) }
  if (/不要鼓|无鼓|去掉鼓|不加鼓|没有鼓|别加鼓|纯旋律/.test(t)) {
    out.noDrums = true; out.matched.push('不使用鼓组')
  }

  // --- tempo ---
  m = t.match(/(\d{2,3})\s*(?:bpm|拍\/分|拍每分钟)/i)
  if (m) { out.bpm = Math.max(40, Math.min(200, Number(m[1]))); out.matched.push(`${out.bpm} BPM`) }
  if (has(t, ['更轻快', '快一点', '节奏再快', '节奏再轻快', '轻快一点', '更欢快', '活泼', '加快', '更急促'])) {
    out.tempo = 'faster'; out.matched.push('节奏加快')
  } else if (has(t, ['慢一点', '更慢', '放慢', '舒缓一些', '慢下来'])) {
    out.tempo = 'slower'; out.matched.push('节奏放慢')
  }

  // --- mode & energy ---
  if (has(t, ['明亮一点', '温暖一点', '开心一点', '大调', '明朗', '别太沉重', '不要太忧伤'])) {
    out.mode = 'major'; out.matched.push('明亮大调')
  } else if (has(t, ['忧伤一点', '小调', '阴郁', '沉重一点', '暗一些'])) {
    out.mode = 'minor'; out.matched.push('内敛小调')
  }
  if (has(t, ['更安静', '柔和一点', '轻一点', '不要太吵', '收敛', '克制一点'])) {
    out.energyDelta = -0.16; out.matched.push('力度收敛')
  } else if (has(t, ['更有推进感', '更燃', '高潮', '更有力量', '更有能量', '后半段'])) {
    out.energyDelta = 0.12; out.matched.push('力度增强')
  }
  return out
}

/** Merge the initial description with a later correction; correction wins. */
export function resolveIntent(userPrompt: string, correction: string): Intent {
  const base = parseIntent(userPrompt)
  const fix = parseIntent(correction)
  const out: Intent = { ...base, ...fix, matched: [...base.matched, ...fix.matched] }
  // A relative duration adjustment applies to whatever duration was set before.
  if (fix.durationDelta) {
    const prev = fix.duration ?? base.duration
    if (prev !== undefined) {
      out.duration = Math.max(10, Math.min(180, prev + fix.durationDelta))
      out.matched.push(`时长调整为 ${out.duration} 秒`)
    }
    delete out.durationDelta
  }
  return out
}
