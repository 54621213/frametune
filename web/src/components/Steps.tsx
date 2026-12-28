import type { Stage } from '../types'

const STEPS: { key: Stage; label: string }[] = [
  { key: 'landing', label: '开始' },
  { key: 'create', label: '输入' },
  { key: 'analysis', label: '理解画面' },
  { key: 'generation', label: '生成音乐' },
  { key: 'result', label: '试听与下载' },
]

export function Steps({ stage }: { stage: Stage }) {
  const current = STEPS.findIndex(s => s.key === stage)
  return (
    <nav className="steps" aria-label="流程进度">
      {STEPS.map((s, i) => (
        <div key={s.key} className={'step' + (i === current ? ' active' : '') + (i < current ? ' done' : '')}>
          <span className="dot">{i < current ? '✓' : i + 1}</span><span className="stepLabel">{s.label}</span>
        </div>
      ))}
    </nav>
  )
}
