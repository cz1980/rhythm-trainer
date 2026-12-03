import type { DurationKey, Exercise, RhythmEvent, RhythmSettings, VoiceKey } from '../types/rhythm'
import { completeVoice, getBeatUnits, getMeasureUnits, groupTriplets } from './rhythm'

export function downloadFile(name: string, content: string, type: string) {
  const blob = new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function exportSettings(settings: RhythmSettings) {
  downloadFile('rhythm-settings.json', JSON.stringify(settings, null, 2), 'application/json')
}

/** 每个四分音符 12 个 division：可整除八分(6)、十六分(3)、三连八分(4)、三连十六分(2) */
const DIVISIONS = 12
/** 内部时值单位（全音符 = 16）换算成 division 的系数 */
const DIVISION_PER_UNIT = DIVISIONS / 4

const TYPE_NAMES: Record<DurationKey, string> = { w: 'whole', h: 'half', q: 'quarter', '8': 'eighth', '16': '16th' }

/**
 * 声部对应的记谱位置（与谱面一致，按高音谱号习惯换算）：上声部第三间 C5、下声部第一间 F4。
 * 关键：两个声部必须落在不同位置，否则 MuseScore 会把它们叠在一条线上，
 * 出现"一个声部被吞掉 / 两个声部粘在一起"的观感。
 */
const POSITION: Record<VoiceKey, { step: string; octave: number }> = {
  upper: { step: 'C', octave: 5 },
  lower: { step: 'F', octave: 4 },
}
/** 符干方向必须显式写出，否则导入器按音高自行判断，两个声部容易变成同向 */
const STEM: Record<VoiceKey, string> = { upper: 'up', lower: 'down' }

const toDivision = (units: number) => Math.round(units * DIVISION_PER_UNIT)

interface NoteContext {
  voice: VoiceKey
  voiceNumber: number
  tripletStart: boolean
  tripletStop: boolean
  measureRest: boolean
}

function buildNote(event: RhythmEvent, context: NoteContext) {
  const head = event.rest
    ? context.measureRest ? '<rest measure="yes"/>' : '<rest/>'
    : `<unpitched><display-step>${POSITION[context.voice].step}</display-step>`
      + `<display-octave>${POSITION[context.voice].octave}</display-octave></unpitched>`

  const parts: string[] = [head, `<duration>${toDivision(event.units)}</duration>`, `<voice>${context.voiceNumber}</voice>`]

  // 整小节休止不写 type：长度由小节决定，否则 3/4、2/4 里会出现"whole 只有 3 拍"的非法音符
  if (!context.measureRest) {
    parts.push(`<type>${TYPE_NAMES[event.duration]}</type>`)
    if (event.dotted) parts.push('<dot/>')
    if (event.triplet) {
      parts.push('<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>')
    }
    if (!event.rest) parts.push(`<stem>${STEM[context.voice]}</stem>`)
  }
  // 整小节休止刻意不写 <type>：小节长度由 <duration> + 拍号决定，
  // 写成 whole 会让 3/4、6/8 出现"类型与实际长度不符"的音符，导入器可能直接丢弃

  parts.push('<staff>1</staff>')

  const notations: string[] = []
  if (context.tripletStart) notations.push('<tuplet type="start" number="1"/>')
  if (context.tripletStop) notations.push('<tuplet type="stop" number="1"/>')
  if (event.accent && !event.rest) notations.push('<articulations><accent/></articulations>')
  if (notations.length) parts.push(`<notations>${notations.join('')}</notations>`)

  return `<note>${parts.join('')}</note>`
}

/** 把一条练习序列化成 MusicXML（纯函数，方便自测） */
export function buildMusicXml(exercise: Exercise): string {
  const [beats, beatType] = exercise.timeSignature.split('/').map(Number)
  const target = getMeasureUnits(exercise.timeSignature)
  const beat = getBeatUnits(exercise.timeSignature)

  const attributes = '<attributes>'
    + `<divisions>${DIVISIONS}</divisions>`
    + '<key><fifths>0</fifths></key>'
    + `<time><beats>${beats}</beats><beat-type>${beatType}</beat-type></time>`
    + '<clef><sign>percussion</sign><line>2</line></clef>'
    + '<staff-details><staff-lines>5</staff-lines></staff-details>'
    + '</attributes>'

  const measures = exercise.measures.map((measure, measureIndex) => {
    const voiceKeys: VoiceKey[] = measure.lower.length ? ['upper', 'lower'] : ['upper']

    const voices = voiceKeys.map((voiceKey, voiceIndex) => {
      const events = completeVoice(measure[voiceKey], target, beat)
      const groups = groupTriplets(events)
      const isMeasureRest = events.length === 1 && Boolean(events[0].rest) && Math.abs(events[0].units - target) < 0.001
      const total = events.reduce((sum, event) => sum + toDivision(event.units), 0)
      const notes = events.map((event, eventIndex) => {
        const group = groups.find(item => eventIndex >= item.start && eventIndex < item.end)
        return buildNote(event, {
          voice: voiceKey,
          voiceNumber: voiceIndex + 1,
          tripletStart: group !== undefined && eventIndex === group.start,
          tripletStop: group !== undefined && eventIndex === group.end - 1,
          measureRest: isMeasureRest,
        })
      })
      return { body: notes.join(''), total }
    })

    const chunks: string[] = [measureIndex === 0 ? attributes : '']
    voices.forEach((voice, index) => {
      // 回退量 = 上一个声部实际占用的时值（不写死整小节）：即使某声部没填满，
      // 也不会把后面的声部推出小节之外，导致导入后尾部音符被丢弃
      if (index > 0) chunks.push(`<backup><duration>${voices[index - 1].total}</duration></backup>`)
      chunks.push(voice.body)
    })

    return `<measure number="${measureIndex + 1}">${chunks.join('')}</measure>`
  })

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
    '<score-partwise version="4.0">',
    '<work><work-title>节奏视奏练习</work-title></work>',
    '<identification><encoding><software>Rhythm Practice</software></encoding></identification>',
    '<part-list><score-part id="P1"><part-name>Rhythm</part-name></score-part></part-list>',
    `<part id="P1">${measures.join('')}</part>`,
    '</score-partwise>',
  ].join('')
}

export function exportMusicXml(exercise: Exercise) {
  downloadFile('rhythm-exercise.musicxml', buildMusicXml(exercise), 'application/vnd.recordare.musicxml+xml')
}
