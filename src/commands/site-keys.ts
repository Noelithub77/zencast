// "Choose keys this site keeps": a list of Zencast's keys for the current site, toggled with Enter.
import { KeyboardIcon } from "@hugeicons/core-free-icons"

import { bareHost } from "@/browser/hosts"
import { tabUrl } from "@/browser/tabs"
import { setSiteKey, siteKeyChoices } from "@/keys/site-keys"
import { readConfig } from "@/shared/config"
import type { Command, CommandContext, ListView } from "./types"

function siteKeysView(ctx: CommandContext, host: string): ListView {
  const kept = readConfig().siteKeys[host] ?? []
  const items = siteKeyChoices(ctx.win, readConfig()).map(({ combo, title }) => {
    const keeps = kept.includes(combo)
    return {
      id: `site-key:${combo}`,
      title,
      section: host,
      keys: combo,
      accessory: keeps ? "Site" : "Zencast",
      accessoryColor: keeps ? "var(--mint)" : "var(--faint)",
      keywords: combo,
      actions: [
        {
          id: "toggle",
          title: keeps ? "Give back to Zencast" : "Let the site keep it",
          keepOpen: true,
          run: () => {
            setSiteKey(host, combo, !keeps)
            ctx.ui.update(siteKeysView(ctx, host))
          },
        },
      ],
    }
  })
  return { id: "site-keys", title: "Site keys", placeholder: "Key", items }
}

export const siteKeyCommands: Command[] = [
  {
    id: "keys.site",
    title: "Choose keys this site keeps",
    section: "Palette",
    icon: KeyboardIcon,
    keywords: "site shortcuts pause override page website conflict hotkeys keybindings",
    when: ({ tab }) => /^https?:/.test(tabUrl(tab)),
    run: (ctx) => {
      const host = bareHost(tabUrl(ctx.tab))
      return host ? siteKeysView(ctx, host) : undefined
    },
  },
]
