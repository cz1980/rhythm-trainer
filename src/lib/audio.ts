import type { Exercise, PlaybackPosition, RhythmSettings, VoiceKey } from '../types/rhythm'
import { getBeatUnits, getMeasureUnits } from './rhythm'

interface ScheduledEvent { time: number; position: PlaybackPosition; eventId: string; voice: VoiceKey; rest: boolean }

/** 打击判定窗口（秒）：早/晚各 190ms 都算命中 */
const HIT_WINDOW = 0.19

export class AudioEngine {
  private ctx?: AudioContext
  private sources: AudioScheduledSourceNode[] = []
  private timers: number[] = []
  private interval?: number
  /** 已结算（命中或漏音）的事件 id，O(1) 判重 */
  private settled = new Set<string>()
  /** 用音频时钟驱动 UI 光标与漏音判定的循环句柄 */
  private uiLoop?: number
  challengeStart = 0
  challengeEvents: ScheduledEvent[] = []

  private ensure() {
    if (!this.ctx) this.ctx = new AudioContext()
    if (this.ctx.state === 'suspended') void this.ctx.resume()
    return this.ctx
  }

  private track<T extends AudioScheduledSourceNode>(source: T) {
    this.sources.push(source)
    source.onended = () => { this.sources = this.sources.filter(item => item !== source) }
    return source
  }

  private tone(time: number, frequency: number, duration: number, volume: number, type: OscillatorType = 'sine', endFrequency?: number) {
    const ctx = this.ensure()
    const osc = this.track(ctx.createOscillator())
    const gain = ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(frequency, time)
    if (endFrequency) osc.frequency.exponentialRampToValueAtTime(endFrequency, time + duration)
    gain.gain.setValueAtTime(Math.max(0.0001, volume), time)
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration)
    osc.connect(gain).connect(ctx.destination)
    osc.start(time)
    osc.stop(time + duration + 0.01)
  }

  private noise(time: number, duration: number, volume: number, highpass = 900) {
    const ctx = this.ensure()
    const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * duration), ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
    const source = this.track(ctx.createBufferSource())
    const filter = ctx.createBiquadFilter()
    const gain = ctx.createGain()
    filter.type = 'highpass'
    filter.frequency.value = highpass
    gain.gain.setValueAtTime(volume, time)
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration)
    source.buffer = buffer
    source.connect(filter).connect(gain).connect(ctx.destination)
    source.start(time)
  }

  click(time: number, accent: boolean, settings: RhythmSettings) {
    const volume = settings.volume / 100 * (accent ? 0.42 : 0.24)
    if (settings.metronomeSound === 'wood') {
      this.tone(time, accent ? 1050 : 780, 0.065, volume, 'sine', accent ? 720 : 540)
    } else {
      this.tone(time, accent ? 1560 : 1040, 0.045, volume, 'square')
    }
  }

  hit(time: number, voice: VoiceKey, settings: RhythmSettings, accent = false) {
    const name = voice === 'upper' ? settings.upperSound : settings.lowerSound
    // 音色为「无」时不发声：练习时只留节拍器（判定与着色仍照常进行）
    if (name === 'none') return
    const sound = name === 'random' ? ['kick', 'snare', 'clap', 'taiko'][Math.floor(Math.random() * 4)] : name
    const volume = settings.volume / 100 * (accent ? 0.65 : 0.45)
    if (sound === 'kick') this.tone(time, 145, 0.18, volume, 'sine', 46)
    else if (sound === 'snare') { this.noise(time, 0.12, volume * 0.65, 1100); this.tone(time, 190, 0.08, volume * 0.25, 'triangle') }
    else if (sound === 'clap') { this.noise(time, 0.035, volume, 1400); this.noise(time + 0.025, 0.06, volume * 0.7, 1400) }
    else if (sound === 'taiko') this.tone(time, 105, 0.26, volume, 'sine', 58)
    else this.tone(time, 680, 0.08, volume, 'triangle', 390)
  }

  stop() {
    if (this.interval) window.clearInterval(this.interval)
    this.interval = undefined
    this.timers.forEach(window.clearTimeout)
    this.timers = []
    this.sources.forEach(source => { try { source.stop() } catch { /* already stopped */ } })
    this.sources = []
    if (this.uiLoop) window.clearInterval(this.uiLoop)
    this.uiLoop = undefined
    this.settled.clear()
    this.challengeEvents = []
  }

  startMetronome(settings: RhythmSettings, bpm: number, signature: string, onTick: (beat: number) => void) {
    this.stop()
    const ctx = this.ensure()
    // 与播放中的节拍器一致：一拍 = getBeatUnits() 个内部单位，6/8 等复合拍按附点四分计
    const subdivision = Math.max(1, Math.round(settings.metronome.subdivision) || 1)
    const stepUnits = getBeatUnits(signature) / subdivision
    const stepSeconds = 60 / bpm * stepUnits / 4
    const stepsPerMeasure = Math.max(1, Math.round(getMeasureUnits(signature) / stepUnits))
    const steps = stepsPerMeasure * settings.metronome.measures
    let step = 0
    let next = ctx.currentTime + 0.08
    const scheduler = () => {
      while (next < ctx.currentTime + 0.12) {
        const custom = settings.metronome.customEnabled && settings.metronome.pattern.length
        const state = custom ? settings.metronome.pattern[step % settings.metronome.pattern.length] : 1
        const accent = step % stepsPerMeasure === 0 || state === 2
        if (state !== 0) this.click(next, accent, settings)
        const at = step
        this.timers.push(window.setTimeout(() => onTick(at), Math.max(0, (next - ctx.currentTime) * 1000)))
        next += stepSeconds
        step = (step + 1) % steps
      }
    }
    scheduler()
    this.interval = window.setInterval(scheduler, 25)
  }

  startExercise(exercise: Exercise, settings: RhythmSettings, bpm: number, options: {
    metronome: boolean
    countIn?: boolean
    onPosition: (position: PlaybackPosition | null) => void
    /** 某个音的判定窗口过去仍未命中（漏音），用于逐音红/绿反馈 */
    onMiss?: (position: PlaybackPosition) => void
    onEnd: () => void
  }) {
    this.stop()
    const ctx = this.ensure()
    const beat = 60 / bpm
    const unit = beat / 4
    const measureUnits = getMeasureUnits(exercise.timeSignature)
    const countInUnits = options.countIn ? measureUnits : 0
    const start = ctx.currentTime + 0.12 + countInUnits * unit
    this.challengeStart = start
    this.challengeEvents = []
    // 节拍器步长：一拍 = getBeatUnits() 个内部单位（4/4 为 4，6/8 为 6），再按细分切分。
    // 旧代码用 4/分母 得到 1 个单位（十六分），导致 4/4 里一拍敲 4 下，且忽略"细分"设置。
    const metronomeStep = Math.max(0.001, getBeatUnits(exercise.timeSignature) / Math.max(1, Math.round(settings.metronome.subdivision) || 1))
    const metronomePattern = settings.metronome.customEnabled && settings.metronome.pattern.length ? settings.metronome.pattern : null
    const scheduleClicks = (fromUnits: number, toUnits: number, origin: number) => {
      let index = 0
      for (let offset = fromUnits; offset < toUnits - 0.001; offset += metronomeStep) {
        const state = metronomePattern ? metronomePattern[index % metronomePattern.length] : 1
        if (state !== 0) this.click(origin + offset * unit, index === 0 || state === 2, settings)
        index++
      }
    }
    if (options.countIn) scheduleClicks(-measureUnits, 0, start)
    let cursor = start
    exercise.measures.forEach((measure, measureIndex) => {
      ;(['upper', 'lower'] as VoiceKey[]).forEach(voice => {
        let voiceCursor = cursor
        measure[voice].forEach((event, eventIndex) => {
          const position = { measure: measureIndex, event: eventIndex, voice }
          this.challengeEvents.push({ time: voiceCursor, position, eventId: event.id, voice, rest: !!event.rest })
          if (!event.rest) this.hit(voiceCursor, voice, settings, event.accent)
          voiceCursor += event.units * unit
        })
      })
      if (options.metronome) scheduleClicks(0, measureUnits, cursor)
      cursor += measureUnits * unit
    })

    // 光标与漏音判定统一由「音频时钟」驱动。
    // 之前用 setTimeout 算延迟、再用 ctx.currentTime 比较，两个时钟一漂移就会
    // 在音符刚到时误判成漏音（实测表现为“全部打不上”），这里彻底去掉这个耦合。
    const timeline = [...this.challengeEvents].sort((a, b) => a.time - b.time)
    const endTime = cursor + 0.15
    let positionIndex = 0
    let settleIndex = 0
    this.uiLoop = window.setInterval(() => {
      const now = ctx.currentTime
      while (positionIndex < timeline.length && timeline[positionIndex].time <= now) {
        options.onPosition(timeline[positionIndex].position)
        positionIndex++
      }
      while (settleIndex < timeline.length && now >= timeline[settleIndex].time + 0.19) {
        const event = timeline[settleIndex]
        if (!event.rest && !this.settled.has(event.eventId)) {
          this.settled.add(event.eventId)
          options.onMiss?.(event.position)
        }
        settleIndex++
      }
      if (now >= endTime) {
        if (this.uiLoop) window.clearInterval(this.uiLoop)
        this.uiLoop = undefined
        options.onPosition(null)
        options.onEnd()
      }
    }, 25)
  }

  judgeInput(voice: VoiceKey, latency = 0):
    | { hit: true; difference: number; eventId: string; position: PlaybackPosition }
    | { hit: false; difference: number }
    | null {
    if (!this.ctx || !this.challengeStart) return null
    const now = this.ctx.currentTime - latency / 1000
    // 预备拍阶段（第一个音判定窗口之前）的敲击直接忽略，避免误报「未命中」并闪反馈。
    // 阈值必须与 HIT_WINDOW 一致：若比窗口更严，会把第一个音的「提前按」判成漏音。
    if (now < this.challengeStart - HIT_WINDOW) return null
    const candidates = this.challengeEvents.filter(event => !event.rest && event.voice === voice && !this.settled.has(event.eventId))
    let nearest: ScheduledEvent | undefined
    let difference = Infinity
    candidates.forEach(event => {
      const delta = now - event.time
      if (Math.abs(delta) < Math.abs(difference)) { nearest = event; difference = delta }
    })
    if (!nearest || Math.abs(difference) > HIT_WINDOW) return { hit: false, difference }
    this.settled.add(nearest.eventId)
    return { hit: true, difference, eventId: nearest.eventId, position: nearest.position }
  }
}
