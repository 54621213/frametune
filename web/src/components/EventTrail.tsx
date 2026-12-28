import type { TrackEvent } from '../types'

const LABELS: Record<string, string> = {
  project_created: '创建项目', upload_completed: '上传完成', analysis_completed: '视频理解完成',
  analysis_corrected: '补充理解方向', generation_submitted: '提交生成', generation_completed: '生成完成',
  generation_failed: '生成失败', preview_played: '试听', version_selected: '选定版本',
  regeneration_requested: '请求重新生成', download_clicked: '下载音频', rating_submitted: '提交评分',
}

export function EventTrail({ events }: { events: TrackEvent[] }) {
  return (
    <details className="card trail">
      <summary>全链路事件追踪 <span className="muted">· {events.length} 条</span></summary>
      <p className="hint">PRD 12 埋点：输入 → 分析 → 生成 → 试听 → 反馈 → 下载，可按项目查看完整链路。</p>
      <ol className="eventList">
        {events.map(e => (
          <li key={e.id}>
            <span className="eventName">{LABELS[e.event_type] || e.event_type}</span>
            <span className="muted">{new Date(e.created_at * 1000).toLocaleTimeString('zh-CN')}</span>
            {e.comment ? <span className="eventNote">「{e.comment}」</span> : null}
            {Object.keys(e.payload || {}).length > 0 && e.event_type !== 'rating_submitted'
              ? <code>{Object.entries(e.payload).slice(0, 3).map(([k, v]) => `${k}=${String(v)}`).join('  ')}</code>
              : null}
          </li>
        ))}
      </ol>
    </details>
  )
}
