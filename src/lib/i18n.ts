import type { Language } from '../types/rhythm'

const dict = {
  'zh-CN': { title: '节奏视奏', subtitle: '生成、演奏、挑战，让每一拍更准确', settings: '设置', time: '拍号设置', rhythm: '节奏设置', voices: '声部设置', measures: '小节设置', accent: '重音记号', challenge: '挑战模式', generate: '生成节奏', previous: '上一条', next: '下一条', play: '播放', stop: '停止', hide: '隐藏节奏', show: '显示节奏', metronome: '节拍器', practiceCount: '练习计数', save: '保存设置', cancel: '取消', start: '开始', exercise: '练习', ready: '准备', seconds: '秒', local: '本地运行 · 无需账号', export: '导出乐谱', reset: '重置参数', import: '导入参数', saveParams: '保存参数' },
  'zh-TW': { title: '節奏視奏', subtitle: '生成、演奏、挑戰，讓每一拍更準確', settings: '設定', time: '拍號設定', rhythm: '節奏設定', voices: '聲部設定', measures: '小節設定', accent: '重音記號', challenge: '挑戰模式', generate: '生成節奏', previous: '上一條', next: '下一條', play: '播放', stop: '停止', hide: '隱藏節奏', show: '顯示節奏', metronome: '節拍器', practiceCount: '練習計數', save: '儲存設定', cancel: '取消', start: '開始', exercise: '練習', ready: '準備', seconds: '秒', local: '本機運行 · 無需帳號', export: '匯出樂譜', reset: '重設參數', import: '匯入參數', saveParams: '儲存參數' },
  en: { title: 'Rhythm Sight-reading', subtitle: 'Generate, perform and challenge every beat', settings: 'Settings', time: 'Time signature', rhythm: 'Rhythm', voices: 'Voices', measures: 'Measures', accent: 'Accents', challenge: 'Challenge', generate: 'Generate rhythm', previous: 'Previous', next: 'Next', play: 'Play', stop: 'Stop', hide: 'Hide rhythm', show: 'Show rhythm', metronome: 'Metronome', practiceCount: 'Practice count', save: 'Save settings', cancel: 'Cancel', start: 'Start', exercise: 'Exercise', ready: 'Ready', seconds: 's', local: 'Local · No account', export: 'Export score', reset: 'Reset parameters', import: 'Import parameters', saveParams: 'Save parameters' },
} as const

export type TranslationKey = keyof typeof dict['zh-CN']
export const translate = (language: Language, key: TranslationKey) => dict[language][key]
