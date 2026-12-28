/** Style-aware offline instrumental synthesizer.
 *  Deterministic: identical MusicBrief -> identical WAV, so evaluation runs
 *  stay comparable. Style presets change harmony, voicing, waveforms, drum
 *  grid, swing and envelope, so a change of style or duration is audible. */
import type { MusicBrief } from '../types'
import { getPreset, type StylePreset, type Wave } from './styles'

const SR = 22050
const TABLE = 2048
const SIN = new Float64Array(TABLE)
for (let i = 0; i < TABLE; i++) SIN[i] = Math.sin(2 * Math.PI * i / TABLE)

export interface SynthQuality {
  duration: number
  sample_rate: number
  peak: number
  rms: number
  bytes: number
  sample_count: number
}
export interface SynthResult { blob: Blob; quality: SynthQuality; pcm: Int16Array }

const mtof = (m: number) => 440.0 * Math.pow(2, (m - 69) / 12.0)

function lcg(seed: number): () => number {
  let s = seed & 0xFFFFFFFF
  return () => {
    s = (Math.imul(1103515245, s) + 12345) & 0x7FFFFFFF
    return s / 0x7FFFFFFF
  }
}

/** Synchronous stable seed (browser replacement for sha256 hexdigest[:8]). */
function stableSeed(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) }
  return h >>> 0
}

/** Harmonic-sum oscillators; each style gets a distinct timbre. */
function osc(wave: Wave, ph: number): number {
  const i = Math.floor(ph * TABLE) % TABLE
  switch (wave) {
    case 'sine': return SIN[i]
    case 'triangle': return SIN[i] * 0.78 + SIN[(3 * i) % TABLE] * 0.09 + SIN[(5 * i) % TABLE] * 0.03
    case 'square': return SIN[i] * 0.75 + SIN[(3 * i) % TABLE] * 0.25 + SIN[(5 * i) % TABLE] * 0.14
    case 'saw': return SIN[i] * 0.6 + SIN[(2 * i) % TABLE] * 0.3 + SIN[(3 * i) % TABLE] * 0.2 + SIN[(4 * i) % TABLE] * 0.12
    case 'pluck': return SIN[i] * 0.78 + SIN[(2 * i) % TABLE] * 0.16 + SIN[(3 * i) % TABLE] * 0.06
    case 'strings': return SIN[i] * 0.62 + SIN[(2 * i) % TABLE] * 0.22 + SIN[(3 * i) % TABLE] * 0.1 + SIN[(2 * i + 7) % TABLE] * 0.06
    case 'epiano': return SIN[i] * 0.82 + SIN[(2 * i) % TABLE] * 0.14 + SIN[(4 * i) % TABLE] * 0.04
    default: return SIN[i]
  }
}

function envelope(age: number, dur: number, attack: number, release: number): number {
  if (age < attack) return age / Math.max(attack, 1e-6)
  const left = dur - age
  if (left < release) return Math.max(0.0, left / Math.max(release, 1e-6))
  return 1.0
}

type Kind = 'pad' | 'bass' | 'pluck' | 'kick' | 'hat' | 'snare'
type Ev = [number, number, number, number, Kind, Wave]
type Act = [number, number, number, number, Kind, Wave, number]

function events(brief: MusicBrief, preset: StylePreset, rnd: () => number): Ev[] {
  const { bpm, mode, energy, brightness, percussion, swing } = brief
  const dur = brief.duration
  const beat = 60.0 / bpm
  const chordLen = beat * 4
  const step = beat / 4
  const root = mode === 'major' ? 48 : 45
  const { prog, layers: L, drum, waves } = preset
  const interval = (v: number) => {
    if (mode === preset.mode) return v
    const pitch = (v + 12) % 12
    return mode === 'minor' ? v - Number([4,9,11].includes(pitch)) : v + Number([3,8,10].includes(pitch))
  }
  const chord = preset.chord.map(interval), scale = preset.scale.map(interval)
  const lead = brief.instrumentation[0] || ''
  const leadWave: Wave = /电钢琴/.test(lead) ? 'epiano' : /钢琴|木吉他|古筝|琵琶|古琴/.test(lead) ? 'pluck'
    : /电吉他|铜管/.test(lead) ? 'saw' : /弦乐|提琴|二胡/.test(lead) ? 'strings'
    : /笛/.test(lead) ? 'sine' : /萨克斯/.test(lead) ? 'square' : waves.lead
  const bassLevel = brief.exclusions.includes('贝斯') || brief.exclusions.includes('低音提琴') ? 0 : L.bass
  const motif = Array.from({length: 8}, () => Math.floor(rnd() * scale.length))

  const ev: Ev[] = []
  const r4 = (x: number) => Math.round(x * 10000) / 10000
  const swingShift = (s: number) => (s % 2 === 1 ? swing * step * 0.5 : 0)
  const add = (start: number, length: number, freq: number, amp: number, kind: Kind, wave: Wave) => {
    if (start >= dur || start + length <= 0) return
    ev.push([r4(start), r4(length), freq, amp, kind, wave])
  }

  // Important cuts snapped to the nearest beat (PRD 6.3 perceptual match).
  const accentBeats = new Set<number>()
  const beatCount = Math.floor(dur / beat) + 1
  for (const t of brief.accent_times || []) {
    let best = 0, bestD = Infinity
    for (let i = 0; i < beatCount; i++) {
      const d = Math.abs(i * beat - t)
      if (d < bestD) { bestD = d; best = i }
    }
    accentBeats.add(best)
  }

  const bars = Math.floor(dur / chordLen) + 2
  for (let k = 0; k < bars; k++) {
    const t0 = k * chordLen
    const cr = root + interval(prog[k % prog.length])
    // Sustained harmony layer.
    for (const c of chord) {
      add(t0, chordLen + (preset.key === 'ambient' ? 1.2 : 0.25), mtof(cr + c),
        0.075 * L.pad * (0.6 + brightness * 0.6), 'pad', waves.pad)
    }
    // Bass: walking bass for jazz / lofi, otherwise a root pedal.
    if (preset.key === 'funk' || preset.key === 'synthwave') {
      const pattern = preset.key === 'funk' ? [0, 3, 6, 7, 10, 13] : [0, 2, 4, 6, 8, 10, 12, 14]
      pattern.forEach((s, i) => add(t0 + s * step, step * 1.5, mtof(cr - 12 + (i % 3 === 2 ? 7 : 0)),
        0.11 * bassLevel, 'bass', waves.bass))
    } else if (preset.key === 'jazz' || preset.key === 'lofi') {
      const walk = [0, chord[1] || 4, 7, scale[Math.floor(rnd() * scale.length)]]
      for (let b = 0; b < 4; b++) {
        add(t0 + b * beat, beat * 0.9, mtof(cr - 12 + walk[b]), 0.11 * bassLevel, 'bass', waves.bass)
      }
    } else {
      add(t0, chordLen * 0.92, mtof(cr - 12), 0.12 * bassLevel, 'bass', waves.bass)
    }
    // Melodic / arpeggio layer.
    const arpStep = beat / preset.arpRate
    const steps = Math.floor(chordLen / arpStep)
    for (let s = 0; s < steps; s++) {
      const position = (t0 + s * arpStep) / dur
      const density = brief.contour === 'build' ? position : brief.contour === 'ease' ? 1 - position : 0.5
      if (s && rnd() > 0.15 + energy * 0.45 + density * 0.4) continue
      const m = rnd() > 0.72
        ? cr + 12 + chord[Math.floor(rnd() * chord.length)]
        : cr + 12 + scale[motif[(s + 2 * Math.floor(k / 4)) % motif.length]]
      add(t0 + s * arpStep + swingShift(s), 0.26 + rnd() * 0.22, mtof(m),
        0.055 * energy * (0.7 + brightness * 0.5) * L.pluck, 'pluck', leadWave)
    }
    // Place the fill just before the snapped transition, even mid-bar.
    for (let b = k * 4 + 1; b <= k * 4 + 4; b++) {
      if (!accentBeats.has(b)) continue
      for (let j = 0; j < 3; j++) {
        add(b * beat - (3 - j) * beat / 4, 0.16,
          mtof(cr + 12 + scale[(j + 1) % scale.length]), 0.07 * energy * L.pluck, 'pluck', leadWave)
      }
    }
  }

  // Drum grid (16 steps per 4/4 bar).
  if (percussion > 0) {
    const nbars = Math.floor(dur / chordLen) + 1
    for (let k = 0; k < nbars; k++) {
      const t0 = k * chordLen
      for (const s of drum.kick) {
        const strong = accentBeats.has(k * 4 + Math.floor(s / 4))
        add(t0 + s * step + swingShift(s), 0.19, 1,
          0.2 * percussion * L.kick * (strong ? 1.25 : 1), 'kick', 'sine')
      }
      for (const s of drum.snare) {
        add(t0 + s * step + swingShift(s), 0.13, 1, 0.11 * percussion * L.snare, 'snare', 'sine')
      }
      if (percussion > 0.25) {
        for (const s of drum.hat) {
          if (rnd() < 0.5 + percussion * 0.45) {
            const strong = accentBeats.has(k * 4 + Math.floor(s / 4))
            add(t0 + s * step + swingShift(s), 0.045, 1,
              0.04 * percussion * L.hat * (strong ? 1.25 : 1), 'hat', 'sine')
          }
        }
      }
    }
  }
  ev.sort((a, b) => a[0] - b[0])
  return ev
}

/** Synthesize a 16-bit mono WAV Blob plus the raw PCM for quality checks. */
export function synthesize(brief: MusicBrief): SynthResult {
  const preset = getPreset(brief.style)
  const dur = Number(brief.duration)
  const n = Math.floor(SR * dur)
  const buf = new Float64Array(n)
  const seedText = [brief.generation_prompt, brief.bpm, brief.style, brief.duration,
    brief.mode, brief.instrumentation.join(','), brief.no_drums, brief.swing].join('|')
  const rnd = lcg(stableSeed(seedText))
  const ev = events(brief, preset, rnd)
  let ei = 0
  let active: Act[] = []
  const noise = lcg(987654321)
  const lpA = 0.35 + brief.brightness * 0.6
  const baseLift = (preset.key === 'cinematic' || preset.key === 'electronic') ? 0.72 : 0.86
  const vinyl = preset.key === 'lofi' ? 0.0035 : 0
  const slowPad = preset.key === 'ambient' || preset.key === 'cinematic'
  const pianoPluck = preset.key === 'piano' || preset.key === 'classical'
  let lp = 0

  for (let i = 0; i < n; i++) {
    const t = i / SR
    while (ei < ev.length && ev[ei][0] <= t) {
      const [start, length, freq, amp, kind, wave] = ev[ei]
      active.push([start, length, freq, amp, kind, wave, 2 * Math.PI * freq / SR])
      ei++
    }
    let v = 0.0
    const keep: Act[] = []
    for (const a of active) {
      const age = t - a[0]
      if (age > a[1]) continue
      keep.push(a)
      const kind = a[4]
      if (kind === 'hat' || kind === 'snare') {
        const decay = kind === 'hat' ? 2 : 3
        v += a[3] * (noise() * 2 - 1) * Math.pow(1 - age / a[1], decay)
        continue
      }
      if (kind === 'kick') {
        const f = 92 - 48 * Math.min(1.0, age / 0.12)
        const ph = (f * age) % 1.0
        v += a[3] * SIN[Math.floor(ph * TABLE) % TABLE] * Math.pow(1 - age / a[1], 2.2)
        continue
      }
      const ph = (a[6] * i / (2 * Math.PI)) % 1.0
      const s = osc(a[5], ph)
      let env: number
      if (kind === 'pad') env = envelope(age, a[1], slowPad ? 1.2 : 0.35, slowPad ? 1.5 : 0.5)
      else if (kind === 'pluck') env = Math.pow(1 - age / a[1], pianoPluck ? 2.4 : 1.7)
      else env = envelope(age, a[1], 0.02, 0.12)
      v += a[3] * s * env
    }
    active = keep
    const lift = baseLift + (1 - baseLift) * Math.min(1.0, t / Math.max(dur * 0.55, 1))
    const shape = brief.contour === 'ease' ? 1 - 0.6 * t / dur :
      brief.contour === 'build' ? 0.4 + 0.6 * Math.min(1, t / dur * 1.3) : 1
    const raw = v * shape * lift + (vinyl ? vinyl * (noise() * 2 - 1) : 0)
    lp += lpA * (raw - lp)  // brightness-dependent one-pole low pass
    buf[i] = lp
  }

  const fade = Math.floor(SR * preset.tail)
  for (let i = 0; i < Math.min(fade, n); i++) {
    const k = i / fade
    buf[i] *= k
    buf[n - 1 - i] *= k
  }
  let peak = 0, sumSq = 0
  for (let i = 0; i < n; i++) { const x = Math.abs(buf[i]); if (x > peak) peak = x; sumSq += buf[i] * buf[i] }
  if (!peak) peak = 1.0
  const gain = peak > 0.88 ? 0.88 / peak : 1.0
  const rms = Math.sqrt(sumSq / n)

  const pcm = new Int16Array(n)
  for (let i = 0; i < n; i++) pcm[i] = Math.round(Math.max(-1, Math.min(1, buf[i] * gain)) * 32767)

  const dataLen = n * 2
  const buffer = new ArrayBuffer(44 + dataLen)
  const dv = new DataView(buffer)
  const str = (off: number, s: string) => { for (let i = 0; i < s.length; i++) dv.setUint8(off + i, s.charCodeAt(i)) }
  str(0, 'RIFF'); dv.setUint32(4, 36 + dataLen, true); str(8, 'WAVE')
  str(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true)
  dv.setUint32(24, SR, true); dv.setUint32(28, SR * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true)
  str(36, 'data'); dv.setUint32(40, dataLen, true)
  const bytes = new Uint8Array(buffer, 44)
  for (let i = 0; i < n; i++) {
    const val = pcm[i]
    bytes[2 * i] = val & 0xff
    bytes[2 * i + 1] = (val >> 8) & 0xff
  }
  return {
    blob: new Blob([buffer], { type: 'audio/wav' }),
    pcm,
    quality: {
      duration: Math.round(dur * 100) / 100,
      sample_rate: SR,
      peak: Math.round(Math.min(peak * gain, 1.0) * 1000) / 1000,
      rms: Math.round(rms * gain * 10000) / 10000,
      bytes: dataLen + 44,
      sample_count: n,
    },
  }
}
