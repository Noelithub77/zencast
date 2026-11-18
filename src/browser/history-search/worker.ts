import MiniSearch from "minisearch"

import type { HistoryPage, HistoryQuery, Visit, WorkerReply, WorkerRequest } from "./types"

const DAY_MS = 86_400_000
const tokenize = (value: string) => value.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").match(/[\p{L}\p{N}]+/gu) ?? []

function hostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "")
  } catch {
    return ""
  }
}

type IndexedPage = HistoryPage & { host: string; key: string }
const pages = new Map<string, IndexedPage>()
const index = new MiniSearch<IndexedPage>({
  idField: "url",
  fields: ["title", "host", "url", "description", "siteName"],
  tokenize,
})

function update(changed: HistoryPage[], removed: string[]) {
  for (const url of removed) {
    if (pages.delete(url)) index.discard(url)
  }
  for (const page of changed) {
    const { url, title } = page
    const host = hostname(url)
    const indexed = { ...page, host, key: host && title ? `${host}\n${title}` : url }
    const previous = pages.get(url)
    if (!previous) index.add(indexed)
    else if (previous.title !== title || previous.description !== page.description || previous.siteName !== page.siteName) index.replace(indexed)
    pages.set(url, indexed)
  }
}

function search({ text, grouped, limit }: HistoryQuery): Visit[] {
  const terms = tokenize(text)
  if (!terms.length) return []
  const now = Date.now()
  const matches = index.search(text, {
    combineWith: "AND",
    boost: { host: 5, title: 4, url: 2, siteName: 2, description: 1 },
    prefix: (term) => term.length >= (terms.length === 1 ? 3 : 2),
    fuzzy: (term) => term.length >= 6 ? 2 : term.length >= 4 ? 1 : 0,
    boostDocument(id: unknown) {
      const page = typeof id === "string" ? pages.get(id) : undefined
      if (!page) return 0
      const age = Math.max(0, now - page.visited) / DAY_MS
      return 1 + 0.18 / (1 + age / 14) + 0.12 * Math.min(1, Math.log1p(Math.max(0, page.frecency)) / 8)
    },
  })

  const groups = new Map<string, { visit: Visit; exact: boolean; rank: number }>()
  for (const [rank, match] of matches.entries()) {
    const page = typeof match.id === "string" ? pages.get(match.id) : undefined
    if (!page) continue
    const { url, title, visited } = page
    const key = grouped ? page.key : url
    const exact = terms.every((term) => Object.hasOwn(match.match, term))
    const prior = groups.get(key)
    if (!prior) groups.set(key, { visit: { url, title, visited }, exact, rank })
    else {
      if (exact && !prior.exact) {
        prior.exact = true
        prior.rank = rank
      }
      if (visited > prior.visit.visited) prior.visit = { url, title, visited }
    }
  }
  const ranked = [...groups.values()].sort((a, b) => Number(b.exact) - Number(a.exact) || a.rank - b.rank)
  const visits = ranked.slice(0, limit).map(({ visit }) => visit)
  return grouped ? visits : visits.sort((a, b) => b.visited - a.visited)
}

self.addEventListener("message", ({ data }: MessageEvent<WorkerRequest>) => {
  const { id } = data
  let reply: WorkerReply
  try {
    if (data.type === "update") update(data.pages, data.removed)
    reply = { id, visits: data.type === "search" ? search(data.query) : [] }
  } catch (error) {
    reply = { id, error: error instanceof Error ? error.message : String(error) }
  }
  self.postMessage(reply)
})
