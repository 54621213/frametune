import type { VideoUnderstanding } from '../types'

export interface Photo {
  file: File
  thumb: string
  light: number
  warmth: number
  saturation: number
  contrast: number
}

export const MAX_IMAGES = 20
export function checkPhoto(file: File) {
  if (!/\.(jpe?g|png|webp)$/i.test(file.name) || !file.size) throw new Error(file.name + ' 不是有效的 JPG、PNG 或 WebP 图片')
  if (file.size > 20 * 1024 ** 2) throw new Error(file.name + ' 超过 20 MB')
}

export async function readPhoto(file: File): Promise<Photo> {
  checkPhoto(file)
  const image = new Image()
  const url = URL.createObjectURL(file)
  try {
    image.src = url
    await image.decode()
    const scale = Math.min(1, 224 / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
    let sum = 0, squares = 0, warmth = 0, color = 0
    const n = data.length / 4
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2]
      const y = 0.299 * r + 0.587 * g + 0.114 * b
      sum += y
      squares += y * y
      warmth += r - b
      color += Math.max(r, g, b) - Math.min(r, g, b)
    }
    const light = sum / n
    return { file, thumb: canvas.toDataURL('image/jpeg', 0.76), light, warmth: warmth / n,
      saturation: color / n, contrast: Math.sqrt(Math.max(0, squares / n - light ** 2)) }
  } catch {
    throw new Error(file.name + ' 无法读取，请重新导出图片后再试')
  } finally {
    URL.revokeObjectURL(url)
  }
}

function tone(light: number, warmth: number, saturation: number, contrast: number) {
  return [light < 90 ? '暗调' : light > 160 ? '明亮' : '柔和',
    warmth > 16 ? '温暖' : warmth < -16 ? '冷色调' : '中性色',
    saturation > 80 ? '鲜活' : saturation < 24 ? '低饱和' : '自然',
    contrast > 65 ? '高反差' : '平缓'].join('、')
}

export function analyzePhotos(photos: Photo[], duration: number): VideoUnderstanding {
  const n = photos.length
  if (!n || n > MAX_IMAGES) throw new Error('请选择 1–20 张图片')
  const time = (i: number) => Number((i * duration / n).toFixed(2))
  const mean = (key: 'light' | 'warmth' | 'saturation' | 'contrast') => photos.reduce((s, p) => s + p[key], 0) / n
  const colors = tone(mean('light'), mean('warmth'), mean('saturation'), mean('contrast'))
  const moods = photos.map(p => p.light < 90 ? '静谧' : p.saturation > 85 || p.contrast > 70
    ? '鲜活' : p.warmth < -16 ? '空灵' : p.warmth > 16 ? '温暖' : '舒缓')
  const trend = photos[n - 1].light - photos[0].light
  const change = trend > 45 ? '由暗转亮' : trend < -45 ? '由亮转暗' : ''
  const cuts = photos.slice(1).map((p, i) => {
    const a = photos[i]
    return { t: time(i + 1), diff: Math.abs(a.light - p.light) + Math.abs(a.warmth - p.warmth) * 0.5 +
      Math.abs(a.saturation - p.saturation) + Math.abs(a.contrast - p.contrast) }
  })
  const accents = cuts.sort((a,b) => b.diff - a.diff).slice(0,8).map(c => c.t).sort((a,b) => a-b)
  return {
    duration, frames: photos.map(p => p.thumb), shot_density: (n - 1) / duration,
    shot_list: photos.map((_, i) => ({ index: i, start: time(i), end: time(i+1), confidence: 1 })),
    mood_timeline: moods.map((mood, i) => ({ t: time(i), mood, label: '图 ' + (i+1) })),
    visual_tags: [...colors.split('、'), ...new Set(moods), change].filter(Boolean),
    scene_summary: n === 1 ? '单张图片，画面' + colors + '。' :
      n + ' 张图片依次展示，整体' + colors + (change ? '，' + change : '') + '。配乐优先呼应色调变化大的转场。',
    accent_cuts: accents,
  }
}
