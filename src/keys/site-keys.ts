// Keys a site keeps. A page can use a key without cancelling it, which the browser cannot see, so the
// owner picks per site which Zencast keys go straight to the page.
import { bareHost } from "@/browser/hosts"
import { isReservedKey, pageSeesKeyFirst } from "@/browser/zen-shortcuts"
import { allCommands } from "@/commands/jumps"
import { updateConfig, type Config } from "@/shared/config"
import { bindingIndex } from "./bindings"

export function siteKeepsKey(win: Window, config: Config, event: KeyboardEvent, combo: string): boolean {
  const host = bareHost(win.gBrowser.selectedBrowser.currentURI.spec)
  return !!host && !!config.siteKeys[host]?.includes(combo) && pageSeesKeyFirst(win, event, combo)
}

export function setSiteKey(host: string, combo: string, keeps: boolean) {
  updateConfig((config) => {
    const rest = (config.siteKeys[host] ?? []).filter((key) => key !== combo)
    const next = keeps ? [...rest, combo] : rest
    const others = Object.fromEntries(Object.entries(config.siteKeys).filter(([site]) => site !== host))
    return { ...config, siteKeys: next.length ? { ...others, [host]: next } : others }
  })
}

export function clearSiteKeys(host: string) {
  updateConfig((config) => {
    return { ...config, siteKeys: Object.fromEntries(Object.entries(config.siteKeys).filter(([site]) => site !== host)) }
  })
}

export interface SiteKeyChoice {
  combo: string
  /** The command it runs, or "Chords" for the first key of chords such as Ctrl+Space. */
  title: string
}

/** Every first key of a Zencast binding a page could have, which a site can keep. */
export function siteKeyChoices(win: Window, config: Config): SiteKeyChoice[] {
  const index = bindingIndex(config)
  const visible = new Set(allCommands(config).filter((command) => !command.hidden).map((command) => command.id))
  const out = new Map<string, string>()
  for (const [sequence, commands] of index.exact) {
    if (sequence.includes(" ")) continue
    const command = commands.find((candidate) => visible.has(candidate.id)) ?? commands[0]
    out.set(sequence, command.title)
  }
  for (const prefix of index.prefixes.keys()) if (!prefix.includes(" ") && !out.has(prefix)) out.set(prefix, "Chords")
  return [...out]
    .filter(([combo]) => !isReservedKey(win, combo))
    .map(([combo, title]) => ({ combo, title }))
    .toSorted((a, b) => a.title.localeCompare(b.title))
}
