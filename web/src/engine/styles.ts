/** Style presets shared by the planner and the synthesizer.
 *  Each preset changes chord movement, scale, voicing, drum grid and envelope,
 *  so different style prompts produce clearly different audio. */
import type { StyleKey } from './intent'

export type Wave = 'sine' | 'triangle' | 'square' | 'saw' | 'pluck' | 'strings' | 'epiano'

export interface StylePreset {
  key: StyleKey
  label: string
  bpm: number
  mode: 'major' | 'minor'
  energy: number
  brightness: number
  percussion: number
  swing: number
  prog: number[]
  scale: number[]
  chord: number[]
  waves: { pad: Wave; bass: Wave; lead: Wave }
  layers: { pad: number; bass: number; pluck: number; kick: number; hat: number; snare: number }
  drum: { kick: number[]; snare: number[]; hat: number[] }
  arpRate: number          // notes per beat
  instruments: string[]
  tail: number             // fade length in seconds
}

const MAJ = [0, 2, 4, 5, 7, 9, 11]
const MIN = [0, 2, 3, 5, 7, 8, 10]
const PENT_MAJ = [0, 2, 4, 7, 9]
const PENT_MIN = [0, 3, 5, 7, 10]
const HAT8 = [0, 2, 4, 6, 8, 10, 12, 14]
const HAT16 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]

export const STYLE_PRESETS: Record<StyleKey, StylePreset> = {
  default: {
    key: 'default', label: '轻器乐铺底', bpm: 96, mode: 'major', energy: 0.55,
    brightness: 0.6, percussion: 0.42, swing: 0,
    prog: [0, 5, 7, 5], scale: PENT_MAJ, chord: [0, 4, 7],
    waves: { pad: 'sine', bass: 'sine', lead: 'pluck' },
    layers: { pad: 1, bass: 1, pluck: 1, kick: 1, hat: 1, snare: 0 },
    drum: { kick: [0, 8], snare: [], hat: HAT8 },
    arpRate: 2, instruments: ['铺底合成器', '贝斯', '拨弦', '轻鼓点'], tail: 0.7,
  },
  ambient: {
    key: 'ambient', label: '氛围环境', bpm: 64, mode: 'major', energy: 0.3,
    brightness: 0.34, percussion: 0.0, swing: 0,
    prog: [0, 0, 5, 5], scale: [0, 2, 4, 7, 9], chord: [0, 4, 7, 11],
    waves: { pad: 'strings', bass: 'triangle', lead: 'sine' },
    layers: { pad: 1.5, bass: 0.45, pluck: 0.4, kick: 0, hat: 0, snare: 0 },
    drum: { kick: [], snare: [], hat: [] },
    arpRate: 0.5, instruments: ['铺底合成器', '氛围音景'], tail: 2.4,
  },
  piano: {
    key: 'piano', label: '钢琴独奏', bpm: 78, mode: 'major', energy: 0.45,
    brightness: 0.7, percussion: 0.0, swing: 0.08,
    prog: [0, 7, 3, 5], scale: MAJ, chord: [0, 4, 7, 11],
    waves: { pad: 'sine', bass: 'triangle', lead: 'pluck' },
    layers: { pad: 0.35, bass: 0.55, pluck: 2.1, kick: 0, hat: 0, snare: 0 },
    drum: { kick: [], snare: [], hat: [] },
    arpRate: 2, instruments: ['钢琴'], tail: 1.2,
  },
  jazz: {
    key: 'jazz', label: '爵士', bpm: 112, mode: 'major', energy: 0.62,
    brightness: 0.62, percussion: 0.45, swing: 0.62,
    prog: [0, 2, 5, 7], scale: [0, 2, 3, 5, 7, 9, 10], chord: [0, 4, 7, 10],
    waves: { pad: 'epiano', bass: 'triangle', lead: 'epiano' },
    layers: { pad: 0.9, bass: 1.1, pluck: 0.9, kick: 0.55, hat: 0.85, snare: 0.4 },
    drum: { kick: [0, 10], snare: [4, 12], hat: HAT8 },
    arpRate: 1.5, instruments: ['电钢琴', '低音提琴', '刷镲', '萨克斯'], tail: 0.8,
  },
  lofi: {
    key: 'lofi', label: 'Lo-fi 嘻哈', bpm: 82, mode: 'minor', energy: 0.42,
    brightness: 0.4, percussion: 0.6, swing: 0.3,
    prog: [0, -3, -5, -7], scale: PENT_MIN, chord: [0, 3, 7, 10],
    waves: { pad: 'epiano', bass: 'triangle', lead: 'epiano' },
    layers: { pad: 1.1, bass: 0.9, pluck: 0.75, kick: 1.15, hat: 0.6, snare: 0.8 },
    drum: { kick: [0, 7, 8], snare: [4, 12], hat: HAT8 },
    arpRate: 1, instruments: ['电钢琴', '柔和鼓组', '贝斯', '黑胶噪点'], tail: 1.0,
  },
  electronic: {
    key: 'electronic', label: '电子', bpm: 128, mode: 'minor', energy: 0.85,
    brightness: 0.85, percussion: 0.9, swing: 0,
    prog: [0, 7, 5, 3], scale: [0, 2, 3, 5, 7, 8, 10], chord: [0, 3, 7],
    waves: { pad: 'saw', bass: 'square', lead: 'square' },
    layers: { pad: 0.65, bass: 1.3, pluck: 1.5, kick: 1.5, hat: 1.1, snare: 0.9 },
    drum: { kick: [0, 4, 8, 12], snare: [4, 12], hat: HAT16 },
    arpRate: 4, instruments: ['合成器', '电子鼓', '低音合成器', '琶音器'], tail: 0.5,
  },
  folk: {
    key: 'folk', label: '民谣木吉他', bpm: 96, mode: 'major', energy: 0.55,
    brightness: 0.72, percussion: 0.3, swing: 0.05,
    prog: [0, 7, 5, 7], scale: PENT_MAJ, chord: [0, 4, 7],
    waves: { pad: 'triangle', bass: 'sine', lead: 'pluck' },
    layers: { pad: 0.5, bass: 0.85, pluck: 1.8, kick: 0.5, hat: 0.4, snare: 0 },
    drum: { kick: [0, 8], snare: [], hat: [0, 4, 8, 12] },
    arpRate: 2, instruments: ['木吉他', '贝斯', '轻打击'], tail: 0.9,
  },
  cinematic: {
    key: 'cinematic', label: '电影配乐', bpm: 84, mode: 'minor', energy: 0.7,
    brightness: 0.5, percussion: 0.55, swing: 0,
    prog: [0, -4, -2, -5], scale: MIN, chord: [0, 3, 7],
    waves: { pad: 'strings', bass: 'triangle', lead: 'strings' },
    layers: { pad: 1.6, bass: 0.9, pluck: 0.7, kick: 1.4, hat: 0.2, snare: 0.7 },
    drum: { kick: [0], snare: [8], hat: [] },
    arpRate: 1, instruments: ['弦乐', '定音鼓', '铜管', '铺底合成器'], tail: 2.0,
  },
  rock: {
    key: 'rock', label: '摇滚', bpm: 132, mode: 'minor', energy: 0.9,
    brightness: 0.75, percussion: 0.95, swing: 0,
    prog: [0, 7, 5, -2], scale: PENT_MIN, chord: [0, 3, 7],
    waves: { pad: 'square', bass: 'saw', lead: 'square' },
    layers: { pad: 0.55, bass: 1.25, pluck: 1.2, kick: 1.5, hat: 1.0, snare: 1.3 },
    drum: { kick: [0, 6, 8, 14], snare: [4, 12], hat: HAT8 },
    arpRate: 2, instruments: ['电吉他', '鼓组', '贝斯'], tail: 0.4,
  },
  classical: {
    key: 'classical', label: '古典室内乐', bpm: 92, mode: 'major', energy: 0.5,
    brightness: 0.68, percussion: 0.0, swing: 0,
    prog: [0, 5, 7, 5], scale: MAJ, chord: [0, 4, 7],
    waves: { pad: 'strings', bass: 'triangle', lead: 'pluck' },
    layers: { pad: 1.35, bass: 0.6, pluck: 1.3, kick: 0, hat: 0, snare: 0 },
    drum: { kick: [], snare: [], hat: [] },
    arpRate: 2, instruments: ['弦乐', '钢琴', '木管'], tail: 1.6,
  },
}

export const getPreset = (key: string): StylePreset =>
  STYLE_PRESETS[(key in STYLE_PRESETS ? key : 'default') as StyleKey]
