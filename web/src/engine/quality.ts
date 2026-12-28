/** Evaluation metrics, ported from eval/metrics.py (PRD 11.2).
 *  beat_alignment_score is a diagnostic, never the only quality signal. */
import type { MusicBrief, QualityReport } from '../types'
import type { SynthQuality } from './synthesis'

const round = (x: number, d = 3) => { const p = Math.pow(10, d); return Math.round(x * p) / p }

export function beatAlignmentScore(accentTimes: number[], beatTimes: number[], tolerance = 0.25): number {
  if (!accentTimes.length || !beatTimes.length) return 0.0
  const scores = accentTimes.map(a => {
    let d = Infinity
    for (const b of beatTimes) d = Math.min(d, Math.abs(b - a))
    return Math.max(0.0, 1 - d / tolerance)
  })
  return round(scores.reduce((x, y) => x + y, 0) / scores.length)
}

export function tempoStability(beatTimes: number[]): number {
  if (beatTimes.length < 3) return 0.0
  const gaps = beatTimes.slice(1).map((b, i) => b - beatTimes[i])
  const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length
  if (mean <= 0) return 0.0
  const sd = Math.sqrt(gaps.reduce((a, g) => a + (g - mean) ** 2, 0) / gaps.length)
  return round(Math.max(0.0, 1 - sd / mean))
}

export function audioQualityChecks(pcm: Int16Array, quality: SynthQuality, expectedDuration: number, name = 'audio.wav') {
  const out: Record<string, unknown> = { valid: false, path: name }
  try {
    const n = pcm.length
    out.sample_rate = quality.sample_rate
    out.channels = 1
    out.sample_width = 2
    out.frames = n
    out.duration = round(n / quality.sample_rate, 2)
    let peak = 0, sumSq = 0, clipped = 0, silent = 0
    for (let i = 0; i < n; i++) {
      const v = pcm[i]
      const a = Math.abs(v)
      if (a > peak) peak = a
      sumSq += v * v
      if (a >= 32700) clipped++
      if (a < 64) silent++
    }
    const peakN = peak / 32768.0
    const rms = Math.sqrt(sumSq / n) / 32768.0
    out.peak = round(peakN)
    out.rms = round(rms, 4)
    out.clipping_ratio = round(clipped / n, 5)
    out.silence_ratio = round(silent / n)
    out.duration_ok = Math.abs(n / quality.sample_rate - expectedDuration) < 1.0
    out.no_clipping = clipped / n < 0.001
    out.not_silent = silent / n < 0.9
    out.valid = true
  } catch (e) { out.error = String(e) }
  return out
}

export function qualityReport(brief: MusicBrief, pcm: Int16Array, quality: SynthQuality, extra?: Record<string, unknown>): QualityReport {
  const beats = brief.beat_times || []
  // A cut can be at most half a beat away from the nearest beat on a grid.
  const tol = Math.max(0.25, (60.0 / (brief.bpm || 96)) / 2)
  const report: QualityReport = {
    audio_quality_checks: audioQualityChecks(pcm, quality, brief.duration),
    shot_density: brief.shot_density,
    beat_alignment_score: beatAlignmentScore(brief.accent_times || [], beats, tol),
    beat_alignment_tolerance: round(tol),
    tempo_stability: tempoStability(beats),
    bpm: brief.bpm,
    prompt_version: brief.prompt_version,
  }
  if (extra) {
    report.generation = {
      provider: extra.provider, model: extra.model, cost: extra.cost, latency: extra.latency,
    }
  }
  return report
}
