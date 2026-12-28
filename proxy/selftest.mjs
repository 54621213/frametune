/** Proxy self-test: starts a stub upstream gateway and drives the full
 *  submit -> poll -> audio path through core.handle(). No credentials needed.
 *  Run with: node proxy/selftest.mjs */
import http from 'node:http'
import { handle } from './core.js'

const PORT = 8891
let polls = 0
const AUDIO = Buffer.from('ID3-fake-audio-payload-for-protocol-test-' + 'x'.repeat(400))

const upstream = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json')
  if (req.method === 'POST' && req.url === '/audio/generations') {
    let body = ''
    req.on('data', c => body += c)
    req.on('end', () => {
      if (req.headers.authorization !== 'Bearer test-key') { res.writeHead(401); res.end('{}'); return }
      const b = JSON.parse(body || '{}')
      if (!b.prompt || !b.duration || b.instrumental !== true) { res.writeHead(400); res.end('{}'); return }
      res.end(JSON.stringify({ task_id: 'task-123', status: 'queued' }))
    })
    return
  }
  if (req.url === '/tasks/task-123') {
    polls++
    res.end(polls < 2
      ? JSON.stringify({ status: 'processing' })
      : JSON.stringify({ status: 'succeeded', data: { clips: [
        { id: 'clip-1', audio_url: `http://127.0.0.1:${PORT}/file/clip-1`, duration: 45, title: 'Stub' },
      ] } }))
    return
  }
  if (req.url === '/file/clip-1') {
    res.writeHead(200, { 'Content-Type': 'audio/mpeg' })
    res.end(AUDIO)
    return
  }
  res.writeHead(404); res.end('{}')
})

const env = {
  SUNO_API_BASE: `http://127.0.0.1:${PORT}`,
  SUNO_API_KEY: 'test-key',
  SUNO_SUBMIT_PATH: '/audio/generations',
  SUNO_QUERY_PATH: '/tasks/{id}',
  ALLOWED_ORIGIN: 'https://example.github.io',
  RATE_LIMIT_PER_MIN: '1000',
}
const call = async (path, init) => handle(new Request('https://proxy.test/' + path, init), env)
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' | ' + extra : ''))

await new Promise(r => upstream.listen(PORT, '127.0.0.1', r))
try {
  let r = await call('health')
  let d = await r.json()
  ok('health', r.status === 200 && d.configured === true, JSON.stringify(d.providers))
  ok('cors', r.headers.get('access-control-allow-origin') === 'https://example.github.io')

  r = await call('generate', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'ace-step', prompt: 'x' }) })
  ok('unconfigured provider rejected', r.status === 400)

  r = await call('generate', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'suno-gateway', prompt: '海边日落，钢琴', duration: 45,
      style: '钢琴独奏', mood: '安静', tags: 'solo piano, instrumental', instrumental: true,
      instrumentation: ['钢琴'], bpm: 88 }) })
  d = await r.json()
  const token = d.task_id
  ok('submit', r.status === 200 && Boolean(token), d.error || token)

  r = await call('task?id=' + encodeURIComponent(token)); d = await r.json()
  ok('poll running', d.status === 'running', d.status)
  r = await call('task?id=' + encodeURIComponent(token)); d = await r.json()
  ok('poll succeeded', d.status === 'succeeded' && d.tracks.length === 1, JSON.stringify(d.tracks))
  ok('track duration', d.tracks[0].duration === 45)

  r = await call('audio?id=' + encodeURIComponent(d.tracks[0].id))
  const buf = Buffer.from(await r.arrayBuffer())
  ok('audio bytes', r.status === 200 && buf.length === AUDIO.length, r.headers.get('content-type') + ' ' + buf.length)

  r = await call('task?id=not-base64'); ok('invalid task id', r.status === 400)
  r = await call('audio?id=' + Buffer.from(JSON.stringify({ p: 'suno-gateway', u: 'https://evil.example/a.mp3' })).toString('base64url'))
  ok('audio host allowlist', r.status === 403)
  ok('no key in responses', !JSON.stringify(await (await call('health')).json()).includes('test-key'))
} finally {
  upstream.close()
}
