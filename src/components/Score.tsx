import { useEffect, useRef, useState } from 'react'
import { Articulation, BarlineType, Beam, Dot, Formatter, Fraction, Modifier, Renderer, Stave, StaveNote, Tuplet, Voice } from 'vexflow'
import { completeVoice, getBeatUnits, getEventsUnits, getMeasureUnits, groupTriplets, judgeKeyOf } from '../lib/rhythm'
import type { Exercise, PlaybackPosition, RhythmEvent, VoiceKey } from '../types/rhythm'

interface ScoreProps {
  exercise: Exercise
  voiceMode: 'single' | 'double'
  activePosition: PlaybackPosition | null
  /** 挑战模式逐音判定结果：key = `${小节}:${声部}:${事件序号}` */
  judged?: Record<string, 'hit' | 'miss'>
  hidden?: boolean
  progressiveHidden?: boolean
}

/** 判定配色（与参考站一致） */
const HIT_COLOR = '#16a34a'
const MISS_COLOR = '#dc2626'
const CURSOR_COLOR = '#ffd3e8'

interface CursorGeometry { x: number; top: number; bottom: number }

/** 落点：上声部第三间、下声部第一间（常见架子鼓记谱位置） */
const KEY_BY_VOICE: Record<VoiceKey, string> = { upper: 'c/5', lower: 'f/4' }
/** 单声部时放在中线，避免谱面整体偏上 */
const SINGLE_KEY = 'b/4'

const ROW_HEIGHT = 178
const STAVE_OFFSET = 38

export default function Score({ exercise, voiceMode, activePosition, judged, hidden, progressiveHidden }: ScoreProps) {
  const host = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(900)
  /** 音符 id / 判定颜色缓存：用于按需上色，避免每次判定都重排整页 */
  const noteEls = useRef(new Map<string, SVGGraphicsElement>())
  const paintState = useRef(new Map<string, string>())
  const cursorGeom = useRef(new Map<string, CursorGeometry>())

  useEffect(() => {
    const container = host.current?.parentElement
    if (!container) return
    const measure = () => setWidth(Math.max(280, container.clientWidth - 24))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(container)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!host.current) return
    host.current.replaceChildren()
    noteEls.current.clear()
    paintState.current.clear()
    cursorGeom.current.clear()
    if (hidden) return

    const perRow = width < 560 ? 1 : width < 900 ? 2 : Math.min(4, exercise.measureCount)
    const rows = Math.ceil(exercise.measureCount / perRow)
    const height = rows * ROW_HEIGHT + 12
    const renderer = new Renderer(host.current, Renderer.Backends.SVG)
    renderer.resize(width, height)
    const context = renderer.getContext()
    context.setFont('Segoe UI', 12)
    // currentColor 让谱面颜色跟随 --score-ink（浅色/深色主题都能正确显示）
    context.setStrokeStyle('currentColor')
    context.setFillStyle('currentColor')

    // 按绘制顺序给音符元素编号（VexFlow 的 element id 不一定可靠，不能当锚点）
    let drawnNotes = 0
    const measureWidth = (width - 16) / perRow
    const [beats, beatValue] = exercise.timeSignature.split('/').map(Number)
    const target = getMeasureUnits(exercise.timeSignature)

    const buildPart = (source: RhythmEvent[], voiceKey: VoiceKey, measureIndex: number) => {
      const events = mergeFullMeasureRest(completeVoice(source, target, getBeatUnits(exercise.timeSignature)), target)
      const stemDirection = voiceKey === 'upper' ? 1 : -1

      const notes = events.map(event => {
        const key = voiceMode === 'single' ? SINGLE_KEY : KEY_BY_VOICE[voiceKey]
        // 附点音符必须「dots 定 tick + Dot 定字形」两样都给齐，缺任何一半都会出错（见下方注释）
        const note = event.fullMeasureRest
          // 整小节休止：符面固定用全休止并居中，但时值按小节实际长度（2/4 只有 8 个单位）
          ? new StaveNote({ clef: 'percussion', keys: [key], duration: 'wr', stemDirection, durationOverride: new Fraction(target, 16), alignCenter: true })
          : new StaveNote({
            clef: 'percussion',
            keys: [key],
            duration: `${event.duration}${event.rest ? 'r' : ''}`,
            dots: event.dotted ? 1 : 0,
            stemDirection,
          })
        // 这个 VexFlow 构建里 dots 参数只影响 tick，不绘制附点字形；必须同时挂 Dot 修饰符，
        // 否则附点音符按 1.5 倍占位却看起来像普通音符，小节会显得「少半拍」
        if (event.dotted) Dot.buildAndAttach([note], { all: true })
        if (event.accent && !event.rest) {
          note.addModifier(
            new Articulation('a>').setPosition(voiceKey === 'upper' ? Modifier.Position.ABOVE : Modifier.Position.BELOW),
            0,
          )
        }
        return note
      })

      // Tuplet 必须先于 Beam 创建，符杠才能拿到正确的 tick 与分组
      const tuplets = groupTriplets(events).map(({ start, end }) =>
        new Tuplet(notes.slice(start, end), {
          numNotes: 3,
          notesOccupied: 2,
          bracketed: true,
          ratioed: false,
          location: voiceKey === 'upper' || voiceMode === 'single' ? Tuplet.LOCATION_TOP : Tuplet.LOCATION_BOTTOM,
        }),
      )

      const beams = Beam.generateBeams(notes, {
        groups: Beam.getDefaultBeamGroups(exercise.timeSignature),
        stemDirection,
        maintainStemDirections: true,
        beamRests: false,
      })

      const voice = new Voice({ numBeats: beats, beatValue }).setMode(Voice.Mode.SOFT).addTickables(notes)
      // 一个单位 = 1024 tick；时值对不上说明记谱参数与数据脱节，开发环境直接提示
      if (import.meta.env.DEV) {
        if (Math.abs(voice.getTicksUsed().value() - target * 1024) > 1) {
          console.warn('小节时值与拍号不一致', exercise.timeSignature, voice.getTicksUsed().value(), target * 1024)
        }
        // 附点必须有对应字形，否则谱面看起来会比实际时值短
        events.forEach((event, index) => {
          const dots = notes[index].getModifiersByType('Dot').length
          if ((event.dotted ? 1 : 0) !== dots) {
            console.warn('附点数量与字形不一致', event.duration, event.dotted, dots)
          }
        })
      }
      return { voice, beams, tuplets, notes, voiceKey, measureIndex }
    }

    exercise.measures.forEach((measure, measureIndex) => {
      const row = Math.floor(measureIndex / perRow)
      const col = measureIndex % perRow
      const x = 8 + col * measureWidth
      const y = row * ROW_HEIGHT + STAVE_OFFSET
      const isFirst = measureIndex === 0
      const isLast = measureIndex === exercise.measureCount - 1

      const stave = new Stave(x, y, measureWidth, { leftBar: col === 0 })
      if (isFirst) stave.addClef('percussion').addTimeSignature(exercise.timeSignature)
      if (isLast) stave.setEndBarType(BarlineType.DOUBLE)
      stave.setContext(context).draw()

      const parts = [buildPart(measure.upper, 'upper', measureIndex)]
      if (voiceMode === 'double') parts.push(buildPart(measure.lower, 'lower', measureIndex))
      const voices = parts.map(part => part.voice)

      new Formatter().joinVoices(voices).formatToStave(voices, stave)

      voices.forEach(voice => voice.draw(context, stave))
      parts.forEach(part => {
        part.beams.forEach(beam => beam.setContext(context).draw())
        part.tuplets.forEach(tuplet => tuplet.setContext(context).draw())
      })

      // 记录每个音符的 SVG 节点（上色用）与横坐标（光标用）。
      // 绘制顺序固定为：逐小节、上声部后下声部、音符按事件顺序，
      // 因此可以直接按 .vf-stavenote 的文档顺序切片对应。
      const staffTop = stave.getYForLine(0)
      const staffBottom = stave.getYForLine(stave.getNumLines() - 1)
      const groups = host.current ? [...host.current.querySelectorAll<SVGGElement>('.vf-stavenote')] : []
      parts.forEach(part => {
        part.notes.forEach((_note, index) => {
          const element = groups[drawnNotes++]
          if (!element) return
          const key = judgeKeyOf(measureIndex, part.voiceKey, index)
          noteEls.current.set(key, element)
          const box = element.getBBox()
          cursorGeom.current.set(key, { x: box.x + box.width / 2, top: staffTop, bottom: staffBottom })
        })
      })
    })
  }, [exercise, width, voiceMode, hidden])

  // 渐进隐藏：单独 effect 覆盖已演奏小节，避免重复排版
  useEffect(() => {
    const svg = host.current?.querySelector('svg')
    if (!svg) return
    svg.querySelectorAll('.score-cover').forEach(node => node.remove())
    if (!progressiveHidden || !activePosition) return
    const perRow = width < 560 ? 1 : width < 900 ? 2 : Math.min(4, exercise.measureCount)
    const measureWidth = (width - 16) / perRow
    for (let index = 0; index < activePosition.measure; index++) {
      const row = Math.floor(index / perRow)
      const col = index % perRow
      const cover = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
      cover.setAttribute('class', 'score-cover')
      // 左移 3px 盖住小节起始的纵线，避免露出一根孤立竖线
      cover.setAttribute('x', String(8 + col * measureWidth - 3))
      cover.setAttribute('y', String(row * ROW_HEIGHT + STAVE_OFFSET - 6))
      cover.setAttribute('width', String(measureWidth - 1))
      cover.setAttribute('height', '132')
      cover.setAttribute('rx', '8')
      svg.appendChild(cover)
    }
  }, [progressiveHidden, activePosition, width, exercise])

  // 逐音判定上色：只改动符头，不触发整页重排（符干、符杠、重音保持黑色，贴近参考站观感）
  useEffect(() => {
    const entries = judged ?? {}
    // 结果被清空（重新开始挑战）时把旧颜色还原
    for (const key of [...paintState.current.keys()]) {
      if (entries[key]) continue
      const glyph = noteEls.current.get(key)?.querySelector<SVGElement>('.vf-notehead text')
      if (glyph) glyph.style.fill = ''
      paintState.current.delete(key)
    }
    for (const [key, result] of Object.entries(entries)) {
      if (paintState.current.get(key) === result) continue
      // 注意：这个构建把重音记号、附点也塞进了 .vf-notehead 组里，
      // 因此只给第一个 <text>（真正的符头字形）上色，符干/符杠/重音仍为黑色
      const glyph = noteEls.current.get(key)?.querySelector<SVGElement>('.vf-notehead text')
      if (!glyph) continue
      glyph.style.fill = result === 'hit' ? HIT_COLOR : MISS_COLOR
      paintState.current.set(key, result)
    }
  }, [judged])

  // 播放光标：一条半透明竖条跟着当前音符走（双声部也不会来回闪）
  useEffect(() => {
    const svg = host.current?.querySelector('svg')
    if (!svg) return
    const existing = svg.querySelector<SVGRectElement>('.score-cursor')
    const geometry = activePosition
      ? cursorGeom.current.get(judgeKeyOf(activePosition.measure, activePosition.voice, activePosition.event))
      : undefined
    if (!geometry) {
      existing?.remove()
      return
    }
    const cursor = existing ?? document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    if (!existing) {
      cursor.setAttribute('class', 'score-cursor')
      cursor.setAttribute('rx', '8')
      cursor.setAttribute('fill', CURSOR_COLOR)
      cursor.setAttribute('opacity', '0.85')
    }
    cursor.setAttribute('x', String(Math.round(geometry.x - 8)))
    cursor.setAttribute('y', String(Math.round(geometry.top - 11)))
    cursor.setAttribute('width', '16')
    cursor.setAttribute('height', String(Math.round(geometry.bottom - geometry.top + 22)))
    // 始终置于最上层（判定上色与遮盖层都可能后插入）
    svg.appendChild(cursor)
  }, [activePosition, judged, width, exercise])

  return (
    <div className="score-wrap" aria-label="节奏乐谱">
      {hidden && <div className="score-hidden"><span>乐谱已隐藏</span><small>跟随听觉记忆演奏，或点击“显示节奏”</small></div>}
      <div ref={host} className={hidden ? 'score-svg hidden-score' : 'score-svg'} />
    </div>
  )
}

type RenderEvent = RhythmEvent & { fullMeasureRest?: boolean }

/** 整小节没有音符时用居中全休止代替一串休止符，更符合出版习惯 */
function mergeFullMeasureRest(events: RhythmEvent[], target: number): RenderEvent[] {
  if (!events.length || !events.every(event => event.rest)) return events
  if (Math.abs(getEventsUnits(events) - target) > 0.001) return events
  return [{ ...events[0], duration: 'w', dotted: false, triplet: false, units: target, fullMeasureRest: true }]
}
