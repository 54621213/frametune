import { useEffect, useRef, useState, type CSSProperties } from 'react'

function fmt(t: number) {
  if (!isFinite(t)) return '0:00'
  return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`
}

export function Player({ src, onPlayed }: { src: string; onPlayed?: (seconds: number) => void }) {
  const ref = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const startedAt = useRef(0)

  useEffect(() => {
    setPlaying(false); setTime(0); setDuration(0)
    if (ref.current) { ref.current.pause(); ref.current.load() }
  }, [src])

  const toggle = () => {
    const a = ref.current
    if (!a) return
    if (a.paused) {
      startedAt.current = Date.now()
      a.play().catch(() => setPlaying(false))
    } else {
      a.pause()
      onPlayed?.((Date.now() - startedAt.current) / 1000)
    }
  }
  const seek = (v: number) => {
    if (ref.current) { ref.current.currentTime = v; setTime(v) }
  }
  return (
    <div className="player">
      <audio ref={ref} src={src} preload="metadata"
        onLoadedMetadata={e => setDuration(e.currentTarget.duration || 0)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => { setPlaying(false); onPlayed?.((Date.now() - startedAt.current) / 1000) }}
        onTimeUpdate={e => setTime(e.currentTarget.currentTime)} />
      <button className="playBtn" onClick={toggle} aria-label={playing ? '暂停' : '播放'}>{playing ? '❚❚' : '▶'}</button>
      <div className="track">
        <input type="range" min={0} max={duration || 1} step={0.1} value={time}
          onChange={e => seek(Number(e.target.value))} aria-label="播放进度"
          style={{ '--fill': `${duration ? (time / duration) * 100 : 0}%` } as CSSProperties} />
        <div className="timeRow"><span>{fmt(time)}</span><span>{fmt(duration)}</span></div>
      </div>
    </div>
  )
}
