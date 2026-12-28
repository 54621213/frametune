/** End-to-end protocol test: browser provider client -> proxy handler -> stub upstream.
 *  Run with: node proxy/protocol-test.mjs (requires web deps compiled first). */
import http from 'node:http'
import { createRequire } from 'node:module'
import { handle } from './core.js'

const require = createRequire(import.meta.url)
const { generateRemote, briefToRequest } = require('../.engine-test/engine/providers.js')
const { buildBrief } = require('../.engine-test/engine/brief.js')

const PORT = 8893
let polls = 0
const AUDIO = Buffer.from('ID3' + 'y'.repeat(3000))
const upstream = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json')
  if (req.method === 'POST' && req.url === '/audio/generations') {
    let body = ''; req.on('data', c => body += c)
    req.on('end', () => { res.end(JSON.stringify({ task_id: 'up-1' })) })
    return
  }
  if (req.url === '/tasks/up-1') {
    polls++
    res.end(polls < 2 ? '{"status":"processing"}' : JSON.stringify({ status: 'succeeded',
      data: { clips: [{ id: 'c1', audio_url: `http://127.0.0.1:${PORT}/f/c1`, duration: 45 }] } }))
    return
  }
  if (req.url === '/f/c1') { res.writeHead(200, { 'Content-Type': 'audio/mpeg' }); res.end(AUDIO); return }
  res.writeHead(404); res.end('{}')
})

const env = { SUNO_API_BASE: `http://127.0.0.1:${PORT}`, SUNO_API_KEY: 'k',
  SUNO_SUBMIT_PATH: '/audio/generations', SUNO_QUERY_PATH: '/tasks/{id}', RATE_LIMIT_PER_MIN: '1000' }
const realFetch = global.fetch
global.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input.url
  if (new URL(url).hostname === 'proxy.test') return handle(new Request(url, init), env)
  return realFetch(input, init)
}

await new Promise(r => upstream.listen(PORT, '127.0.0.1', r))
try {
  const a = { duration: 26, shot_list: [{ index: 0, start: 0, end: 26 }], shot_density: 0.12,
    visual_tags: ['海边', '日落'], scene_summary: '', mood_timeline: [], accent_cuts: [4.2, 19] }
  const b1 = buildBrief(a, '换成爵士风格，时长 45 秒', '')
  const req1 = briefToRequest(b1, b1.generation_prompt)
  console.log('brief:', b1.style_label, '| duration', b1.duration, '| bpm', b1.bpm)
  console.log('request tags:', req1.tags, '| duration', req1.duration, '| instrumental', req1.instrumental)
  console.log('PASS intent reaches request:', req1.duration === 45 && req1.tags.includes('jazz'))

  const steps = []
  const out = await generateRemote({ base: 'https://proxy.test', provider: 'suno-gateway',
    brief: b1, prompt: b1.generation_prompt, onProgress: (p, s) => steps.push(s) })
  console.log('poll steps:', steps.join(' -> '))
  console.log('PASS remote result:', out.blob.size === AUDIO.length && out.format === 'mp3' && out.duration === 45,
    '| bytes', out.blob.size, '| format', out.format, '| duration', out.duration)
} finally {
  upstream.close()
}
