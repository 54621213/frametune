import { get, put } from '@vercel/blob'

// A private store holds only attempt counts and opaque provider task IDs.
// Conditional writes serialize reservations across concurrent serverless instances.
export function createLedger(env, storage = { get, put }) {
  if (!env.BLOB_READ_WRITE_TOKEN && !env.BLOB_STORE_ID) return null
  const prefix = 'frametune/trial/'
  const read = async name => {
    const blob = await storage.get(prefix + name, { access: 'private', useCache: false })
    if (!blob) return null
    if (!blob.stream || !blob.blob.etag) throw new Error('storage unavailable')
    return { value: await new Response(blob.stream).json(), etag: blob.blob.etag }
  }
  const write = (name, value, etag) => storage.put(prefix + name, JSON.stringify(value), {
    access: 'private', addRandomSuffix: false, contentType: 'application/json',
    ...(etag ? { allowOverwrite: true, ifMatch: etag } : { allowOverwrite: false }),
  })
  function count(record) {
    if (!record) return 0
    if (!Number.isSafeInteger(record.value.used) || record.value.used < 0) throw new Error('bad ledger')
    return record.value.used
  }
  return {
    used: async p => count(await read(p)),
    async reserve(provider, limit) {
      const record = await read(provider)
      const used = count(record)
      if (used >= limit) return false
      // A failed comparison or network error stops generation without a retry.
      await write(provider, { used: used + 1 }, record?.etag)
      return true
    },
    save: (id, job) => write(id, job),
    load: async id => (await read(id))?.value,
  }
}
