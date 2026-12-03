export type DurationKey = 'w' | 'h' | 'q' | '8' | '16'
export type VoiceKey = 'upper' | 'lower'
export type Theme = 'light' | 'dark'
export type Language = 'zh-CN' | 'zh-TW' | 'en'

export interface RhythmEvent {
  id: string
  duration: DurationKey
  units: number
  dotted?: boolean
  rest?: boolean
  triplet?: boolean
  accent?: boolean
}

export interface RhythmMeasure {
  upper: RhythmEvent[]
  lower: RhythmEvent[]
}

export interface Exercise {
  id: string
  timeSignature: string
  measureCount: number
  measures: RhythmMeasure[]
}

export interface CustomPattern {
  enabled: boolean
  frequency: number
  voice: 'both' | VoiceKey
  events: RhythmEvent[]
}

export interface MetronomeSettings {
  customEnabled: boolean
  subdivision: 1 | 2 | 3 | 4
  measures: 1 | 2 | 4
  pattern: number[]
}

export interface RhythmSettings {
  timeSignatures: string[]
  customNumerator: number
  customDenominator: number
  measureCounts: number[]
  customMeasureCount: number
  allowedDurations: DurationKey[]
  allowDotted: boolean
  syncopation: number
  probabilities: Record<DurationKey | 'triplet', number>
  dottedChance: number
  voiceMode: 'single' | 'double'
  accentChance: number
  customPattern: CustomPattern
  metronome: MetronomeSettings
  theme: Theme
  language: Language
  metronomeSound: 'electronic' | 'wood'
  volume: number
  upperSound: string
  lowerSound: string
  midiEnabled: boolean
  latency: number
}

export interface PlaybackPosition {
  measure: number
  event: number
  voice: VoiceKey
}

export interface ChallengeResult {
  hits: number
  total: number
  accuracy: number
  early: number
  late: number
}
