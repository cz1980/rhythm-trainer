import type { DurationKey, Exercise, RhythmEvent, RhythmSettings, VoiceKey } from '../types/rhythm'

export const DURATION_UNITS: Record<DurationKey, number> = { w: 16, h: 8, q: 4, '8': 2, '16': 1 }
export const DURATION_NAMES: Record<DurationKey, string> = {
  w: '全音符', h: '二分音符', q: '四分音符', '8': '八分音符', '16': '十六分音符',
}

/** 乐器音色选项：none = 不发声（只留节拍器） */
export const SOUND_OPTIONS: { value: string; label: string }[] = [
  { value: 'none', label: '无（不发声）' },
  { value: 'kick', label: '大鼓' },
  { value: 'snare', label: '小鼓' },
  { value: 'clap', label: '拍手' },
  { value: 'taiko', label: '太鼓' },
  { value: 'wood', label: '木鱼' },
  { value: 'random', label: '随机' },
]
export const soundLabel = (value: string) => SOUND_OPTIONS.find(option => option.value === value)?.label ?? value

export const defaultSettings: RhythmSettings = {
  timeSignatures: ['4/4'], customNumerator: 5, customDenominator: 4,
  measureCounts: [4], customMeasureCount: 8,
  allowedDurations: ['h', 'q', '8', '16'], allowDotted: true,
  syncopation: 20, dottedChance: 20,
  probabilities: { w: 20, h: 15, q: 30, '8': 30, '16': 20, triplet: 35 },
  voiceMode: 'single', accentChance: 0,
  customPattern: { enabled: false, frequency: 70, voice: 'both', events: [] },
  metronome: { customEnabled: false, subdivision: 1, measures: 1, pattern: [] },
  theme: 'light', language: 'zh-CN', metronomeSound: 'electronic', volume: 70,
  upperSound: 'none', lowerSound: 'none', midiEnabled: false, latency: 0,
}

export const makeId = () => Math.random().toString(36).slice(2, 9)

/** 时值比较的容差（三连音会产生 4/3 这样的分数单位） */
const EPS = 0.001

/** 以「全音符 = 16」为单位的拍号总时值 */
export const getMeasureUnits = (timeSignature: string) => {
  const [n, d] = timeSignature.split('/').map(Number)
  return (n || 4) * 16 / (d || 4)
}

/** 一小节的「一拍」占多少单位：4/4 → 4，6/8 → 6（附点四分） */
export const getBeatUnits = (timeSignature: string) => {
  const [n, d] = timeSignature.split('/').map(Number)
  if (!n || !d) return 4
  // 复合拍号（6/8、9/8、12/8）以附点四分为一拍
  if (d === 8 && n % 3 === 0) return 6
  return 16 / d
}

/** 事件真实时值的唯一计算入口，避免 units 与记谱符号脱节 */
export const eventUnits = (event: Pick<RhythmEvent, 'duration' | 'dotted' | 'triplet'>) => {
  const base = DURATION_UNITS[event.duration] ?? 4
  if (event.triplet) return base * 2 / 3
  return event.dotted ? base * 1.5 : base
}

/** 优先使用事件上已记录的 units（整小节休止会显式覆盖为小节长度） */
export const getEventsUnits = (events: RhythmEvent[]) =>
  events.reduce((sum, event) => sum + (Number.isFinite(event.units) ? event.units : eventUnits(event)), 0)

/**
 * 补齐小节时值。
 * 休止符按拍边界拆分（不跨越拍点），符合传统记谱习惯；
 * 整小节为空时返回单个全休止，由渲染层居中绘制。
 */
export function completeVoice(events: RhythmEvent[], target: number, beat = 4): RhythmEvent[] {
  const completed = events.map(event => ({ ...event }))
  // 自定义节奏型可能超出一小节：截掉尾部放不下的音符，保证渲染不崩
  let used = getEventsUnits(completed)
  while (used > target + EPS && completed.length) {
    used -= completed.pop()!.units
  }
  if (used >= target - EPS) return completed

  if (!completed.some(event => !event.rest)) {
    return [makeEvent('w', { rest: true, units: target })]
  }

  const restOrder: DurationKey[] = ['h', 'q', '8', '16']
  const inBeatOrder: DurationKey[] = ['q', '8', '16']
  let cursor = used
  while (cursor < target - EPS) {
    const remaining = target - cursor
    const beatPos = Number((cursor % beat).toFixed(3))
    // 拍点上可以用二分休止（跨两拍）；拍中只能用一拍之内的休止，避免出现跨拍歧义
    const pool = beatPos < EPS ? restOrder : inBeatOrder
    const budget = beatPos < EPS ? remaining : beat - beatPos
    const duration = pool.find(key => DURATION_UNITS[key] <= budget + EPS)
      ?? restOrder.find(key => DURATION_UNITS[key] <= remaining + EPS)
    if (!duration) throw new Error('无法补齐小节时值')
    completed.push({ ...makeEvent(duration, { rest: true }), units: DURATION_UNITS[duration] })
    cursor += DURATION_UNITS[duration]
  }
  return completed
}

export function makeEvent(duration: DurationKey, options: Partial<RhythmEvent> = {}): RhythmEvent {
  // 三连音与附点互斥，避免出现「附点三连音」这种无法记谱的组合
  const triplet = options.triplet ? true : false
  const dotted = triplet ? false : Boolean(options.dotted)
  const units = eventUnits({ duration, dotted, triplet })
  return { id: makeId(), duration, units, ...options, dotted, triplet }
}

/** 逐音判定/上色用的键：小节:声部:事件序号 */
export const judgeKeyOf = (measure: number, voice: VoiceKey, event: number) => `${measure}:${voice}:${event}`

/** 把连续的三连音按 3 个一组切分，供渲染层生成 Tuplet */
export function groupTriplets(events: RhythmEvent[]): { start: number; end: number }[] {
  const groups: { start: number; end: number }[] = []
  let index = 0
  while (index < events.length) {
    if (!events[index].triplet) { index++; continue }
    let end = index
    while (end < events.length && events[end].triplet && end - index < 3) end++
    if (end - index === 3) groups.push({ start: index, end })
    index = end
  }
  return groups
}

const weightedPick = (candidates: { duration: DurationKey; units: number; dotted: boolean; aligned: boolean }[], settings: RhythmSettings) => {
  // 正好落在拍点上的时值优先，减少跨拍的碎音，符杠分组更干净
  const weights = candidates.map(c => Math.max(0, settings.probabilities[c.duration]) * (c.dotted ? 0.7 : 1) * (c.aligned ? 1.6 : 1))
  const total = weights.reduce((a, b) => a + b, 0)
  if (!total) return candidates[Math.floor(Math.random() * candidates.length)]
  let roll = Math.random() * total
  for (let i = 0; i < candidates.length; i++) {
    roll -= weights[i]
    if (roll <= 0) return candidates[i]
  }
  return candidates[candidates.length - 1]
}

/**
 * 生成单声部节奏。
 * 约束：音符不随意跨越拍点（只有「从拍点起音、且正好落到拍点」的情况才允许跨拍），
 * 这样符杠可以按拍分组、小节内不用连线也能准确读出时值。
 */
function randomVoice(target: number, settings: RhythmSettings, voice: VoiceKey, beat = 4): RhythmEvent[] {
  const events: RhythmEvent[] = []
  const custom = settings.customPattern
  if (custom.enabled && custom.events.length && (custom.voice === 'both' || custom.voice === voice) && Math.random() * 100 < custom.frequency) {
    let used = 0
    for (const source of custom.events) {
      if (used + source.units <= target + EPS) {
        events.push({ ...source, id: makeId() })
        used += source.units
      }
    }
  }
  const accent = () => Math.random() * 100 < settings.accentChance

  let guard = 0
  while (getEventsUnits(events) < target - EPS && guard++ < 200) {
    const used = getEventsUnits(events)
    const remaining = target - used
    const beatPos = Number((used % beat).toFixed(3))
    const toBeat = beatPos < EPS ? beat : beat - beatPos

    // 三连音：简单拍、从拍点起、整拍内放得下（3 个八分 = 1 拍）
    if (beat === 4 && beatPos < EPS && remaining >= 4 - EPS && Math.random() * 100 < settings.probabilities.triplet * 0.14) {
      for (let index = 0; index < 3; index++) events.push(makeEvent('8', { triplet: true, accent: accent() }))
      continue
    }
    // 切分句式：八分 + 四分 + 八分（3+3+2），落点回到拍点
    if (beat === 4 && beatPos < EPS && remaining >= 8 - EPS && Math.random() * 100 < settings.syncopation * 0.5) {
      events.push(makeEvent('8', { accent: accent() }))
      events.push(makeEvent('q', { accent: accent() }))
      events.push(makeEvent('8', { accent: accent() }))
      continue
    }

    // 允许的最短时值：若不足一拍的空隙小于它，就会被迫插入用户没勾选的符值（例如 16 分）
    const minUnit = settings.allowedDurations.reduce((min, duration) => Math.min(min, DURATION_UNITS[duration]), 16)
    const fits = (units: number) => {
      if (units > remaining + EPS) return false
      const end = beatPos + units
      if (beatPos > EPS && end > beat + EPS && Math.abs(end % beat) > EPS) return false
      // 剩余到下一拍的空隙必须能被可用符值整除，否则会被迫插入用户没勾选的符值
      const toNextBeat = Math.abs(end % beat) < EPS ? 0 : beat - (end % beat)
      return toNextBeat < EPS || Math.abs(toNextBeat % minUnit) < EPS
    }

    const aligned = (units: number) => Math.abs((beatPos + units) % beat) < EPS && beatPos + units >= beat - EPS
    const candidates: { duration: DurationKey; units: number; dotted: boolean; aligned: boolean }[] = []
    settings.allowedDurations.forEach(duration => {
      const base = DURATION_UNITS[duration]
      if (fits(base)) candidates.push({ duration, units: base, dotted: false, aligned: aligned(base) })
      if (duration !== '16' && settings.allowDotted && fits(base * 1.5) && Math.random() * 100 < settings.dottedChance) {
        candidates.push({ duration, units: base * 1.5, dotted: true, aligned: aligned(base * 1.5) })
      }
    })
    if (!candidates.length) {
      const fallback = [...settings.allowedDurations]
        .sort((a, b) => DURATION_UNITS[b] - DURATION_UNITS[a])
        .find(d => DURATION_UNITS[d] <= Math.min(remaining, toBeat) + EPS)
        ?? (['16', '8', 'q', 'h', 'w'] as DurationKey[]).find(d => DURATION_UNITS[d] <= remaining + EPS)
      if (!fallback) break
      events.push(makeEvent(fallback, { accent: accent() }))
      continue
    }
    const picked = weightedPick(candidates, settings)
    events.push(makeEvent(picked.duration, { dotted: picked.dotted, accent: accent() }))
  }
  return completeVoice(events, target, beat)
}

export function generateExercise(settings: RhythmSettings): Exercise {
  const signatures = settings.timeSignatures.length ? settings.timeSignatures : ['4/4']
  const counts = settings.measureCounts.length ? settings.measureCounts : [4]
  const timeSignature = signatures[Math.floor(Math.random() * signatures.length)]
  const measureCount = counts[Math.floor(Math.random() * counts.length)]
  const target = getMeasureUnits(timeSignature)
  const beat = getBeatUnits(timeSignature)
  const measures = Array.from({ length: measureCount }, () => ({
    upper: randomVoice(target, settings, 'upper', beat),
    lower: settings.voiceMode === 'double' ? randomVoice(target, settings, 'lower', beat) : [],
  }))
  return { id: makeId(), timeSignature, measureCount, measures }
}

export const generateSet = (settings: RhythmSettings) => Array.from({ length: 20 }, () => generateExercise(settings))

/** 每拍秒数（未使用，保留供节拍器/音频侧复用） */
export function beatSeconds(bpm: number, signature: string) {
  const denominator = Number(signature.split('/')[1] || 4)
  return 60 / bpm * (4 / denominator)
}
