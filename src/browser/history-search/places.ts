import type { HistoryPage, Visit } from "./types"

export const places = () => ChromeUtils.importESModule("resource://gre/modules/PlacesUtils.sys.mjs").PlacesUtils

const VISIBLE = "hidden = 0 AND last_visit_date IS NOT NULL"
const FIELDS = "id, url, title, description, site_name, last_visit_date, frecency"

function text(row: MozStorageRow, name: string): string {
  const value = row.getResultByName(name)
  return typeof value === "string" ? value : ""
}

function number(row: MozStorageRow, name: string): number {
  const value = row.getResultByName(name)
  if (typeof value !== "number") throw new Error(`Expected numeric Places field ${name}`)
  return value
}

function visit(row: MozStorageRow): Visit {
  return { url: text(row, "url"), title: text(row, "title"), visited: Math.floor(number(row, "last_visit_date") / 1000) }
}

function page(row: MozStorageRow): HistoryPage {
  return { ...visit(row), description: text(row, "description"), siteName: text(row, "site_name"), frecency: number(row, "frecency") }
}

interface Cursor {
  date: number
  id: number
}

/** Start with the most recent history. The row ID breaks ties in the raw Places timestamps. */
export async function historyBatch(cursor: Cursor, limit: number): Promise<{ pages: HistoryPage[]; next: Cursor | null }> {
  const db = await places().promiseDBConnection()
  const rows = await db.executeCached(`SELECT ${FIELDS} FROM moz_places WHERE ${VISIBLE}
    AND (last_visit_date, id) < (:date, :id) ORDER BY last_visit_date DESC, id DESC LIMIT :limit`, { ...cursor, limit })
  const last = rows.at(-1)
  const next = last && rows.length === limit ? { date: number(last, "last_visit_date"), id: number(last, "id") } : null
  return { pages: rows.map(page), next }
}

/** The Places URL hash index keeps a batch of changed pages from needing a full history scan. */
export async function changedPages(urls: string[]): Promise<HistoryPage[]> {
  const params = Object.fromEntries(urls.map((url, i) => [`url${i}`, url]))
  const values = urls.map((_, i) => `(:url${i})`).join(", ")
  const db = await places().promiseDBConnection()
  const rows = await db.executeCached(`WITH changed(address) AS (VALUES ${values})
    SELECT ${FIELDS} FROM changed JOIN moz_places ON url_hash = hash(address) AND url = address
    WHERE ${VISIBLE}`, params)
  return rows.map(page)
}

export async function recentVisits(limit: number): Promise<Visit[]> {
  const db = await places().promiseDBConnection()
  const rows = await db.executeCached(`SELECT url, title, last_visit_date FROM moz_places
    WHERE ${VISIBLE} ORDER BY last_visit_date DESC, id DESC LIMIT :limit`, { limit })
  return rows.map(visit)
}
