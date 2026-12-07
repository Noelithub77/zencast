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
