/** Offline instrumental synthesizer, ported from server/synthesis.py.
 *  Deterministic: the same MusicBrief always yields the same WAV, which keeps
 *  evaluation runs comparable. Runs entirely in the browser (no server). */
import type { MusicBrief } from '../types'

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
    // Math.imul keeps the 32-bit multiply exact (no float precision loss).
    s = (Math.imul(1103515245, s) + 12345) & 0x7FFFFFFF
    return s / 0x7FFFFFFF
  }
}

/** Synchronous stable seed (browser replacement for sha256 hexdigest[:8]). */
function stableSeed(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

function envelope(age: number, dur: number, attack: number, release: number): number {
  if (age < attack) return age / Math.max(attack, 1e-6)
  const left = dur - age
  if (left < release) return Math.max(0.0, left / Math.max(release, 1e-6))
  return 1.0
}

type Ev = [number, number, number, number, string]
type Act = [number, number, number, number, string, number]

function events(brief: MusicBrief, rnd: () => number): Ev[] {
  const bpm = brief.bpm, beat = 60.0 / bpm, dur = brief.duration
  const major = brief.mode === 'major'
  const energy = brief.energy, brightness = brief.brightness, percussion = brief.percussion
  const root = major ? 48 : 45
  const third = major ? 4 : 3
  const pent = major ? [0, 2, 4, 7, 9] : [0, 3, 5, 7, 10]
  const prog = major ? [0, 5, 7, 5] : [0, -2, -5, -2]
  const chordLen = beat * 4
  const ev: Ev[] = []
  const r4 = (x: number) => Math.round(x * 10000) / 10000

  const add = (start: number, length: number, freq: number, amp: number, kind: string) => {
    if (start >= dur || start + length <= 0) return
    ev.push([r4(start), r4(length), freq, amp, kind])
  }

  // Important cuts snapped to the nearest beat (PRD 6.3 perceptual match).
  const accents = new Set<number>()
  const beatCount = Math.floor(dur / beat) + 1
  for (const t of brief.accent_times || []) {
    let best = 0, bestD = Infinity
    for (let i = 0; i < beatCount; i++) {
      const d = Math.abs(i * beat - t)
      if (d < bestD) { bestD = d; best = i }
    }
    accents.add(best)
  }
  const beats = beatCount

  for (let k = 0; k < Math.floor(dur / chordLen) + 2; k++) {
    const t0 = k * chordLen
    const cr = root + prog[k % prog.length]
    const chord = [cr, cr + third, cr + 7]
    for (const m of chord) add(t0, chordLen + 0.25, mtof(m), 0.085 * (0.6 + brightness * 0.6), 'pad')
    add(t0, chordLen * 0.92, mtof(cr - 12), 0.13, 'bass')
    const steps = Math.floor(chordLen / (beat / 2))
    for (let s = 0; s < steps; s++) {
      if (rnd() > 0.42 + energy * 0.4) continue
      let m = cr + 12 + pent[Math.floor(rnd() * pent.length)]
      if (rnd() > 0.72) m = chord[Math.floor(rnd() * chord.length)] + 12
      add(t0 + s * beat / 2, 0.3 + rnd() * 0.2, mtof(m), 0.055 * energy * (0.7 + brightness * 0.5), 'pluck')
    }
    let hasAccent = false
    for (let b = k * 4; b < k * 4 + 5; b++) if (accents.has(b)) { hasAccent = true; break }
    if (hasAccent) {
      for (let j = 0; j < 3; j++) {
        add(t0 + chordLen - (3 - j) * beat / 4, 0.16,
          mtof(cr + 12 + pent[(j + 1) % pent.length]), 0.075 * energy, 'pluck')
      }
    }
  }

  for (let i = 0; i < beats; i++) {
    const t = i * beat
    const strong = accents.has(i)
    if (percussion > 0.15 && (i % 2 === 0 || percussion > 0.55 || strong)) {
      add(t, 0.19, 1.0, 0.2 * percussion * (strong ? 1.25 : 1.0), 'kick')
    }
    if (percussion > 0.3) {
      for (const h of [0, beat / 2]) {
        if (rnd() < 0.55 + percussion * 0.4) {
          add(t + h, 0.045, 1.0, 0.045 * percussion * (strong ? 1.3 : 1.0), 'hat')
        }
      }
    }
  }
  ev.sort((a, b) => a[0] - b[0])
  return ev
}

/** Synthesize a 16-bit mono WAV Blob plus the raw PCM for quality checks. */
export function synthesize(brief: MusicBrief): SynthResult {
  const dur = Number(brief.duration)
  const n = Math.floor(SR * dur)
  const buf = new Float64Array(n)
  const rnd = lcg(stableSeed(brief.generation_prompt + String(brief.bpm)))
  const ev = events(brief, rnd)
  let ei = 0
  let active: Act[] = []
  const noise = lcg(987654321)

  for (let i = 0; i < n; i++) {
    const t = i / SR
    while (ei < ev.length && ev[ei][0] <= t) {
      const [start, length, freq, amp, kind] = ev[ei]
      active.push([start, length, freq, amp, kind, 2 * Math.PI * freq / SR])
      ei++
    }
    let v = 0.0
    const keep: Act[] = []
    for (const a of active) {
      const age = t - a[0]
      if (age > a[1]) continue
      keep.push(a)
      const kind = a[4]
      if (kind === 'hat') {
        v += a[3] * (noise() * 2 - 1) * Math.pow(1 - age / a[1], 2)
        continue
      }
      if (kind === 'kick') {
        const f = 92 - 48 * Math.min(1.0, age / 0.12)
        const ph = (f * age) % 1.0
        v += a[3] * SIN[Math.floor(ph * TABLE) % TABLE] * Math.pow(1 - age / a[1], 2.2)
        continue
      }
      const ph = (a[5] * i / (2 * Math.PI)) % 1.0
      let s = SIN[Math.floor(ph * TABLE) % TABLE]
      let env: number
      if (kind === 'pad') {
        s = s * 0.82 + SIN[Math.floor((ph * 2) % 1.0 * TABLE)] * 0.18
        env = envelope(age, a[1], 0.35, 0.5)
      } else if (kind === 'pluck') {
        env = Math.pow(1 - age / a[1], 1.7)
      } else {
        env = envelope(age, a[1], 0.02, 0.12)
      }
      v += a[3] * s * env
    }
    active = keep
    buf[i] = v * (0.86 + 0.14 * Math.min(1.0, t / Math.max(dur * 0.55, 1)))
  }

  const fade = Math.floor(SR * 0.7)
  for (let i = 0; i < Math.min(fade, n); i++) {
    const k = i / fade
    buf[i] *= k
    buf[n - 1 - i] *= k
  }
  let peak = 0
  let sumSq = 0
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
  const blob = new Blob([buffer], { type: 'audio/wav' })
  return {
    blob,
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
