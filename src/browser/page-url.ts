/** Fragments select a location or state within a page; query parameters can identify another page. */
export function pageKey(url: string): string {
  return url.split("#", 1)[0]
}

/** Keep the highest-ranked occurrence and its original URL. */
export function uniquePages<T extends { url: string }>(pages: T[], excluded: Iterable<string> = []): T[] {
  const seen = new Set([...excluded].map(pageKey))
  return pages.filter((page) => {
    const key = pageKey(page.url)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export interface VisitLike {
  url: string
  title: string
  visited: number
}

export interface CollapsedVisit<T extends VisitLike> {
  visit: T
  /** Every page key collapsed into this row, so web results skip them too. */
  urls: string[]
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase() || null
  } catch {
    return null
  }
}

function titleKey(visit: VisitLike): string | null {
  const title = visit.title.trim().toLowerCase()
  if (!title) return null
  const host = hostOf(visit.url)
  return host ? `${host}\0${title}` : null
}

/**
 * Collapses repeated history entries — fragment variants of the same URL, or multiple pages with
 * the same title on the same host — keeping the most recent visit in the first matching slot.
 */
export function collapseVisits<T extends VisitLike>(visits: T[], excluded: Iterable<string> = []): CollapsedVisit<T>[] {
  const skip = new Set([...excluded].map(pageKey))
  const byUrl = new Map<string, number>()
  const byTitle = new Map<string, number>()
  const groups: CollapsedVisit<T>[] = []
  for (const visit of visits) {
    const urlKey = pageKey(visit.url)
    if (skip.has(urlKey)) continue
    const key = titleKey(visit)
    const index = byUrl.get(urlKey) ?? (key ? byTitle.get(key) : undefined)
    if (index === undefined) {
      const next = groups.length
      groups.push({ visit, urls: [urlKey] })
      byUrl.set(urlKey, next)
      if (key) byTitle.set(key, next)
      continue
    }
    const group = groups[index]
    group.urls.push(urlKey)
    byUrl.set(urlKey, index)
    if (key) byTitle.set(key, index)
    if (visit.visited > group.visit.visited) group.visit = visit
  }
  return groups
}
