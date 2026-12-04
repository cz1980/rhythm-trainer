import { useCallback, useEffect, useRef, useState } from 'react'
import { Activity, AudioLines, BarChart3, ChevronLeft, ChevronRight, CircleGauge, Download, Eye, EyeOff, FileDown, FileUp, Gauge, Minus, Music2, Pause, Play, Plus, RotateCcw, Save, Settings2, SlidersHorizontal, Sparkles, TimerReset, Trophy, Volume2 } from 'lucide-react'
import Score from './components/Score'
import CustomRhythmEditor from './components/CustomRhythmEditor'
import { CheckCard, Field, Modal, RangeRow } from './components/Controls'
import { AudioEngine } from './lib/audio'
import { exportMusicXml } from './lib/export'
import { translate } from './lib/i18n'
import { defaultSettings, DURATION_NAMES, generateExercise, getBeatUnits, getMeasureUnits, judgeKeyOf, soundLabel, SOUND_OPTIONS } from './lib/rhythm'
import type { DurationKey, Exercise, PlaybackPosition, RhythmSettings } from './types/rhythm'
import './App.css'

type ModalName = 'time' | 'rhythm' | 'voice' | 'measures' | 'settings' | 'challenge' | 'metro' | null
/** 挑战参数：速度统一取首页 BPM 控件，准备时间固定，不再单独配置 */
interface ChallengeOptions { cursor: boolean; metronome: boolean; hide: boolean; calibration: boolean }
/** 挑战开始前的固定倒计时（秒） */
const CHALLENGE_PREPARE = 3

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const loadSettings = (): RhythmSettings => {
  try {
    const saved = JSON.parse(localStorage.getItem('rhythm-settings') || 'null')
    if (!saved) return clone(defaultSettings)
    return { ...clone(defaultSettings), ...saved, probabilities: { ...defaultSettings.probabilities, ...saved.probabilities }, customPattern: { ...defaultSettings.customPattern, ...saved.customPattern }, metronome: { ...defaultSettings.metronome, ...saved.metronome } }
  } catch { return clone(defaultSettings) }
}

const presets = ['2/4', '3/4', '4/4', '6/8', '12/8']

export default function App() {
  const [settings, setSettings] = useState<RhythmSettings>(loadSettings)
  const [draft, setDraft] = useState<RhythmSettings>(() => clone(settings))
  const [exercises, setExercises] = useState<Exercise[]>(() => [generateExercise(settings)])
  const [currentIndex, setCurrentIndex] = useState(0)
  const [modal, setModal] = useState<ModalName>(null)
  const [bpm, setBpm] = useState(80)
  /** BPM 输入框的文本态：允许输入过程中为空或不足三位，失焦时再夹取到 30–240 */
  const [bpmText, setBpmText] = useState('80')
  const [playing, setPlaying] = useState(false)
  const [metroOn, setMetroOn] = useState(false)
  const [metroTick, setMetroTick] = useState(0)
  const [hidden, setHidden] = useState(false)
  const [activePosition, setActivePosition] = useState<PlaybackPosition | null>(null)
  const [practiceCount, setPracticeCount] = useState(() => Number(localStorage.getItem('rhythm-count') || 0))
  const [toast, setToast] = useState('')
  const [challengeOptions, setChallengeOptions] = useState<ChallengeOptions>({ cursor: true, metronome: true, hide: false, calibration: false })
  const [challengeRunning, setChallengeRunning] = useState(false)
  const [countdown, setCountdown] = useState(0)
  const [challengeResult, setChallengeResult] = useState<{ hits: number; total: number; accuracy: number; early: number; late: number } | null>(null)
  const [hitFeedback, setHitFeedback] = useState('')
  /** 挑战模式下逐音的判定结果，用于谱面红/绿反馈 */
  const [judged, setJudged] = useState<Record<string, 'hit' | 'miss'>>({})
  const [midiInputs, setMidiInputs] = useState<{ id: string; name: string }[]>([])
  const [selectedMidi, setSelectedMidi] = useState('')
  const audio = useRef(new AudioEngine())
  const exercise = exercises[currentIndex]
  const challengeHits = useRef<number[]>([])
  const fileInput = useRef<HTMLInputElement>(null)
  const t = (key: Parameters<typeof translate>[1]) => translate(settings.language, key)

  const notify = useCallback((message: string) => { setToast(message); window.setTimeout(() => setToast(''), 2200) }, [])
  /** 失焦/回车时提交 BPM：夹取到 30–240，空值或非法值回退到当前速度 */
  const commitBpm = (raw: string) => {
    const parsed = Number(raw)
    const next = raw.trim() !== '' && Number.isFinite(parsed) ? Math.max(30, Math.min(240, Math.round(parsed))) : bpm
    setBpm(next)
    setBpmText(String(next))
  }
  /** +/- 按钮改速：同时同步输入框文本，避免显示与实际速度脱节 */
  const stepBpm = (delta: number) => {
    const next = Math.max(30, Math.min(240, bpm + delta))
    setBpm(next)
    setBpmText(String(next))
  }
  const markJudged = useCallback((position: PlaybackPosition, result: 'hit' | 'miss') => {
    setJudged(previous => ({ ...previous, [judgeKeyOf(position.measure, position.voice, position.event)]: result }))
  }, [])
  const hitCount = Object.values(judged).filter(value => value === 'hit').length
  const stopAll = useCallback(() => {
    audio.current.stop(); setPlaying(false); setMetroOn(false); setActivePosition(null); setChallengeRunning(false); setCountdown(0); setJudged({})
  }, [])

  // 仅开发环境：把当前练习与音频引擎暴露到 window，便于端到端测试挑战判定
  useEffect(() => {
    if (!import.meta.env.DEV) return
    ;(window as unknown as Record<string, unknown>).__practice = { exercise, audio: audio.current }
  }, [exercise])

  useEffect(() => {
    document.documentElement.classList.toggle('dark', settings.theme === 'dark')
    localStorage.setItem('rhythm-settings', JSON.stringify(settings))
  }, [settings])
  useEffect(() => { localStorage.setItem('rhythm-count', String(practiceCount)) }, [practiceCount])
  useEffect(() => () => audio.current.stop(), [])

  const expectedTotal = useCallback(() => exercise.measures.reduce((sum, measure) => sum + measure.upper.filter(e => !e.rest).length + measure.lower.filter(e => !e.rest).length, 0), [exercise])

  const startPlayback = useCallback((challenge = false) => {
    audio.current.stop()
    setMetroOn(false); setPlaying(true); setActivePosition(null); setChallengeResult(null); setJudged({})
    challengeHits.current = []
    // 挑战与普通播放统一使用首页 BPM，保证「设置里的速度」只有一个来源
    const currentBpm = bpm
    audio.current.startExercise(exercise, settings, currentBpm, {
      metronome: challenge ? challengeOptions.metronome : true,
      countIn: challenge,
      onPosition: position => setActivePosition(challenge && !challengeOptions.cursor ? null : position),
      onMiss: challenge ? position => markJudged(position, 'miss') : undefined,
      onEnd: () => {
        setPlaying(false); setActivePosition(null)
        if (challenge) {
          const total = expectedTotal()
          const hits = challengeHits.current.length
          setChallengeResult({ hits, total, accuracy: total ? Math.round(hits / total * 100) : 0, early: challengeHits.current.filter(v => v < -0.035).length, late: challengeHits.current.filter(v => v > 0.035).length })
          setChallengeRunning(false)
          setPracticeCount(count => count + 1)
        }
      },
    })
  }, [exercise, settings, bpm, challengeOptions, expectedTotal, markJudged])

  useEffect(() => {
    if (!challengeRunning || countdown <= 0) return
    const timer = window.setTimeout(() => setCountdown(value => value - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [challengeRunning, countdown])
  useEffect(() => {
    if (challengeRunning && countdown === 0 && !playing && !challengeResult) startPlayback(true)
  }, [challengeRunning, countdown, playing, challengeResult, startPlayback])

  const judge = useCallback((voice: 'upper' | 'lower') => {
    const result = audio.current.judgeInput(voice, settings.latency)
    if (!result) return
    if (result.hit) {
      challengeHits.current.push(result.difference)
      markJudged(result.position, 'hit')
      setHitFeedback(Math.abs(result.difference) < 0.055 ? '准确' : result.difference < 0 ? '稍早' : '稍晚')
    } else setHitFeedback('未命中')
    window.setTimeout(() => setHitFeedback(''), 260)
  }, [settings.latency, markJudged])

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!challengeRunning || !playing || event.repeat || modal) return
      if (['f', 'F', 'j', 'J', ' '].includes(event.key)) {
        event.preventDefault()
        judge(event.key.toLowerCase() === 'f' ? 'lower' : 'upper')
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [challengeRunning, playing, modal, judge])

  useEffect(() => {
    if (!settings.midiEnabled || !navigator.requestMIDIAccess) return
    let access: MIDIAccess | undefined
    navigator.requestMIDIAccess().then(value => {
      access = value
      const inputs = [...value.inputs.values()].map(input => ({ id: input.id, name: input.name || 'MIDI 设备' }))
      setMidiInputs(inputs)
      if (!selectedMidi && inputs[0]) setSelectedMidi(inputs[0].id)
    }).catch(() => notify('无法访问 MIDI 设备'))
    return () => { access?.inputs.forEach(input => { input.onmidimessage = null }) }
  }, [settings.midiEnabled, notify, selectedMidi])
  useEffect(() => {
    if (!settings.midiEnabled || !navigator.requestMIDIAccess) return
    let access: MIDIAccess | undefined
    navigator.requestMIDIAccess().then(value => {
      access = value
      value.inputs.forEach(input => {
        if (selectedMidi && input.id !== selectedMidi) return
        input.onmidimessage = message => {
          const [status, note, velocity] = message.data || []
          if (status >= 144 && status <= 159 && velocity > 0 && challengeRunning && playing) judge(note === 36 ? 'lower' : 'upper')
        }
      })
    }).catch(() => undefined)
    return () => { access?.inputs.forEach(input => { input.onmidimessage = null }) }
  }, [settings.midiEnabled, selectedMidi, challengeRunning, playing, judge])

  const openModal = (name: ModalName) => {
    stopAll()
    setDraft(clone(settings))
    setModal(name)
  }
  const saveModal = () => { setSettings(clone(draft)); setModal(null); notify('设置已保存') }
  const regenerate = () => {
    stopAll()
    const next = generateExercise(settings)
    setExercises(history => [...history, next])
    setCurrentIndex(exercises.length)
    setChallengeResult(null)
    notify('已生成一条新练习，可不限次数继续生成')
  }
  const navigateExercise = (direction: number) => { stopAll(); setCurrentIndex(index => (index + direction + exercises.length) % exercises.length); setChallengeResult(null) }
  const toggleMetronome = () => {
    if (metroOn) { audio.current.stop(); setMetroOn(false); return }
    if (playing) stopAll()
    setMetroOn(true)
    audio.current.startMetronome(settings, bpm, exercise.timeSignature, setMetroTick)
  }
  /** 弹窗里点「开始」：先把弹窗里的参数落到正式设置，再启动 */
  const beginChallenge = () => {
    setSettings(draft)
    setModal(null)
    launchChallenge()
  }

  /** 开始挑战：速度取首页 BPM，准备时间固定为 CHALLENGE_PREPARE 秒 */
  const launchChallenge = () => {
    stopAll()
    setChallengeResult(null)
    setChallengeRunning(true)
    setCountdown(CHALLENGE_PREPARE)
    setHidden(false)
  }

  /** 再来一次：把上一轮的判定颜色、命中记录、光标和结果全部重置，再走一遍倒计时 */
  const restartChallenge = () => {
    audio.current.stop()
    challengeHits.current = []
    setJudged({})
    setActivePosition(null)
    setHitFeedback('')
    setPlaying(false)
    setChallengeResult(null)
    setCountdown(CHALLENGE_PREPARE)
    setChallengeRunning(true)
    setHidden(false)
  }

  const renderTimeModal = () => <>
    <h3 className="section-label">选择练习中随机出现的拍号</h3>
    <div className="check-grid">{presets.map(signature => <CheckCard key={signature} label={`${signature} 拍`} checked={draft.timeSignatures.includes(signature)} onChange={() => setDraft(value => ({ ...value, timeSignatures: value.timeSignatures.includes(signature) ? value.timeSignatures.filter(item => item !== signature) : [...value.timeSignatures, signature] }))}/>)}</div>
    <div className="custom-time"><CheckCard label="自定义拍号" checked={draft.timeSignatures.some(item => !presets.includes(item))} onChange={() => setDraft(value => {
      const standard = value.timeSignatures.filter(item => presets.includes(item))
      return { ...value, timeSignatures: value.timeSignatures.some(item => !presets.includes(item)) ? standard : [...standard, `${value.customNumerator}/${value.customDenominator}`] }
    })}/>
      <div className="inline-fields"><input aria-label="每小节拍数" type="number" min="1" max="32" value={draft.customNumerator} onChange={event => { const numerator = Math.max(1, Math.min(32, Number(event.target.value))); setDraft(value => { const standard = value.timeSignatures.filter(item => presets.includes(item)); const hasCustom = value.timeSignatures.some(item => !presets.includes(item)); return { ...value, customNumerator: numerator, timeSignatures: hasCustom ? [...standard, `${numerator}/${value.customDenominator}`] : value.timeSignatures } }) }}/><span>/</span><select aria-label="拍值" value={draft.customDenominator} onChange={event => { const denominator = Number(event.target.value); setDraft(value => { const standard = value.timeSignatures.filter(item => presets.includes(item)); const hasCustom = value.timeSignatures.some(item => !presets.includes(item)); return { ...value, customDenominator: denominator, timeSignatures: hasCustom ? [...standard, `${value.customNumerator}/${denominator}`] : value.timeSignatures } }) }}>{[2,4,8,16].map(value => <option key={value}>{value}</option>)}</select></div>
    </div>
    <p className="form-hint">保存后点击“生成节奏”，新练习会应用所选拍号。</p>
  </>

  const renderRhythmModal = () => <>
    <h3 className="section-label">可用符值</h3>
    <div className="check-grid">{(['w','h','q','8','16'] as DurationKey[]).map(duration => <CheckCard key={duration} label={DURATION_NAMES[duration]} checked={draft.allowedDurations.includes(duration)} onChange={() => setDraft(value => ({ ...value, allowedDurations: value.allowedDurations.includes(duration) ? value.allowedDurations.filter(item => item !== duration) : [...value.allowedDurations, duration] }))}/>) }
      <CheckCard label="三连音" checked={draft.probabilities.triplet > 0} onChange={() => setDraft(value => ({ ...value, probabilities: { ...value.probabilities, triplet: value.probabilities.triplet > 0 ? 0 : 35 } }))}/></div>
    <CheckCard label="允许附点音符（自动生成附点版本）" checked={draft.allowDotted} onChange={() => setDraft(value => ({ ...value, allowDotted: !value.allowDotted }))}/>
    <details className="advanced" open><summary><SlidersHorizontal size={16}/>高级设置</summary>
      <div className="slider-stack">
        <RangeRow label="切分频率" value={draft.syncopation} onChange={value => setDraft(old => ({ ...old, syncopation: value }))}/>
        <RangeRow label="附点音符总体频率" value={draft.dottedChance} onChange={value => setDraft(old => ({ ...old, dottedChance: value }))}/>
        {(['w','h','q','8','16','triplet'] as const).map(key => <RangeRow key={key} label={key === 'triplet' ? '三连音频率' : `${DURATION_NAMES[key]}频率`} value={draft.probabilities[key]} onChange={value => setDraft(old => ({ ...old, probabilities: { ...old.probabilities, [key]: value } }))}/>) }
      </div>
      <CustomRhythmEditor settings={draft} onChange={setDraft} bpm={bpm} audio={audio.current} onNotify={notify}/>
    </details>
  </>

  const renderSettingsModal = () => <div className="settings-sections">
    <section><h3>外观与语言</h3><div className="two-columns"><Field label="主题"><select value={draft.theme} onChange={event => setDraft(value => ({...value,theme:event.target.value as 'light'|'dark'}))}><option value="light">浅色模式</option><option value="dark">深色模式</option></select></Field><Field label="语言"><select value={draft.language} onChange={event => setDraft(value => ({...value,language:event.target.value as typeof value.language}))}><option value="zh-CN">简体中文</option><option value="zh-TW">繁體中文</option><option value="en">English</option></select></Field></div></section>
    <section><h3>节拍器</h3><div className="two-columns"><Field label="节拍器音色"><select value={draft.metronomeSound} onChange={event => setDraft(value => ({...value,metronomeSound:event.target.value as 'electronic'|'wood'}))}><option value="electronic">电子</option><option value="wood">木鱼</option></select></Field><RangeRow label="音量" value={draft.volume} onChange={value => setDraft(old => ({...old,volume:value}))}/></div></section>
    <section><h3>乐器音色</h3><div className="two-columns"><Field label="下声部 · F / MIDI 36"><select value={draft.lowerSound} onChange={event => setDraft(value => ({...value,lowerSound:event.target.value}))}>{SOUND_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></Field><Field label="上声部 · J / 其他 MIDI 音符"><select value={draft.upperSound} onChange={event => setDraft(value => ({...value,upperSound:event.target.value}))}>{SOUND_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></Field></div><p className="form-hint">选「无」时只有节拍器发声，适合只练节奏不看音色的场景。</p></section>
    <section><h3>MIDI 输入</h3><div className="two-columns"><CheckCard label="启用 MIDI 输入" checked={draft.midiEnabled} onChange={() => setDraft(value => ({...value,midiEnabled:!value.midiEnabled}))}/><Field label="输入设备"><select value={selectedMidi} onChange={event => setSelectedMidi(event.target.value)} disabled={!draft.midiEnabled}><option value="">全部可用设备</option>{midiInputs.map(input => <option key={input.id} value={input.id}>{input.name}</option>)}</select></Field></div></section>
    <section><h3>参数与导出</h3><div className="button-row"><button className="secondary-button" onClick={() => {localStorage.setItem('rhythm-settings',JSON.stringify(draft));notify('参数已保存到本机')}}><Save size={16}/>{t('saveParams')}</button><button className="secondary-button" onClick={() => {setDraft(clone(defaultSettings));notify('已恢复默认参数，点击保存后生效')}}><RotateCcw size={16}/>{t('reset')}</button><button className="secondary-button" onClick={() => fileInput.current?.click()}><FileUp size={16}/>{t('import')}</button><button className="secondary-button" onClick={() => exportMusicXml(exercise)}><FileDown size={16}/>{t('export')}</button></div></section>
  </div>

  const renderChallengeModal = () => <div className="challenge-form">
    <div className="challenge-intro"><Trophy size={28}/><div><h3>用键盘或 MIDI 完成节奏挑战</h3><p>F 演奏下声部，J 或空格演奏上声部。系统会判断每次击打的时机。</p></div></div>
    <div className="check-grid"><CheckCard label="显示光标" checked={challengeOptions.cursor} onChange={() => setChallengeOptions(value => ({...value,cursor:!value.cursor}))}/><CheckCard label="节拍器" checked={challengeOptions.metronome} onChange={() => setChallengeOptions(value => ({...value,metronome:!value.metronome}))}/><CheckCard label="逐小节隐藏" checked={challengeOptions.hide} onChange={() => setChallengeOptions(value => ({...value,hide:!value.hide}))}/><CheckCard label="输入校准" checked={challengeOptions.calibration} onChange={() => setChallengeOptions(value => ({...value,calibration:!value.calibration}))}/></div>
    {challengeOptions.calibration && <Field label="输入延迟补偿（毫秒）"><input type="number" min="-200" max="200" value={draft.latency} onChange={event => setDraft(value => ({...value,latency:Number(event.target.value)}))}/></Field>}
    <p className="form-hint">速度取自首页 BPM 控件。开始后先倒计时 {CHALLENGE_PREPARE} 秒，再提供一小节预备拍。允许误差为 ±190 ms，每个音符只计一次。</p>
  </div>

  const renderMetroModal = () => {
    // 每小节格数要与实际敲击次数一致：一拍 = getBeatUnits() 个单位，6/8 等复合拍只有 2 拍
    const beatUnits = getBeatUnits(exercise.timeSignature)
    const stepsPerMeasure = Math.max(1, Math.round(getMeasureUnits(exercise.timeSignature) / (beatUnits / draft.metronome.subdivision)))
    const length = stepsPerMeasure * draft.metronome.measures
    const pattern = Array.from({length},(_,index) => draft.metronome.pattern[index] ?? (index % draft.metronome.subdivision === 0 ? 2 : 1))
    return <div className="metro-form"><CheckCard label="启用自定义节奏" checked={draft.metronome.customEnabled} onChange={() => setDraft(value => ({...value,metronome:{...value.metronome,customEnabled:!value.metronome.customEnabled,pattern}}))}/><div className="two-columns"><Field label="细分"><select value={draft.metronome.subdivision} onChange={event => setDraft(value => ({...value,metronome:{...value.metronome,subdivision:Number(event.target.value) as 1|2|3|4,pattern:[]}}))}><option value="1">每拍 1 下</option><option value="2">每拍 2 分（八分）</option><option value="3">每拍 3 分（三连）</option><option value="4">每拍 4 分（十六分）</option></select></Field><Field label="循环小节数"><select value={draft.metronome.measures} onChange={event => setDraft(value => ({...value,metronome:{...value.metronome,measures:Number(event.target.value) as 1|2|4,pattern:[]}}))}><option value="1">1 小节</option><option value="2">2 小节</option><option value="4">4 小节</option></select></Field></div>{draft.metronome.customEnabled && <><p className="form-hint">点击格子在“普通 → 重音 → 静音”之间切换。</p><div className="metro-grid">{pattern.map((state,index) => <button key={index} className={`metro-cell state-${state}`} onClick={() => {const next=[...pattern];next[index]=(state+1)%3;setDraft(value => ({...value,metronome:{...value.metronome,pattern:next}}))}}><span>{index+1}</span><small>{state===0?'静音':state===2?'重音':'普通'}</small></button>)}</div></>}<div className="button-row"><button className="secondary-button" onClick={() => setDraft(value => ({...value,metronome:{...value.metronome,pattern:pattern.map((_,index)=>index%draft.metronome.subdivision===0?1:0)}}))}>重置为每拍</button><button className="secondary-button" onClick={() => setDraft(value => ({...value,metronome:{...value.metronome,pattern:pattern.map(()=>0)}}))}>全部静音</button></div></div>
  }

  const modalTitle = modal === 'time' ? t('time') : modal === 'rhythm' ? t('rhythm') : modal === 'voice' ? t('voices') : modal === 'measures' ? t('measures') : modal === 'settings' ? t('settings') : modal === 'challenge' ? t('challenge') : '节拍器节奏型'

  return <div className="app-shell">
    <header className="topbar"><div className="brand"><div className="brand-mark"><AudioLines size={25}/></div><div><h1>{t('title')}</h1><p>{t('subtitle')}</p></div></div><div className="header-actions"><span className="local-badge"><span/>{t('local')}</span><button className="settings-button" onClick={() => openModal('settings')}><Settings2 size={18}/>{t('settings')}</button></div></header>

    <section className="config-bar" aria-label="节奏生成设置"><button onClick={() => openModal('time')}><BarChart3 size={18}/><span>{t('time')}</span><small>{settings.timeSignatures.join('、') || '4/4'}</small></button><button onClick={() => openModal('rhythm')}><Music2 size={18}/><span>{t('rhythm')}</span><small>{settings.allowedDurations.length} 种符值</small></button><button onClick={() => openModal('voice')}><Activity size={18}/><span>{t('voices')}</span><small>{settings.voiceMode === 'single' ? '单声部' : '双声部'}</small></button><button onClick={() => openModal('measures')}><SlidersHorizontal size={18}/><span>{t('measures')}</span><small>{settings.measureCounts.join('、')} 小节</small></button><label className="accent-control"><span>{t('accent')}</span><input aria-label="重音记号频率" type="range" min="0" max="100" value={settings.accentChance} onChange={event => setSettings(value => ({...value,accentChance:Number(event.target.value)}))}/><output>{settings.accentChance}%</output></label><button className={challengeRunning ? 'challenge-button active' : 'challenge-button'} onClick={() => openModal('challenge')}><Trophy size={18}/><span>{t('challenge')}</span><small>参数设置</small></button></section>

    <main className="main-grid"><section className="score-panel">
      <div className="score-toolbar"><div><span className="overline">{t('exercise')} {String(currentIndex+1).padStart(2,'0')}</span><div className="exercise-tags"><span>{exercise.timeSignature}</span><span>{exercise.measureCount} 小节</span><span>{settings.voiceMode === 'single' ? '单声部' : '双声部'}</span></div></div><div className="exercise-nav"><button className="icon-button" onClick={() => navigateExercise(-1)} aria-label={t('previous')}><ChevronLeft size={20}/></button><span className="history-label">历史练习</span><button className="icon-button" onClick={() => navigateExercise(1)} aria-label={t('next')}><ChevronRight size={20}/></button></div></div>
      {challengeRunning && countdown > 0 && <div className="countdown"><span>{t('ready')}</span><strong>{countdown}</strong><span>{t('seconds')}</span><button onClick={stopAll}>取消挑战</button></div>}
      {challengeRunning && playing && <div className="live-challenge"><span className="live-dot"/>挑战进行中<strong>{hitCount} / {expectedTotal()}</strong><span className="hit-feedback">{hitFeedback}</span><button onClick={stopAll}>结束</button></div>}
      {challengeResult && <div className="result-banner"><div><Trophy size={24}/><span>挑战完成</span></div><strong>{challengeResult.accuracy}<small>%</small></strong><p>命中 {challengeResult.hits}/{challengeResult.total} · 偏早 {challengeResult.early} · 偏晚 {challengeResult.late}</p><button onClick={restartChallenge}>再来一次</button></div>}
      <Score exercise={exercise} voiceMode={settings.voiceMode} activePosition={activePosition} judged={judged} hidden={hidden} progressiveHidden={challengeRunning && challengeOptions.hide}/>
      <div className="transport"><button className="primary-button" onClick={regenerate}><Sparkles size={18}/>{t('generate')}</button><div className="transport-group"><button className="secondary-button" onClick={() => {if(playing||metroOn)stopAll();else startPlayback(false)}}>{playing?<Pause size={18}/>:<Play size={18}/>}<span>{playing?t('stop'):t('play')}</span></button><button className="icon-button bordered" onClick={() => setHidden(value => !value)} aria-label={hidden?t('show'):t('hide')}>{hidden?<Eye size={19}/>:<EyeOff size={19}/>}</button><button className={metroOn?'icon-button bordered active':'icon-button bordered'} onClick={toggleMetronome} aria-label={t('metronome')}><TimerReset size={19}/></button></div><button className="challenge-start" onClick={launchChallenge} disabled={challengeRunning} aria-label="开始挑战模式"><Trophy size={18}/><span>{challengeRunning ? '挑战进行中' : '开始挑战'}</span></button><div className="bpm-control"><button onClick={() => stepBpm(-1)} aria-label="降低 BPM"><Minus size={15}/></button><input aria-label="BPM" type="text" inputMode="numeric" pattern="[0-9]*" value={bpmText} onChange={event => { const raw = event.target.value.replace(/[^0-9]/g, '').slice(0, 3); setBpmText(raw); const parsed = Number(raw); if (raw !== '' && parsed >= 30 && parsed <= 240) setBpm(parsed) }} onBlur={event => commitBpm(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }}/><span>BPM</span><button onClick={() => stepBpm(1)} aria-label="提高 BPM"><Plus size={15}/></button></div><button className="icon-button bordered" onClick={() => openModal('metro')} aria-label="节拍器节奏设置"><Settings2 size={18}/></button></div>
      {metroOn && <div className="metronome-strip"><span className={metroTick%2===0?'pulse active':'pulse'}/><span>节拍器运行中</span><strong>{bpm} BPM</strong><button onClick={toggleMetronome}>停止</button></div>}
    </section>

    <aside className="practice-sidebar"><section className="tempo-card"><div className="side-heading"><CircleGauge size={19}/><h2>当前训练</h2></div><div className="tempo-number"><strong>{bpm}</strong><span>BPM</span></div><div className="tempo-scale"><span>慢速</span><div><i style={{width:`${Math.min(100,(bpm-30)/210*100)}%`}}/></div><span>快速</span></div><p>先从能准确演奏的速度开始，再每次提高 5 BPM。</p></section>
      <section className="counter-card"><div className="side-heading"><Gauge size={19}/><h2>{t('practiceCount')}</h2></div><div className="counter-value"><strong>{practiceCount}</strong><span>次完成</span></div><div className="counter-actions"><button onClick={() => setPracticeCount(value => value+1)}><Plus size={17}/>记录一次</button><button onClick={() => setPracticeCount(value => Math.max(0,value-1))} aria-label="减少计数"><Minus size={17}/></button><button onClick={() => setPracticeCount(0)} aria-label="清零计数"><RotateCcw size={16}/></button></div></section>
      <section className="shortcut-card"><div className="side-heading"><Volume2 size={19}/><h2>演奏输入</h2></div><div className="key-row"><kbd>F</kbd><span>下声部 · {soundLabel(settings.lowerSound)}</span></div><div className="key-row"><kbd>J</kbd><span>上声部 · {soundLabel(settings.upperSound)}</span></div><p>挑战模式也支持 MIDI 输入与延迟校准。</p></section>
      <button className="export-button" onClick={() => {exportMusicXml(exercise);notify('乐谱已导出为 MusicXML')}}><Download size={17}/>{t('export')}<span>MusicXML</span></button>
    </aside></main>
    <footer><span>Rhythm Practice · 本地节奏训练工具</span><span>所有数据仅保存在当前浏览器</span></footer>
    <input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={event => {const file=event.target.files?.[0];if(!file)return;const reader=new FileReader();reader.onload=()=>{try{const imported=JSON.parse(String(reader.result));setDraft(value=>({...value,...imported}));notify('参数已导入，点击保存后生效')}catch{notify('参数文件格式无效')}};reader.readAsText(file);event.target.value=''}}/>

    {modal && <Modal title={modalTitle} wide={modal==='rhythm'||modal==='settings'} onClose={() => setModal(null)} footer={modal==='challenge'?<><button className="secondary-button" onClick={()=>setModal(null)}>{t('cancel')}</button><button className="primary-button" onClick={beginChallenge}><Play size={16}/>{t('start')}</button></>:<><button className="secondary-button" onClick={()=>setModal(null)}>{t('cancel')}</button><button className="primary-button" onClick={saveModal}>{modal==='metro'?'保存':t('save')}</button></>}>
      {modal==='time'&&renderTimeModal()}{modal==='rhythm'&&renderRhythmModal()}{modal==='voice'&&<><h3 className="section-label">声部模式</h3><div className="radio-cards"><label className={draft.voiceMode==='single'?'selected':''}><input type="radio" name="voice" checked={draft.voiceMode==='single'} onChange={()=>setDraft(value=>({...value,voiceMode:'single'}))}/><Music2 size={24}/><strong>单声部</strong><span>专注一条节奏线</span></label><label className={draft.voiceMode==='double'?'selected':''}><input type="radio" name="voice" checked={draft.voiceMode==='double'} onChange={()=>setDraft(value=>({...value,voiceMode:'double'}))}/><AudioLines size={24}/><strong>双声部</strong><span>上下声部协调训练</span></label></div></>}{modal==='measures'&&<><h3 className="section-label">选择练习长度</h3><div className="check-grid">{[2,4,8,12,16].map(count=><CheckCard key={count} label={`${count} 小节`} checked={draft.measureCounts.includes(count)} onChange={()=>setDraft(value=>({...value,measureCounts:value.measureCounts.includes(count)?value.measureCounts.filter(item=>item!==count):[...value.measureCounts,count]}))}/>)}</div><Field label="自定义小节数（1–32）"><input type="number" min="1" max="32" value={draft.customMeasureCount} onChange={event=>{const count=Math.max(1,Math.min(32,Number(event.target.value)));setDraft(value=>({...value,customMeasureCount:count,measureCounts:[count]}))}}/></Field><p className="form-hint">可同时选择多个长度，生成练习时随机采用。</p></>}{modal==='settings'&&renderSettingsModal()}{modal==='challenge'&&renderChallengeModal()}{modal==='metro'&&renderMetroModal()}
    </Modal>}
    {toast&&<div className="toast" role="status">{toast}</div>}
  </div>
}
