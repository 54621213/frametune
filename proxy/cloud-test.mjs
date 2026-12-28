import assert from 'node:assert/strict'
import { handle } from './core.js'
import { createLedger } from './ledger.js'

const origin = 'https://54621213.github.io'
const env = { ALLOWED_ORIGIN: origin, KIE_API_KEY: 'test-kie', MUSICGPT_API_KEY: 'test-mg',
  KIE_TRIAL_LIMIT: '2', MUSICGPT_TRIAL_LIMIT: '1', BLOB_STORE_ID: 'mock', RATE_LIMIT_PER_MIN: '100' }
const store = new Map()
const ledger = createLedger(env, {
  async get(path) {
    const blob = store.get(path)
    return blob ? { blob, stream: new Response(blob.contents).body } : null
  },
  async put(path, contents, options) {
    const old = store.get(path)
    if (old && (!options.allowOverwrite || old.etag !== options.ifMatch)) throw Error('race')
    store.set(path, { contents, etag: crypto.randomUUID() })
  },
})
const prompt = '手碟和非洲复节奏，前半段留白，无鼓'
const req = (path, body, db = ledger, src = origin) => handle(new Request('https://test.invalid/' + path, {
  method: body ? 'POST' : 'GET', headers: { origin: src, 'Content-Type': 'application/json' },
  body: body ? JSON.stringify(body) : undefined,
}), env, db)
const kie = { provider: 'kie', prompt, duration: 30, exclude: ['drums'] }
const mg = { ...kie, provider: 'musicgpt' }
let balance = 11, submissions = 0, pending = false
const original = global.fetch
global.fetch = async (url, init) => {
  const u = new URL(url)
  const headers = new Headers(init.headers)
  const body = init.body && JSON.parse(init.body)
  if (u.host === 'api.kie.ai') {
    assert.equal(headers.get('authorization'), 'Bearer test-kie')
    if (u.pathname.endsWith('/credit')) return Response.json({ code: 200, data: balance })
    if (u.pathname.endsWith('/createTask')) {
      submissions++
      assert.equal(body.model, 'ai-music-api/generate')
      assert.equal(body.input.style, prompt)
      assert.equal(body.input.instrumental, true)
      assert.equal(body.input.max_mode, false)
      assert.equal(body.input.duration, 30)
      assert.equal(body.input.prompt, undefined)
      return Response.json({ code: 200, data: { taskId: 'kt' } })
    }
    assert.equal(u.searchParams.get('taskId'), 'kt')
    return Response.json({ code: 200, data: { state: pending ? 'generating' : 'success',
      resultJson: JSON.stringify({ data: [{ audio_url: 'https://cdn.example.com/k.mp3', duration: 31 }] }) } })
  }
  if (u.host === 'api.musicgpt.com') {
    assert.equal(headers.get('authorization'), 'test-mg')
    if (body) {
      submissions++
      assert.equal(body.prompt, prompt)
      assert.equal(body.make_instrumental, true)
      assert.match(body.negative_tags, /drums/)
      return Response.json({ success: true, task_id: 'mt' })
    }
    assert.equal(u.searchParams.get('conversionType'), 'MUSIC_AI')
    assert.equal(u.searchParams.get('task_id'), 'mt')
    return Response.json({ conversion: { status: 'COMPLETED', conversion_path_1: 'https://cdn1.musicgpt.com/m.mp3',
      conversion_duration_1: 33, conversion_path_2: 'https://cdn1.musicgpt.com/m2.mp3' } })
  }
  assert.equal(headers.has('authorization'), false)
  return new Response('ID3' + 'x'.repeat(2048), { headers: { 'content-type': 'audio/mpeg' } })
}
try {
  const off = await (await req('health', null, null)).json()
  assert.deepEqual(off.enabled, { kie: false, musicgpt: false })
  assert.equal(off.configured, false)
  assert.equal((await req('generate', kie, null)).status, 503)
  assert.equal((await req('generate', kie, ledger, 'https://other.example')).status, 403)
  assert.equal((await req('generate', { ...mg, prompt: 'x'.repeat(1000) })).status, 400)
  assert.equal((await req('generate', kie)).status, 402)
  assert.equal(submissions, 0)
  balance = 80
  for (const body of [kie, mg]) {
    const { task_id: id } = await (await req('generate', body)).json()
    assert.match(id, /^ft-/)
    if (body === kie) {
      pending = true
      assert.equal((await (await req('task?id=' + id)).json()).status, 'running')
      pending = false
    }
    const task = await (await req('task?id=' + id)).json()
    assert.equal(task.status, 'succeeded')
    assert.equal(task.tracks.length, body === kie ? 1 : 2)
    assert.equal(task.tracks[0].duration, body === kie ? 31 : 33)
    const r = await req('audio?id=' + task.tracks[0].id)
    assert.equal((await r.blob()).size, 2051)
  }
  assert.equal((await req('generate', mg)).status, 402)
  const race = await Promise.all([req('generate', kie), req('generate', kie)])
  assert.equal(race.filter(res => res.ok).length, 1)
  assert.equal(submissions, 3)
  const health = await (await req('health')).json()
  assert.deepEqual(health.remaining, { kie: 0, musicgpt: 0 })
  assert.deepEqual(health.enabled, { kie: true, musicgpt: true })
  assert.doesNotMatch(JSON.stringify(health), /test-kie|test-mg/)
  assert.doesNotMatch(JSON.stringify([...store.values()]), /手碟/)
  console.log('PASS Kie, MusicGPT, no keys to CDN, quota disabled/exhausted, concurrent reservation and streaming')
} finally { global.fetch = original }
