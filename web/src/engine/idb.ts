/** Browser-side audio storage: IndexedDB for WAV blobs, with in-memory
 *  fallback for private browsing / blocked storage. Object URLs are cached so
 *  <audio> and downloads can use a plain string src, like the old REST API. */
const DB_NAME = 'frametune-static'
const STORE = 'audio'
const memory = new Map<string, Blob>()
const urls = new Map<string, string>()
let dbPromise: Promise<IDBDatabase | null> | null = null

function open(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise(resolve => {
    try {
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => {
        const d = req.result
        if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE)
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch { resolve(null) }
  })
  return dbPromise
}

export async function putAudio(id: string, blob: Blob): Promise<void> {
  memory.set(id, blob)
  const db = await open()
  if (!db) return
  await new Promise<void>(resolve => {
    try {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).put(blob, id)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
      tx.onabort = () => resolve()
    } catch { resolve() }
  })
}

export async function getAudio(id: string): Promise<Blob | null> {
  if (memory.has(id)) return memory.get(id)!
  const db = await open()
  if (!db) return null
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE, 'readonly')
      const r = tx.objectStore(STORE).get(id)
      r.onsuccess = () => resolve(r.result instanceof Blob ? r.result : null)
      r.onerror = () => resolve(null)
    } catch { resolve(null) }
  })
}

export async function deleteAudio(ids: string[]): Promise<void> {
  const db = await open()
  for (const id of ids) {
    memory.delete(id)
    const u = urls.get(id)
    if (u) { URL.revokeObjectURL(u); urls.delete(id) }
    if (db) {
      await new Promise<void>(resolve => {
        try {
          const tx = db.transaction(STORE, 'readwrite')
          tx.objectStore(STORE).delete(id)
          tx.oncomplete = () => resolve()
          tx.onerror = () => resolve()
        } catch { resolve() }
      })
    }
  }
}

export async function ensureAudioUrl(id: string): Promise<string> {
  if (urls.has(id)) return urls.get(id)!
  const blob = await getAudio(id)
  if (!blob) return ''
  const u = URL.createObjectURL(blob)
  urls.set(id, u)
  return u
}

export function audioUrl(id: string): string { return urls.get(id) || '' }

export function clearAudioUrls(): void {
  for (const u of urls.values()) URL.revokeObjectURL(u)
  urls.clear()
}
