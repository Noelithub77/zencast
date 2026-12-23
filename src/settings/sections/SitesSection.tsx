import { ArrowDown01Icon, ArrowRight01Icon, Cancel01Icon, InformationCircleIcon, PlusSignIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useState, type KeyboardEvent, type ReactNode } from "react"

import { setSiteOn } from "@/browser/site-extensions"
import { Keys } from "@/components/keys"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { updateConfig, type CustomSite } from "@/shared/config"
import { siteEntries, type SiteEntry } from "@/sites/catalog"
import { useConfig } from "../hooks"
import { GroupHeading, SectionHeader } from "../parts"

/** "https://www.github.com/x" → "github.com"; "*" stays as every site. */
const toHost = (text: string) =>
  text
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/^www\./, "")

function HostChip({ host, onRemove }: { host: string; onRemove?: () => void }) {
  return (
    <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-lilac/12 px-2 text-xs text-lilac">
      {host === "*" ? "Every site" : host}
      {onRemove && (
        <button type="button" aria-label={`Remove ${host}`} onClick={onRemove} className="-mr-1 rounded-full opacity-60 hover:opacity-100">
          <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} className="size-3" />
        </button>
      )}
    </span>
  )
}

/** Hosts as chips inside one field: Enter, comma or space adds the typed host, Backspace removes the last. */
function HostsField({ hosts, onChange }: { hosts: string[]; onChange: (hosts: string[]) => void }) {
  const [text, setText] = useState("")
  const commit = () => {
    const host = toHost(text)
    if (host && !hosts.includes(host)) onChange([...hosts, host])
    setText("")
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" || event.key === "," || event.key === " ") {
      event.preventDefault()
      commit()
    } else if (event.key === "Backspace" && !text && hosts.length) {
      onChange(hosts.slice(0, -1))
    }
  }
  return (
    <div className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-2xl bg-input/50 px-3 py-1.5 focus-within:ring-3 focus-within:ring-ring/30">
      {hosts.map((host) => (
        <HostChip key={host} host={host} onRemove={() => onChange(hosts.filter((other) => other !== host))} />
      ))}
      <input
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={commit}
        placeholder={hosts.length ? "" : "chatgpt.com"}
        aria-label="Sites"
        className="h-6 min-w-24 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
      />
    </div>
  )
}

function Label({ children, hint }: { children: ReactNode; hint?: string }) {
  return (
    <div className="flex items-center gap-1.5 text-xs text-faint">
      {children}
      {hint && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button type="button" aria-label={hint} className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.8} className="size-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent>{hint}</TooltipContent>
        </Tooltip>
      )}
    </div>
  )
}

const saveCustom = (next: CustomSite) =>
  updateConfig((config) => ({ ...config, sites: { ...config.sites, custom: config.sites.custom.map((site) => (site.id === next.id ? next : site)) } }))

const removeCustom = (id: string) =>
  updateConfig((config) => ({ ...config, sites: { ...config.sites, custom: config.sites.custom.filter((site) => site.id !== id) } }))

type Draft = Pick<CustomSite, "title" | "matches" | "css" | "js">

const draftOf = ({ title, matches, css, js }: CustomSite): Draft => ({ title, matches, css, js })

/** Remounted (by key) when the saved code changes, so the draft starts from it again. */
function CustomEditor({ site }: { site: CustomSite }) {
  const [draft, setDraft] = useState(() => draftOf(site))
  const dirty = JSON.stringify(draft) !== JSON.stringify(draftOf(site))
  const set = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }))

  return (
    <div className="flex flex-col gap-4 px-3 pt-2 pb-5 pl-9">
      <div className="flex flex-col gap-1.5">
        <Label>Name</Label>
        <Input value={draft.title} onChange={(event) => set({ title: event.target.value })} aria-label="Name" />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label hint="A site covers its subdomains; * runs everywhere">Sites</Label>
        <HostsField hosts={draft.matches} onChange={(matches) => set({ matches })} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label>CSS</Label>
        <Textarea
          value={draft.css}
          onChange={(event) => set({ css: event.target.value })}
          spellCheck={false}
          aria-label="CSS"
          placeholder="main { max-width: 60rem }"
          className="min-h-24 font-mono text-xs"
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label hint="Runs in the page with full browser access. window, document and site are ready to use.">JS</Label>
        <Textarea
          value={draft.js}
          onChange={(event) => set({ js: event.target.value })}
          spellCheck={false}
          aria-label="JS"
          placeholder={'site.keys({ "alt+j": () => document.querySelector("textarea")?.focus() })'}
          className="min-h-28 font-mono text-xs"
        />
      </div>
      <div className="flex items-center gap-2">
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="ghost" size="sm" className="text-destructive">
              Delete
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete {site.title}?</AlertDialogTitle>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={() => removeCustom(site.id)}>
                Delete
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        {dirty && (
          <Button variant="ghost" size="sm" className="ml-auto" onClick={() => setDraft(draftOf(site))}>
            Discard
          </Button>
        )}
        <Button size="sm" disabled={!dirty} className={dirty ? "" : "ml-auto"} onClick={() => saveCustom({ ...site, ...draft, title: draft.title.trim() || "Untitled" })}>
          Save
        </Button>
      </div>
    </div>
  )
}

function BuiltinDetails({ entry }: { entry: Extract<SiteEntry, { kind: "builtin" }> }) {
  const { description, keys = [] } = entry.extension
  return (
    <div className="flex flex-col gap-1 px-3 pt-1 pb-4 pl-9">
      {description && <p className="pb-1 text-sm text-muted-foreground">{description}</p>}
      {keys.map((key) => (
        <div key={key.keys} className="flex h-8 items-center text-sm">
          {key.title}
          <Keys sequence={key.keys} className="ml-auto" />
        </div>
      ))}
    </div>
  )
}

function SiteRow({ entry, open, onOpenChange }: { entry: SiteEntry; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} className="rounded-lg data-[state=open]:bg-muted/30">
      <div className="flex h-12 items-center gap-3 rounded-lg px-3 hover:bg-muted/40">
        <CollapsibleTrigger className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowRight01Icon} strokeWidth={2} className="size-3.5 shrink-0 text-faint" />
          <span className="truncate">{entry.title}</span>
          <span className="flex min-w-0 gap-1 overflow-hidden">
            {entry.matches.map((host) => (
              <HostChip key={host} host={host} />
            ))}
          </span>
        </CollapsibleTrigger>
        <Switch checked={entry.on} aria-label={entry.title} onCheckedChange={(on) => setSiteOn(entry.id, on)} />
      </div>
      <CollapsibleContent>{entry.kind === "builtin" ? <BuiltinDetails entry={entry} /> : <CustomEditor key={JSON.stringify(draftOf(entry.custom))} site={entry.custom} />}</CollapsibleContent>
    </Collapsible>
  )
}

export function SitesSection({ focusId }: { focusId: string }) {
  const config = useConfig()
  const [openId, setOpenId] = useState(focusId)
  // A deep link from the palette (#sites/<id>) opens that extension, also when the tab is already here.
  const [linked, setLinked] = useState(focusId)
  if (linked !== focusId) {
    setLinked(focusId)
    setOpenId(focusId)
  }
  const entries = siteEntries(config.sites)
  const builtins = entries.filter((entry) => entry.kind === "builtin")
  const custom = entries.filter((entry) => entry.kind === "custom")

  const add = () => {
    const id = `custom-${Date.now().toString(36)}`
    updateConfig((current) => ({
      ...current,
      sites: { ...current.sites, custom: [...current.sites.custom, { id, title: "New extension", matches: [], css: "", js: "", on: true }] },
    }))
    setOpenId(id)
  }

  const row = (entry: SiteEntry) => (
    <SiteRow key={entry.id} entry={entry} open={openId === entry.id} onOpenChange={(open) => setOpenId(open ? entry.id : "")} />
  )

  return (
    <section>
      <SectionHeader title="Site extensions">
        <Button variant="outline" size="sm" onClick={add}>
          <HugeiconsIcon icon={PlusSignIcon} strokeWidth={2} />
          New
        </Button>
      </SectionHeader>
      <GroupHeading>Built in</GroupHeading>
      {builtins.map(row)}
      <GroupHeading>Yours</GroupHeading>
      {custom.length ? custom.map(row) : <p className="px-3 py-3 text-sm text-faint">None yet</p>}
    </section>
  )
}
