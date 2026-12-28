/** Vercel Node function entry point (Node 18+ / Web-standard fetch). */
import { handle } from '../core.js'

export default async function handler(req, res) {
  const host = req.headers.host || 'localhost'
  const proto = (req.headers['x-forwarded-proto'] || 'https').split(',')[0]
  const url = proto + '://' + host + (req.url || '/')
  const headers = new Headers()
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v)
  let body
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    body = typeof req.body === 'string' || Buffer.isBuffer(req.body) ? req.body : JSON.stringify(req.body || {})
  }
  const request = new Request(url, { method: req.method, headers, body })
  const response = await handle(request, process.env)
  res.status(response.status)
  response.headers.forEach((v, k) => res.setHeader(k, v))
  res.send(Buffer.from(await response.arrayBuffer()))
}
