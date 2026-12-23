// The "!" scope: recently closed tabs, then every visited page, grouped by how long ago it was
// ("Today", "Yesterday", "3 days ago", "Last week", …) and newest first, typed text or not. The root
// search also lists a few of the best matching pages, above the web results.
import { useEffect, useMemo, useState } from "react"
import { differenceInCalendarDays, differenceInCalendarMonths, differenceInCalendarYears, format } from "date-fns"

import { bareHost } from "@/browser/hosts"
import { closedTabs, reopenClosedTab, searchHistory, type ClosedTab, type HistoryQuery, type Visit } from "@/browser/history"
import { collapseVisits, pageKey } from "@/browser/page-url"
import { listTabs, tabUrl } from "@/browser/tabs"
import type { CommandContext, PaletteItem } from "@/commands/types"
import { fuzzyFilter } from "./search"
import { openActions } from "./sources"

const DEBOUNCE_MS = 40
const CLOSED = "Recently closed"
export const WEB_AND_HISTORY = "Web and history"
const ROOT_LIMIT = 5
const SCOPE_QUERY: HistoryQuery = { order: "recent", limit: 300 }
// Fetch extra candidates so collapsing repeated pages and open tabs still fills the root list.
const ROOT_QUERY: HistoryQuery = { order: "frecent", limit: 30 }

/** "Today", "Yesterday", "3 days ago", "Last week", "2 weeks ago", "Last month", "5 months ago", "Last year". */
export function relativeDay(ms: number, now = Date.now()): string {
  const days = differenceInCalendarDays(now, ms)
  if (days <= 0) return "Today"
  if (days === 1) return "Yesterday"
  if (days < 7) return `${days} days ago`
  if (days < 30) return days < 14 ? "Last week" : `${Math.floor(days / 7)} weeks ago`
  const months = Math.max(1, differenceInCalendarMonths(now, ms))
  if (months < 12) return months === 1 ? "Last month" : `${months} months ago`
  const years = Math.max(1, differenceInCalendarYears(now, ms))
  return years === 1 ? "Last year" : `${years} years ago`
}

/** "5 min ago" within the hour, then the time of day, then the date once a week has passed. */
function when(ms: number, now: number): string {
  const minutes = Math.floor((now - ms) / 60_000)
  if (minutes < 1) return "Just now"
  if (minutes < 60) return `${minutes} min ago`
  const days = differenceInCalendarDays(now, ms)
  if (days < 7) return format(ms, "HH:mm")
  return format(ms, new Date(ms).getFullYear() === new Date(now).getFullYear() ? "d MMM" : "d MMM yyyy")
}

function closedItem(ctx: CommandContext, tab: ClosedTab, now: number): PaletteItem {
  return {
    id: `closed:${tab.id}`,
    transient: true,
    scope: "history",
    title: tab.title,
    subtitle: bareHost(tab.url) ?? undefined,
    section: CLOSED,
    icon: { kind: "favicon", url: `page-icon:${tab.url}` },
    accessory: when(tab.closed, now),
    actions: [
      { id: "reopen", title: "Reopen tab", run: () => reopenClosedTab(ctx.win, tab.id) },
      ...openActions(ctx, () => tab.url).slice(1),
    ],
  }
}

function visitItem(ctx: CommandContext, visit: Visit, now: number): PaletteItem {
  return {
    id: `history:${visit.url}`,
    transient: true,
    scope: "history",
    title: visit.title || visit.url,
    subtitle: bareHost(visit.url) ?? undefined,
    section: relativeDay(visit.visited, now),
    icon: { kind: "favicon", url: `page-icon:${visit.url}` },
    accessory: when(visit.visited, now),
    actions: openActions(ctx, () => visit.url),
  }
}

/** Closed tabs first, then visits; a page reopened from "Recently closed" isn't listed twice. */
function historyItems(ctx: CommandContext, closed: ClosedTab[], visits: Visit[]): PaletteItem[] {
  const now = Date.now()
  const reopenable = closed.map((tab) => tab.url)
  return [
    ...closed.map((tab) => closedItem(ctx, tab, now)),
    ...collapseVisits(visits, reopenable).map(({ visit }) => visitItem(ctx, visit, now)),
  ]
}

/** Pages from history matching the text, searched again as it changes; the last ones stay up until the next arrive. */
function useVisits(context: CommandContext | null, enabled: boolean, text: string, query: HistoryQuery): Visit[] {
  const [visits, setVisits] = useState<Visit[]>([])
  useEffect(() => {
    if (!context || !enabled) return
    let live = true
    const timer = setTimeout(() => {
      searchHistory(text, query)
        .then((found) => live && setVisits(found))
        .catch((error: unknown) => console.error("[zencast] history", error))
    }, text ? DEBOUNCE_MS : 0)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [context, enabled, text, query])
  return enabled ? visits : []
}

/** Rows for the "!" scope. */
export function useHistory(context: CommandContext | null, enabled: boolean, text: string): PaletteItem[] {
  const visits = useVisits(context, enabled, text, SCOPE_QUERY)
  return useMemo(() => {
    if (!context || !enabled) return []
    const all = closedTabs(context.win)
    const matched = new Set(fuzzyFilter(all, (tab) => `${tab.title} ${tab.url}`, text))
    return historyItems(context, all.filter((tab) => matched.has(tab)), visits)
  }, [context, enabled, text, visits])
}

function matchItems(ctx: CommandContext, visits: Visit[]): { items: PaletteItem[]; urls: Set<string> } {
  const open = listTabs(ctx.win).map(tabUrl)
  const groups = collapseVisits(visits, open).slice(0, ROOT_LIMIT)
  const now = Date.now()
  const items = groups.map(({ visit }) => ({
    ...visitItem(ctx, visit, now),
    scope: undefined,
    section: WEB_AND_HISTORY,
    accessory: relativeDay(visit.visited, now),
    accessoryColor: "var(--faint)",
  }))
  const urls = new Set([...open.map(pageKey), ...groups.flatMap((group) => group.urls)])
  return { items, urls }
}

/**
 * The best matching pages from history for the root search, each marked with when it was last
 * visited. Pages open in a tab are left to the tab rows. `urls` lists every page found, so the
 * web results can skip them too.
 */
export function useHistoryMatches(context: CommandContext | null, enabled: boolean, text: string): { items: PaletteItem[]; urls: Set<string> } {
  const visits = useVisits(context, enabled, text, ROOT_QUERY)
  return useMemo(() => (context && visits.length ? matchItems(context, visits) : { items: [], urls: new Set<string>() }), [context, visits])
}
