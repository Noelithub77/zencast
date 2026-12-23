// Imported into Gecko's shared system global so every browser window uses the same index.
import { HistoryWorker } from "./connection"
import { changedPages, historyBatch, places, recentVisits } from "./places"
import type { HistoryQuery, Visit } from "./types"

const PAGE_SIZE = 768
const CHANGE_BATCH = 128
const REFRESH_MS = 80
const METADATA_MS = 1500
const TYPES = ["page-visited", "page-title-changed", "page-removed", "history-cleared"]
const timers = () => ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs")

interface Session {
  worker: HistoryWorker
  first: ReturnType<typeof appendBatch>
  busy: boolean
  dirty: Set<string>
  refreshTimer?: number
}

let session: Session | null = null
let windows = 0
const listeners = new Set<() => void>()
/** When each visited page is due to be read again, soonest first. */
const pendingMetadata = new Map<string, number>()
let metadataTimer: number | undefined

function publish() {
  for (const listener of listeners) listener()
}

function closeIndex() {
  if (metadataTimer !== undefined) timers().clearTimeout(metadataTimer)
  metadataTimer = undefined
  pendingMetadata.clear()
  if (!session) return
  const { worker, refreshTimer } = session
  session = null
  if (refreshTimer !== undefined) timers().clearTimeout(refreshTimer)
  worker.close()
}

function indexFailed(current: Session, error: unknown) {
  if (session !== current) return
  closeIndex()
  console.error("[zencast] history index", error)
}

async function appendBatch(worker: HistoryWorker, cursor: { date: number; id: number }) {
  const { pages, next } = await historyBatch(cursor, PAGE_SIZE)
  await worker.request({ type: "update", pages, removed: [] })
  return next
}

async function refresh(current: Session) {
  const urls = [...current.dirty].slice(0, CHANGE_BATCH)
  if (!urls.length) return
  for (const url of urls) current.dirty.delete(url)
  const pages = await changedPages(urls)
  const found = new Set(pages.map((page) => page.url))
  await current.worker.request({ type: "update", pages, removed: urls.filter((url) => !found.has(url)) })
  if (session === current) publish()
}

function scheduleRefresh(current: Session) {
  if (session !== current || current.busy || current.refreshTimer !== undefined || !current.dirty.size) return
  current.refreshTimer = timers().setTimeout(() => {
    current.refreshTimer = undefined
    current.busy = true
    void refresh(current).catch((error: unknown) => indexFailed(current, error)).finally(() => {
      current.busy = false
      scheduleRefresh(current)
    })
  }, REFRESH_MS)
}

async function fill(current: Session) {
  let next = await current.first
  while (next && session === current) {
    await refresh(current)
    if (session !== current) return
    next = await appendBatch(current.worker, next)
  }
  if (session === current) publish()
}

function ensureIndex() {
  if (session) return session
  const worker = new HistoryWorker()
  const current: Session = {
    worker,
    first: appendBatch(worker, { date: Number.MAX_SAFE_INTEGER, id: Number.MAX_SAFE_INTEGER }),
    busy: true,
    dirty: new Set(),
  }
  session = current
  void fill(current).catch((error: unknown) => indexFailed(current, error)).finally(() => {
    current.busy = false
    scheduleRefresh(current)
  })
  return current
}

// Places saves a page's description after its visit without an event, so each page is read again a
// while later. Pages keep their own due time: one visited while the timer runs still gets the full wait.
function scheduleMetadata() {
  const [due] = pendingMetadata.values()
  if (due === undefined || metadataTimer !== undefined) return
  metadataTimer = timers().setTimeout(() => {
    metadataTimer = undefined
    const now = Date.now()
    for (const [url, due] of pendingMetadata) {
      if (due > now) break
      pendingMetadata.delete(url)
      session?.dirty.add(url)
    }
    if (session) scheduleRefresh(session)
    scheduleMetadata()
  }, Math.max(0, due - Date.now()))
}

function historyChanged(events: unknown[]) {
  for (const event of events) {
    if (typeof event !== "object" || !event || !("type" in event)) continue
    if (event.type === "history-cleared") {
      closeIndex()
      break
    }
    if (!("url" in event) || typeof event.url !== "string") continue
    session?.dirty.add(event.url)
    if (event.type === "page-visited") {
      // Deleted first so a repeat visit moves to the end, keeping the map in due order.
      pendingMetadata.delete(event.url)
      pendingMetadata.set(event.url, Date.now() + METADATA_MS)
    }
  }
  if (session) scheduleRefresh(session)
  else publish()
  scheduleMetadata()
}

export function attach() {
  if (windows === 0) places().observers.addListener(TYPES, historyChanged)
  windows++
  return () => {
    if (--windows !== 0) return
    places().observers.removeListener(TYPES, historyChanged)
    closeIndex()
  }
}

export function warm() {
  try {
    if (windows) ensureIndex()
  } catch (error) {
    console.error("[zencast] starting history index", error)
  }
}

export function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export async function search(query: HistoryQuery): Promise<Visit[]> {
  if (!query.text) return recentVisits(query.limit)
  const current = ensureIndex()
  try {
    await current.first
    const visits = await current.worker.request({ type: "search", query })
    return session === current ? visits : []
  } catch (error) {
    if (session !== current) return []
    indexFailed(current, error)
    return []
  }
}
