import { Add01Icon, Cancel01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Keys } from "@/components/keys"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { setSiteKey, siteKeyChoices, type SiteKeyChoice } from "@/keys/site-keys"
import { useBrowserWindow, useConfig } from "../hooks"
import { SectionHeader } from "../parts"

function SiteRow({ host, kept, choices }: { host: string; kept: string[]; choices: SiteKeyChoice[] }) {
  const titles = new Map(choices.map((choice) => [choice.combo, choice.title]))
  const rest = choices.filter((choice) => !kept.includes(choice.combo))
  return (
    <div className="flex items-start gap-3 rounded-lg px-2 py-3 hover:bg-muted/40">
      <img src={`page-icon:https://${host}/`} alt="" className="mt-1 size-4 rounded-sm" />
      <span className="mt-0.5 w-44 shrink-0 truncate text-sm">{host}</span>
      <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
        {kept.map((combo) => (
          <span key={combo} className="flex h-7 items-center gap-1.5 rounded-full bg-mint/15 pr-1 pl-2 text-xs">
            <Keys sequence={combo} />
            {titles.get(combo) && <span className="text-muted-foreground">{titles.get(combo)}</span>}
            <Button variant="ghost" size="icon-xs" aria-label={`Give ${combo} back to Zencast`} onClick={() => setSiteKey(host, combo, false)}>
              <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} />
            </Button>
          </span>
        ))}
        {rest.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-xs" aria-label="Add a key" className="mt-0.5">
                <HugeiconsIcon icon={Add01Icon} strokeWidth={2} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-80 overflow-y-auto">
              {rest.map((choice) => (
                <DropdownMenuItem key={choice.combo} onSelect={() => setSiteKey(host, choice.combo, true)}>
                  <span className="flex-1">{choice.title}</span>
                  <Keys sequence={choice.combo} />
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </div>
  )
}

export function SiteKeysSection() {
  const win = useBrowserWindow()
  const config = useConfig()
  const choices = siteKeyChoices(win, config)
  const sites = Object.entries(config.siteKeys).toSorted(([a], [b]) => a.localeCompare(b))
  return (
    <>
      <SectionHeader title="Site keys" />
      {sites.length ? (
        sites.map(([host, kept]) => <SiteRow key={host} host={host} kept={kept} choices={choices} />)
      ) : (
        <p className="py-10 text-center text-sm text-faint">No site keeps a key yet</p>
      )}
    </>
  )
}
