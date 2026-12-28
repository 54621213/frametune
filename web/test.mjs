// Run with node test.mjs after npm ci. Uses Vite's TS loader and no network.
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true, hmr: false }, appType: 'custom' })
try {
  const { buildBrief } = await server.ssrLoadModule('/src/engine/brief.ts')
  const { synthesize } = await server.ssrLoadModule('/src/engine/synthesis.ts')
  const { STYLE_LABELS } = await server.ssrLoadModule('/src/engine/intent.ts')
  const { captionFor, briefToRequest, promptFor, generateRemote, probeProxy, siteProxy } = await server.ssrLoadModule('/src/engine/providers.ts')
  const { analyzePhotos } = await server.ssrLoadModule('/src/analysis/images.ts')
  const { aceInputs, readEvents } = await server.ssrLoadModule('/src/engine/ace.ts')
  const a = { light: 40, warmth: -30, saturation: 20, contrast: 12, thumb: 'a' }
  const b = { light: 190, warmth: 40, saturation: 99, contrast: 40, thumb: 'b' }
  const single = analyzePhotos([a], 30)
  assert.equal(single.shot_density, 0)
  assert.deepEqual(single.accent_cuts, [])
  assert.notEqual(buildBrief(single).style, buildBrief(analyzePhotos([b], 30)).style)
  const photos = analyzePhotos([a, a, b], 30)
  const sequence = buildBrief({ ...photos, photos: true }, '时长一分钟')
  assert.deepEqual(sequence.accent_times, [20,40])
  assert.equal(sequence.contour,'build')
  assert.equal(buildBrief(analyzePhotos([b,a],30)).contour, 'ease')
  assert.equal(buildBrief({duration:42}, '', '缩短10秒').duration,32)
  assert.equal(buildBrief({}, '前10秒安静，后半段渐强').duration,30)
  assert.equal(buildBrief({}, '三十秒，每分钟九十拍').bpm,90)
  const jazz = buildBrief({}, '电影感，100 BPM，一分半', ['换成爵士，电钢琴，不要鼓','慢一点','缩短10秒'])
  assert.equal(jazz.bpm,90)
  assert.equal(jazz.duration,80)
  assert.equal(jazz.style,'jazz')
  assert.deepEqual(jazz.instrumentation,['电钢琴'])
  assert.equal(jazz.percussion,0)
  assert.doesNotMatch(briefToRequest(jazz, '').tags, /brushed|walking bass/)
  assert.match(captionFor(jazz), /no drums/)
  assert.doesNotMatch(jazz.generation_prompt, /\$\{/)
  assert.equal(buildBrief({}, '不要爵士，来点摇滚，电吉他').style,'rock')
  assert.equal(buildBrief({}, '爵士，无鼓', '加上鼓组').no_drums,false)
  assert.equal(buildBrief({}, '不要钢琴，悲伤的弦乐').instrumentation.includes('钢琴'),false)
  assert.equal(buildBrief({}, '钢琴和古筝，国风，后半段渐弱').contour,'ease')
  assert.equal(buildBrief({}, 'jazz piano solo, no drums, 80 bpm').style,'jazz')
  assert.equal(buildBrief({}, '忧伤，不要钢琴').instrumentation.includes('钢琴'),false)
  const raw = '手碟、非洲复节奏，前半段留白，不要鼓'
  const custom = buildBrief({ ...photos, photos: true }, raw, ['融入呼麦的泛音质感', '改用陶埙，时长一分钟'])
  for (const provider of ['kie', 'musicgpt', 'ace-public']) {
    const text = promptFor(custom, provider)
    assert.ok(text.includes(raw))
    assert.match(text, /泛音质感[\s\S]*陶埙/)
    assert.match(text, /20.0s、40.0s/)
    assert.doesNotMatch(text, /铺底合成器|BPM|synth pad/)
  }
  assert.equal(promptFor(custom, 'local'), custom.generation_prompt)
  assert.match(promptFor(jazz, 'kie'), /目标速度 90 BPM/)
  const original = global.fetch
  try {
    let submissions = 0
    global.fetch = async (url, init) => {
      const u = new URL(url)
      assert.equal(u.origin, siteProxy)
      if (u.pathname === '/health') return Response.json({ providers: { kie: true, musicgpt: false },
        enabled: { kie: true, musicgpt: true }, remaining: { kie: 3, musicgpt: 0 } })
      if (u.pathname === '/generate') {
        const body = JSON.parse(init.body)
        assert.deepEqual(body, { provider: body.provider, duration: 60, prompt: custom.cloud_prompt, exclude: ['drums and percussion'] })
        submissions++
        return Response.json({ task_id: 'ft-demo' })
      }
      if (u.pathname === '/task') return Response.json({ status: 'succeeded', tracks: [{ id: 'ft-demo.0', duration: 61 }] })
      assert.equal(u.searchParams.get('id'), 'ft-demo.0')
      return new Response(new Uint8Array(2100), { headers: { 'Content-Type': 'audio/mpeg' } })
    }
    assert.match((await probeProxy(siteProxy, 'kie')).message, /3 次/)
    assert.match((await probeProxy(siteProxy, 'musicgpt')).message, /已用完/)
    for (const provider of ['kie', 'musicgpt']) {
      const opts = { base: siteProxy, provider, brief: custom, prompt: promptFor(custom, provider) }
      assert.equal((await generateRemote(opts)).duration, 61)
      await assert.rejects(generateRemote({ ...opts, prompt: '长'.repeat(1000) }), /999/)
    }
    assert.equal(submissions, 2)
  } finally { global.fetch = original }
  console.log('Kie and MusicGPT prompt preview, quota, requests and retrieval passed.')
  const schema = ['Prompt','Lyrics','BPM (optional)','Audio Duration (seconds)','batch size','Audio Format'].map(label=>({label}))
  assert.deepEqual(aceInputs(schema,'caption',90,30,'major'), ['caption','[Instrumental]',90,30,1,'mp3'])
  assert.equal(await readEvents(new Response('event: heartbeat\n\nevent: complete\r\ndata: [{"value":{"url":"ok"}}]\r\n\r\n')), 'ok')
  await assert.rejects(readEvents(new Response('event: error\ndata: null\n\n')), /ACE-Step/)
  await assert.rejects(readEvents(new Response('event: error\ndata: "quota exceeded"\n\n')), /额度/)
  for (const [style, label] of Object.entries(STYLE_LABELS)) {
    const brief = buildBrief({}, label + '，10秒')
    assert.equal(brief.style,style)
    const { quality, blob } = synthesize(brief)
    assert.equal(blob.size, 441044)
    assert.ok(quality.rms > 0.001 && quality.peak < 1, label)
  }
  console.log('Photo timelines, prompt revisions, Gradio responses and 15 WAV presets passed.')
} finally { await server.close() }
