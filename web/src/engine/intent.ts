import { STYLE_PRESETS } from './styles'

export const STYLE_LABELS = {
  ambient: '氛围环境', piano: '钢琴', jazz: '爵士', lofi: 'Lo-fi 嘻哈',
  electronic: '电子', folk: '民谣', cinematic: '电影配乐',
  rock: '摇滚', classical: '古典室内乐', default: '轻器乐铺底',
  guofeng: '国风', bossa: '波萨诺瓦', synthwave: '合成器浪潮', funk: '放克', pop: '流行',
}
export type StyleKey = keyof typeof STYLE_LABELS

const genres: [StyleKey, RegExp][] = [
  ['guofeng', /国风|中国风|古风|水墨|中式|chinese traditional/],
  ['bossa', /波萨诺瓦|巴萨诺瓦|bossa/],
  ['synthwave', /合成器浪潮|复古电子|赛博朋克|synthwave|retrowave/],
  ['funk', /放克|funk/], ['pop', /流行|city pop|\bpop\b/],
  ['lofi', /lo[ -]?fi|低保真|嘻哈|hip[ -]?hop|chill|黑胶/],
  ['jazz', /爵士|jazz|swing|摇摆|蓝调|blues/],
  ['rock', /摇滚|rock|乐队|朋克|punk|金属/],
  ['electronic', /电子|edm|house|techno|舞曲|electro|trance|未来感|赛博/],
  ['folk', /民谣|folk|乡村|country/],
  ['classical', /古典|classical|巴洛克|室内乐/],
  ['cinematic', /电影|史诗|宏大|管弦|交响|cinematic|epic|预告片|磅礴/],
  ['ambient', /氛围|环境音|ambient|冥想|drone|极简|留白/],
  ['piano', /纯钢琴|钢琴独奏|solo piano/],
]
const voices: Record<string, RegExp> = {
  电钢琴: /电钢琴|electric piano|rhodes/, 钢琴: /钢琴|piano/, 电吉他: /电吉他|electric guitar/,
  木吉他: /木吉他|吉他|(?:acoustic |nylon )?guitar/, 古筝: /古筝|guzheng/, 笛子: /竹笛|笛子|dizi/,
  琵琶: /琵琶|pipa/, 二胡: /二胡|erhu/, 古琴: /古琴|guqin/, 弦乐: /弦乐|strings/,
  小提琴: /小提琴|violin/, 大提琴: /大提琴|cello/, 萨克斯: /萨克斯|sax(?:ophone)?/,
  低音提琴: /低音提琴|double bass/, 贝斯: /贝斯|贝司|bass/, 合成器: /合成器|synth(?:esizer)?/,
  竖琴: /竖琴|harp/, 长笛: /长笛|flute/, 木管: /木管|woodwinds?/, 铜管: /铜管|brass/,
  鼓组: /电子鼓|柔和鼓组|定音鼓|鼓组|鼓点|鼓|打击乐?|刷镲|drums?|percussion/,
}
const timbreStyle: Record<string,StyleKey> = {
  钢琴: 'piano', 电钢琴: 'lofi', 木吉他: 'folk', 电吉他: 'rock', 弦乐: 'classical',
  小提琴: 'classical', 大提琴: 'classical', 合成器: 'electronic', 古筝: 'guofeng',
  笛子: 'guofeng', 琵琶: 'guofeng', 二胡: 'guofeng', 古琴: 'guofeng', 萨克斯: 'jazz',
}
const muted = /(?:不要|不用|无|别加|去掉|不加|不需要|没有|避免|去除|移除|不想要|别用|取消|不带|\bwithout |\bno |\bremove )\s*(?:任何|太多|明显的|太|用)?([^，,。！;；、\n]+?)(?=但是|只用|改为|换成|改成|而是|但|[，,。！;；、\n]|$)/gi
export const positive = (text: string) => text.replace(muted, ' ')
export const drum = /鼓|镲|打击/
const clamp = (v:number, lo:number, hi:number) => Math.min(hi, Math.max(lo, v))
function instruments(text: string) {
  const found: { name: string; pos: number }[] = []
  for (const [name,re] of Object.entries(voices)) {
    const match = re.exec(text)
    if (!match) continue
    found.push({ name, pos: match.index })
    text = text.replace(re, ' '.repeat(match[0].length))
  }
  return found.sort((a,b) => a.pos - b.pos).map(x => x.name)
}
function numbers(t: string) {
  return t.replace(/[零一二两三四五六七八九十百]+(?=\s*(?:分|秒|拍|bpm))/gi, s => {
    const digit = (x: string) => '零一二三四五六七八九'.indexOf(x.replace('两','二'))
    let n = 0, unit = 0
    for (const c of s) {
      if (c === '十' || c === '百') { n += (unit || 1) * (c === '十' ? 10 : 100); unit = 0 }
      else unit = unit * 10 + digit(c)
    }
    return String(n + unit)
  })
}

interface Intent {
  duration?: number
  style?: StyleKey
  instrumentation?: string[]
  bpm?: number
  mode?: 'major' | 'minor'
  contour?: 'build' | 'ease' | 'steady'
  energyDelta: number
  tempoDelta: number
  noDrums: boolean
  excluded: string[]
  excludedStyles: StyleKey[]
  matched: string[]
}
export function resolveIntent(userPrompt: string, edits: string | string[], initialDuration = 30): Intent {
  const out: Intent = { matched: [], excluded: [], excludedStyles: [], noDrums: false, tempoDelta: 0, energyDelta: 0 }
  for (const line of [userPrompt, ...[edits].flat()]) {
    const raw = numbers(line.trim().toLowerCase())
    const t = positive(raw).replace(/每分钟\s*(\d+)\s*拍/g, '$1 bpm')
    const negative = [...raw.matchAll(muted)].map(m => m[1]).join(' ')
    const delta = t.match(/(加长|延长|拉长|缩短|减短|剪短)(?!到|至)\s*(?:(\d+)\s*秒)?/)
    const time = t.match(/(\d+)\s*[:：]\s*(\d{1,2})/)
    const min = t.match(/(\d+(?:\.\d+)?)\s*分(?!之)(?:钟)?\s*(?:(\d+)\s*秒|半)?/)
    const seconds = t.replace(/(?:前|后|第|在|开头|结尾)\s*\d+\s*秒/g,'').match(/(\d+(?:\.\d+)?)\s*(?:秒|seconds?|secs?|s\b)/)
    const length = time ? +time[1]*60 + +time[2] : min ? +min[1]*60 + (min[0].includes('半') ? 30 : Number(min[2] || 0))
      : /半分钟/.test(t) ? 30 : Number(seconds?.[1] ?? t.match(/时长[^\d]{0,6}(\d+)/)?.[1])
    if (delta || /[长短](一点|一些)|更久/.test(t)) {
      const sign = /短/.test(t) ? -1 : 1
      out.duration = clamp((out.duration ?? initialDuration) + sign * Number(delta?.[2] || 15), 10, 180)
    } else if (length > 0) out.duration = clamp(length,10,180)

    const inst = instruments(t.replace(/合成器浪潮|synthwave/g,''))
    const removed = instruments(negative)
    const genre = genres.find(([, re]) => re.test(t.replace(/电子鼓/g,'')))?.[0]
    const solo = /独奏|只用|只有|仅用|纯钢琴|solo piano/.test(t)
    const style = genre || ((!out.style || solo || /改成|换成/.test(t)) && timbreStyle[inst[0]])
    const blocked = genres.filter(([,re]) => re.test(negative.replace(/电子鼓/g,''))).map(([key]) => key)
    out.excludedStyles = [...new Set([...out.excludedStyles,...blocked])].filter(k => k !== style)
    if (out.style && (out.excludedStyles.includes(out.style) || (out.style === 'piano' && removed.includes('钢琴')))) delete out.style
    if (style) {
      if (style !== out.style && !inst.length) delete out.instrumentation
      out.style = style
    }
    out.excluded = [...new Set([...out.excluded, ...removed])].filter(x => !inst.includes(x))
    if (solo || /纯旋律/.test(t)) out.excluded = [...new Set([...out.excluded,'鼓组'])]
    out.noDrums = out.excluded.includes('鼓组')
    if (inst.length) {
      const add = /加上|加入|加点|添加|再加|保留|add /.test(t) || (inst.length === 1 && inst[0] === '鼓组')
      const prev = out.instrumentation || STYLE_PRESETS[out.style || 'default'].instruments
      out.instrumentation = [...new Set([...(add ? prev : []), ...inst])]
    }
    const bpm = t.match(/(\d{2,3})\s*(?:bpm|拍\/分|拍每分钟)|(?:bpm|每分钟)\s*[:：]?\s*(\d{2,3})/)
    const step = t.match(/(加快|放慢|提高|降低|加速|减速|快|慢)\s*(\d{1,2})\s*(?:拍|bpm)/)
    if (bpm && !step) { out.bpm = clamp(Number(bpm[1] || bpm[2]),40,200); out.tempoDelta = 0 }
    else {
      const offset = step ? Number(step[2]) * (/慢|降|减/.test(step[1]) ? -1 : 1)
        : /慢一点|更慢|慢些|慢速|放慢|舒缓一些|慢下来|slower/.test(t) ? -10
        : /更轻快|快一点|快些|节奏再快|节奏再轻快|轻快一点|更欢快|活泼|加快|更急促|快速|faster/.test(t) ? 12 : 0
      if (out.bpm) out.bpm = clamp(out.bpm + offset,40,200)
      else out.tempoDelta += offset
    }
    if (/明亮|温暖|开心|大调|明朗|欢快|治愈|major/.test(t) || /不要太忧伤|别太沉重/.test(raw)) out.mode = 'major'
    else if (/忧伤|悲伤|小调|阴郁|沉重|暗一些|孤独|悬疑|minor|sad/.test(t)) out.mode = 'minor'
    if (/后半段.*(安静|收敛|减弱)|渐弱|先强后弱|由强到弱/.test(t)) out.contour = 'ease'
    else if (/渐强|逐渐增强|后半段.*(燃|推进|高潮|增强)|先静后动|由弱到强|build.up/.test(t)) out.contour = 'build'
    else if (/平稳|稳定|均匀/.test(t)) out.contour = 'steady'
    if (/更安静|柔和一点|轻一点|收敛|克制一点/.test(t) || /不要太吵/.test(raw)) out.energyDelta -= 0.16
    else if (/更有推进感|更燃|高潮|更有力量|更有能量/.test(t)) out.energyDelta += 0.12
  }
  if (out.duration) out.matched.push('时长 ' + out.duration + ' 秒')
  if (out.style) out.matched.push('风格 ' + STYLE_LABELS[out.style])
  if (out.bpm) out.matched.push(out.bpm + ' BPM')
  if (out.tempoDelta) out.matched.push(out.tempoDelta > 0 ? '节奏加快' : '节奏放慢')
  if (out.mode) out.matched.push(out.mode === 'major' ? '大调' : '小调')
  if (out.excluded.length) out.matched.push('排除 ' + out.excluded.join('、'))
  if (out.energyDelta) out.matched.push(out.energyDelta > 0 ? '力度增强' : '力度收敛')
  return out
}

export const parseIntent = (text: string) => resolveIntent(text, '')
