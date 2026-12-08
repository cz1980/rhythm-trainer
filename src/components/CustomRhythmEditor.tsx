import { useEffect, useMemo, useState } from 'react'
import { Pause, Play, Trash2, Undo2 } from 'lucide-react'
import Score from './Score'
import { Field, RangeRow } from './Controls'
import type { AudioEngine } from '../lib/audio'
import { DURATION_NAMES, getMeasureUnits, makeEvent } from '../lib/rhythm'
import type { DurationKey, Exercise, PlaybackPosition, RhythmEvent, RhythmSettings } from '../types/rhythm'

interface Props {
  settings: RhythmSettings
  onChange: (settings: RhythmSettings) => void
  bpm: number
  audio: AudioEngine
  onNotify: (message: string) => void
}

const cloneEvents = (events: RhythmEvent[]) => events.map(event => ({ ...event }))
const noteOptions: { duration: DurationKey; dotted?: boolean }[] = [
  { duration: 'w' }, { duration: 'h', dotted: true }, { duration: 'h' }, { duration: 'q', dotted: true },
  { duration: 'q' }, { duration: '8', dotted: true }, { duration: '8' }, { duration: '16' },
]

export default function CustomRhythmEditor({ settings, onChange, bpm, audio, onNotify }: Props) {
  const [selected, setSelected] = useState(-1)
  const [history, setHistory] = useState<RhythmEvent[][]>([])
  const [playing, setPlaying] = useState(false)
  const [activePosition, setActivePosition] = useState<PlaybackPosition | null>(null)
  const pattern = settings.customPattern
  const signature = settings.timeSignatures[0] || '4/4'
  const target = getMeasureUnits(signature)
  const used = pattern.events.reduce((sum, event) => sum + event.units, 0)
  const preview = useMemo<Exercise>(() => ({ id: 'custom-preview', timeSignature: signature, measureCount: 1, measures: [{ upper: pattern.events, lower: [] }] }), [pattern.events, signature])
  /**
   * 试听必须出声：乐器音色选「无」时是给正式演奏用的（只留节拍器），
   * 若直接复用会让试听按钮完全静音，因此这里回退到中性打击音（木鱼）。
   */
  const previewSettings = useMemo(() => {
    const fallback = (sound: string) => (sound === 'none' ? 'wood' : sound)
    return { ...settings, upperSound: fallback(settings.upperSound), lowerSound: fallback(settings.lowerSound) }
  }, [settings])

  useEffect(() => () => { audio.stop() }, [audio])

  const update = (events: RhythmEvent[]) => {
    setHistory(items => [...items, cloneEvents(pattern.events)])
    onChange({ ...settings, customPattern: { ...pattern, events } })
  }
  const add = (duration: DurationKey, options: Partial<RhythmEvent> = {}) => {
    const additions = Array.from({ length: options.triplet ? 3 : 1 }, () => makeEvent(duration, options))
    const addedUnits = additions.reduce((sum, event) => sum + event.units, 0)
    if (used + addedUnits > target + 0.001) {
      onNotify(`当前 ${signature} 小节剩余时值不足，未添加`)
      return
    }
    update([...pattern.events, ...additions])
    setSelected(pattern.events.length)
  }
  const move = (direction: number) => {
    const targetIndex = selected + direction
    if (selected < 0 || targetIndex < 0 || targetIndex >= pattern.events.length) return
    const events = [...pattern.events]
    ;[events[selected], events[targetIndex]] = [events[targetIndex], events[selected]]
    update(events)
    setSelected(targetIndex)
  }
  const undo = () => {
    const previous = history.at(-1)
    if (!previous) return
    onChange({ ...settings, customPattern: { ...pattern, events: previous } })
    setHistory(items => items.slice(0, -1))
    setSelected(-1)
  }
  const togglePreview = () => {
    if (playing) { audio.stop(); setPlaying(false); setActivePosition(null); return }
    if (!pattern.events.length) return
    audio.stop(); setPlaying(true)
    audio.startExercise(preview, previewSettings, bpm, {
      metronome: false, countIn: false,
      onPosition: setActivePosition,
      onEnd: () => { setPlaying(false); setActivePosition(null) },
    })
  }
  const optionName = (duration: DurationKey, dotted = false, rest = false) => `${dotted ? '附点' : ''}${rest ? DURATION_NAMES[duration].replace('音符', '') : DURATION_NAMES[duration]}${rest ? '休止符' : ''}`

  return <div className="custom-editor">
    <div className="editor-heading"><div><h3>自定义节奏型</h3><p>点击添加，拖动调整顺序；不足一小节时会自动补齐。</p></div><label className="switch-label"><input type="checkbox" checked={pattern.enabled} onChange={event => onChange({ ...settings, customPattern: { ...pattern, enabled: event.target.checked } })}/>启用</label></div>
    {pattern.enabled && <>
      <div className="palette-section"><h4>音符</h4><div className="note-palette">{noteOptions.map(option => <button key={`${option.duration}-${option.dotted}`} className="palette-button" onClick={() => add(option.duration, { dotted: option.dotted })}>{optionName(option.duration, option.dotted)}</button>)}</div></div>
      <div className="palette-section"><h4>休止符</h4><div className="note-palette">{noteOptions.map(option => <button key={`${option.duration}-${option.dotted}-rest`} className="palette-button" onClick={() => add(option.duration, { dotted: option.dotted, rest: true })}>{optionName(option.duration, option.dotted, true)}</button>)}</div></div>
      <div className="palette-section"><h4>三连音（一次添加一组）</h4><div className="note-palette">{(['q','8','16'] as DurationKey[]).map(duration => <button key={duration} className="palette-button" onClick={() => add(duration, { triplet: true })}>{DURATION_NAMES[duration].replace('音符', '')}三连音</button>)}</div></div>
      <div className="pattern-meta"><span>当前拍号 <strong>{signature}</strong></span><span className={used > target ? 'over-target' : ''}>时值 <strong>{Number((used / 4).toFixed(2))} / {target / 4} ♩</strong></span></div>
      <div className="pattern-track">{pattern.events.length === 0 ? <span className="empty-pattern">点击上方符号添加音符或休止符</span> : pattern.events.map((event, index) => <button draggable key={event.id} onDragStart={drag => drag.dataTransfer.setData('text/plain', String(index))} onDragOver={drag => drag.preventDefault()} onDrop={drag => { const from = Number(drag.dataTransfer.getData('text/plain')); if (from === index) return; const events = [...pattern.events]; const [moved] = events.splice(from, 1); events.splice(index, 0, moved); update(events); setSelected(index) }} className={selected === index ? 'pattern-chip selected' : 'pattern-chip'} onClick={() => setSelected(index)}>{optionName(event.duration, event.dotted, event.rest)}{event.triplet ? ' · 三连音' : ''}</button>)}</div>
      <div className="editor-actions"><button onClick={undo} disabled={!history.length}><Undo2 size={14}/>撤销</button><button onClick={() => move(-1)} disabled={selected <= 0}>左移</button><button onClick={() => move(1)} disabled={selected < 0 || selected >= pattern.events.length - 1}>右移</button><button onClick={() => { if (selected >= 0) { update(pattern.events.filter((_, index) => index !== selected)); setSelected(-1) } }} disabled={selected < 0}><Trash2 size={14}/>删除</button><button onClick={() => { update([]); setSelected(-1) }} disabled={!pattern.events.length}>清空</button><button className="preview-button" onClick={togglePreview} disabled={!pattern.events.length}>{playing ? <Pause size={14}/> : <Play size={14}/>} {playing ? '停止试听' : '试听'}</button></div>
      {pattern.events.length > 0 && <div className="custom-score-preview"><Score exercise={preview} voiceMode="single" activePosition={activePosition}/></div>}
      <div className="two-columns"><RangeRow label="出现频率" value={pattern.frequency} onChange={value => onChange({ ...settings, customPattern: { ...pattern, frequency: value } })}/><Field label="应用声部"><select value={pattern.voice} onChange={event => onChange({ ...settings, customPattern: { ...pattern, voice: event.target.value as typeof pattern.voice } })}><option value="both">两个声部</option><option value="upper">上声部</option><option value="lower">下声部</option></select></Field></div>
    </>}
  </div>
}
