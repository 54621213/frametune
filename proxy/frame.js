/** Vercel Node function entry point (Node 18+ / Web-standard fetch). */
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createLedger } from '../ledger.js'
import { handle } from '../core.js'

export default async function handler(req, res) {
  const host = req.headers.host || 'localhost'
  const proto = (req.headers['x-forwarded-proto'] || 'https').split(',')[0]
  const url = new URL(proto + '://' + host + (req.url || '/'))
  const route = req.query?.route || url.searchParams.get('route')
  if (url.pathname === '/') url.pathname = '/health'
  else if (url.pathname === '/api/frame' && ['health','generate','task','audio'].includes(route)) url.pathname = '/' + route
  if (req.query?.id && !url.searchParams.has('id')) url.searchParams.set('id', req.query.id)
  const headers = new Headers()
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v)
  let body
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    body = typeof req.body === 'string' || Buffer.isBuffer(req.body) ? req.body : JSON.stringify(req.body || {})
  }
  const request = new Request(url, { method: req.method, headers, body })
  const env = { ALLOWED_ORIGIN: 'https://54621213.github.io', ...process.env }
  const response = await handle(request, env, createLedger(env))
  res.status(response.status)
  response.headers.forEach((v, k) => res.setHeader(k, v))
  if (!response.body) return res.end()
  await pipeline(Readable.fromWeb(response.body), res)
}
