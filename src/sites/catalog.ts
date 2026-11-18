import type { CustomSite, SiteState } from "@/shared/config"
import type { SiteExtension } from "./types"

// Each file in src/sites/<site>/ that exports `extension` is a built-in; helpers beside it export none.
const FILES = import.meta.glob<SiteExtension | undefined>(["./*/*.ts", "!./runtime/*"], { eager: true, import: "extension" })

export const SITE_EXTENSIONS: SiteExtension[] = Object.values(FILES).filter((extension) => extension !== undefined)

/** A built-in or custom extension with whether it is on, in the shape every surface lists. */
export type SiteEntry =
  | { kind: "builtin"; id: string; title: string; matches: string[]; on: boolean; extension: SiteExtension }
  | { kind: "custom"; id: string; title: string; matches: string[]; on: boolean; custom: CustomSite }

export const bareHost = (host: string) => host.toLowerCase().replace(/^www\./, "")

/** "chatgpt.com" matches chatgpt.com and its subdomains; "*" matches every site. */
export function hostMatches(host: string, patterns: string[]): boolean {
  const bare = bareHost(host)
  return patterns.some((raw) => {
    const pattern = bareHost(raw.trim()).replace(/^\*\./, "")
    return pattern === "*" || (!!pattern && (bare === pattern || bare.endsWith(`.${pattern}`)))
  })
}

export function siteEntries(state: SiteState): SiteEntry[] {
  return [
    ...SITE_EXTENSIONS.map((extension): SiteEntry => ({
      kind: "builtin",
      id: extension.id,
      title: extension.title,
      matches: extension.matches,
      on: !state.off.includes(extension.id),
      extension,
    })),
    ...state.custom.map((custom): SiteEntry => ({ kind: "custom", id: custom.id, title: custom.title, matches: custom.matches, on: custom.on, custom })),
  ]
}

export const entriesFor = (host: string, state: SiteState) => siteEntries(state).filter((entry) => hostMatches(host, entry.matches))

/** Turns one extension on or off in a config's site state. */
export function withSiteOn(state: SiteState, id: string, on: boolean): SiteState {
  if (SITE_EXTENSIONS.some((extension) => extension.id === id)) {
    const off = state.off.filter((other) => other !== id)
    return { ...state, off: on ? off : [...off, id] }
  }
  return { ...state, custom: state.custom.map((custom) => (custom.id === id ? { ...custom, on } : custom)) }
}
