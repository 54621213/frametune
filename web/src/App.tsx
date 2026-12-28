import { useEffect, useRef, useState } from 'react'
import { api, audioSrc, downloadAudio } from './api'
import { analyzePhotos, readPhoto, MAX_IMAGES, type Photo } from './analysis/images'
import { probeAce, setSpaceToken } from './engine/ace'
import { getProvider, isTrial, promptFor, siteProxy } from './engine/providers'
import { previewCorrection } from './engine/store'
import { analyzeVideo } from './analysis/video'
import { Steps } from './components/Steps'
import { Player } from './components/Player'
import { EventTrail } from './components/EventTrail'
import { PROVIDERS, loadSettings, probeProxy, saveSettings, type ProviderSettings } from './engine/providers'
import type { AnalysisResponse, InputType, Job, MusicBrief, Stage, TrackEvent, Version, VideoUnderstanding } from './types'

const EXAMPLES = [
  '晨雾中的江南水乡，古琴和手碟交替，后半段加入非洲复节奏',
  '日落海边、慢镜头、安静但有希望感',
  '水墨国风，古筝与笛子，无鼓，后半段渐强',
  '城市快剪，电子风格，节奏明快有推进感',
  '咖啡店，波萨诺瓦，木吉他，96 BPM，45 秒',
]
const FIX_EXAMPLES = ['换成爵士风格', '时长改成 45 秒', '节奏再轻快一点', '用钢琴独奏，不要鼓']
const SCENE_WORDS = ['海边', '旅行', '山景', '天空', '日落', '城市', '漫步', '咖啡', '做饭', '探店',
  '开箱', '宠物', '人物', '慢镜头', '延时', '食物', '室内', '森林', '夜景', '公路']
const RATING_KEYS = [
  { key: 'content_fit', label: '画面匹配度' }, { key: 'mood_fit', label: '情绪匹配度' },
  { key: 'rhythm_fit', label: '节奏贴合度' }, { key: 'overall', label: '整体喜欢程度' },
]

function guessTags(text: string) { return SCENE_WORDS.filter(w => text.includes(w)) }

export default function App() {
  const [stage, setStage] = useState<Stage>('landing')
  const [inputType, setInputType] = useState<InputType>('text')
  const [pid, setPid] = useState('')
  const [prompt, setPrompt] = useState('')
  const [correction, setCorrection] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [photos, setPhotos] = useState<Photo[]>([])
  const [duration, setDuration] = useState(30)
  const [vu, setVu] = useState<VideoUnderstanding | null>(null)
  const [analysis, setAnalysis] = useState<AnalysisResponse | null>(null)
  const [brief, setBrief] = useState<MusicBrief | null>(null)
  const [progress, setProgress] = useState({ p: 0, label: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [jobId, setJobId] = useState('')
  const [job, setJob] = useState<Job | null>(null)
  const [versions, setVersions] = useState<Version[]>([])
  const [selected, setSelected] = useState(0)
  const [events, setEvents] = useState<TrackEvent[]>([])
  const [rating, setRating] = useState<Record<string, number>>({})
  const [rated, setRated] = useState(false)
  const [showPrompt, setShowPrompt] = useState(false)
  const [hfToken, setHfToken] = useState('')
  const [showSettings, setShowSettings] = useState(false)
  const [settings, setSettings] = useState<ProviderSettings>(() => loadSettings())
  const [probe, setProbe] = useState<{ ok: boolean; message: string } | null>(null)
  const timer = useRef<number | null>(null)
  const probeId = useRef(0)
  const trial = isTrial(settings.provider)
  const openStyle = trial || settings.provider === 'ace-public'
  const planned = pid && brief && correction.trim() ? previewCorrection(pid, correction.trim()) : brief
  const fullPrompt = planned ? promptFor(planned, settings.provider) : ''
  const tooLong = trial && fullPrompt.length > 999
  const blocked = trial && (!probe?.ok || tooLong)

  const updateSettings = (next: ProviderSettings) => {
    probeId.current++
    setSettings(next)
    saveSettings(next)
    setProbe(null)
  }
  const testProxy = async () => {
    const id = ++probeId.current
    setProbe({ ok: false, message: '正在检测…' })
    const result = settings.provider === 'ace-public' ? await probeAce() : await probeProxy(trial ? siteProxy : settings.base, settings.provider)
    if (id === probeId.current) setProbe(result)
  }
  useEffect(() => {
    if (trial && job?.status !== 'running') void testProxy()
    return () => { probeId.current++ }
  }, [settings.provider, job?.status])
  const trialStatus = trial && <div aria-live="polite">
    <p className={'hint ' + (probe?.ok ? 'okText' : '')}>{probe?.message || '正在查询站点试用额度…'}</p>
    {tooLong && <p className="hint errText">完整提示词共 {fullPrompt.length} 个字符，请精简至 999 个以内。</p>}
    <button className="link" onClick={testProxy}>刷新额度</button>
  </div>

  const refreshEvents = async (id: string) => {
    try { setEvents((await api.events(id)).events) } catch { /* non-blocking */ }
  }
  const loadVersions = async (id: string) => {
    const vs = (await api.versions(id)).versions
    setVersions(vs)
    setSelected(Math.max(0, vs.length - 1))
    return vs
  }

  const begin = (t: InputType) => { setInputType(t); setError(''); setStage('create') }

  const addPhotos = async (files: File[]) => {
    if (busy || !files.length) return
    if (photos.length + files.length > MAX_IMAGES) { setError('一次配乐最多使用 20 张图片'); return }
    setError(''); setBusy(true)
    try {
      const batch: Photo[] = []
      for (const f of files) {
        setProgress({ p: Math.round(batch.length / files.length * 100), label: '分析图片 ' + (batch.length + 1) + '/' + files.length })
        batch.push(await readPhoto(f))
      }
      setPhotos([...photos, ...batch])
    } catch (e) { setError(e instanceof Error ? e.message : '图片分析失败') }
    finally { setBusy(false) }
  }
  const movePhoto = (index: number, change: number) => {
    const next = [...photos]
    const [item] = next.splice(index, 1)
    next.splice(index + change, 0, item)
    setPhotos(next)
  }

  const pickFile = async (f: File) => {
    if (busy) return
    setError(''); setBusy(true); setFile(f); setVu(null)
    try {
      const result = await analyzeVideo(f, (p, label) => setProgress({ p, label }))
      setVu(result)
    } catch (e) { setError(e instanceof Error ? e.message : '视频分析失败') ; setVu(null) }
    finally { setBusy(false) }
  }

  const submit = async () => {
    if (busy) return
    if (inputType === 'video' && !vu) { setError('请先选择并分析一段视频'); return }
    if (inputType === 'images' && !photos.length) { setError('请先选择至少一张图片'); return }
    if (inputType === 'text' && !prompt.trim()) { setError('请描述一下画面或想要的音乐感觉'); return }
    setBusy(true); setError('')
    try {
      let id = pid
      if (!id) { const p = await api.createProject(inputType, prompt.trim().slice(0, 24) || '未命名配乐'); id = p.id; setPid(id) }
      let res: AnalysisResponse
      if (inputType === 'video' && vu && file) {
        await api.addAsset(id, file, vu.duration)
        res = await api.submitAnalysis(id, vu, prompt)
      } else if (inputType === 'images') {
        const sequence = analyzePhotos(photos, duration)
        for (const photo of photos) await api.addAsset(id, photo.file, duration / photos.length)
        res = await api.submitAnalysis(id, sequence, prompt)
      } else {
        res = await api.submitAnalysis(id, {
          duration: 30, shot_list: [], shot_density: 0, visual_tags: guessTags(prompt),
          scene_summary: prompt, mood_timeline: [], accent_cuts: [], frames: [],
        }, prompt)
      }
      setAnalysis(res); setBrief(res.brief); setStage('analysis'); await refreshEvents(id)
    } catch (e) { setError(e instanceof Error ? e.message : '提交失败') }
    finally { setBusy(false) }
  }

  const applyCorrection = async () => {
    if (!pid || !correction.trim()) return
    setBusy(true)
    setError('')
    try { setBrief(await api.rebuildBrief(pid, prompt, correction)); setCorrection(''); await refreshEvents(pid) }
    catch (e) { setError(e instanceof Error ? e.message : '更新失败') }
    finally { setBusy(false) }
  }

  const generate = async (corr = '') => {
    if (!pid || busy || blocked) return
    setError(''); setBusy(true)
    try {
      const g = await api.generate(pid, corr, settings.provider)
      setCorrection('')
      setBrief(g.brief); setJobId(g.job_id); setJob(null); setStage('generation')
      await refreshEvents(pid)
    } catch (e) { setError(e instanceof Error ? e.message : '生成失败') }
    finally { setBusy(false) }
  }

  useEffect(() => {
    if (stage !== 'generation' || !jobId) return
    let cancelled = false
    const tick = async () => {
      try {
        const j = await api.job(jobId)
        if (cancelled) return
        setJob(j)
        if (j.status === 'succeeded') {
          if (timer.current) clearInterval(timer.current)
          await loadVersions(pid); await refreshEvents(pid); setStage('result'); setRated(false); setRating({})
        } else if (j.status === 'failed') {
          if (timer.current) clearInterval(timer.current)
          setError(j.error || '生成失败，可重试'); await refreshEvents(pid)
        }
      } catch (e) { if (!cancelled) setError(e instanceof Error ? e.message : '状态查询失败') }
    }
    tick()
    timer.current = window.setInterval(tick, 700)
    return () => { cancelled = true; if (timer.current) clearInterval(timer.current) }
  }, [stage, jobId, pid])

  const selectVersion = async (i: number) => {
    setSelected(i)
    if (pid) await api.feedback(pid, { event_type: 'version_selected', version_id: versions[i].id })
  }
  const onPlayed = async (seconds: number) => {
    if (pid && versions[selected]) await api.feedback(pid, {
      event_type: 'preview_played', version_id: versions[selected].id, play_duration: Number(seconds.toFixed(1)),
    }).then(() => refreshEvents(pid))
  }
  const doDownload = async () => {
    if (!pid || !versions[selected]) return
    try { await downloadAudio(pid, versions[selected]); await refreshEvents(pid) }
    catch (e) { setError(e instanceof Error ? e.message : '下载失败') }
  }
  const doRate = async () => {
    if (!pid || !versions[selected]) return
    const values = RATING_KEYS.map(k => rating[k.key] || 0)
    if (values.some(v => !v)) { setError('请给四个维度都打分'); return }
    await api.feedback(pid, { event_type: 'rating_submitted', version_id: versions[selected].id,
      rating: Number((values.reduce((a, b) => a + b, 0) / 4).toFixed(2)), ...rating })
    setRated(true); await refreshEvents(pid)
  }
  const regenerate = async () => {
    if (!correction.trim()) { setError('先写一句想改的地方，例如「节奏再轻快一点」'); return }
    await generate(correction.trim())
  }
  const reset = () => {
    if (busy || (stage === 'generation' && job?.status !== 'failed')) return
    setStage('landing'); setPhotos([]); setDuration(30); setPid(''); setPrompt(''); setCorrection(''); setFile(null); setVu(null)
    setAnalysis(null); setBrief(null); setJobId(''); setJob(null); setVersions([]); setEvents([])
    setError(''); setRated(false); setRating({}); setProgress({ p: 0, label: '' })
  }

  const v = versions[selected]

  return (
    <div className="app">
      <header className="top">
        <div className="brand" onClick={reset}><span className="mark">◉</span> FrameTune <small>AI 影像配乐</small></div>
        <div className="topRight"><span className="pill">图片 · 视频 · 文字</span>
          <button className="ghost" onClick={() => setShowSettings(!showSettings)}>生成服务</button>
          {pid ? <button className="ghost" onClick={reset}>＋ 新项目</button> : null}</div>
      </header>
      <Steps stage={stage} />
      {showSettings ? (
        <div className="settingsBar">
          <div className="settingsHead">
            <b>生成服务</b>
            <button className="link" onClick={() => setShowSettings(false)}>收起</button>
          </div>
          <div className="settingsGrid">
            <label>音乐生成方式
              <select value={settings.provider} onChange={e => updateSettings({ ...settings, provider: e.target.value })}>
                {PROVIDERS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </label>
            {settings.provider === 'local' || openStyle ? null : <label>代理地址
              <input value={settings.base} onChange={e => updateSettings({ ...settings, base: e.target.value })}
                placeholder="https://your-worker.workers.dev" />
            </label>}
            {settings.provider !== 'local' && <button className="secondary" onClick={testProxy}>{trial ? '刷新额度' : '测试连接'}</button>}
          </div>
          <p className="hint">{PROVIDERS.find(p => p.id === settings.provider)?.notes}</p>
          {settings.provider === 'ace-public' && <label className="hf">Hugging Face 令牌（可选，仅本页内存）
            <input type="password" autoComplete="off" value={hfToken} placeholder="hf_…" disabled={stage === 'generation' && job?.status !== 'failed'}
              onChange={e => { setHfToken(e.target.value); setSpaceToken(e.target.value); setProbe(null) }} />
            <span>匿名请求可能受限。可使用个人免费账号的 <a target="_blank" rel="noopener noreferrer" href="https://huggingface.co/settings/tokens">Spaces 调用令牌</a>。仅使用免费账户，额度以平台为准。清空输入框或刷新即可移除。</span>
          </label>}
          {probe || trial ? <p role="status" className={'hint ' + (probe?.ok ? 'okText' : trial ? '' : 'errText')}>{probe?.message || '正在查询站点试用额度…'}</p> : null}
        </div>
      ) : null}
      {error ? <div className="error" role="alert">{error}<button onClick={() => setError('')}>✕</button></div> : null}

      {stage === 'landing' && (
        <main className="landing">
          <div className="eyebrow">FRAMETUNE · VISUAL SOUNDTRACKS</div>
          <h1>为每一帧画面<br />配上合适的音乐。</h1>
          <p className="lede">选一段视频、一张照片或一组图片，也可以只写一段描述。根据画面色调和转场节奏，生成可试听、可修改的器乐配乐。</p>
          <div className="cta">
            <button className="primary" onClick={() => begin('video')}>上传视频</button>
            <button className="primary" onClick={() => begin('images')}>上传图片</button>
            <button className="secondary" onClick={() => begin('text')}>文字配乐</button>
          </div>
          <div className="examples"><span className="muted">试试这些描述：</span>
            {EXAMPLES.map(e => <button key={e} className="chip" onClick={() => { setPrompt(e); begin('text') }}>{e}</button>)}
          </div>
          <div className="valueGrid">
            <div className="card"><b>看得懂画面</b><p>分析图片的明暗与冷暖变化，或从视频中抽取关键帧并检测切镜。</p></div>
            <div className="card"><b>自然语言控制</b><p>可指定音乐风格、时长与配器，也可用一句话修改生成结果。</p></div>
            <div className="card"><b>围绕节奏匹配</b><p>在重要切换与情绪转折处形成呼应，而不是机械地卡每一个点。</p></div>
          </div>
          <p className="privacy">图片和视频在浏览器本地分析。选择云端生成时，仅发送配乐文字和参数。</p>
        </main>
      )}

      {stage === 'create' && (
        <main className="narrow">
          <h2>{inputType === 'video' ? '上传一段视频' : inputType === 'images' ? '为图片配乐' : '描述画面或想要的音乐感觉'}</h2>
          <p className="hint">{inputType === 'video'
            ? '支持 MP4 / MOV / WebM，建议 15–60 秒。系统会先在本地抽取关键帧、检测镜头切换，再生成配乐。'
            : inputType === 'images' ? '单张照片可直接配乐。多张图片按下方顺序平分总时长，可调整顺序或继续添加。'
            : '描述画面或氛围即可；也可以直接指定音乐风格、时长与配器，例如「爵士乐，时长 45 秒，用钢琴」。'}</p>
          {inputType === 'images' ? (
            <>
              <label className="drop" onDragOver={e => e.preventDefault()}
                onDrop={e => { e.preventDefault(); addPhotos(Array.from(e.dataTransfer.files)) }}>
                <input type="file" multiple disabled={busy} accept=".jpg,.jpeg,.png,.webp"
                  onChange={e => { addPhotos(Array.from(e.target.files || [])); e.target.value = '' }} />
                <div className="dropIcon">＋</div>
                <b>{busy ? progress.label : photos.length ? '继续添加图片' : '点击选择或拖入一张或多张图片'}</b>
                <span className="muted">JPG / PNG / WebP · 单张最大 20 MB · 最多 20 张</span>
              </label>
              {photos.length > 0 && <>
                <div className="photoGrid">
                  {photos.map((p, i) => <div className="photo" key={i}>
                    <img alt={p.file.name} src={p.thumb} />
                    <span>{i + 1}</span>
                    <div>
                      <button aria-label={'前移第 ' + (i+1) + ' 张'} disabled={busy || i === 0} onClick={() => movePhoto(i,-1)}>←</button>
                      <button aria-label={'后移第 ' + (i+1) + ' 张'} disabled={busy || i === photos.length-1} onClick={() => movePhoto(i,1)}>→</button>
                      <button aria-label={'移除第 ' + (i+1) + ' 张'} disabled={busy} onClick={() => setPhotos(photos.filter((_,j) => i !== j))}>×</button>
                    </div>
                  </div>)}
                </div>
                <label className="length">总时长
                  <input type="range" min="10" max="180" step="1" value={duration}
                    onChange={e => setDuration(Number(e.target.value))} />
                  <b>{duration} 秒</b>
                </label>
                <p className="hint">{photos.length} 张 · 每张约 {(duration / photos.length).toFixed(1)} 秒，描述中指定的时长优先。</p>
              </>}
              <textarea value={prompt} onChange={e => setPrompt(e.target.value)} rows={2}
                placeholder="（选填）例如：海边旅行，轻快的木吉他，后半段渐强" />
            </>
          ) : inputType === 'video' ? (
            <>
              <label className="drop" onDragOver={e => e.preventDefault()}
                onDrop={e => { e.preventDefault(); if (e.dataTransfer.files[0]) pickFile(e.dataTransfer.files[0]) }}>
                <input type="file" disabled={busy} accept=".mp4,.mov,.m4v,.webm,video/mp4,video/quicktime"
                  onChange={e => { if (e.target.files?.[0]) pickFile(e.target.files[0]) }} />
                <div className="dropIcon">↑</div>
                <b>{file ? file.name : '点击选择或拖入视频'}</b>
                <span className="muted">MP4 / MOV / WebM · 最大 200 MB · 最长 300 秒</span>
              </label>
              {busy || vu ? (
                <div className="card progressCard">
                  <div className="progressLabel"><span>{progress.label}</span><span>{progress.p}%</span></div>
                  <div className="bar"><i style={{ width: progress.p + '%' }} /></div>
                  {vu ? <div className="miniGrid">
                    <span>时长 <b>{vu.duration}s</b></span><span>镜头 <b>{vu.shot_list.length}</b></span>
                    <span>切换密度 <b>{vu.shot_density}/s</b></span><span>重要切换 <b>{vu.accent_cuts.length}</b></span>
                  </div> : null}
                </div>
              ) : null}
              <textarea value={prompt} onChange={e => setPrompt(e.target.value)} rows={2}
                placeholder="（选填）补充一句画面或氛围，例如「海边日落，安静但有希望感」" />
            </>
          ) : (
            <>
              <textarea value={prompt} onChange={e => setPrompt(e.target.value)} rows={4}
                placeholder="例如：日落海边、慢镜头、安静但有希望感" autoFocus />
              <div className="examples"><span className="muted">示例：</span>
                {EXAMPLES.map(e => <button key={e} className="chip" onClick={() => setPrompt(e)}>{e}</button>)}
              </div>
            </>
          )}
          <button className="primary wide" disabled={busy} onClick={submit}>
            {busy ? '正在处理…' : '下一步 · 理解画面'}
          </button>
          <div className="switches">
            {inputType !== 'images' && <button className="link" disabled={busy} onClick={() => begin('images')}>上传图片</button>}
            {inputType !== 'video' && <button className="link" disabled={busy} onClick={() => begin('video')}>上传视频</button>}
            {inputType !== 'text' && <button className="link" disabled={busy} onClick={() => begin('text')}>文字配乐</button>}
          </div>
        </main>
      )}

      {stage === 'analysis' && analysis && brief && (
        <main>
          <h2>画面理解与配乐设定</h2>
          <p className="hint">展示场景、情绪与镜头节奏的解析结果，以及本次生成采用的参数；可用一句话修改。</p>
          <div className="twoCol">
            <div className="card">
              <h3>场景与情绪摘要</h3>
              <p className="summary">{analysis.analysis.scene_summary}</p>
              <div className="tagRow">{(analysis.analysis.mood_timeline || []).map((m, i) =>
                <span className="tag" key={i}>{m.label} · {m.mood}</span>)}</div>
              <div className="miniGrid">
                <span>时长 <b>{brief.duration}s</b></span>
                <span>镜头 <b>{analysis.analysis.shot_list.length}</b></span>
                <span>切换密度 <b>{brief.shot_density}/s</b></span>
                <span>节奏 <b>{brief.shot_density_label}</b></span>
                <span>情绪 <b>{brief.mood}</b></span>
                <span>素材 <b>{inputType === 'images' ? '图片' : inputType === 'text' ? '文字' : '视频'}</b></span>
              </div>
              {analysis.analysis.frame_urls.length > 0 ? (
                <><h3>{inputType === 'images' ? '图片顺序' : '关键帧'}</h3><div className="frames">
                  {analysis.analysis.frame_urls.map((u, i) => <img key={i} src={u} alt={`关键帧 ${i + 1}`} />)}
                </div></>
              ) : null}
              {brief.accent_times.length > 0 ? (
                <><h3>重要切换点</h3><div className="tagRow">
                  {brief.accent_times.map((t, i) => <span className="tag" key={i}>{t.toFixed(1)}s</span>)}
                </div></>
              ) : null}
            </div>
            <div className="card">
              <h3>当前配乐设定</h3>
              <div className="settingGrid">
                <span>音乐时长 <b>{brief.duration}s</b></span>
                <span>音乐风格 <b>{openStyle ? '按描述自由编曲' : brief.style_label}</b></span>
                <span>配器 <b>{openStyle ? '遵循创作要求' : brief.instrumentation.join('、') || '—'}</b></span>
                <span>速度 <b>{openStyle && !brief.cloud_bpm ? '模型决定' : brief.bpm + ' BPM'}</b></span>
                <span>情绪基调 <b>{brief.mood}</b></span>
                <span>节奏 <b>{brief.shot_density_label}</b></span>
              </div>
              {brief.intent_matched.length
                ? <div className="tagRow">{brief.intent_matched.map((x, i) => <span className="tag" key={i}>{x}</span>)}</div>
                : null}
              <h3>配乐方向</h3>
              <p className="summary">{openStyle ? '保留原文和每轮修改，后写的要求优先。画面色调和转场只作参考。' : brief.generation_prompt}</p>
              <button className="link" onClick={() => setShowPrompt(!showPrompt)}>
                {showPrompt ? '收起完整提示词' : '查看完整生成提示词'}
              </button>
              {showPrompt ? <pre className="promptBox">{fullPrompt}</pre> : null}
              <h3>用一句话纠正</h3>
              <textarea value={correction} onChange={e => setCorrection(e.target.value)} rows={2}
                placeholder="例如：换成爵士风格 / 时长改成 45 秒 / 节奏再轻快一点" />
              <div className="examples">{FIX_EXAMPLES.map(e =>
                <button className="chip" key={e} onClick={() => setCorrection(e)}>{e}</button>)}</div>
              <button className="secondary" disabled={busy || !correction.trim()} onClick={applyCorrection}>更新理解方向</button>
              <div className="spacer" />
              <label className="engine">生成方式
                <select value={settings.provider} onChange={e => updateSettings({ ...settings, provider: e.target.value })}>
                  {PROVIDERS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
              </label>
              <p className="hint">{getProvider(settings.provider).notes}</p>
              {trialStatus}
              {!trial && settings.provider !== 'local' && <button className="link" onClick={() => {setShowSettings(true); window.scrollTo(0,0)}}>
                {settings.provider === 'ace-public' ? '配置个人免费额度或测试连接' : '配置代理地址'}
              </button>}
              <button className="primary wide" disabled={busy || blocked} onClick={() => generate(correction.trim())}>
                {correction.trim() ? '应用修改并生成音乐' : '生成音乐'}
              </button>
            </div>
          </div>
        </main>
      )}

      {stage === 'generation' && (
        <main className="narrow center">
          {job?.status !== 'failed' && <div className="spinner" />}
          <h2>{job?.status === 'failed' ? '生成未完成' : job?.status === 'running' ? '正在生成配乐…' : '任务已排队'}</h2>
          <p className="hint">
            {job?.status !== 'failed' && '生成方式 · ' + getProvider(job?.provider || settings.provider).label + '，请保持页面打开。'}
          </p>
          {job?.progress ? <div className="progress"><i style={{ width: job.progress + '%' }} /></div> : null}
          <div className="card stageList">
            <div>✓ 画面分析与配乐规划</div>
            <div className={job?.status === 'running' ? 'now' : ''}>{job?.status === 'succeeded' ? '✓' : '→'} 音乐生成（{job?.provider || settings.provider}）</div>
            <div>→ 音频取回与匹配评测</div>
            <div>→ 试听与下载</div>
          </div>
          {job?.status === 'failed' ? <>
            <p className="hint errText">{job.error}</p>
            {trialStatus}
            <button className="primary" disabled={busy || blocked} onClick={() => generate()}>{trial ? '重新提交（再预留 1 次）' : '重试生成'}</button>
            {settings.provider !== 'local' && <button className="secondary" disabled={busy}
              onClick={() => { updateSettings({ ...settings, provider: 'local' }); setStage('analysis'); setError('') }}>切换到本地合成</button>}
          </> : null}
          {job?.status === 'failed' && <button className="link" onClick={() => { setStage('analysis'); setError('') }}>返回分析结果</button>}
        </main>
      )}

      {stage === 'result' && (
        <main>
          <h2>这段音乐适合你的画面吗？</h2>
          <p className="hint">试听、切换版本、用一句话修改，满意后下载音频。</p>
          <div className="twoCol">
            <div>
              <div className="card">
                <div className="versionRow">
                  {versions.map((x, i) => <button key={x.id}
                    className={'versionBtn' + (i === selected ? ' on' : '')}
                    onClick={() => selectVersion(i)}>版本 {x.version_no}</button>)}
                  <button className="ghost" onClick={() => setStage('analysis')}>＋ 重新生成</button>
                </div>
                {v ? <>
                  <details className="trail"><summary>本版本生成提示词</summary><pre className="promptBox">{v.prompt_snapshot}</pre></details>
                  <Player src={audioSrc(v.asset_id)} onPlayed={onPlayed} />
                  <div className="miniGrid">
                    <span>时长 <b>{v.duration}s</b></span>
                    <span>{v.quality_report?.audio_quality_checks?.source === 'upstream' ? '本地参考速度' : '节拍'} <b>{v.bpm} BPM</b></span>
                    <span>格式 <b>{(v.asset?.format || 'wav').toUpperCase()}</b></span>
                    <span>大小 <b>{v.asset ? (v.asset.size / 1024 / 1024).toFixed(2) + ' MB' : '—'}</b></span>
                    <span>生成方式 <b>{getProvider(String(v.quality_report?.generation?.provider ?? 'local')).label}</b></span>
                  </div>
                  <button className="primary wide" onClick={doDownload}>下载音频 · {(v.asset?.format || 'wav').toUpperCase()}</button>
                  <p className="hint">授权状态：{v.license?.license_status === 'upstream_terms_apply'
                    ? '由上游服务生成，使用与商用范围以该服务的条款为准。'
                    : '本地程序化合成，可试听与下载；商用前请核查所选供应商条款。'}</p>
                </> : null}
              </div>
              {v?.quality_report ? (
                <div className="card">
                  <h3>匹配质量评测</h3>
                  <div className="miniGrid">
                    <span>节拍贴合 <b>{v.quality_report.beat_alignment_score}</b></span>
                    <span>节拍稳定 <b>{v.quality_report.tempo_stability}</b></span>
                    <span>镜头密度 <b>{v.quality_report.shot_density}/s</b></span>
                    <span>音频检查 <b>{v.quality_report.audio_quality_checks?.valid ? '通过' : '异常'}</b></span>
                    <span>削波 <b>{v.quality_report.audio_quality_checks?.no_clipping === undefined
                      ? '—' : String(v.quality_report.audio_quality_checks.no_clipping)}</b></span>
                    <span>时长正确 <b>{v.quality_report.audio_quality_checks?.duration_ok === undefined
                      ? '—' : String(v.quality_report.audio_quality_checks.duration_ok)}</b></span>
                  </div>
                  <p className="hint">节拍贴合仅为辅助指标，不作为唯一质量判断（PRD 11.2）。{v.quality_report.audio_quality_checks?.source === 'upstream' ? '上游音频未做波形级实测。' : ''}</p>
                </div>
              ) : null}
              <EventTrail events={events} />
            </div>
            <div>
              <div className="card">
                <h3>给这次结果打分</h3>
                <p className="hint">1–5 分；不只是「好不好听」，而是是否适合当前画面。</p>
                {RATING_KEYS.map(k => <div className="rateRow" key={k.key}>
                  <span>{k.label}</span>
                  <div>{[1, 2, 3, 4, 5].map(n => <button key={n}
                    className={'star' + ((rating[k.key] || 0) >= n ? ' on' : '')}
                    onClick={() => setRating({ ...rating, [k.key]: n })}>{n}</button>)}</div>
                </div>)}
                <button className="secondary wide" onClick={doRate} disabled={rated}>{rated ? '已提交，谢谢反馈' : '提交评分'}</button>
              </div>
              <div className="card">
                <h3>想改哪里？用一句话说</h3>
                <textarea value={correction} onChange={e => setCorrection(e.target.value)} rows={3}
                  placeholder="换成爵士风格 / 时长改成 45 秒 / 节奏再轻快一点 / 更安静柔和" />
                {trialStatus}
                <button className="primary wide" disabled={busy || blocked} onClick={regenerate}>重新生成新版本</button>
                <div className="examples"><span className="muted">常见修改：</span>
                  {FIX_EXAMPLES.map(e =>
                    <button className="chip" key={e} onClick={() => setCorrection(e)}>{e}</button>)}
                </div>
              </div>
              <div className="card privacyCard">
                <h3>隐私与数据</h3>
                <p className="hint">原始视频和图片不上传，仅在本机保存结构化分析结果、生成音频与事件记录。</p>
                <button className="ghost" onClick={async () => { if (pid) { await api.deleteProject(pid); reset() } }}>删除本项目数据</button>
              </div>
            </div>
          </div>
        </main>
      )}
      <footer className="foot">FrameTune · 画面分析 → 配乐规划 → 音乐生成 → 匹配评测</footer>
    </div>
  )
}
