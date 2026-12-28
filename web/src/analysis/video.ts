/** Browser-side video understanding (PRD 6.2).
 * Frame sampling -> histogram-difference shot boundary detection -> important
 * cuts -> keyframes -> rhythm statistics. Runs entirely on the user's device:
 * the raw video never leaves the browser (PRD 8.3 privacy-first).
 */
import type { Shot, VideoUnderstanding } from '../types'

const W = 160, H = 90, BINS = 16

function histogram(data: Uint8ClampedArray) {
  const h = new Float32Array(BINS)
  let r = 0, g = 0, b = 0, n = 0
  for (let i = 0; i < data.length; i += 16) { // stride sampling keeps this cheap
    const R = data[i], G = data[i + 1], B = data[i + 2]
    const lum = (0.299 * R + 0.587 * G + 0.114 * B) / 255
    h[Math.min(BINS - 1, Math.floor(lum * BINS))]++
    r += R; g += G; b += B; n++
  }
  for (let i = 0; i < BINS; i++) h[i] /= n
  return { h, r: r / n, g: g / n, b: b / n }
}

function distance(a: Float32Array, b: Float32Array) {
  let d = 0
  for (let i = 0; i < BINS; i++) d += Math.abs(a[i] - b[i])
  return d / 2
}

function waitFor(video: HTMLVideoElement, event: string, ms = 15000) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error('视频读取超时')) }, ms)
    const ok = () => { cleanup(); resolve() }
    const bad = () => { cleanup(); reject(new Error('浏览器无法解码该视频，请换成 MP4 或改用文字描述')) }
    const cleanup = () => { clearTimeout(timer); video.removeEventListener(event, ok); video.removeEventListener('error', bad) }
    video.addEventListener(event, ok, { once: true })
    video.addEventListener('error', bad, { once: true })
  })
}

export async function analyzeVideo(
  file: File,
  onProgress: (percent: number, label: string) => void,
): Promise<VideoUnderstanding> {
  const ext = (file.name.split('.').pop() || '').toLowerCase()
  if (!['mp4', 'mov', 'm4v', 'webm'].includes(ext)) throw new Error('仅支持 MP4 / MOV / WebM 视频')
  if (file.size > 200 * 1024 * 1024) throw new Error('文件超过 200 MB')
  onProgress(4, '读取视频信息…')
  const url = URL.createObjectURL(file)
  const video = document.createElement('video')
  video.muted = true; video.preload = 'auto'; video.src = url
  const canvas = document.createElement('canvas')
  canvas.width = W; canvas.height = H
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  let times: number[] = [], frames: string[] = [], diffs: number[] = [], avg = { r: 0, g: 0, b: 0 }
  try {
    await waitFor(video, 'loadedmetadata')
    const duration = Math.min(video.duration || 30, 300)
    if (!duration || duration < 0.5) throw new Error('无法读取视频时长')
    const step = Math.max(0.35, Math.min(1.2, duration / 80))
    times = []
    for (let t = 0; t < duration - 0.05; t += step) times.push(Number(t.toFixed(2)))
    if (times.length > 120) times = times.filter((_, i) => i % Math.ceil(times.length / 120) === 0)
    const hists: Float32Array[] = []
    const thumbs: string[] = []
    let colorSum = { r: 0, g: 0, b: 0 }
    for (let i = 0; i < times.length; i++) {
      const p = waitFor(video, 'seeked', 8000)
      video.currentTime = times[i]
      await p
      ctx.drawImage(video, 0, 0, W, H)
      const { h, r, g, b } = histogram(ctx.getImageData(0, 0, W, H).data)
      hists.push(h); colorSum.r += r; colorSum.g += g; colorSum.b += b
      thumbs.push(canvas.toDataURL('image/jpeg', 0.7))
      if (i > 0) diffs.push(distance(hists[i], hists[i - 1]))
      onProgress(6 + Math.round(64 * (i + 1) / times.length), `分析画面 ${i + 1}/${times.length}`)
    }
    avg = { r: colorSum.r / times.length, g: colorSum.g / times.length, b: colorSum.b / times.length }
    const mean = diffs.reduce((a, b) => a + b, 0) / Math.max(diffs.length, 1)
    const sd = Math.sqrt(diffs.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(diffs.length, 1))
    const threshold = Math.max(0.14, mean + 2.0 * sd)
    const cutIdx: number[] = []
    for (let i = 1; i < diffs.length; i++) {
      if (diffs[i] < threshold) continue
      // Flash / single-frame spike suppression (PRD 13 镜头检测错误)
      const prev = diffs[i - 1] || 0, next = diffs[i + 1] || 0
      if (prev < threshold * 0.55 && next < threshold * 0.55 && diffs[i] > threshold * 1.8) continue
      if (cutIdx.length && times[i] - times[cutIdx[cutIdx.length - 1]] < 0.6) continue
      cutIdx.push(i)
    }
    const shots: Shot[] = []
    let start = 0
    cutIdx.forEach((idx, k) => {
      const end = times[idx]
      shots.push({ index: k, start: Number(start.toFixed(2)), end: Number(end.toFixed(2)),
        confidence: Number(Math.min(0.99, diffs[idx] / (threshold * 1.6) + 0.4).toFixed(2)) })
      start = end
    })
    shots.push({ index: shots.length, start: Number(start.toFixed(2)), end: Number(duration.toFixed(2)), confidence: 0.8 })
    // Representative frame per shot, capped to control upload size.
    const maxFrames = 8
    const chosen = shots.slice(0, maxFrames).map(s => {
      const t = (s.start + s.end) / 2
      let best = 0, bd = Infinity
      times.forEach((x, i) => { const d = Math.abs(x - t); if (d < bd) { bd = d; best = i } })
      return thumbs[best]
    })
    frames = chosen
    const accent: number[] = []
    cutIdx
      .map(i => ({ t: times[i], d: diffs[i] }))
      .sort((a, b) => b.d - a.d)
      .forEach(c => { if (c.t > 0.5 && c.t < duration - 0.5 && accent.every(x => Math.abs(x - c.t) >= 1.5) && accent.length < 8) accent.push(Number(c.t.toFixed(2))) })
    const density = Number((cutIdx.length / duration).toFixed(3))
    const lum = 0.299 * avg.r + 0.587 * avg.g + 0.114 * avg.b
    const tags: string[] = []
    if (lum < 72) tags.push('夜景', '暗调')
    else if (lum > 168) tags.push('明亮', '阳光')
    if (avg.r > avg.b + 16) tags.push('暖色调', '日落')
    else if (avg.b > avg.r + 14) tags.push('冷色调', '天空')
    if (density > 0.45) tags.push('快剪', '密集切换')
    else if (density < 0.15) tags.push('慢镜头', '长镜头')
    tags.push(`${shots.length} 个镜头`)
    const mood = lum < 90 ? '静谧、微光' : (density > 0.45 ? '动感、跳跃' : (avg.r > avg.b + 16 ? '温暖、放松' : '开阔、自然'))
    const mood_timeline = [0, 0.5, 0.85].map((f, i) => ({
      t: Number((duration * f).toFixed(1)), mood,
      label: ['开场', '中段', '收尾'][i],
    }))
    onProgress(100, '分析完成')
    return { duration: Number(duration.toFixed(2)), shot_list: shots, shot_density: density,
      visual_tags: tags, scene_summary: '', mood_timeline,
      accent_cuts: accent.sort((a, b) => a - b), frames,
      width: video.videoWidth, height: video.videoHeight }
  } finally {
    video.removeAttribute('src'); video.load(); URL.revokeObjectURL(url)
  }
}
