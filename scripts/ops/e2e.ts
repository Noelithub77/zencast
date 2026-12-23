// End-to-end checks and interaction benchmarks, run against an isolated headless Zen.
import { mkdir, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { join } from "node:path"

import type { Zen } from "./zen.ts"

export interface ScenarioResult {
  name: string
  ok: boolean
  detail: string
  ms: number
}

interface Scenario {
  name: string
  /** Async function body run in the browser window; returns { ok, detail }. */
  body: string
}

// A fresh profile on newer Zen has no containers; the scenarios expect the classic four.
const READY = String.raw`await until(() => window.Zencast && document.getElementById("zencast-host"), 20000)
      const identities = ChromeUtils.importESModule("moz-src:///toolkit/components/contextualidentity/ContextualIdentityService.sys.mjs").ContextualIdentityService
      if (!identities.getPublicIdentities().length) {
        for (const [name, icon, color] of [["Personal", "fingerprint", "blue"], ["Work", "briefcase", "orange"], ["Banking", "dollar", "green"], ["Shopping", "cart", "pink"]]) identities.create(name, icon, color)
      }`

// Places for the bookmark scenarios; poll() gives up quietly where until() throws.
const PLACES = String.raw`const { PlacesUtils } = ChromeUtils.importESModule("resource://gre/modules/PlacesUtils.sys.mjs")
      const poll = async (fn, ms = 3000) => {
        const end = Date.now() + ms
        for (;;) {
          const value = await fn()
          if (value || Date.now() > end) return value
          await sleep(50)
        }
      }
      const inputPlaceholder = () => shadow().querySelector("[cmdk-input]")?.placeholder ?? ""`

// A dev server the runner starts on a free port, written into scenario bodies in place of this token.
const LOCAL_PORT = "__LOCAL_PORT__"
// The fixture chat's id, in the path the prompt navigator reads it from.
const CHAT_ID = "00000000-0000-4000-8000-000000000001"
// A second chat whose API answers 429, as ChatGPT does when rate-limited.
const OTHER_CHAT_ID = "00000000-0000-4000-8000-000000000002"
// A chat with the kinds of messages ChatGPT stores around its prompts and answers, for copying.
const COPY_CHAT_ID = "00000000-0000-4000-8000-000000000003"
const NUMBAT_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64")

const SCENARIOS: Scenario[] = [
  {
    name: "first Ctrl+T in a new window accepts typing without a click",
    body: String.raw`${READY}
      const fresh = OpenBrowserWindow()
      try {
        // Catch startup before the idle-mounted React tree is ready.
        await until(() => fresh.Zencast, 20000)
        const tip = Cc["@mozilla.org/text-input-processor;1"].createInstance(Ci.nsITextInputProcessor)
        tip.beginInputTransactionForTests(fresh)
        const key = (name, code) => {
          tip.keydown(new fresh.KeyboardEvent("", { key: name, code }))
          tip.keyup(new fresh.KeyboardEvent("", { key: name, code }))
        }
        tip.keydown(new fresh.KeyboardEvent("", { key: "Control", code: "ControlLeft" }))
        key("t", "KeyT")
        tip.keyup(new fresh.KeyboardEvent("", { key: "Control", code: "ControlLeft" }))
        const root = () => fresh.document.getElementById("zencast-host")?.shadowRoot
        await until(() => root()?.querySelector("[cmdk-input]"))
        // Allow the window's startup focus and the first stylesheet load to finish.
        await sleep(300)
        key("x", "KeyX")
        key("q", "KeyQ")
        await sleep(100)
        const input = root().querySelector("[cmdk-input]")
        const typed = input.value.slice(0, input.selectionStart)
        return { ok: root().activeElement === input && typed === "xq", detail: "first-open input received " + JSON.stringify(typed) }
      } finally {
        fresh.close()
      }`,
  },
  {
    name: "mod loads and mounts",
    body: String.raw`${READY}
      return { ok: true, detail: "window.Zencast and #zencast-host present" }`,
  },
  {
    name: "ctrl+k opens, esc closes",
    body: String.raw`${READY}
      press("ctrl+k", document.documentElement)
      await until(paletteOpen)
      await until(() => resultTitles().length > 0)
      const focused = deepActive()?.hasAttribute("cmdk-input")
      await dismiss()
      return { ok: focused, detail: focused ? "input focused on open" : "input not focused" }`,
  },
  {
    name: "ctrl+t opens the palette by default, and turning it off gives Zen's new tab back",
    body: String.raw`${READY}
      const CONFIG = "zencast.config"
      const setPaletteKeys = (keys) => Services.prefs.setStringPref(CONFIG, JSON.stringify({ version: 1, bindings: { "zencast.palette": keys } }))
      // Zen's new tab either adds a tab or, with zen.urlbar.replace-newtab, opens the URL bar.
      const nativeNewTab = async () => {
        const tabs = gBrowser.tabs.length
        gBrowser.selectedBrowser.focus()
        pressTrusted("ctrl+t")
        await sleep(300)
        const native = !paletteOpen() && (gBrowser.tabs.length > tabs || gURLBar.focused)
        gURLBar.view.close()
        gURLBar.handleRevert()
        gBrowser.selectedBrowser.focus()
        await sleep(100)
        return native
      }
      try {
        Services.prefs.clearUserPref(CONFIG)
        await sleep(100)
        const tabs = gBrowser.tabs.length
        gBrowser.selectedBrowser.focus()
        pressTrusted("ctrl+t")
        const opened = await until(paletteOpen, 2000).catch(() => false)
        await dismiss()
        const palette = opened && gBrowser.tabs.length === tabs
        setPaletteKeys(["ctrl+k"])
        await sleep(100)
        const afterOff = await nativeNewTab()
        return {
          ok: palette && afterOff,
          detail: "default: " + (palette ? "palette" : "not palette") + "; turned off: " + (afterOff ? "zen" : "blocked"),
        }
      } finally {
        Services.prefs.clearUserPref(CONFIG)
      }`,
  },
  {
    name: "the sidebar new-tab button follows Ctrl+T",
    body: String.raw`${READY}
      const CONFIG = "zencast.config"
      const button = document.getElementById("vertical-tabs-newtab-button")
      try {
        Services.prefs.setStringPref(CONFIG, JSON.stringify({ version: 1, bindings: { "zencast.palette": ["ctrl+k", "ctrl+t"] } }))
        await sleep(100)
        button.click()
        const opened = await until(paletteOpen, 2000).catch(() => false)
        await dismiss()
        Services.prefs.setStringPref(CONFIG, JSON.stringify({ version: 1, bindings: { "zencast.palette": ["ctrl+k"] } }))
        await sleep(100)
        gBrowser.selectedBrowser.focus()
        await sleep(100)
        const before = gBrowser.tabs.length
        button.click()
        await sleep(300)
        const native = !paletteOpen() && (gBrowser.tabs.length > before || gURLBar.focused)
        gURLBar.view.close()
        gURLBar.handleRevert()
        return { ok: opened && native, detail: "on: " + (opened ? "palette" : "no palette") + "; off: " + (native ? "zen" : "blocked") }
      } finally {
        Services.prefs.clearUserPref(CONFIG)
      }`,
  },
  {
    name: "typing always lands in the palette input, from a focused page and after focus leaves to nothing or the page",
    body: String.raw`${READY}
      const page = newTab("data:text/html,<title>Typer</title><input autofocus oninput='document.title=\"got:\"+this.value'>")
      await until(() => page.label === "Typer")
      gBrowser.selectedTab = page
      gBrowser.selectedBrowser.focus()
      await sleep(200)
      // Real key events, routed by focus like a keyboard's, unlike dispatched ones.
      const tip = Cc["@mozilla.org/text-input-processor;1"].createInstance(Ci.nsITextInputProcessor)
      tip.beginInputTransactionForTests(window)
      const type = async (text) => {
        for (const key of text) {
          const code = "Key" + key.toUpperCase()
          tip.keydown(new KeyboardEvent("", { key, code }))
          tip.keyup(new KeyboardEvent("", { key, code }))
          await sleep(20)
        }
      }
      const input = () => shadow().querySelector("[cmdk-input]")
      const typed = () => input()?.value.slice(0, input().selectionStart) ?? ""
      try {
        tip.keydown(new KeyboardEvent("", { key: "Control", code: "ControlLeft" }))
        tip.keydown(new KeyboardEvent("", { key: "k", code: "KeyK" }))
        tip.keyup(new KeyboardEvent("", { key: "k", code: "KeyK" }))
        tip.keyup(new KeyboardEvent("", { key: "Control", code: "ControlLeft" }))
        await sleep(20)
        await type("xq")
        const fromPage = await until(() => typed() === "xq", 2000).catch(() => false)
        // A click on the list's padding leaves focus nowhere; the next key still types.
        input().blur()
        await sleep(50)
        await type("w")
        const fromNothing = await until(() => typed() === "xqw", 2000).catch(() => false)
        gBrowser.selectedBrowser.focus()
        await sleep(50)
        await type("v")
        const fromBrowser = await until(() => typed() === "xqwv", 2000).catch(() => false)
        const pageClean = page.label === "Typer"
        return {
          ok: !!fromPage && !!fromNothing && !!fromBrowser && pageClean,
          detail: "typed " + typed() + (pageClean ? "; page got nothing" : "; page got " + page.label),
        }
      } finally {
        await dismiss().catch(() => {})
        gBrowser.removeTab(page)
      }`,
  },
  {
    name: "the Zen internals Zencast wraps are still there, and native shortcuts are read",
    body: String.raw`${READY}
      const wanted = {
        gZenWorkspaces: ["getWorkspaces", "activeWorkspace", "moveTabToWorkspace", "changeWorkspaceWithID", "switchTabIfNeeded", "allStoredTabs"],
        gZenFolders: ["createFolder", "expandAllFolders", "collapseAllFolders", "changeFolderToSpace"],
        gZenUIManager: ["showToast"],
        gZenPinnedTabManager: ["resetPinnedTab", "replacePinnedUrlWithCurrent", "removeEssentials", "editPinnedUrl", "addToEssentials"],
      }
      const missing = Object.entries(wanted).flatMap(([name, members]) => members.filter((m) => !(window[name] && m in window[name])).map((m) => name + "." + m))
      const keys = [...document.querySelectorAll("key[command]")].filter((key) => key.getAttribute("key") && key.id)
      const error = (Services.console.getMessageArray() ?? []).map((m) => m.message).find((m) => m.includes("[zencast]"))
      return {
        ok: missing.length === 0 && keys.length > 20 && !error,
        detail: missing.length ? "missing " + missing.join(", ") : keys.length + " shortcut keys" + (error ? "; " + error.slice(0, 120) : ""),
      }`,
  },
  {
    name: "fuzzy search tolerates a typo",
    body: String.raw`${READY}
      press("ctrl+k", document.documentElement)
      await until(paletteOpen)
      typeQuery("contaner")
      await sleep(50)
      const titles = resultTitles()
      await dismiss()
      const hit = titles.some((t) => /container/i.test(t))
      return { ok: hit, detail: titles.slice(0, 3).join(" · ") }`,
  },
  {
    name: "search covers unloaded pinned tabs and folder names, loaded tabs first",
    body: String.raw`${READY}
      const page = (title) => "data:text/html,<title>" + encodeURIComponent(title) + "</title>x"
      const unloaded = newTab(page("Zebra docs"))
      await until(() => unloaded.label === "Zebra docs")
      const loaded = newTab(page("Zebra docs"))
      await until(() => loaded.label === "Zebra docs")
      const folder = gZenFolders.createFolder([unloaded], { label: "Quokka notes" })
      gBrowser.pinTab(unloaded)
      const current = newTab()
      await sleep(100)
      gBrowser.discardBrowser(unloaded, true)
      await until(() => unloaded.hasAttribute("pending"))
      press("ctrl+k", document.documentElement)
      await until(paletteOpen)
      typeQuery("zebra")
      await sleep(80)
      const zebra = resultTitles().filter((t) => t.startsWith("Zebra docs"))
      typeQuery("quokka")
      await sleep(80)
      const quokka = resultTitles()
      await dismiss()
      const both = zebra.length === 2 && zebra[0].includes("data:") && zebra[1].includes("Quokka notes")
      const byFolder = quokka.some((t) => t.startsWith("Quokka notes")) && quokka.some((t) => t.startsWith("Zebra docs"))
      for (const tab of [loaded, current]) gBrowser.removeTab(tab)
      await folder.delete()
      return { ok: both && byFolder, detail: "zebra: " + zebra.join(" | ") + "; quokka: " + quokka.slice(0, 2).join(" | ") }`,
  },
  {
    name: "search lists every matching tab past the result limit, loaded first, the current one too, and renamed tabs by their page",
    body: String.raw`${READY}
      const principal = Services.scriptSecurityManager.getSystemPrincipal()
      const lazy = []
      for (let i = 0; i < 70; i++) lazy.push(gBrowser.addTab("https://wombatlist.example/" + i, { triggeringPrincipal: principal, inBackground: true, createLazyBrowser: true }))
      const live = newTab("data:text/html,<title>Wombatlist live</title>x")
      await until(() => live.label === "Wombatlist live")
      // A sleeping tab renamed by the user: only its saved page title holds "numbat".
      const renamed = gBrowser.addTab("about:blank", { triggeringPrincipal: principal, inBackground: true })
      SessionStore.setTabState(renamed, JSON.stringify({ entries: [{ url: "https://example.net/ledger", title: "Numbat ledger", triggeringPrincipal_base64: "" }], index: 1 }))
      await until(() => renamed.hasAttribute("pending") && renamed.label === "Numbat ledger")
      renamed.zenStaticLabel = "public-db"
      gBrowser._setTabLabel(renamed, "public-db")
      const current = newTab("data:text/html,<title>Wallaby here</title>x")
      await until(() => current.label === "Wallaby here")
      await sleep(300)
      press("ctrl+k", document.documentElement)
      await until(paletteOpen)
      typeQuery("wombatlist")
      await sleep(400)
      const wombats = resultTitles().filter((t) => /^Wombatlist live|wombatlist\.example\/\d/.test(t))
      typeQuery("numbat")
      await sleep(150)
      const numbat = resultTitles()
      typeQuery("wallaby")
      await sleep(150)
      const wallaby = resultTitles()
      typeQuery("")
      await sleep(50)
      typeQuery("@wombatlist")
      await sleep(400)
      const scoped = resultTitles().filter((t) => /^Wombatlist live|wombatlist\.example\/\d/.test(t)).length
      await dismiss()
      for (const tab of [...lazy, live, renamed, current]) gBrowser.removeTab(tab)
      const all = wombats.length === 71 && wombats[0].startsWith("Wombatlist live") && scoped === 71
      const byPage = numbat.some((t) => t.startsWith("public-db"))
      // The tab already shown is found too.
      const here = wallaby.some((t) => t.startsWith("Wallaby here"))
      return { ok: all && byPage && here, detail: wombats.length + " wombat tabs, first " + wombats[0] + "; " + scoped + " in the tabs scope; numbat: " + numbat.slice(0, 2).join(" | ") + "; current tab: " + wallaby.slice(0, 3).join(" | ") }`,
  },
  {
    // gBrowser.tabs holds only the current space's pinned tabs and one level of folders.
    name: "search finds a pinned tab in a nested folder of another space, ahead of the web rows",
    body: String.raw`${READY}
      if (gZenWorkspaces.getWorkspaces().length < 2) await gZenWorkspaces.createAndSaveWorkspace("Second", undefined, true)
      const [first, second] = gZenWorkspaces.getWorkspaces()
      await gZenWorkspaces.changeWorkspaceWithID(second.uuid)
      const tab = newTab("data:text/html,<title>Koala-db console</title>x")
      await until(() => tab.label === "Koala-db console")
      gBrowser.pinTab(tab)
      const outer = gZenFolders.createFolder([], { label: "Koala outer" })
      gZenFolders.createFolder([tab], { label: "Koala inner", insertAfter: outer.groupContainer.lastElementChild })
      await gZenWorkspaces.changeWorkspaceWithID(first.uuid)
      await sleep(300)
      const nested = tab.group?.group === outer && !gBrowser.tabs.includes(tab)
      press("ctrl+k", document.documentElement)
      await until(paletteOpen)
      typeQuery("koala db")
      await sleep(300)
      const titles = resultTitles()
      await dismiss()
      await outer.delete()
      const first3 = titles.slice(0, 3)
      const found = titles[0]?.startsWith("Koala-db console")
      return { ok: nested && found, detail: (nested ? "nested, outside gBrowser.tabs" : "not nested as expected") + "; koala db: " + first3.join(" | ") }`,
  },
  {
    name: "a palette closed before anything runs keeps the typed text for the next open",
    body: String.raw`${READY}
      const target = newTab("data:text/html,<title>Draftling page</title>x")
      await until(() => target.label === "Draftling page")
      const blank = newTab()
      const input = () => shadow().querySelector("[cmdk-input]")
      press("ctrl+k", document.documentElement)
      await until(paletteOpen)
      typeQuery("draftling")
      await sleep(80)
      press("ctrl+k", deepActive())
      await until(() => !paletteOpen())
      press("ctrl+k", document.documentElement)
      await until(paletteOpen)
      await sleep(80)
      const kept = input().value
      const selected = input().selectionStart === 0 && input().selectionEnd === kept.length
      press("enter")
      await until(() => !paletteOpen())
      const switched = gBrowser.selectedTab === target
      press("ctrl+k", document.documentElement)
      await until(paletteOpen)
      await sleep(80)
      const after = input().value
      await dismiss()
      for (const tab of [target, blank]) gBrowser.removeTab(tab)
      const ok = kept === "draftling" && selected && switched && after === ""
      return { ok, detail: "kept " + JSON.stringify(kept) + (selected ? " selected" : " unselected") + ", switched " + switched + ", after run " + JSON.stringify(after) }`,
  },
  {
    name: "alt arrows recall submitted searches and restore the input buffer",
    body: String.raw`${READY}
      const target = newTab("data:text/html,<title>Recallquokka page</title>x")
      await until(() => target.label === "Recallquokka page")
      const input = () => shadow().querySelector("[cmdk-input]")
      const open = async () => {
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        await sleep(80)
      }
      try {
        await open()
        typeQuery("recallquokka")
        await until(() => resultTitles().some((title) => title.startsWith("Recallquokka page")))
        press("enter")
        await until(() => !paletteOpen())
        await open()
        typeQuery("unfinished buffer")
        press("alt+up")
        await until(() => input().value === "recallquokka")
        press("alt+down")
        await until(() => input().value === "unfinished buffer")
        typeQuery("")
        press("alt+up")
        await until(() => input().value === "recallquokka")
        press("alt+up")
        await sleep(40)
        press("alt+down")
        await until(() => input().value === "recallquokka")
        press("alt+down")
        await until(() => input().value === "")
        press("alt+down")
        await sleep(40)
        return { ok: input().value === "", detail: "recalled older searches; restored unfinished and empty buffers; down at the buffer stays empty" }
      } finally {
        await dismiss().catch(() => {})
        gBrowser.removeTab(target)
      }`,
  },
  {
    name: "fragment variants appear once in history and disappear when the page is open",
    body: String.raw`${READY}
      const { PlacesUtils } = ChromeUtils.importESModule("resource://gre/modules/PlacesUtils.sys.mjs")
      const base = "http://127.0.0.1:__LOCAL_PORT__/fragmentquokka/fps/"
      const urls = [base + "#build=large", base + "#build=small", base + "#build=medium"]
      await PlacesUtils.history.insertMany(urls.map((url) => ({ url, title: "Fragmentquokka estimator", visits: [{ date: new Date() }] })))
      const historyRows = () => [...shadow().querySelectorAll('[cmdk-item][data-value^="history:"]')].filter((row) => row.textContent.includes("Fragmentquokka"))
      let target
      try {
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery("fragmentquokka")
        await until(() => historyRows().length > 0)
        await sleep(200)
        const unique = historyRows().length === 1
        await dismiss()
        target = newTab(base + "#build=current")
        await until(() => target.linkedBrowser.currentURI.spec === base + "#build=current")
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery("fragmentquokka")
        await sleep(400)
        const duplicates = [...shadow().querySelectorAll('[cmdk-item]')].filter((row) => /^(history:|url:)/.test(row.getAttribute("data-value") || "") && row.textContent.toLowerCase().includes("fragmentquokka"))
        return { ok: unique && duplicates.length === 0, detail: "one history row: " + unique + "; history/web duplicates beside open tab: " + duplicates.length }
      } finally {
        await dismiss().catch(() => {})
        if (target) gBrowser.removeTab(target)
        await PlacesUtils.history.remove(urls)
      }`,
  },
  {
    name: "repeated history entries with the same title on a host keep only the most recent visit",
    body: String.raw`${READY}
      const { PlacesUtils } = ChromeUtils.importESModule("resource://gre/modules/PlacesUtils.sys.mjs")
      const host = "https://studyhubquokka.example"
      const now = Date.now()
      const entries = [
        { url: host + "/old", title: "Studyhubquokka", visits: [{ date: new Date(now - 3 * 86_400_000) }] },
        { url: host + "/latest", title: "Studyhubquokka", visits: [{ date: new Date(now - 60_000) }] },
        { url: host + "/mid", title: "Studyhubquokka", visits: [{ date: new Date(now - 2 * 86_400_000) }] },
        { url: host + "/console", title: "Studyhubquokka Console", visits: [{ date: new Date(now - 120_000) }] },
      ]
      await PlacesUtils.history.insertMany(entries)
      const rowsFor = (label) => [...shadow().querySelectorAll('[cmdk-item][data-value^="history:"]')].filter((row) => row.textContent.includes(label))
      try {
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery("studyhubquokka")
        await until(() => rowsFor("Studyhubquokka").length > 0)
        await sleep(200)
        const rootRows = rowsFor("Studyhubquokka")
        const rootIds = rootRows.map((row) => row.getAttribute("data-value"))
        const rootOk = rootIds.length === 2 && rootIds.includes("history:" + host + "/latest") && rootIds.includes("history:" + host + "/console")
        await dismiss()
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery("!studyhubquokka")
        await until(() => rowsFor("Studyhubquokka").length > 0)
        await sleep(200)
        const scopeIds = rowsFor("Studyhubquokka").map((row) => row.getAttribute("data-value"))
        const scopeOk = scopeIds.length === 2 && scopeIds.includes("history:" + host + "/latest") && scopeIds.includes("history:" + host + "/console")
        return { ok: rootOk && scopeOk, detail: "root: " + rootIds.join(", ") + "; scope: " + scopeIds.join(", ") }
      } finally {
        await dismiss().catch(() => {})
        await PlacesUtils.history.remove(entries.map((entry) => entry.url))
      }`,
  },
  {
    name: "palette keys win over the browser's while it is open",
    body: String.raw`${READY}
      const target = newTab("data:text/html,<title>Close%20me%20please</title>x")
      await until(() => target.label === "Close me please")
      // A blank tab would hand focus to the address bar on its own; use a page.
      const current = newTab("data:text/html,<title>Current</title>x")
      await until(() => current.label === "Current")
      gBrowser.selectedBrowser.focus()
      press("ctrl+k", document.documentElement)
      await until(paletteOpen)
      typeQuery("close me please")
      await sleep(80)
      press("ctrl+w")
      await until(() => !target.isConnected, 2000).catch(() => false)
      const closedTarget = !target.isConnected && current.isConnected && gBrowser.selectedTab === current
      press("ctrl+l")
      await sleep(80)
      const open = paletteOpen()
      const urlbar = gURLBar.focused
      await dismiss()
      gBrowser.removeTab(current)
      const ok = closedTarget && open && !urlbar
      return { ok, detail: (closedTarget ? "ctrl+w closed the result" : "ctrl+w: target " + (target.isConnected ? "open" : "closed") + ", current " + (current.isConnected ? "open" : "closed")) + "; ctrl+l " + (urlbar ? "focused the address bar" : open ? "held" : "closed the palette") }`,
  },
  {
    name: "ctrl+c copies the selection and never opens the palette",
    body: String.raw`${READY}
      const tab = newTab("data:text/html,<title>Copy</title><p>Some text to copy</p>")
      await until(() => tab.label === "Copy")
      gBrowser.selectedBrowser.focus()
      await sleep(100)
      pressTrusted("ctrl+c")
      await sleep(300)
      const idle = !paletteOpen()
      goDoCommand("cmd_selectAll")
      await sleep(100)
      pressTrusted("ctrl+c")
      await sleep(300)
      const opened = paletteOpen()
      if (opened) await dismiss()
      const clip = await navigator.clipboard.readText().catch((e) => "unreadable: " + e)
      gBrowser.removeTab(tab)
      const copied = !opened && clip.includes("Some text to copy")
      return { ok: idle && copied, detail: (idle ? "no selection: nothing" : "no selection: palette") + "; with selection: " + (opened ? "palette" : "clipboard " + JSON.stringify(clip.slice(0, 30))) }`,
  },
  {
    name: "ctrl+space c moves the tab to a container and reopens its page there",
    body: String.raw`${READY}
      const url = "http://localhost:${LOCAL_PORT}/"
      const tab = newTab(url)
      await until(() => tab.linkedBrowser?.currentURI?.spec === url)
      gBrowser.selectedTab = tab
      gBrowser.selectedBrowser.focus()
      await sleep(200)
      press("ctrl+space", document.documentElement)
      press("c", document.documentElement)
      const picker = await until(paletteOpen, 2000).catch(() => false)
      await sleep(150)
      press("enter")
      const moved = await until(() => gBrowser.tabs.find((t) => t.linkedBrowser?.currentURI.spec === url && t.userContextId !== 0), 3000).catch(() => null)
      await dismiss()
      const replaced = !tab.isConnected
      if (moved) gBrowser.removeTab(moved)
      return { ok: !!picker && !!moved && replaced, detail: "picker " + !!picker + "; moved to a container " + !!moved + "; original closed " + replaced }`,
  },
  {
    name: "ctrl+shift+1 opens the page in a new tab in container 1, shows only its own toast, skips opening when already there, and passes through when missing",
    body: String.raw`${READY}
      const containers = identities.getPublicIdentities()
      const first = containers[0]
      const firstName = identities.getUserContextLabel(first.userContextId)
      const url = "http://localhost:${LOCAL_PORT}/"
      const tab = newTab(url)
      await until(() => tab.linkedBrowser?.currentURI?.spec === url)
      gBrowser.selectedTab = tab
      gBrowser.selectedBrowser.focus()
      await sleep(200)
      // With the sidebar hidden, Zen announces every tab opened in the background.
      // On the right, that sidebar slides in over the corner toasts use.
      const compact = gZenCompactModeManager.preference
      Services.prefs.setBoolPref("zen.tabs.vertical.right-side", true)
      gZenCompactModeManager.preference = true
      await sleep(600)
      press("ctrl+shift+1", document.documentElement)
      const moved = await until(() => gBrowser.tabs.find((t) => t.linkedBrowser?.currentURI?.spec === url && t.userContextId === first.userContextId), 3000).catch(() => null)
      const kept = tab.isConnected && moved && gBrowser.selectedTab === moved
      const toast = await until(() => toastText().includes("Opened in " + firstName) && toastText(), 3000).catch(() => toastText())
      const alone = toast === "Opened in " + firstName
      const toolbox = document.getElementById("navigator-toolbox")
      const peeked = await until(() => toolbox.hasAttribute("flash-popup"), 1000).catch(() => false)
      // Zen normally places both messages at the same coordinates.
      await gZenUIManager.showToast("zencast-toast", { l10nArgs: { text: "Background tab opened!" } })
      const bounds = id => document.querySelector('.zen-toast label[data-l10n-id="' + id + '"]')?.closest(".zen-toast")?.getBoundingClientRect()
      const move = bounds("zencast-container-toast")
      const other = bounds("zencast-toast")
      const stacked = move?.width > 0 && move.top < 32 && move.bottom < other?.top
      await sleep(300)
      const shows = (rect) => !!document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)?.closest(".zen-toast")
      const visible = toolbox.hasAttribute("flash-popup") && !!move && !!other && shows(move) && shows(other)
      const hidAgain = await until(() => !toolbox.hasAttribute("flash-popup"), 3000).catch(() => false)
      gZenCompactModeManager.preference = compact
      Services.prefs.clearUserPref("zen.tabs.vertical.right-side")
      let stayed = false
      let missingPassed = false
      if (moved) {
        gBrowser.selectedTab = moved
        await sleep(100)
        press("ctrl+shift+1", document.documentElement)
        await sleep(150)
        stayed = moved.isConnected && gBrowser.selectedTab === moved
        const missing = containers.length + 1
        if (missing <= 9) {
          const event = press("ctrl+shift+" + missing, document.documentElement)
          missingPassed = !event.defaultPrevented
        } else {
          missingPassed = true
        }
        gBrowser.removeTab(moved)
      }
      if (tab.isConnected) gBrowser.removeTab(tab)
      return {
        ok: !!moved && kept && alone && peeked && visible && hidAgain && stacked && stayed && missingPassed,
        detail: "moved=" + !!moved + " kept=" + !!kept + " sidebar peeked=" + peeked + " toasts visible beside it=" + visible + " hid again=" + hidAgain + " toast=" + JSON.stringify(toast) + " stacked=" + stacked + " stayed=" + stayed + " missingPassed=" + missingPassed,
      }`,
  },
  {
    name: "ctrl+shift+backtick opens the page in a new tab outside containers, and leaves a site that always opens in one alone",
    body: String.raw`${READY}
      const first = identities.getPublicIdentities()[0].userContextId
      const url = "http://localhost:${LOCAL_PORT}/"
      const open = async () => {
        const tab = gBrowser.addTab(url, { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(), userContextId: first })
        gBrowser.selectedTab = tab
        await until(() => tab.linkedBrowser?.currentURI?.spec === url)
        return tab
      }
      const before = Services.prefs.getStringPref("zencast.config", "")
      const tab = await open()
      press("ctrl+shift+\u0060", document.documentElement)
      const moved = await until(() => gBrowser.selectedTab !== tab && gBrowser.selectedTab.linkedBrowser?.currentURI?.spec === url && gBrowser.selectedTab, 3000).catch(() => null)
      const out = moved?.userContextId === 0 && tab.isConnected
      const toast = await until(() => toastText().includes("Opened in default") && toastText(), 2000).catch(() => toastText())
      if (moved) gBrowser.removeTab(moved)
      gBrowser.removeTab(tab)
      const bound = await open()
      try {
        Services.prefs.setStringPref("zencast.config", JSON.stringify({ ...(before ? JSON.parse(before) : { version: 1 }), siteContainers: { localhost: first } }))
        await sleep(100)
        press("ctrl+shift+\u0060", document.documentElement)
        const why = await until(() => toastText().includes("always opens in") && toastText(), 2000).catch(() => "")
        const kept = bound.isConnected && gBrowser.selectedTab === bound
        return { ok: out && toast.includes("Opened in default") && !!why && kept, detail: "opened outside=" + out + " toast=" + JSON.stringify(toast) + "; always-open site kept=" + kept + " toast=" + JSON.stringify(why) }
      } finally {
        if (before) Services.prefs.setStringPref("zencast.config", before)
        else Services.prefs.clearUserPref("zencast.config")
        if (bound.isConnected) gBrowser.removeTab(bound)
      }`,
  },
  {
    name: "a window opened after a mod update shows toast text the old strings file lacked",
    body: String.raw`${READY}
      const base = "chrome://sine/content/zencast/locales/"
      L10nRegistry.getInstance().updateSources([L10nFileSource.createMock("zencast", "app", ["en-US"], base + "{locale}/", [
        { path: base + "en-US/zencast.ftl", source: "zencast-toast = { $text }" },
      ])])
      const fresh = OpenBrowserWindow()
      try {
        await until(() => fresh.Zencast, 10000)
        void fresh.gZenUIManager.showToast("zencast-container-toast", { l10nArgs: { text: "Moved to Quokka" } })
        const text = () => fresh.document.querySelector(".zen-toast label")?.textContent
        await until(text, 2000).catch(() => null)
        return { ok: Boolean(text()?.includes("Moved to Quokka")), detail: "toast text " + JSON.stringify(text()) }
      } finally {
        fresh.close()
      }`,
  },
  {
    name: "alt+p pins and unpins",
    body: String.raw`${READY}
      const tab = newTab()
      await sleep(50)
      press("alt+p", document.documentElement)
      await until(() => tab.pinned)
      press("alt+p", document.documentElement)
      await until(() => !tab.pinned)
      gBrowser.removeTab(tab)
      return { ok: true, detail: "pinned then unpinned" }`,
  },
  {
    name: "ctrl+shift+n creates a folder, or a subfolder inside the current one",
    body: String.raw`${READY}
      const folders = () => [...document.querySelectorAll("zen-folder")]
      const tab = newTab()
      await sleep(50)
      const before = new Set(folders())
      press("ctrl+shift+n", document.documentElement)
      const root = await until(() => folders().find((f) => !before.has(f)))
      const isRoot = !root.group?.isZenFolder
      await sleep(100)
      root.addTabs([tab])
      gBrowser.selectedTab = tab
      await sleep(50)
      press("ctrl+shift+n", document.documentElement)
      const sub = await until(() => folders().find((f) => f !== root && !before.has(f)))
      const nested = sub.group === root
      await root.delete()
      return { ok: isRoot && nested, detail: (isRoot ? "root folder" : "not root") + ", then " + (nested ? "subfolder inside it" : "folder outside it") }`,
  },
  {
    name: "alt+2 moves the tab to space 2, follows it, and shows a Zen toast, but leaves an essential in place",
    body: String.raw`${READY}
      if (gZenWorkspaces.getWorkspaces().length < 2) await gZenWorkspaces.createAndSaveWorkspace("Second", undefined, true)
      const [first, target] = gZenWorkspaces.getWorkspaces()
      const tab = newTab()
      await sleep(50)
      press("alt+2", document.documentElement)
      await until(() => tab.getAttribute("zen-workspace-id") === target.uuid)
      await until(() => gZenWorkspaces.activeWorkspace === target.uuid && gBrowser.selectedTab === tab, 4000)
      const text = await until(() => toastText().includes("Moved to " + target.name) && toastText(), 4000).catch(() => toastText())
      const ok = text.includes("Moved to " + target.name)
      gBrowser.removeTab(tab)
      await gZenWorkspaces.changeWorkspaceWithID(first.uuid)
      const essential = newTab()
      gZenPinnedTabManager.addToEssentials(essential)
      gBrowser.selectedTab = essential
      await sleep(50)
      press("alt+2", document.documentElement)
      const switched = await until(() => gZenWorkspaces.activeWorkspace === target.uuid, 3000).catch(() => false)
      const stayed = essential.hasAttribute("zen-essential") && essential.getAttribute("zen-workspace-id") !== target.uuid
      gBrowser.removeTab(essential)
      await gZenWorkspaces.changeWorkspaceWithID(first.uuid)
      return { ok: ok && !!switched && stayed, detail: "followed to " + target.name + "; toast: " + text + "; essential stayed=" + stayed + ", switched=" + !!switched }`,
  },
  {
    name: "alt+shift+2 switches to space 2 without the tab, and alt+n passes through when space n does not exist",
    body: String.raw`${READY}
      if (gZenWorkspaces.getWorkspaces().length < 2) await gZenWorkspaces.createAndSaveWorkspace("Second", undefined, true)
      const spaces = gZenWorkspaces.getWorkspaces()
      await gZenWorkspaces.changeWorkspaceWithID(spaces[0].uuid)
      const tab = gBrowser.selectedTab
      const home = tab.getAttribute("zen-workspace-id")
      press("alt+shift+2", document.documentElement)
      const switched = await until(() => gZenWorkspaces.activeWorkspace === spaces[1].uuid, 3000).catch(() => false)
      const missing = spaces.length + 1
      const event = press("alt+" + missing, document.documentElement)
      const passed = !event.defaultPrevented
      await gZenWorkspaces.changeWorkspaceWithID(spaces[0].uuid)
      return { ok: Boolean(switched) && passed && tab.getAttribute("zen-workspace-id") === home, detail: (switched ? "switched to " + spaces[1].name : "did not switch") + "; alt+" + missing + (passed ? " passed through" : " was taken") }`,
  },
  {
    name: "alt+2 over a focused page switches the space and Firefox's alt+2 select-tab key stays quiet",
    body: String.raw`${READY}
      if (gZenWorkspaces.getWorkspaces().length < 2) await gZenWorkspaces.createAndSaveWorkspace("Second", undefined, true)
      const spaces = gZenWorkspaces.getWorkspaces()
      await gZenWorkspaces.changeWorkspaceWithID(spaces[0].uuid)
      const page = newTab("data:text/html,<title>altpage</title>x")
      // Firefox's Alt+1…8 select a tab by position, which in Zen opens an essential.
      let selected = 0
      const original = gBrowser.selectTabAtIndex
      gBrowser.selectTabAtIndex = function (...args) {
        selected++
        return original.apply(this, args)
      }
      try {
        await until(() => page.label === "altpage", 5000)
        gBrowser.selectedTab = page
        await sleep(200)
        gBrowser.selectedBrowser.focus()
        await sleep(200)
        pressTrusted("alt+2")
        const switched = await until(() => gZenWorkspaces.activeWorkspace === spaces[1].uuid, 3000).catch(() => false)
        await sleep(300)
        return {
          ok: !!switched && selected === 0,
          detail: (switched ? "switched to " + spaces[1].name : "did not switch") + (selected ? "; Firefox also selected a tab by position" : "; no tab selected by position"),
        }
      } finally {
        gBrowser.selectTabAtIndex = original
        await gZenWorkspaces.changeWorkspaceWithID(spaces[0].uuid)
        gBrowser.removeTab(page)
      }`,
  },
  {
    name: "ctrl+, opens Zen's settings",
    body: String.raw`${READY}
      press("ctrl+,", document.documentElement)
      // Newer Zen opens a separate settings window. Close it so later scenarios regain focus.
      const settings = await until(() => (typeof ZenSettings !== "undefined" && ZenSettings.window) ||
        (gBrowser.selectedBrowser.currentURI.spec.startsWith("about:preferences") && gBrowser.selectedBrowser))
      if (settings === gBrowser.selectedBrowser) {
        const url = settings.currentURI.spec
        gBrowser.removeTab(gBrowser.selectedTab)
        return { ok: true, detail: url }
      }
      const url = await until(() => settings.location.href === ZenSettings.windowURL && settings.location.href)
      settings.close()
      await until(() => settings.closed)
      return { ok: true, detail: url }`,
  },
  {
    name: "a host from the DNS cache completes inline",
    body: String.raw`${READY}
      // Resolving puts the host in Firefox's DNS cache, as visiting the site would.
      await new Promise((resolve) => Services.dns.asyncResolve("allpyq.in", Ci.nsIDNSService.RESOLVE_TYPE_DEFAULT, 0, null,
        { QueryInterface: ChromeUtils.generateQI(["nsIDNSListener"]), onLookupComplete: resolve }, Services.tm.mainThread, {}))
      await new Promise((resolve) => Services.dns.asyncResolve("pinterest.com", Ci.nsIDNSService.RESOLVE_TYPE_DEFAULT, 0, null,
        { QueryInterface: ChromeUtils.generateQI(["nsIDNSListener"]), onLookupComplete: resolve }, Services.tm.mainThread, {}))
      press("ctrl+k", document.documentElement)
      await until(paletteOpen)
      await sleep(100)
      typeQuery("allpyq")
      const input = shadow().querySelector("[cmdk-input]")
      const value = await until(() => input.value !== "allpyq" && input.value, 3000).catch(() => input.value)
      const selected = input.value.slice(input.selectionStart, input.selectionEnd)
      const first = resultTitles()[0] ?? ""
      // A DNS host wins Enter even when a command's name starts with the query ("Pin or unpin tab").
      typeQuery("")
      await sleep(50)
      typeQuery("pin")
      const pin = await until(() => input.value !== "pin" && input.value, 3000).catch(() => input.value)
      const pinFirst = resultTitles()[0] ?? ""
      await dismiss()
      const ok = value === "allpyq.in" && selected === ".in" && first.startsWith("allpyq.in") && pin === "pinterest.com" && pinFirst.startsWith("pinterest.com")
      return { ok, detail: value + " (selected " + JSON.stringify(selected) + "), first row " + first + "; pin → " + pin + ", first row " + pinFirst }`,
  },
  {
    name: "a visited host completes inline even below Firefox's autofill threshold, with its favicon",
    body: String.raw`${READY}
      // One visit is too few for the URL bar's own origin autofill, but the history row still comes back.
      await PlacesUtils.history.insert({ url: "https://www.quokkagram.net/", title: "Quokkagram", visits: [{ transition: PlacesUtils.history.TRANSITIONS.TYPED, date: new Date() }] })
      press("ctrl+k", document.documentElement)
      await until(paletteOpen)
      await sleep(100)
      typeQuery("quokkag")
      const input = shadow().querySelector("[cmdk-input]")
      const value = await until(() => input.value !== "quokkag" && input.value, 3000).catch(() => input.value)
      const icon = shadow().querySelector("[cmdk-item] img")?.getAttribute("src") ?? "none"
      await dismiss()
      await PlacesUtils.history.remove("https://www.quokkagram.net/")
      return { ok: value === "quokkagram.net" && icon === "page-icon:https://www.quokkagram.net/", detail: value + "; icon " + icon }`,
  },
  {
    name: "a completed host leads, a matching tab leads once the completion is deleted, and shift+enter searches",
    body: String.raw`${READY}
      const { ContextualIdentityService } = ChromeUtils.importESModule("moz-src:///toolkit/components/contextualidentity/ContextualIdentityService.sys.mjs")
      const identity = ContextualIdentityService.create("Zebrafinch", "fingerprint", "orange")
      const principal = Services.scriptSecurityManager.getSystemPrincipal()
      const tab = gBrowser.addTab("https://zebrafinch.example/notes", { triggeringPrincipal: principal, inBackground: true, createLazyBrowser: true, lazyTabTitle: "Field notes" })
      const headings = () => [...shadow().querySelectorAll("[cmdk-group-heading]:not([hidden])")].map((h) => h.textContent)
      // Caught before it loads, so the check doesn't wait on a real search engine.
      const openLink = window.openTrustedLinkIn
      let searched = ""
      window.openTrustedLinkIn = (url) => (searched = url)
      try {
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        await sleep(100)
        typeQuery("zebrafinch")
        const input = shadow().querySelector("[cmdk-input]")
        const value = await until(() => input.value !== "zebrafinch" && input.value, 3000).catch(() => input.value)
        const order = await until(() => headings().includes("Containers") && headings(), 2000).catch(() => headings())
        await sleep(80)
        // Backspace on the selected completion leaves the typed text.
        typeQuery("zebrafinch")
        const deleted = await until(() => input.value === "zebrafinch" && headings()[0] === "Tabs" && headings(), 2000).catch(() => headings())
        press("shift+enter")
        await until(() => !paletteOpen(), 2000)
        const url = /zebrafinch/.test(searched) && !searched.startsWith("https://zebrafinch.example") && searched
        return {
          ok: order[0] === "Open" && order[1] === "Tabs" && deleted[0] === "Tabs" && value === "zebrafinch.example" && !!url,
          detail: "sections " + order.join(", ") + "; completed " + value + "; after backspace " + deleted.join(", ") + "; shift+enter " + (url || "nothing"),
        }
      } finally {
        await dismiss().catch(() => {})
        window.openTrustedLinkIn = openLink
        gBrowser.removeTab(tab)
        ContextualIdentityService.remove(identity.userContextId)
      }`,
  },
  {
    name: "a search engine's keyword shows a tab hint in the input row, and tab searches only that engine, in a pastel of its icon's colour",
    body: String.raw`${READY}
      const { SearchService } = ChromeUtils.importESModule("moz-src:///toolkit/components/search/SearchService.sys.mjs")
      const engine = SearchService.getEngineByName("DuckDuckGo")
      const before = engine.alias
      engine.alias = "dk"
      const footer = () => shadow().querySelector("[data-footer-hint]")?.textContent ?? ""
      const tabHint = () => shadow().querySelector("[data-tab-hint]")?.textContent ?? ""
      const inputPlaceholder = () => shadow().querySelector("[cmdk-input]")?.placeholder ?? ""
      const chip = () => shadow().querySelector("[data-engine]")
      const enter = async () => {
        typeQuery("dk")
        await until(() => tabHint().includes("DuckDuckGo"), 4000)
        press("tab")
        await until(chip, 2000)
      }
      let opened = null
      try {
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery("pin")
        const shiftHint = await until(() => footer().startsWith("Search") && footer(), 2000).catch(() => footer())
        await enter()
        const color = chip().style.backgroundColor
        const pastel = Math.min(...(/rgb\((\d+), (\d+), (\d+)/.exec(color) ?? []).slice(1).map(Number)) >= 110
        const placeholder = inputPlaceholder()
        typeQuery("zebra")
        const first = await until(() => resultTitles()[0]?.includes("Search DuckDuckGo") && resultTitles()[0], 2000).catch(() => resultTitles()[0] ?? "")
        press("enter")
        await until(() => !paletteOpen(), 2000)
        opened = gBrowser.selectedTab
        const url = await until(() => {
          const browser = opened.linkedBrowser
          const spec = browser.userTypedValue || browser.currentURI?.spec || ""
          return spec.includes("duckduckgo.com") && spec.includes("zebra") && spec
        }, 3000).catch(() => "")
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        await enter()
        press("backspace")
        const left = await until(() => !chip(), 2000).catch(() => false)
        return {
          ok: shiftHint.startsWith("Search") && pastel && !tabHint() && placeholder === "Search DuckDuckGo" && first.includes("zebra") && !!url && left,
          detail: "typing: " + shiftHint + "; chip " + color + ", " + placeholder + "; first row " + first + "; opened " + (url || "nothing") + (left ? "; backspace left the engine" : "; still in the engine"),
        }
      } finally {
        await dismiss().catch(() => {})
        if (opened?.isConnected) gBrowser.removeTab(opened)
        engine.alias = before
      }`,
  },
  {
    name: "unloaded tabs are greyed out, and searching tabs lists them in their own section with the current tab and each tab's space and folders",
    body: String.raw`${READY}
      const principal = Services.scriptSecurityManager.getSystemPrincipal()
      const lazy = gBrowser.addTab("https://quokkafern.example/a", { triggeringPrincipal: principal, inBackground: true, createLazyBrowser: true, })
      const shelved = gBrowser.addTab("https://example.com/shelf", { triggeringPrincipal: principal, inBackground: true, createLazyBrowser: true, })
      const folder = gZenFolders.createFolder([shelved], { label: "Quokkafern shelf" })
      const live = newTab("data:text/html,<title>Quokkafern live</title>x")
      await until(() => live.label === "Quokkafern live")
      const current = newTab("data:text/html,<title>Quokkafern here</title>x")
      await until(() => current.label === "Quokkafern here")
      const headings = () => [...shadow().querySelectorAll("[cmdk-group-heading]:not([hidden])")].map((h) => h.textContent)
      const row = (text) => [...shadow().querySelectorAll("[cmdk-item]")].find((item) => item.textContent.includes(text))
      try {
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery("@quokkafern")
        const order = await until(() => headings().includes("Unloaded") && headings(), 2000).catch(() => headings())
        const scoped = row("quokkafern.example")?.className.includes("grayscale") && !row("Quokkafern live")?.className.includes("grayscale")
        const here = !!row("Quokkafern here")
        const crumbs = row("example.com/shelf")?.textContent ?? ""
        const placed = /Space \/ Quokkafern shelf/.test(crumbs)
        press("backspace")
        await sleep(50)
        typeQuery("quokkafern")
        const greyed = await until(() => row("quokkafern.example")?.className.includes("grayscale"), 2000).catch(() => false)
        return {
          ok: order.join() === "Tabs,Unloaded" && !!scoped && greyed && here && placed,
          detail: "tabs scope: " + order.join(", ") + (scoped ? ", only the unloaded row greyed" : ", greying wrong") + (here ? ", current tab listed" : ", no current tab") + "; folder row: " + crumbs + (greyed ? "; greyed in search too" : "; not greyed in search"),
        }
      } finally {
        await dismiss().catch(() => {})
        await folder.delete()
        for (const tab of [lazy, live, current]) gBrowser.removeTab(tab)
      }`,
  },
  {
    name: "! lists closed tabs, then history grouped by day, searches all of it, and reopens a closed tab",
    body: String.raw`${READY}
      const { PlacesUtils } = ChromeUtils.importESModule("resource://gre/modules/PlacesUtils.sys.mjs")
      const DAY = 86_400_000
      const pages = [["today", 0], ["yesterday", 1], ["three", 3], ["older", 10]]
      await PlacesUtils.history.insertMany(pages.map(([name, days]) => ({
        url: "https://zenwombat.example/" + name,
        title: "Zenwombat " + name,
        visits: [{ date: new Date(Date.now() - days * DAY - 60_000) }],
      })))
      const gone = newTab("data:text/html,<title>Zenwombat closed</title>x")
      await until(() => gone.label === "Zenwombat closed")
      gBrowser.removeTab(gone)
      const headings = () => [...shadow().querySelectorAll("[cmdk-group-heading]:not([hidden])")].map((h) => h.textContent)
      const row = (text) => [...shadow().querySelectorAll("[cmdk-item]")].find((item) => item.textContent.includes(text))
      try {
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery("!zenwombat")
        const want = ["Recently closed", "Today", "Yesterday", "3 days ago", "Last week"]
        const order = await until(() => headings().join() === want.join() && headings(), 3000).catch(() => headings())
        typeQuery("zenwombat yesterday")
        const narrowed = await until(() => resultTitles().length === 1 && resultTitles()[0].includes("Zenwombat yesterday"), 3000).catch(() => false)
        typeQuery("zenwombat")
        await until(() => !!row("Zenwombat closed"), 3000)
        row("Zenwombat closed").click()
        const reopened = await until(() => gBrowser.tabs.find((tab) => tab.label === "Zenwombat closed"), 3000).catch(() => null)
        if (reopened) gBrowser.removeTab(reopened)
        return {
          ok: order.join() === want.join() && !!narrowed && !!reopened,
          detail: "sections: " + order.join(", ") + (narrowed ? "; a word narrowed it to one visit" : "; search: " + resultTitles().join(" | ")) + (reopened ? "; the closed tab came back" : "; the closed tab stayed closed"),
        }
      } finally {
        await dismiss().catch(() => {})
        await PlacesUtils.history.remove(pages.map(([name]) => "https://zenwombat.example/" + name))
      }`,
  },
  {
    name: "root search groups history URLs with the same title and host around the newest visit",
    body: String.raw`${READY}
      const { PlacesUtils } = ChromeUtils.importESModule("resource://gre/modules/PlacesUtils.sys.mjs")
      const yesterday = new Date()
      yesterday.setDate(yesterday.getDate() - 1)
      yesterday.setHours(14, 23, 0, 0)
      const pages = [
        ...Array.from({ length: 5 }, (_, i) => ({
          url: "https://zenquoll.example/older-" + i,
          title: "Zenquoll notes",
          visits: Array.from({ length: 4 }, (_, j) => ({ date: new Date(yesterday.getTime() - (i + j + 1) * 86_400_000) })),
        })),
        { url: "https://www.zenquoll.example/latest", title: "Zenquoll notes", visits: [{ date: yesterday }] },
        { url: "https://other.example/notes", title: "Zenquoll notes", visits: [{ date: yesterday }] },
        { url: "https://zenquoll.example/guide", title: "Zenquoll guide", visits: [{ date: yesterday }] },
      ]
      await PlacesUtils.history.insertMany(pages)
      const headings = () => [...shadow().querySelectorAll("[cmdk-group-heading]:not([hidden])")].map((h) => h.textContent)
      const notes = () => resultTitles().filter((title) => title.includes("Zenquoll notes"))
      try {
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery("zenquoll")
        await until(() => resultTitles().some((title) => title.includes("Zenquoll guide")), 3000)
        const order = headings()
        const merged = order.indexOf("Web and history")
        const settings = order.indexOf("Settings")
        const rows = notes()
        const newest = rows.find((title) => title.includes("zenquoll.example"))
        return {
          ok: rows.length === 2 && newest?.includes("Yesterday, 14:23") && rows.some((title) => title.includes("other.example")) && merged >= 0 && settings > merged,
          detail: rows.join(" | ") + "; sections: " + order.join(", "),
        }
      } finally {
        await dismiss().catch(() => {})
        await PlacesUtils.history.remove(pages.map(({ url }) => url))
      }`,
  },
  {
    name: "history finds misspelled titles and metadata, preserves the input, and removes deleted visits",
    body: String.raw`${READY}
      const { PlacesUtils } = ChromeUtils.importESModule("resource://gre/modules/PlacesUtils.sys.mjs")
      const url = "https://melville.health.workers.example/appointments/cinnabar"
      const sibling = "https://melville.health.workers.example/appointments/ochre"
      const title = "Melville Street Clinic"
      const rows = () => resultTitles().filter((row) => row.startsWith(title))
      const input = () => shadow().querySelector("[cmdk-input]")
      try {
        await PlacesUtils.history.insertMany([url, sibling].map((url) => ({ url, title, visits: [{ date: new Date() }] })))
        await PlacesUtils.history.update({ url, description: "Quarantine nutrition appointments", siteName: "Aster relay" })
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        const query = "mlvile worker"
        typeQuery(query)
        await until(() => rows().length === 1, 3000)
        const kept = input().value === query
        typeQuery("")
        await frame()
        typeQuery("!mlvile worker")
        await until(() => rows().length === 1, 3000)
        typeQuery("quaratine nutrtion")
        await until(() => rows().length === 1, 3000)
        typeQuery("aster cynabar")
        await until(() => rows().length === 1, 3000)
        await PlacesUtils.history.remove(url)
        await until(() => rows().length === 0, 3000)
        typeQuery("mlvile worker")
        await until(() => rows().length === 1, 3000)
        return { ok: kept, detail: "Grouped root and History results, description and site-name matches, and live removal" }
      } finally {
        await dismiss().catch(() => {})
        await PlacesUtils.history.remove([url, sibling])
      }`,
  },
  {
    name: "a page visited right after another is still found by the description Places saves later",
    body: String.raw`${READY}
      const { PlacesUtils } = ChromeUtils.importESModule("resource://gre/modules/PlacesUtils.sys.mjs")
      const history = ChromeUtils.importESModule("chrome://sine/content/zencast/history-search.sys.mjs")
      const [prior, later] = ["https://prior.example/", "https://later.example/"]
      const visit = (url) => PlacesUtils.history.insertMany([{ url, title: "Page", visits: [{ date: new Date() }] }])
      const found = async () => (await history.search({ text: "numbatmarsupial", grouped: false, limit: 5 })).length === 1
      try {
        await visit(prior)
        await sleep(1000)
        await visit(later)
        // The first page has been read again by now; the second is still waiting.
        await sleep(700)
        await PlacesUtils.history.update({ url: later, description: "numbatmarsupial" })
        const deadline = Date.now() + 3000
        while (!(await found()) && Date.now() < deadline) await sleep(100)
        const ok = await found()
        return { ok, detail: ok ? "found by its description" : "description never indexed" }
      } finally {
        await PlacesUtils.history.remove([prior, later])
      }`,
  },
  {
    name: "a page's own shortcut wins over a zencast key, an unused one comes back to zencast, and ctrl+t always opens the palette",
    body: String.raw`${READY}
      // The page claims Ctrl+K and Ctrl+T; Firefox never gives it Ctrl+T.
      const claims = newTab("data:text/html,<title>claims</title><script>addEventListener('keydown', (e) => { if (e.ctrlKey && (e.key === 'k' || e.key === 't')) { e.preventDefault(); document.title = 'took ' + e.key } })</script>x")
      const plain = newTab("data:text/html,<title>plain</title>x")
      const focusPage = async (tab) => {
        gBrowser.selectedTab = tab
        await sleep(200)
        gBrowser.selectedBrowser.focus()
        await sleep(200)
      }
      try {
        await until(() => claims.label === "claims" && plain.label === "plain", 5000)
        await focusPage(claims)
        pressTrusted("ctrl+k")
        const tookK = await until(() => claims.label === "took k", 3000).catch(() => false)
        await sleep(300)
        const stayedShut = !paletteOpen()
        pressTrusted("ctrl+t")
        const ctrlT = await until(paletteOpen, 3000).catch(() => false) && claims.label === "took k"
        await dismiss()
        await focusPage(plain)
        pressTrusted("ctrl+k")
        const unused = await until(paletteOpen, 3000).catch(() => false)
        return {
          ok: !!tookK && stayedShut && ctrlT && !!unused,
          detail: (tookK && stayedShut ? "the page took ctrl+k" : "ctrl+k " + (tookK ? "reached the page but also opened the palette" : "never reached the page")) + (ctrlT ? "; ctrl+t opened the palette over it" : "; ctrl+t did not open the palette") + (unused ? "; an unused ctrl+k opened the palette" : "; an unused ctrl+k did nothing"),
        }
      } finally {
        await dismiss().catch(() => {})
        gBrowser.removeTab(claims)
        gBrowser.removeTab(plain)
      }`,
  },
  {
    name: "a site picked to keep ctrl+/ in the palette gets it even when it does not cancel it, and other keys stay with zencast",
    body: String.raw`${READY}
      const CONFIG = "zencast.config"
      const url = "http://localhost:${LOCAL_PORT}/"
      const tab = newTab(url)
      try {
        await until(() => tab.linkedBrowser?.currentURI?.spec === url, 10000)
        gBrowser.selectedTab = tab
        await sleep(200)
        gBrowser.selectedBrowser.focus()
        await sleep(200)
        const sheet = () => !!shadow().querySelector("[data-keysheet]")
        pressTrusted("ctrl+/")
        const normally = await until(sheet, 2000).catch(() => false)
        pressTrusted("ctrl+/")
        await until(() => !sheet(), 2000).catch(() => {})
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery("Choose keys this site keeps")
        await until(() => (resultTitles()[0] ?? "").startsWith("Choose keys this site keeps"), 2000)
        press("enter")
        await until(() => resultTitles().some((t) => t.startsWith("Keyboard shortcuts")), 3000)
        typeQuery("Keyboard shortcuts")
        await until(() => (resultTitles()[0] ?? "").startsWith("Keyboard shortcuts"), 2000)
        press("enter")
        const picked = await until(() => (resultTitles()[0] ?? "").includes("Site"), 2000).catch(() => false)
        await dismiss()
        const saved = JSON.parse(Services.prefs.getStringPref(CONFIG, "{}")).siteKeys?.localhost ?? []
        gBrowser.selectedBrowser.focus()
        await sleep(200)
        pressTrusted("ctrl+/")
        await sleep(500)
        const kept = !sheet()
        pressTrusted("ctrl+k")
        const palette = await until(paletteOpen, 3000).catch(() => false)
        await dismiss()
        return { ok: !!normally && !!picked && saved.includes("ctrl+/") && kept && !!palette, detail: (normally ? "ctrl+/ shows the key sheet" : "ctrl+/ never showed the key sheet") + "; picked " + JSON.stringify(saved) + (kept ? "; on a kept site it is left to the page" : "; on a kept site it still showed the sheet") + (palette ? "; ctrl+k opened the palette" : "; ctrl+k did nothing") }
      } finally {
        Services.prefs.clearUserPref(CONFIG)
        await dismiss().catch(() => {})
        gBrowser.removeTab(tab)
      }`,
  },
  {
    name: "zencast keys work over the palette, and ctrl+. stays away from the emoji picker",
    body: String.raw`${READY}
      const url = "https://example.com/zencast-over-palette"
      const inputPlaceholder = () => shadow().querySelector("[cmdk-input]")?.placeholder ?? ""
      const tab = newTab(url)
      await until(() => gBrowser.selectedBrowser.currentURI?.spec === url, 10000).catch(() => {})
      let settings = null
      try {
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery("pin")
        await sleep(80)
        press("ctrl+j")
        await sleep(80)
        const emoji = press("ctrl+.")
        press("escape")
        await sleep(50)
        press("ctrl+b")
        const bookmark = await until(() => paletteOpen() && inputPlaceholder() === "Name", 2000).catch(() => false)
        await dismiss()
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        press("ctrl+shift+,")
        settings = await until(() => gBrowser.selectedBrowser.currentURI.spec.includes("zencast/settings") && gBrowser.selectedTab, 3000).catch(() => null)
        const closed = !paletteOpen()
        return {
          ok: emoji.defaultPrevented && bookmark && !!settings && closed,
          detail: (emoji.defaultPrevented ? "ctrl+. held in the actions panel" : "ctrl+. reached the input") + (bookmark ? "; ctrl+b opened the bookmark name" : "; ctrl+b did nothing") + (settings ? "; ctrl+shift+, opened settings" : "; no settings") + (closed ? " and closed the palette" : ", palette still open"),
        }
      } finally {
        await dismiss().catch(() => {})
        if (settings?.isConnected) gBrowser.removeTab(settings)
        gBrowser.removeTab(tab)
      }`,
  },
  {
    name: "holding ctrl or alt assigns distinct usable letters and lists the keys, even while the key repeats",
    body: String.raw`${READY}
      press("ctrl+k", document.documentElement)
      await until(paletteOpen)
      const init = { key: "Control", code: "ControlLeft", ctrlKey: true, bubbles: true, composed: true }
      document.documentElement.dispatchEvent(new KeyboardEvent("keydown", init))
      const hints = () => [...shadow().querySelectorAll("[cmdk-item] [data-hint]")].map((kbd) => kbd.textContent.toLowerCase())
      const shown = await until(() => hints().length && hints(), 2000)
      // Each row marks its letter inside the title, in the badge's colour.
      const marked = [...shadow().querySelectorAll("[cmdk-item]")].filter((item) => item.querySelector("[data-hint]"))
        .every((item) => {
          const letter = item.querySelector("span.underline")
          const badge = item.querySelector("[data-hint]")
          return letter?.textContent.toLowerCase() === badge.textContent.toLowerCase() && letter.style.color === badge.style.color
        })
      const colors = new Set([...shadow().querySelectorAll("[data-hint]")].map((kbd) => kbd.style.color)).size
      const legend = shadow().querySelector("[data-legend]")?.textContent ?? ""
      document.documentElement.dispatchEvent(new KeyboardEvent("keyup", { ...init, ctrlKey: false }))
      await until(() => hints().length === 0 && !shadow().querySelector("[data-legend]"), 2000)
      // Alt labels the same rows, and Alt+letter runs one.
      const alt = { key: "Alt", code: "AltLeft", altKey: true, bubbles: true, composed: true }
      document.documentElement.dispatchEvent(new KeyboardEvent("keydown", alt))
      // A real held key keeps repeating from before the hold delay ends; the hints must show meanwhile.
      let altShown = []
      for (let i = 0; i < 40 && !altShown.length; i++) {
        await sleep(25)
        document.documentElement.dispatchEvent(new KeyboardEvent("keydown", { ...alt, repeat: true }))
        altShown = hints()
      }
      const altLegend = shadow().querySelector("[data-legend]")?.textContent ?? ""
      // Held past a tap, so letting go clears the hints instead of latching them.
      await sleep(400)
      document.documentElement.dispatchEvent(new KeyboardEvent("keyup", { ...alt, altKey: false }))
      await until(() => hints().length === 0, 2000)
      await dismiss()
      const unique = new Set(shown).size === shown.length && !shown.some((l) => "acjvxzkqw".includes(l))
      const listed = legend.includes("Close") && legend.includes("Open in container") && altLegend.includes("Open in space")
      return {
        ok: shown.length > 3 && unique && marked && colors > 3 && listed && altShown.length > 3,
        detail: shown.join(" ") + "; " + colors + " colours" + (marked ? "; marked in titles" : "; titles not marked") + "; legend: " + legend + "; alt: " + altShown.join(" ") + "; cleared on release",
      }`,
  },
  {
    name: "the empty palette leads with the last seven loaded tabs and the current tab, lists no other tab, and the rest follows right after",
    body: String.raw`${READY}
      const start = newTab("data:text/html,<title>Current koala</title>x")
      const fillers = []
      // Eight fillers, so the oldest falls out of the recent seven and must not be listed anywhere.
      for (let i = 0; i < 8; i++) fillers.push(newTab("data:text/html,<title>Recent filler " + i + "</title>x"))
      const older = newTab("data:text/html,<title>Recent wombat</title>x")
      const newer = newTab("data:text/html,<title>Recent numbat</title>x")
      await until(() => start.label === "Current koala" && older.label === "Recent wombat" && newer.label === "Recent numbat" && fillers.every((tab, i) => tab.label === "Recent filler " + i))
      try {
        for (const tab of [...fillers, older, newer, start]) {
          gBrowser.selectedTab = tab
          await sleep(30)
        }
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        await sleep(150)
        // Rows render flat: each visible heading starts a section.
        const sections = []
        for (const el of shadow().querySelectorAll("[cmdk-group-heading], [cmdk-item]")) {
          if (el.hasAttribute("cmdk-group-heading")) {
            if (!el.hidden) sections.push({ heading: el.textContent, el, rows: [] })
          } else sections.at(-1)?.rows.push(el.textContent)
        }
        const [recent, current, next] = sections
        const currentRow = [...shadow().querySelectorAll("[cmdk-item]")].find((el) => el.textContent.startsWith("Current koala"))
        const unlisted = !sections.some((section) => section.rows.some((row) => row.startsWith("Recent filler 0")))
        const after = !!next && !!currentRow && next.el.getBoundingClientRect().top - currentRow.getBoundingClientRect().bottom < 60
        return {
          ok: recent?.heading === "Recent tabs" && recent.rows.length === 7 && !!recent.rows[0]?.startsWith("Recent numbat") && !!recent.rows[1]?.startsWith("Recent wombat")
            && current?.heading === "Current tab" && current.rows.length === 1 && current.rows[0].startsWith("Current koala") && unlisted && after,
          detail: sections.slice(0, 3).map((section) => section.heading + " (" + section.rows.length + ")").join(", ") + "; first recent " + recent?.rows[0]?.slice(0, 20) + (unlisted ? "; older tabs unlisted" : "; an older tab is listed") + "; next section " + (after ? "right after" : "pushed away"),
        }
      } finally {
        await dismiss().catch(() => {})
        for (const tab of [...fillers, older, newer, start]) gBrowser.removeTab(tab)
      }`,
  },
  {
    name: "a tap of alt latches the hints, a bare letter runs a marked row, and esc, another tap, a long alt or a press after a lost release clears them",
    body: String.raw`${READY}
      const start = gBrowser.selectedTab
      const target = newTab("data:text/html,<title>Quokkalatch</title>x")
      await until(() => target.label === "Quokkalatch")
      gBrowser.selectedTab = start
      const hints = () => [...shadow().querySelectorAll("[cmdk-item] [data-hint]")]
      const alt = { key: "Alt", code: "AltLeft", altKey: true, bubbles: true, composed: true }
      const tap = () => {
        document.documentElement.dispatchEvent(new KeyboardEvent("keydown", alt))
        document.documentElement.dispatchEvent(new KeyboardEvent("keyup", { ...alt, altKey: false }))
      }
      try {
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        tap()
        const latched = await until(() => hints().length > 0, 2000).catch(() => false)
        // Still up well past the hold delay, with nothing held.
        await sleep(300)
        const stayed = hints().length > 0
        tap()
        const untapped = await until(() => hints().length === 0, 2000).catch(() => false)
        // Latched again, then a long press of Alt alone clears them too.
        tap()
        await until(() => hints().length > 0, 2000)
        document.documentElement.dispatchEvent(new KeyboardEvent("keydown", alt))
        await sleep(450)
        document.documentElement.dispatchEvent(new KeyboardEvent("keyup", { ...alt, altKey: false }))
        const longCleared = await until(() => hints().length === 0, 2000).catch(() => false)
        // A release that never arrives, as when an input method keeps it: the next press still clears them.
        document.documentElement.dispatchEvent(new KeyboardEvent("keydown", alt))
        await until(() => hints().length > 0, 2000)
        document.documentElement.dispatchEvent(new KeyboardEvent("keydown", alt))
        const unstuck = await until(() => hints().length === 0, 2000).catch(() => false)
        await sleep(300)
        const stayedOff = hints().length === 0
        document.documentElement.dispatchEvent(new KeyboardEvent("keyup", { ...alt, altKey: false }))
        tap()
        await until(() => hints().length > 0, 2000)
        press("escape")
        const escaped = await until(() => hints().length === 0, 2000).catch(() => false) && paletteOpen()
        typeQuery("quokkalatch")
        const row = await until(() => [...shadow().querySelectorAll("[cmdk-item]")].find((item) => item.textContent.includes("Quokkalatch") && item.textContent.includes("data:")), 2000)
        tap()
        const letter = (await until(() => row.querySelector("[data-hint]")?.textContent.toLowerCase(), 2000).catch(() => "")) ?? ""
        if (letter) press(letter)
        const ran = await until(() => gBrowser.selectedTab === target, 2000).catch(() => false)
        return {
          ok: !!latched && stayed && !!untapped && !!longCleared && !!unstuck && stayedOff && !!escaped && ran,
          detail: (latched && stayed ? "a tap latched the hints" : "no latch") + (untapped ? "; another tap cleared them" : "; still up after a tap") + (longCleared ? "; a long alt cleared them" : "; still up after a long alt") + (unstuck && stayedOff ? "; a press after a lost release cleared them" : "; stuck after a lost release") + (escaped ? "; esc cleared them" : "; esc did not clear") + (ran ? "; " + letter + " switched to the marked tab" : "; letter " + letter + " ran nothing"),
        }
      } finally {
        await dismiss().catch(() => {})
        gBrowser.removeTab(target)
      }`,
  },
  {
    name: "ctrl+/ toggles every key, any other key hides it, and holding ctrl+shift shows nothing",
    body: String.raw`${READY}
      const root = document.documentElement
      const sheet = () => shadow().querySelector("[data-keysheet]")
      root.dispatchEvent(new KeyboardEvent("keydown", { key: "Control", code: "ControlLeft", ctrlKey: true, bubbles: true, composed: true }))
      root.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", code: "ShiftLeft", ctrlKey: true, shiftKey: true, bubbles: true, composed: true }))
      await sleep(700)
      const held = !!sheet()
      root.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift", code: "ShiftLeft", ctrlKey: true, bubbles: true, composed: true }))
      root.dispatchEvent(new KeyboardEvent("keyup", { key: "Control", code: "ControlLeft", bubbles: true, composed: true }))
      press("ctrl+/", root)
      const text = await until(() => sheet()?.textContent, 2000).catch(() => "")
      press("ctrl+/", root)
      const toggled = await until(() => !sheet(), 2000).catch(() => false)
      press("ctrl+/", root)
      await until(() => sheet(), 2000)
      const escape = press("escape", root)
      const hidden = await until(() => !sheet(), 2000).catch(() => false)
      const listed = text.includes("Open Zencast") && text.includes("Move tab to space 1…9") && text.includes("Switch to space 1…9")
      return {
        ok: !held && listed && toggled && hidden && escape.defaultPrevented,
        detail: (held ? "showed on a ctrl+shift hold" : "no sheet on hold") + "; " + (listed ? "lists the palette and the 1…9 families" : "missing rows: " + text.slice(0, 200)) + (toggled ? "; ctrl+/ hides it" : "; ctrl+/ left it") + (hidden && escape.defaultPrevented ? "; escape hides it" : "; escape: " + hidden + ", consumed " + escape.defaultPrevented),
      }`,
  },
  {
    name: "sessions save this window's unpinned tabs, and alt+s reopens one",
    body: String.raw`${READY}
      const url = "data:text/html,<title>Session kiwi</title>x"
      const tab = newTab(url)
      const pinned = newTab("data:text/html,<title>Session plum</title>x")
      gBrowser.pinTab(pinned)
      await until(() => tab.label === "Session kiwi" && pinned.label === "Session plum", 3000).catch(() => false)
      const start = Services.startup.getStartupInfo().process.getTime()
      const path = PathUtils.join(PathUtils.profileDir, "zencast", "sessions", start + ".json")
      Services.obs.notifyObservers(null, "sessionstore-state-write-complete")
      const saved = await until(async () => {
        if (!(await IOUtils.exists(path))) return false
        const session = await IOUtils.readJSON(path)
        return session.windows.some((win) => win.tabs.some((t) => t.title === "Session kiwi")) && session
      }, 4000).catch(() => null)
      const keptPinned = !!saved && saved.windows.some((win) => win.tabs.some((t) => t.title === "Session plum"))
      gBrowser.removeTab(tab)
      gBrowser.removeTab(pinned)
      await sleep(100)
      press("alt+s", document.documentElement)
      await until(paletteOpen)
      const first = await until(() => resultTitles()[0], 2000).catch(() => "")
      press("enter")
      await sleep(200)
      typeQuery("kiwi")
      await sleep(150)
      press("enter")
      const reopened = await until(() => gBrowser.tabs.find((t) => t.linkedBrowser?.currentURI.spec === url || t.label === "Session kiwi"), 3000).catch(() => null)
      await dismiss()
      if (reopened) gBrowser.removeTab(reopened)
      return {
        ok: !!saved && !keptPinned && first.startsWith("Today") && !!reopened,
        detail: (saved ? "saved " + saved.windows.length + " window(s)" : "not saved") + (keptPinned ? "; kept the pinned tab" : "; pinned tab left out") + "; first row " + first + "; " + (reopened ? "reopened" : "not reopened"),
      }`,
  },
  {
    name: "sessions read as three-letter days, newest first even after one is opened, and ctrl+enter restores a whole session",
    body: String.raw`${READY}
      const dir = PathUtils.join(PathUtils.profileDir, "zencast", "sessions")
      await IOUtils.makeDirectory(dir, { ignoreExisting: true, createAncestors: true })
      const DAY = 86_400_000
      const seeded = [2, 3].map((days) => {
        const start = Date.now() - days * DAY
        const tab = (name) => ({ title: "Restore " + name + " " + days, url: "data:text/html,<title>Restore " + name + " " + days + "</title>x", userContextId: 0 })
        const win = (name) => ({ id: name + days, opened: start, spaces: {}, tabs: [tab(name)] })
        return { start, updated: start, windows: [win("apple"), win("pear")] }
      })
      for (const session of seeded) await IOUtils.writeJSON(PathUtils.join(dir, session.start + ".json"), session)
      const label = (ms) => new Date(ms).toLocaleDateString("en-US", { weekday: "short" }) + " " + new Date(ms).toTimeString().slice(0, 5)
      const want = seeded.map((session) => label(session.start))
      const listed = () => resultTitles().filter((title) => want.some((w) => title.startsWith(w)))
      const opened = []
      try {
        press("alt+s", document.documentElement)
        await until(paletteOpen)
        const before = await until(() => listed().length === 2 && listed(), 2000).catch(() => listed())
        // Opening the older one must not lift it above the newer one next time.
        typeQuery(want[1])
        await sleep(150)
        press("enter")
        await sleep(200)
        await dismiss()
        press("alt+s", document.documentElement)
        await until(paletteOpen)
        const after = await until(() => listed().length === 2 && listed(), 2000).catch(() => listed())
        typeQuery(want[0])
        await sleep(150)
        const hint = shadow().querySelector("[data-footer-secondary]")?.textContent ?? ""
        press("ctrl+enter")
        const restored = await until(() => {
          const found = gBrowser.tabs.filter((t) => /^Restore (apple|pear) 2$/.test(t.label))
          return found.length === 2 && found
        }, 4000).catch(() => [])
        opened.push(...restored)
        const short = before.length === 2 && before.every((title, i) => title.startsWith(want[i]) && /^[A-Z][a-z]{2} \d\d:\d\d/.test(title))
        const kept = after.join() === before.join()
        return {
          ok: short && kept && hint.startsWith("Open all here") && restored.length === 2,
          detail: "listed " + before.join(", ") + (kept ? "; same order after opening one" : "; reordered to " + after.join(", ")) + "; footer " + (hint || "names no ctrl+enter action") + "; restored " + restored.length + " of 2 tabs",
        }
      } finally {
        await dismiss().catch(() => {})
        for (const tab of opened) gBrowser.removeTab(tab)
        for (const session of seeded) await IOUtils.remove(PathUtils.join(dir, session.start + ".json"))
      }`,
  },
  {
    name: "alt+l lists a local dev server, opens it, then switches to its tab from the cached list at once",
    body: String.raw`${READY}
      const url = "http://localhost:${LOCAL_PORT}/"
      const pick = async () => {
        const start = performance.now()
        press("alt+l", document.documentElement)
        await until(paletteOpen, 4000)
        const listed = await until(() => resultTitles().some((title) => title.startsWith("Kiwi dev server ${LOCAL_PORT}")), 4000).catch(() => false)
        const ms = Math.round(performance.now() - start)
        // The port tells it apart from the server of another run on this machine.
        typeQuery("kiwi dev server ${LOCAL_PORT}")
        await sleep(150)
        press("enter")
        return listed && ms
      }
      const listed = await pick()
      const tab = await until(() => gBrowser.tabs.find((t) => t.linkedBrowser?.currentURI.spec === url), 4000).catch(() => null)
      const count = gBrowser.tabs.length
      gBrowser.selectedTab = gBrowser.tabs.find((t) => t !== tab)
      const cachedMs = await pick()
      const switched = await until(() => tab && gBrowser.selectedTab === tab, 3000).catch(() => false)
      const same = gBrowser.tabs.length === count
      await dismiss()
      if (tab) gBrowser.removeTab(tab)
      return {
        ok: !!listed && !!tab && switched && same && cachedMs !== false && cachedMs < 150,
        detail: (listed ? "listed in " + listed + " ms, then " + cachedMs + " ms from the cache" : "not listed") + "; " + (tab ? "opened" : "not opened") + "; " + (switched && same ? "switched to its tab" : "did not switch"),
      }`,
  },
  {
    name: "a typed prefix narrows search to tabs, commands or settings, and backspace clears it",
    body: String.raw`${READY}
      const tab = newTab("data:text/html,<title>Zebra scope</title>x")
      await until(() => tab.label === "Zebra scope", 3000).catch(() => false)
      // The palette leaves out the current tab.
      gBrowser.selectedTab = gBrowser.tabs.find((t) => t !== tab)
      press("ctrl+k", document.documentElement)
      await until(paletteOpen)
      const chip = () => shadow().querySelector("[data-scope]")?.textContent ?? ""
      const headings = () => [...shadow().querySelectorAll("[cmdk-group-heading]:not([hidden])")].map((h) => h.textContent)
      const step = async (text) => {
        typeQuery(text)
        await sleep(150)
        return { chip: chip(), first: resultTitles()[0] ?? "", headings: headings() }
      }
      const tabs = await step("@zebra")
      typeQuery("")
      await sleep(50)
      press("backspace")
      await sleep(80)
      const cleared = chip() === ""
      const commands = await step("/sessions")
      typeQuery("")
      await sleep(50)
      press("backspace")
      await sleep(80)
      const settings = await step("$vertical tabs")
      await dismiss()
      gBrowser.removeTab(tab)
      const ok = tabs.chip === "Tabs" && tabs.first.startsWith("Zebra scope") && !tabs.headings.includes("Web and history") && !tabs.headings.includes("Search")
        && cleared && commands.chip === "Commands" && commands.first.startsWith("Sessions")
        && settings.chip === "Settings" && settings.headings.every((h) => h === "Settings")
      return {
        ok,
        detail: "@zebra → " + tabs.chip + ": " + tabs.first + " [" + tabs.headings + "]; " + (cleared ? "cleared" : "not cleared") + "; /sessions → " + commands.chip + ": " + commands.first + "; $vertical tabs → " + settings.chip + ": " + settings.first + " [" + settings.headings + "]",
      }`,
  },
  {
    name: "typing a key finds what it runs",
    body: String.raw`${READY}
      press("ctrl+k", document.documentElement)
      await until(paletteOpen)
      const firstFor = async (text) => {
        typeQuery(text)
        await sleep(150)
        return resultTitles()[0] ?? ""
      }
      const sessions = await firstFor("alt s")
      const plus = await firstFor("Alt + L")
      const chord = await firstFor("ctrl space")
      await dismiss()
      return {
        ok: sessions.startsWith("Sessions") && plus.startsWith("Localhost") && chord !== "" && !chord.startsWith("Search"),
        detail: "alt s → " + sessions + "; Alt + L → " + plus + "; ctrl space → " + chord,
      }`,
  },
  {
    name: "the open key closes the palette and ctrl+j opens actions",
    body: String.raw`${READY}
      press("ctrl+k", document.documentElement)
      await until(paletteOpen)
      typeQuery("settings")
      await until(() => resultTitles().length > 0)
      const panel = () => shadow().querySelectorAll("[cmdk-root]").length > 1
      press("ctrl+j")
      const actions = await until(panel, 2000).catch(() => false)
      press("ctrl+j")
      const backToList = await until(() => !panel(), 2000).catch(() => false)
      press("ctrl+k")
      const closed = await until(() => !paletteOpen(), 2000).catch(() => false)
      if (paletteOpen()) await dismiss()
      return {
        ok: actions && backToList && closed,
        detail: "actions: " + (actions ? "opened" : "not opened") + "; again: " + (backToList ? "closed panel" : "still open") + "; ctrl+k: " + (closed ? "closed palette" : "still open"),
      }`,
  },
  {
    name: "alt+n and ctrl+n target a space and a container, and pressing again clears them",
    body: String.raw`${READY}
      if (gZenWorkspaces.getWorkspaces().length < 2) await gZenWorkspaces.createAndSaveWorkspace("Second")
      const [first, second] = gZenWorkspaces.getWorkspaces()
      await gZenWorkspaces.changeWorkspaceWithID(first.uuid)
      const home = newTab("data:text/html,<title>Home base</title>x")
      const mango = newTab("data:text/html,<title>Mango notes</title>x")
      gBrowser.selectedTab = home
      await sleep(100)
      const chips = () => [...shadow().querySelectorAll("div:has(> [cmdk-input]) ~ span:not([aria-hidden=true])")].map((chip) => chip.textContent)
      press("ctrl+k", document.documentElement)
      await until(paletteOpen)
      press("alt+2")
      const spaceChip = await until(() => chips().find((text) => text.includes(second.name)), 2000).catch(() => "")
      press("alt+2")
      const cleared = await until(() => !chips().length, 2000).catch(() => false)
      press("ctrl+1")
      const containerChip = await until(() => chips()[0], 2000).catch(() => "")
      press("ctrl+1")
      const containerCleared = await until(() => !chips().length, 2000).catch(() => false)
      // With space 2 targeted, Enter on a tab moves it there and follows it.
      press("alt+2")
      typeQuery("Mango notes")
      await sleep(80)
      press("enter")
      await until(() => !paletteOpen(), 2000)
      await sleep(400)
      const moved = mango.getAttribute("zen-workspace-id") === second.uuid && gBrowser.selectedTab === mango && gZenWorkspaces.activeWorkspace === second.uuid
      gBrowser.removeTab(mango)
      gBrowser.removeTab(home)
      await gZenWorkspaces.changeWorkspaceWithID(first.uuid)
      return {
        ok: !!spaceChip && cleared && !!containerChip && containerCleared && moved,
        detail: "space chip " + JSON.stringify(spaceChip) + (cleared ? ", cleared" : ", stuck") + "; container chip " + JSON.stringify(containerChip) + (containerCleared ? ", cleared" : ", stuck") + "; tab " + (moved ? "moved to " + second.name : "not moved"),
      }`,
  },
  {
    name: "ctrl+. records a shortcut in the palette, and a tab gets a jump key",
    body: String.raw`${READY}
      const binding = (id) => JSON.parse(Services.prefs.getStringPref("zencast.config", "{}")).bindings?.[id] ?? []
      try {
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery("Pin or unpin tab")
        await sleep(80)
        press("ctrl+.")
        await until(() => shadow().textContent.includes("Press keys"), 2000)
        press("ctrl+shift+y")
        const recorded = await until(() => binding("pin.toggle")[0] === "ctrl+shift+y", 3000).catch(() => false)
        await dismiss()

        const kiwi = newTab("data:text/html,<title>Kiwi page</title>x")
        const other = newTab("data:text/html,<title>Other</title>x")
        await sleep(100)
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery("Kiwi page")
        await sleep(80)
        press("ctrl+.")
        await until(() => shadow().textContent.includes("Press keys"), 2000)
        press("ctrl+shift+u")
        const jumpId = "jump:url:" + kiwi.linkedBrowser.currentURI.spec
        const bound = await until(() => binding(jumpId)[0] === "ctrl+shift+u", 3000).catch(() => false)
        await dismiss()
        gBrowser.selectedTab = other
        await sleep(100)
        press("ctrl+shift+u", document.documentElement)
        const jumped = await until(() => gBrowser.selectedTab === kiwi, 2000).catch(() => false)
        gBrowser.removeTab(kiwi)
        gBrowser.removeTab(other)
        return {
          ok: recorded && bound && jumped,
          detail: "pin: " + (recorded ? "ctrl+shift+y" : JSON.stringify(binding("pin.toggle"))) + "; jump " + (bound ? "bound" : "not bound") + (jumped ? ", switched to Kiwi page" : ", did not switch"),
        }
      } finally {
        Services.prefs.clearUserPref("zencast.config")
      }`,
  },
  {
    name: "number prefs are edited in the palette through a prompt",
    body: String.raw`${READY}
      const defaults = Services.prefs.getDefaultBranch("")
      const name = defaults.getChildList("zen.").find((pref) => defaults.getPrefType(pref) === Services.prefs.PREF_INT && !/migration|\.version$/.test(pref))
      try {
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery(name)
        const row = await until(() => shadow().querySelector('[cmdk-item][data-value="pref:' + name + '"]'), 3000)
        row.click()
        const input = shadow().querySelector("[cmdk-input]")
        const initial = await until(() => input.value === String(Services.prefs.getIntPref(name)) && input.value, 2000).catch(() => input.value)
        typeQuery("4242")
        await sleep(50)
        press("enter")
        await until(() => !paletteOpen(), 2000)
        const value = Services.prefs.getIntPref(name)
        return { ok: value === 4242 && initial !== "", detail: name + ": prompt started at " + initial + ", saved " + value }
      } finally {
        if (name) Services.prefs.clearUserPref(name)
      }`,
  },
  {
    name: "ctrl+shift+, opens the settings page",
    body: String.raw`${READY}
      press("ctrl+shift+,", document.documentElement)
      const browser = await until(() => gBrowser.selectedBrowser.currentURI.spec.includes("zencast/settings") && gBrowser.selectedBrowser)
      const doc = await until(() => browser.contentDocument?.querySelector("nav a") && browser.contentDocument)
      const nav = [...doc.querySelectorAll("nav a")].map((a) => a.textContent.trim())
      browser.contentWindow.location.hash = "#folders"
      const tree = await until(() => doc.querySelector("[role=tree] [role=treeitem]") && doc.querySelector("[role=tree]"))
      const columns = tree.querySelectorAll(":scope > [role=group]").length
      const spaces = gZenWorkspaces.getWorkspaces().length
      const icon = await until(() => gBrowser.selectedTab.getAttribute("image"), 3000).catch(() => "")
      browser.contentWindow.location.hash = "#settings"
      const tabs = await until(() => [...doc.querySelectorAll("[role=tab]")].some((tab) => tab.textContent.trim() === "Pages") && [...doc.querySelectorAll("[role=tab]")])
      const tabsTab = tabs.find((tab) => tab.textContent.trim() === "Tabs")
      tabsTab.focus()
      const vertical = await until(() => [...doc.querySelectorAll("[role=tabpanel] [role=switch]")].some((s) => s.getAttribute("aria-label") === "Vertical tabs"), 2000).catch(() => false)
      const ok = new Set([...doc.querySelectorAll("nav a")].map((link) => link.hash)).size === nav.length && nav.includes("Site keys") && nav.includes("Site extensions") && columns === spaces && icon.includes("logo") && tabs.length === 8 && vertical
      return { ok, detail: nav.join(", ") + "; " + columns + " space columns; favicon " + (icon.split("/").pop() || "missing") + "; settings tabs " + tabs.map((t) => t.textContent.trim()).join(" ") + (vertical ? "; Vertical tabs under Tabs" : "") }`,
  },
  {
    name: "zencast's card in Sine's mod list opens the settings page",
    body: String.raw`${READY}
      openPreferences("paneSineMods")
      const browser = await until(() => gBrowser.selectedBrowser.currentURI.spec.startsWith("about:preferences") && gBrowser.selectedBrowser)
      const button = await until(() => browser.contentDocument?.querySelector('.sineItem[mod-id="zencast"] .zencast-settings-button'), 10000)
      const title = await until(() => button.getAttribute("title"), 3000).catch(() => "")
      button.click()
      const opened = await until(() => gBrowser.selectedBrowser.currentURI.spec.includes("zencast/settings"), 3000).catch(() => false)
      return { ok: Boolean(opened), detail: "button \"" + title + "\"; " + (opened ? "opened settings" : "settings did not open") }`,
  },
  {
    // Closing a space's first tab leaves Zen's placeholder tab without a browser.
    name: "ctrl+shift+, still opens settings when a tab has no browser",
    body: String.raw`${READY}
      for (const tab of gBrowser.tabs.filter((tab) => tab.linkedBrowser?.currentURI?.spec.includes("zencast/settings"))) gBrowser.removeTab(tab)
      const first = gBrowser.tabs[0]
      gBrowser.selectedTab = gBrowser.addTrustedTab("about:blank", { skipAnimation: true })
      gBrowser.removeTab(first)
      const empty = await until(() => gBrowser.tabs.filter((tab) => tab.linkedBrowser === null).length, 3000).catch(() => 0)
      press("ctrl+shift+,", document.documentElement)
      const opened = await until(() => gBrowser.selectedBrowser.currentURI.spec.includes("zencast/settings"), 3000).catch(() => false)
      return { ok: empty > 0 && Boolean(opened), detail: empty + " tab without a browser; " + (opened ? "opened settings" : "settings did not open") }`,
  },
  {
    name: "bookmarks are found by title and folder, and ctrl+. gives one a key",
    body: String.raw`${READY}
      ${PLACES}
      const url = "https://example.com/quokka-handbook"
      const folder = await PlacesUtils.bookmarks.insert({ parentGuid: PlacesUtils.bookmarks.toolbarGuid, type: PlacesUtils.bookmarks.TYPE_FOLDER, title: "Field notes" })
      await PlacesUtils.bookmarks.insert({ parentGuid: folder.guid, url, title: "Quokka handbook" })
      await sleep(300)
      try {
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery("field notes")
        const byFolder = await until(() => resultTitles().some((title) => title.startsWith("Quokka handbook")), 3000).catch(() => false)
        typeQuery("quokka")
        const first = await until(() => (resultTitles()[0] ?? "").startsWith("Quokka handbook") && resultTitles()[0], 3000).catch(() => resultTitles()[0] ?? "")
        press("ctrl+.")
        await until(() => shadow().textContent.includes("Press keys"), 2000)
        press("ctrl+shift+q")
        const bound = await until(() => JSON.parse(Services.prefs.getStringPref("zencast.config", "{}")).bindings?.["jump:url:" + url]?.[0] === "ctrl+shift+q", 3000).catch(() => false)
        await dismiss()
        press("ctrl+shift+q", document.documentElement)
        const jumped = await until(() => gBrowser.selectedBrowser.currentURI?.spec === url || gBrowser.selectedBrowser.userTypedValue === url, 3000).catch(() => false)
        if (jumped) gBrowser.removeTab(gBrowser.selectedTab)
        return {
          ok: byFolder && first.startsWith("Quokka handbook") && bound && jumped,
          detail: "first row for quokka: " + first.slice(0, 40) + (byFolder ? "; found by folder" : "; not found by folder") + (bound ? "; key bound" : "; key not bound") + (jumped ? ", opens it" : ", did not open"),
        }
      } finally {
        Services.prefs.clearUserPref("zencast.config")
        await PlacesUtils.bookmarks.remove(folder.guid)
      }`,
  },
  {
    name: "a keyword opens its bookmark, and a quick link fills in the query",
    body: String.raw`${READY}
      ${PLACES}
      const template = "https://example.org/search?q=%s"
      const search = await PlacesUtils.bookmarks.insert({ parentGuid: PlacesUtils.bookmarks.unfiledGuid, url: template, title: "Example search" })
      await PlacesUtils.keywords.insert({ keyword: "zq", url: template })
      const dash = await PlacesUtils.bookmarks.insert({ parentGuid: PlacesUtils.bookmarks.unfiledGuid, url: "https://example.net/dash", title: "Dash board" })
      await PlacesUtils.keywords.insert({ keyword: "dsh", url: "https://example.net/dash" })
      await sleep(300)
      const opened = async () => {
        const url = await until(() => {
          const browser = gBrowser.selectedBrowser
          const spec = browser.currentURI?.spec ?? ""
          return spec.startsWith("https://example.") ? spec : (browser.userTypedValue ?? "").startsWith("https://example.") ? browser.userTypedValue : ""
        }, 3000).catch(() => "")
        if (url) gBrowser.removeTab(gBrowser.selectedTab)
        return url
      }
      try {
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery("zq hello world")
        const filled = await until(() => (resultTitles()[0] ?? "").startsWith("hello world") && resultTitles()[0], 2000).catch(() => resultTitles()[0] ?? "")
        press("enter")
        const query = await opened()

        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery("zq")
        await until(() => (resultTitles()[0] ?? "").includes("Type to search"), 2000)
        press("enter")
        await until(() => inputPlaceholder() === "Search", 2000)
        typeQuery("abc")
        await sleep(50)
        press("enter")
        const prompted = await opened()

        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery("dsh")
        const plain = await until(() => (resultTitles()[0] ?? "").startsWith("Dash board") && resultTitles()[0], 2000).catch(() => resultTitles()[0] ?? "")
        await dismiss()
        return {
          ok: query.endsWith("q=hello%20world") && prompted.endsWith("q=abc") && plain.startsWith("Dash board"),
          detail: "zq hello world: " + (query || filled.slice(0, 30)) + "; zq then abc: " + prompted + "; dsh: " + plain.slice(0, 20),
        }
      } finally {
        await PlacesUtils.bookmarks.remove(search.guid)
        await PlacesUtils.bookmarks.remove(dash.guid)
        await PlacesUtils.keywords.remove("zq").catch(() => {})
        await PlacesUtils.keywords.remove("dsh").catch(() => {})
      }`,
  },
  {
    name: "quick links list keywords, keys and search engine keywords together",
    body: String.raw`${READY}
      ${PLACES}
      const { SearchService } = ChromeUtils.importESModule("moz-src:///toolkit/components/search/SearchService.sys.mjs")
      const engine = SearchService.getEngineByName("DuckDuckGo")
      const before = engine.alias
      engine.alias = "dk"
      const page = "https://example.net/quokka-links"
      const mark = await PlacesUtils.bookmarks.insert({ parentGuid: PlacesUtils.bookmarks.unfiledGuid, url: page, title: "Quokka links" })
      await PlacesUtils.keywords.insert({ keyword: "zql", url: page })
      const target = "https://example.org/quokka-jump"
      Services.prefs.setStringPref("zencast.config", JSON.stringify({
        version: 1,
        jumps: [{ kind: "url", target, title: "Quokka jump" }],
        bindings: { ["jump:url:" + target]: ["ctrl+shift+9"] },
      }))
      const headings = () => [...shadow().querySelectorAll("[cmdk-group-heading]:not([hidden])")].map((h) => h.textContent)
      await sleep(300)
      try {
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery("quick links")
        await until(() => (resultTitles()[0] ?? "").startsWith("Quick links"), 2000)
        press("enter")
        const sections = await until(() => headings().includes("Search engines") && headings(), 3000).catch(() => headings())
        const rows = resultTitles()
        const keyword = rows.find((row) => row.startsWith("Quokka links")) ?? ""
        const jump = rows.find((row) => row.startsWith("Quokka jump")) ?? ""
        const duck = rows.find((row) => row.startsWith("DuckDuckGo")) ?? ""
        return {
          ok: sections.join() === "Keywords,Keys,Search engines" && keyword.includes("zql") && jump.includes("Ctrl") && duck.includes("dk"),
          detail: "sections " + sections.join(", ") + " | " + keyword + " | " + jump + " | " + duck,
        }
      } finally {
        await dismiss().catch(() => {})
        engine.alias = before
        Services.prefs.clearUserPref("zencast.config")
        await PlacesUtils.bookmarks.remove(mark.guid)
        await PlacesUtils.keywords.remove("zql").catch(() => {})
      }`,
  },
  {
    name: "a query goes to the preferred AI, ChatGPT by default, and ctrl+shift+enter asks it from any row",
    body: String.raw`${READY}
      const CONFIG = "zencast.config"
      const opened = (host) => {
        const browser = gBrowser.selectedBrowser
        const spec = browser.currentURI?.spec ?? ""
        return spec.startsWith(host) ? spec : (browser.userTypedValue ?? "").startsWith(host) ? browser.userTypedValue : ""
      }
      const askRows = async () => {
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery("plan a quiet weekend")
        const rows = await until(() => resultTitles().some((title) => title.includes("Ask ")) && resultTitles(), 3000).catch(() => resultTitles())
        await dismiss()
        return rows.filter((title) => title.startsWith("plan a quiet weekendAsk "))
      }
      try {
        const fallback = await askRows()
        Services.prefs.setStringPref(CONFIG, JSON.stringify({ version: 1, assistant: "claude" }))
        await sleep(100)
        const chosen = await askRows()
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery("plan a quiet weekend")
        await sleep(80)
        // The first row is selected, not the Ask row.
        const selected = shadow().querySelector("[cmdk-item][aria-selected=true]")?.textContent ?? ""
        press("ctrl+shift+enter")
        const url = await until(() => opened("https://claude.ai/"), 3000).catch(() => "")
        if (url) gBrowser.removeTab(gBrowser.selectedTab)
        const one = (rows, title) => rows.length === 1 && rows[0].includes("Ask " + title)
        return {
          ok: one(fallback, "ChatGPT") && one(chosen, "Claude") && !selected.includes("Ask ") && url === "https://claude.ai/new?q=plan%20a%20quiet%20weekend",
          detail: "default: " + fallback.join(" | ") + "; claude set: " + chosen.join(" | ") + "; ctrl+shift+enter on " + JSON.stringify(selected.slice(0, 40)) + " opened " + (url || "nothing"),
        }
      } finally {
        await dismiss().catch(() => {})
        Services.prefs.clearUserPref(CONFIG)
      }`,
  },
  {
    name: "ask about this page sends the question, the selection and the address to the preferred AI",
    body: String.raw`${READY}
      ${PLACES}
      const page = "https://example.com/ask-page"
      const tab = newTab(page)
      await until(() => gBrowser.selectedBrowser.currentURI?.spec === page, 10000).catch(() => {})
      gBrowser.selectedBrowser.focus()
      goDoCommand("cmd_selectAll")
      await sleep(200)
      const opened = (host) => {
        const browser = gBrowser.selectedBrowser
        const spec = browser.currentURI?.spec ?? ""
        return spec.startsWith(host) ? spec : (browser.userTypedValue ?? "").startsWith(host) ? browser.userTypedValue : ""
      }
      try {
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery("ask about this page")
        await until(() => (resultTitles()[0] ?? "").startsWith("Ask about this page"), 2000)
        await sleep(80)
        press("enter")
        const placeholder = await until(() => inputPlaceholder() === "Question about the selection" && inputPlaceholder(), 2000).catch(() => inputPlaceholder())
        typeQuery("what is this")
        await until(() => (resultTitles()[0] ?? "") === "what is this", 2000)
        await sleep(80)
        press("enter")
        const url = await until(() => opened("https://chatgpt.com/"), 3000).catch(() => "")
        const prompt = new URL(url || "https://x/").searchParams.get("q")
        return {
          ok: placeholder === "Question about the selection" && (prompt ?? "").startsWith("what is this\n\n> ") && prompt.includes("domain") && prompt.endsWith("\n\nFrom " + page),
          detail: "placeholder " + placeholder + "; ChatGPT got " + JSON.stringify(prompt),
        }
      } finally {
        await dismiss().catch(() => {})
        if (opened("https://chatgpt.com/")) gBrowser.removeTab(gBrowser.selectedTab)
        if (tab.isConnected) gBrowser.removeTab(tab)
      }`,
  },
  {
    name: "ctrl+b fills a bookmark's name, folder and keyword, then edits it",
    body: String.raw`${READY}
      ${PLACES}
      const url = "https://example.com/zencast-ctrl-b"
      const tab = newTab(url)
      await until(() => gBrowser.selectedBrowser.currentURI?.spec === url, 10000).catch(() => {})
      await sleep(200)
      try {
        press("ctrl+b", document.documentElement)
        await until(paletteOpen, 2000)
        const initial = shadow().querySelector("[cmdk-input]").value
        typeQuery("Ctrl B test")
        await sleep(50)
        press("enter")
        await until(() => inputPlaceholder() === "Folder", 2000)
        typeQuery("other bookmarks")
        await until(() => (resultTitles()[0] ?? "").startsWith("Other bookmarks"), 2000)
        press("enter")
        await until(() => inputPlaceholder().startsWith("Keyword"), 2000)
        typeQuery("cbt")
        await sleep(50)
        const label = resultTitles()[0] ?? ""
        press("enter")
        await until(() => !paletteOpen(), 2000)
        const saved = await poll(() => PlacesUtils.bookmarks.fetch({ url }))
        const keyword = await PlacesUtils.keywords.fetch({ url })
        await sleep(300)

        press("ctrl+b", document.documentElement)
        await until(paletteOpen, 2000)
        const fields = await until(() => resultTitles().length >= 5 && resultTitles(), 2000).catch(() => resultTitles())
        shadow().querySelector('[cmdk-item][data-value="bookmark-edit-delete"]').click()
        await until(() => !paletteOpen(), 2000)
        const removed = await poll(async () => !(await PlacesUtils.bookmarks.fetch({ url })))

        // Zen's bookmarks sidebar command no longer shows Ctrl+B, which Zencast now owns.
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery("bookmark show sidebar")
        const sidebar = await until(() => resultTitles().find((title) => title.startsWith("Bookmark show sidebar")), 2000).catch(() => "")
        await dismiss()
        const ok = initial !== "" && label.includes("cbt") && saved?.title === "Ctrl B test" && saved?.parentGuid === PlacesUtils.bookmarks.unfiledGuid &&
          keyword?.keyword === "cbt" && fields.some((title) => title.startsWith("Keyword")) && removed && sidebar !== "" && !sidebar.endsWith("CtrlB")
        return {
          ok,
          detail: "name from \"" + initial.slice(0, 20) + "\" to " + saved?.title + " in " + saved?.parentGuid + ", keyword " + keyword?.keyword + "; edit rows " + fields.length + (removed ? ", removed" : ", not removed") + "; sidebar row: " + sidebar,
        }
      } finally {
        gBrowser.removeTab(tab)
        const left = await PlacesUtils.bookmarks.fetch({ url })
        if (left) await PlacesUtils.bookmarks.remove(left.guid)
        await PlacesUtils.keywords.remove("cbt").catch(() => {})
      }`,
  },
  {
    name: "bookmarks are browsed by folder, moved, edited and deleted with undo",
    body: String.raw`${READY}
      ${PLACES}
      const { bookmarks: api, keywords } = PlacesUtils
      const shelf = await api.insert({ parentGuid: api.toolbarGuid, type: api.TYPE_FOLDER, title: "Zc shelf" })
      const inner = await api.insert({ parentGuid: shelf.guid, type: api.TYPE_FOLDER, title: "Zc inner" })
      const one = await api.insert({ parentGuid: shelf.guid, url: "https://example.com/shelf-one", title: "Shelf one" })
      const two = await api.insert({ parentGuid: shelf.guid, url: "https://example.com/shelf-two", title: "Shelf two" })
      await keywords.insert({ keyword: "sh1", url: "https://example.com/shelf-one" })
      await sleep(300)
      const undo = async () => (await until(() => document.getElementById("zencast-toast-action"), 2000)).doCommand()
      const pick = async (query, view) => {
        typeQuery(query)
        await until(() => (resultTitles()[0] ?? "").toLowerCase().startsWith(query), 2000)
        await sleep(80)
        press("enter")
        if (view) await until(() => inputPlaceholder() === view, 2000)
      }
      const closed = (step) => until(() => !paletteOpen(), 2000).catch(() => {
        throw new Error("palette stayed open after " + step + ": " + inputPlaceholder() + " | " + resultTitles().slice(0, 3).join(" | "))
      })
      // Waits a frame after the row shows, so the palette has selected it before a key acts on it.
      const select = async (query) => {
        typeQuery(query)
        await until(() => (resultTitles()[0] ?? "").toLowerCase().startsWith(query), 2000)
        await sleep(80)
      }
      const before = gBrowser.tabs.length
      try {
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        await pick("browse bookmarks", "Folder")
        await pick("bookmarks toolbar", "Search Bookmarks toolbar")
        typeQuery("zc shelf")
        const summary = await until(() => resultTitles().find((title) => title.startsWith("Zc shelf")), 2000).catch(() => "")
        press("enter")
        await until(() => inputPlaceholder() === "Search Zc shelf", 2000)
        const order = await until(() => resultTitles().length === 3 && resultTitles(), 2000).catch(() => resultTitles())

        await select("shelf one")
        press("ctrl+m")
        await until(() => inputPlaceholder() === "Folder", 2000)
        typeQuery("zc inner")
        await until(() => (resultTitles()[0] ?? "").startsWith("Zc inner"), 2000)
        await sleep(80)
        press("enter")
        await closed("move")
        const moved = await poll(async () => (await api.fetch(one.guid))?.parentGuid === inner.guid)
        const movedTo = (await api.fetch(one.guid))?.parentGuid
        await undo()
        const back = await poll(async () => {
          const now = await api.fetch(one.guid)
          return now?.parentGuid === shelf.guid && now.index === one.index
        })

        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        await select("shelf one")
        press("ctrl+e")
        await until(() => resultTitles().some((title) => title.startsWith("URL")), 2000)
        shadow().querySelector('[cmdk-item][data-value="bookmark-edit-url"]').click()
        await until(() => inputPlaceholder().startsWith("URL"), 2000)
        typeQuery("example.com/shelf-uno")
        await sleep(50)
        press("enter")
        await closed("url")
        const renamed = await poll(async () => (await api.fetch(one.guid))?.url.href === "https://example.com/shelf-uno")
        const keyword = await poll(async () => (await keywords.fetch("sh1"))?.url.href === "https://example.com/shelf-uno")

        await sleep(300)
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        await select("shelf two")
        press("ctrl+shift+backspace")
        await closed("delete")
        const deleted = await poll(async () => !(await api.fetch(two.guid)))
        await undo()
        const restored = await poll(async () => {
          const found = await api.fetch({ url: "https://example.com/shelf-two" })
          return found?.parentGuid === shelf.guid && found.index === two.index
        })

        await sleep(300)
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        await pick("browse bookmarks", "Folder")
        await pick("bookmarks toolbar", "Search Bookmarks toolbar")
        await select("zc shelf")
        press("ctrl+enter")
        const opened = await until(() => gBrowser.tabs.length === before + 2, 3000).catch(() => false)

        const ok = summary.includes("1 folder · 2 bookmarks") && ["Zc inner", "Shelf one", "Shelf two"].every((title, i) => order[i]?.startsWith(title)) && moved && back && renamed && keyword && deleted && restored && opened
        return {
          ok,
          detail: "row: " + summary + "; order " + order.map((title) => title.slice(0, 9)).join(", ") + (moved ? "; moved" : "; not moved, went to " + movedTo) + (back ? ", undone in place" : ", not undone") +
            (renamed ? "; URL changed" : "; URL unchanged") + (keyword ? " with its keyword" : ", keyword left behind") +
            (deleted ? "; deleted" : "; not deleted") + (restored ? ", restored in place" : ", not restored") + (opened ? "; opened all" : "; open all opened " + (gBrowser.tabs.length - before)),
        }
      } finally {
        await dismiss().catch(() => {})
        while (gBrowser.tabs.length > before) gBrowser.removeTab(gBrowser.tabs.at(-1))
        await api.remove(shelf.guid)
        await keywords.remove("sh1").catch(() => {})
      }`,
  },
  {
    name: "clean up closes week-old tabs into a bookmark folder, and undo brings them back",
    body: String.raw`${READY}
      ${PLACES}
      const principal = Services.scriptSecurityManager.getSystemPrincipal()
      const { E10SUtils } = ChromeUtils.importESModule("resource://gre/modules/E10SUtils.sys.mjs")
      const old = ["https://example.com/stale-one", "https://example.com/stale-two"].map((url, i) => {
        const tab = gBrowser.addTab(url, { triggeringPrincipal: principal, inBackground: true, createLazyBrowser: true, title: "Stale " + (i + 1) })
        // Asleep tabs get their title from SessionStore, as after a restart.
        const lastAccessed = Date.now() - (9 + i) * 24 * 60 * 60 * 1000
        SessionStore.setTabState(tab, JSON.stringify({ entries: [{ url, title: "Stale " + (i + 1), triggeringPrincipal_base64: E10SUtils.serializePrincipal(principal) }], lastAccessed }))
        tab.updateLastAccessed(lastAccessed)
        return tab
      })
      const before = gBrowser.tabs.length
      const staleOpen = () => gBrowser.tabs.filter((tab) => tab.linkedBrowser?.currentURI?.spec.includes("/stale-")).length
      try {
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery("clean up tabs")
        await until(() => (resultTitles()[0] ?? "").startsWith("Clean up tabs"), 2000)
        await sleep(80)
        press("enter")
        await until(() => inputPlaceholder() === "Tab", 2000)
        const rows = await until(() => resultTitles().length >= 3 && resultTitles(), 2000).catch(() => resultTitles())
        press("enter")
        await until(() => !paletteOpen(), 2000)
        const closed = await poll(() => staleOpen() === 0)
        const folder = await poll(async () => {
          const found = await PlacesUtils.bookmarks.search({ url: "https://example.com/stale-two" })
          return found[0]?.title === "Stale 2" && found[0].parentGuid
        })
        const toast = await until(() => toastText().includes("Closed") && toastText(), 2000).catch(() => toastText())
        ;(await until(() => document.getElementById("zencast-toast-action"), 2000)).doCommand()
        const back = await poll(() => staleOpen() === 2 && gBrowser.tabs.some((tab) => tab.label === "Stale 1" && tab.hasAttribute("pending")))
        const gone = await poll(async () => !(await PlacesUtils.bookmarks.fetch(folder ?? "")))
        // A tab opened asleep keeps the label "New Tab" in a headless Zen, so rows are told apart by URL.
        const ok = rows[0]?.startsWith("Close 2 tabs") && rows[1]?.includes("stale-two") && rows[2]?.includes("stale-one") && closed && !!folder && back && gone
        return {
          ok,
          detail: "rows " + rows.map((row) => row.slice(0, 12)).join(" | ") + (closed ? "; closed" : "; not closed") + (folder ? ", bookmarked" : ", no folder") +
            "; toast: " + toast + (back ? "; undo reopened them" : "; undo did not reopen") + (gone ? ", folder removed" : ", folder kept"),
        }
      } finally {
        await dismiss().catch(() => {})
        for (const tab of gBrowser.tabs.filter((tab) => tab.linkedBrowser?.currentURI?.spec.includes("/stale-"))) gBrowser.removeTab(tab)
        for (const group of await PlacesUtils.bookmarks.search({ title: "Tab cleanup" })) await PlacesUtils.bookmarks.remove(group.guid)
      }`,
  },
  {
    name: "starter quick links fill a folder and keep a keyword already taken",
    body: String.raw`${READY}
      ${PLACES}
      const mine = "https://example.com/my-gh?q=%s"
      const own = await PlacesUtils.bookmarks.insert({ parentGuid: PlacesUtils.bookmarks.unfiledGuid, url: mine, title: "My gh" })
      await PlacesUtils.keywords.insert({ keyword: "gh", url: mine })
      await sleep(300)
      try {
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery("Add starter quick links")
        await until(() => (resultTitles()[0] ?? "").startsWith("Add starter quick links"), 2000)
        press("enter")
        const yt = await poll(() => PlacesUtils.keywords.fetch("yt"))
        const gh = await PlacesUtils.keywords.fetch("gh")
        const toast = await until(() => toastText(), 2000).catch(() => "")
        return {
          ok: !!yt && yt.url.href.startsWith("https://www.youtube.com/") && gh?.url.href === mine,
          detail: toast + "; gh still " + (gh?.url.href ?? "missing"),
        }
      } finally {
        await PlacesUtils.bookmarks.remove(own.guid)
        for (const folder of await PlacesUtils.bookmarks.search({ title: "Quick links" })) await PlacesUtils.bookmarks.remove(folder.guid)
        for (const keyword of ["gh", "yt", "wiki", "mdn", "npm", "maps", "gpt", "claude", "cf"]) await PlacesUtils.keywords.remove(keyword).catch(() => {})
      }`,
  },
  {
    name: "a site set to always open in a container moves there, and so does its next tab",
    body: String.raw`${READY}
      ${PLACES}
      const onSite = (path) => gBrowser.tabs.filter((tab) => tab.linkedBrowser?.currentURI?.spec === "https://example.com/" + path)
      const tab = newTab("https://example.com/site-rule")
      await until(() => gBrowser.selectedBrowser.currentURI?.spec === "https://example.com/site-rule", 10000).catch(() => {})
      try {
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery("always open this site")
        await until(() => (resultTitles()[0] ?? "").startsWith("Always open this site"), 2000)
        await sleep(80)
        press("enter")
        await until(() => inputPlaceholder() === "Container", 2000)
        const first = await until(() => resultTitles()[0], 2000).catch(() => "")
        press("enter")
        await until(() => !paletteOpen(), 2000)
        const rule = await poll(() => JSON.parse(Services.prefs.getStringPref("zencast.config", "{}")).siteContainers?.["example.com"])
        const moved = await poll(() => onSite("site-rule").length === 1 && onSite("site-rule")[0].userContextId === rule)

        gBrowser.selectedTab = gBrowser.addTab("https://example.com/next", { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() })
        const next = await poll(() => onSite("next").length === 1 && onSite("next")[0].userContextId === rule, 10000)
        return {
          ok: rule > 0 && moved && next,
          detail: "picked " + first + " → rule " + rule + (moved ? "; this tab moved" : "; this tab stayed") + (next ? "; next tab opened in it" : "; next tab in " + onSite("next").map((t) => t.userContextId).join(",")),
        }
      } finally {
        await dismiss().catch(() => {})
        Services.prefs.clearUserPref("zencast.config")
        for (const open of [...onSite("site-rule"), ...onSite("next")]) gBrowser.removeTab(open)
        if (tab.isConnected) gBrowser.removeTab(tab)
      }`,
  },
  {
    name: "google account containers read Google's real list and leave the cookie jar alone",
    body: String.raw`${READY}
      // A stand-in cookie makes the request go out; Google answers with an empty list for it.
      const jar = () => Services.cookies.getCookiesWithOriginAttributes("{}", "google.com").map((c) => c.name + "=" + c.value).sort().join("; ")
      Services.cookies.add(".google.com", "/", "SID", "zencast-test", true, false, false, Date.now() + 600000, {}, Ci.nsICookie.SAMESITE_NONE, Ci.nsICookie.SCHEME_HTTPS, false)
      const before = jar()
      try {
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery("Google account containers")
        await until(() => (resultTitles()[0] ?? "").startsWith("Google account containers"), 2000)
        press("enter")
        const toast = await until(() => toastText().includes("Google") && toastText(), 8000).catch(() => toastText())
        const after = jar()
        return {
          ok: toast.includes("No Google accounts signed in") && after === before,
          detail: "toast: " + toast + (after === before ? "; cookie jar unchanged" : "; cookie jar changed: " + after.slice(0, 80)),
        }
      } finally {
        Services.cookies.remove(".google.com", "SID", "/", {})
        Services.prefs.clearUserPref("zencast.googleAccounts")
      }`,
  },
  {
    name: "a custom site extension runs its JS with the site API, leads the palette on its site and stops when turned off there",
    body: String.raw`${READY}
      const CONFIG = "zencast.config"
      const probe = {
        id: "kiwi-probe",
        title: "Kiwi probe",
        matches: ["127.0.0.1"],
        css: "body { color: rgb(1, 2, 3) }",
        js: "document.title = 'probe ' + typeof site.keys + ' ' + typeof ChromeUtils + ' ' + getComputedStyle(document.body).color; site.onCleanup(() => { document.title = 'stopped' })",
        on: true,
      }
      try {
        Services.prefs.setStringPref(CONFIG, JSON.stringify({ version: 1, sites: { off: [], custom: [probe] } }))
        const tab = newTab("http://127.0.0.1:${LOCAL_PORT}/")
        const title = () => tab.linkedBrowser.contentTitle
        const ran = await until(() => title().startsWith("probe") && title(), 10000).catch(() => title())
        gBrowser.selectedBrowser.focus()
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        const first = await until(() => resultTitles()[0], 3000).catch(() => "")
        press("enter")
        const stopped = await until(() => title() === "stopped", 3000).catch(() => false)
        const off = JSON.parse(Services.prefs.getStringPref(CONFIG)).sites.custom[0].on === false
        await dismiss()
        gBrowser.removeTab(tab)
        return {
          ok: ran === "probe function object rgb(1, 2, 3)" && first.startsWith("Kiwi probe") && stopped && off,
          detail: "ran: " + ran + " | first row: " + first + " | " + (stopped ? "stopped" : "still running") + (off ? ", saved off" : ""),
        }
      } finally {
        Services.prefs.clearUserPref(CONFIG)
      }`,
  },
  {
    name: "chatgpt prompt navigator lists every prompt from the API, jumps on Shift+Up/Down to rendered and unrendered ones, and opens its list on Shift+Left",
    body: String.raw`${READY}
      // The test profile resolves chatgpt.com to the local server, over plain http.
      const PREFS = { "network.dns.localDomains": "chatgpt.com", "network.stricttransportsecurity.preloadlist": false, "dom.security.https_first": false, "dom.security.https_first_schemeless": false }
      for (const [name, value] of Object.entries(PREFS)) typeof value === "string" ? Services.prefs.setStringPref(name, value) : Services.prefs.setBoolPref(name, value)
      const arrow = (name) => {
        const tip = Cc["@mozilla.org/text-input-processor;1"].createInstance(Ci.nsITextInputProcessor)
        tip.beginInputTransactionForTests(window)
        const shift = new KeyboardEvent("", { key: "Shift", code: "ShiftLeft", keyCode: 16 })
        const key = new KeyboardEvent("", { key: "Arrow" + name, code: "Arrow" + name, keyCode: { Left: 37, Up: 38, Right: 39, Down: 40 }[name] })
        tip.keydown(shift)
        tip.keydown(key)
        tip.keyup(key)
        tip.keyup(shift)
      }
      const tab = newTab("http://chatgpt.com:${LOCAL_PORT}/c/${CHAT_ID}")
      const state = () => {
        try {
          return JSON.parse(tab.linkedBrowser.contentTitle)
        } catch {
          return null
        }
      }
      // A prompt's top lands 16px under the 52px header: prompt i at 900i - 16, and prompt 5 right after
      // prompt 4's short turn at 3756. Just after the first landing, 1000px of older turns load above,
      // so every top after it is 1000 lower.
      const settled = (top) => until(() => Math.abs((state()?.top ?? -1) - top) <= 2 && state(), 4000).catch(() => state())
      try {
        // Opened at the end, the API's six prompts show; the one after the end doesn't. The rail comes
        // back after the page drops it.
        const ready = await until(() => state()?.dropped && state().rows === 6 && state(), 10000).catch(() => state())
        gBrowser.selectedBrowser.focus()
        await sleep(200)
        arrow("Up")
        const one = await settled(4756)
        arrow("Up")
        const two = await settled(4584)
        const landed = await until(() => state()?.landed, 2000).catch(() => false)
        // Prompt 5 starts just below the landed prompt 4; Up still moves on to prompt 3.
        arrow("Up")
        const three = await settled(3684)
        arrow("Down")
        const back = await settled(4584)
        // Three quick presses chain to prompt 1, which isn't rendered when the glide starts.
        for (let i = 0; i < 3; i++) {
          arrow("Up")
          await sleep(30)
        }
        const far = await settled(1884)
        const farLanded = await until(() => state()?.landed, 2000).catch(() => false)
        arrow("Left")
        const opened = await until(() => state()?.open && state(), 2000).catch(() => state())
        arrow("Right")
        const closed = await until(() => state() && !state().open, 2000).catch(() => false)
        // Switching chats keeps none of the last chat's prompts, though the page still shows them for
        // a moment and the new chat's API fails.
        const other = newTab("http://chatgpt.com:${LOCAL_PORT}/c/${CHAT_ID}?switch")
        const otherState = () => {
          try {
            return JSON.parse(other.linkedBrowser.contentTitle)
          } catch {
            return null
          }
        }
        const switched = await until(() => otherState()?.rows === 1 && otherState(), 6000).catch(() => otherState())
        await sleep(600)
        const after = otherState()
        gBrowser.removeTab(other)
        const clean = switched?.rows === 1 && after?.rows === 1 && after.label === "Another chat"
        Services.prefs.setStringPref("zencast.config", JSON.stringify({ version: 1, sites: { off: ["chatgpt.prompts"], custom: [] } }))
        const removed = await until(() => state()?.rows === -1, 3000).catch(() => false)
        return {
          ok: ready?.rows === 6 && ready.rendered < 6 && ready.active === 5 && one?.active === 5 && two?.active === 4 && landed && Math.abs(three?.top - 3684) <= 2 && three.active === 3 && Math.abs(back?.top - 4584) <= 2 && back.active === 4 && Math.abs(far?.top - 1884) <= 2 && far?.active === 1 && far.rows === 6 && farLanded && opened?.open && ready.label.endsWith("…") && closed && clean && removed && ready.imageLabel === "Image",
          detail: "rows " + ready?.rows + " with " + ready?.rendered + " rendered, active " + ready?.active + " (" + ready?.label + "), image prompt " + ready?.imageLabel + " | tops " + [one?.top, two?.top, three?.top, back?.top, far?.top].join(" → ") + " active " + [one?.active, two?.active, three?.active, back?.active, far?.active].join(",") + (farLanded ? " | landed far" : " | far not landed")
            + (landed ? " | landed" : " | no landing") + " | list " + (opened?.open ? "opened" : "stayed shut") + (closed ? ", closed" : ", stuck open") + " | after a switch rows " + switched?.rows + "→" + after?.rows + " (" + after?.label + ")" + (removed ? " | removed when off" : " | still shown when off"),
        }
      } finally {
        gBrowser.removeTab(tab)
        Services.prefs.clearUserPref("zencast.config")
        for (const name of Object.keys(PREFS)) Services.prefs.clearUserPref(name)
      }`,
  },
  {
    name: "ctrl+alt+c on ChatGPT copies every prompt and answer as Markdown, without thinking and tools, and leaves the clipboard alone when ChatGPT refuses",
    body: String.raw`${READY}
      const PREFS = { "network.dns.localDomains": "chatgpt.com", "network.stricttransportsecurity.preloadlist": false, "dom.security.https_first": false, "dom.security.https_first_schemeless": false }
      for (const [name, value] of Object.entries(PREFS)) typeof value === "string" ? Services.prefs.setStringPref(name, value) : Services.prefs.setBoolPref(name, value)
      const chord = () => {
        const tip = Cc["@mozilla.org/text-input-processor;1"].createInstance(Ci.nsITextInputProcessor)
        tip.beginInputTransactionForTests(window)
        const keys = [["Control", "ControlLeft", 17], ["Alt", "AltLeft", 18], ["c", "KeyC", 67]].map(([key, code, keyCode]) => new KeyboardEvent("", { key, code, keyCode }))
        for (const key of keys) tip.keydown(key)
        for (const key of keys.reverse()) tip.keyup(key)
      }
      const clip = () => navigator.clipboard.readText().catch((e) => "unreadable: " + e)
      const opened = []
      const open = async (id) => {
        const tab = newTab("http://chatgpt.com:${LOCAL_PORT}/c/" + id)
        opened.push(tab)
        await until(() => tab.linkedBrowser.contentTitle === "Kiwi dev server ${LOCAL_PORT}", 8000)
        gBrowser.selectedBrowser.focus()
        await sleep(300)
      }
      try {
        await open("${COPY_CHAT_ID}")
        chord()
        const pasteable = await until(() => Services.clipboard.hasDataMatchingFlavors(["application/x-moz-nativeimage", "image/png"], Services.clipboard.kGlobalClipboard), 5000).catch(() => false)
        const done = await until(() => toastText().includes("Copied chat") && toastText(), 5000).catch(() => toastText())
        const text = await clip()
        const path = /\(<(.+)>\)/.exec(text)?.[1] ?? ""
        const inDownloads = path.startsWith(Services.prefs.getStringPref("browser.download.dir").replaceAll("\\", "/")) && path.endsWith("/Zencast/Numbats/01 numbat.png")
        const bytes = await IOUtils.read(path.replaceAll("/", Services.appinfo.OS === "WINNT" ? "\\" : "/")).then((data) => data.length).catch((e) => String(e))
        await open("${OTHER_CHAT_ID}")
        chord()
        const refused = await until(() => toastText().includes("limiting") && toastText(), 5000).catch(() => toastText())
        const kept = (await clip()) === text
        const expected = ${JSON.stringify(
          [
            "# Numbats",
            "## You\n\n![numbat.jpg](<IMAGE>)\n\nWhat is this?\n\nLine two",
            "## ChatGPT\n\nA numbat ([Zoo](https://zoo.example/numbat)), also seen in Perth. Eats termites ([Park](https://park.example/)).\n\nDiet\n\n| food | Share |\n| --- | ---: |\n| Termites | 95% |\n\n```html\n<card>{kept}</card>\n```",
            "## You\n\nThanks",
            "## ChatGPT\n\nAny time.",
          ].join("\n\n---\n\n") + "\n",
        )}
        return {
          ok: text === expected.replace("IMAGE", path) && inDownloads && bytes === ${NUMBAT_PNG.length} && pasteable && done.includes("2 prompts, 1 image") && refused.includes("limiting") && kept,
          detail: "toast: " + done + " | " + (text === expected.replace("IMAGE", path) ? "exact copy" : JSON.stringify(text)) + " | image " + bytes + " bytes at " + path + (pasteable ? ", on the clipboard first" : ", never on the clipboard") + " | refused: " + refused + (kept ? ", clipboard kept" : ", clipboard changed"),
        }
      } finally {
        for (const tab of opened) gBrowser.removeTab(tab)
        for (const name of Object.keys(PREFS)) Services.prefs.clearUserPref(name)
      }`,
  },
  {
    name: "mod overlap finds mods on Zencast's keys and turns one off through Sine",
    body: String.raw`${READY}
      const utils = ChromeUtils.importESModule("chrome://userscripts/content/core/utils.sys.mjs").default
      const fake = async (id, name, files) => {
        const folder = utils.getModFolder(id)
        await IOUtils.makeDirectory(folder, { ignoreExisting: true })
        for (const [file, text] of Object.entries(files)) await IOUtils.writeUTF8(PathUtils.join(folder, file), text)
        const mods = await utils.getMods()
        mods[id] = { id, name, enabled: true }
        await IOUtils.writeJSON(utils.modsDataFile, mods)
      }
      // A live shortcut setting wins over the default in its script; a mod without one is read from its script.
      await fake("zc-pinner", "Fake pinner", {
        "pinner.uc.js": 'const DEFAULT = "Ctrl+K"; Services.prefs.getStringPref("zc.pinner.shortcut", DEFAULT)',
        "preferences.json": JSON.stringify([{ type: "string", property: "zc.pinner.shortcut", defaultValue: "Ctrl+K" }]),
      })
      Services.prefs.setStringPref("zc.pinner.shortcut", "Alt+P")
      await fake("zen-tab-palette", "Fake tab palette", { "palette.uc.js": 'const OPEN = "Ctrl+K"; const HINT = "Ctrl+Enter"' })
      try {
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery("Mod overlap")
        await until(() => (resultTitles()[0] ?? "").startsWith("Mod overlap"), 2000)
        press("enter")
        const rows = await until(() => resultTitles().length >= 2 && resultTitles()[0].startsWith("Fake") && resultTitles(), 4000).catch(() => resultTitles())
        press("enter")
        let disabled = false
        for (let i = 0; i < 40 && !disabled; i++) {
          disabled = (await utils.getMods())["zc-pinner"]?.enabled === false
          if (!disabled) await sleep(50)
        }
        const toast = await until(() => toastText().includes("Turned off") && toastText(), 2000).catch(() => toastText())
        const pinner = rows.find((row) => row.startsWith("Fake pinner")) ?? ""
        const palette = rows.find((row) => row.startsWith("Fake tab palette")) ?? ""
        // "*" lists every mod, off ones too, and Enter turns one back on in place.
        await until(() => !paletteOpen(), 2000).catch(() => dismiss())
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        typeQuery("*fake pin")
        const listed = await until(() => (resultTitles()[0] ?? "").startsWith("Fake pinnerOff") && resultTitles()[0], 4000).catch(() => resultTitles()[0] ?? "")
        press("enter")
        const shown = await until(() => (resultTitles()[0] ?? "").startsWith("Fake pinnerOn") && resultTitles()[0], 4000).catch(() => resultTitles()[0] ?? "")
        const enabled = (await utils.getMods())["zc-pinner"]?.enabled === true
        await dismiss()
        return {
          ok: pinner.includes("Same key as Pin or unpin tab") && !pinner.includes("Open Zencast") && palette.includes("Same key as Open Zencast") && disabled
            && listed.startsWith("Fake pinnerOff") && shown.startsWith("Fake pinnerOn") && enabled,
          detail: "pinner: " + pinner + " | palette: " + palette + " | " + (disabled ? "turned off" : "still on") + "; toast: " + toast + " | *fake pin: " + listed + " → " + shown,
        }
      } finally {
        const mods = await utils.getMods()
        for (const id of ["zc-pinner", "zen-tab-palette"]) {
          delete mods[id]
          await IOUtils.remove(utils.getModFolder(id), { recursive: true, ignoreAbsent: true })
        }
        await IOUtils.writeJSON(utils.modsDataFile, mods)
        Services.prefs.clearUserPref("zc.pinner.shortcut")
      }`,
  },
]

// A ChatGPT-shaped chat for the prompt navigator: an inner scroller under a sticky header, six
// prompts (the second with an image above its words, the fourth only an image) 900px apart except prompt 4, whose short turn puts prompt 5 just below it, and ChatGPT's
// padding under the last turn. Like ChatGPT, it loads older turns above just after a jump lands,
// without scroll anchoring, which moves the landed prompt down unless the navigator holds it. Like ChatGPT, it opens at the end and renders only the turns near the screen,
// a frame after a scroll; the full chat comes from the API routes below, with one more prompt after
// the end that the page never shows, as ChatGPT's API sometimes has. The page reports the navigator's
// state in its title for the scenario to read.
const CHAT_PROMPTS = Array.from({ length: 6 }, (_, i) => ({ id: `t${i}`, text: `Prompt ${i} about quokkas, wombats and numbats living together` }))
const IMAGE_PROMPT_ID = "t3"
const CHAT_FIXTURE = `<!doctype html><html class="light"><title>chat</title>
<style>body { margin: 0 } #scroller { position: fixed; inset: 0; overflow-y: auto; overflow-anchor: none } #older { height: 1000px } #page-header { position: sticky; top: 0; height: 52px; background: #fff } .turn { height: 900px } .turn.short { height: 120px } h4 { position: absolute; margin: 0 } .image { display: block; width: 80px; height: 80px } #scroller::after { content: ""; display: block; height: 600px }</style>
<div id="scroller"><div id="page-header"></div>${CHAT_PROMPTS.map((_, i) => `<div class="turn${i === 4 ? " short" : ""}"></div>`).join("")}</div>
<script>
  const prompts = ${JSON.stringify(CHAT_PROMPTS)}
  const turns = [...document.querySelectorAll(".turn")]
  let switched = false
  const renderNear = () => !switched && turns.forEach((turn, i) => {
    const near = turn.offsetTop < scroller.scrollTop + scroller.clientHeight + 200 && turn.offsetTop + turn.offsetHeight > scroller.scrollTop - 200
    if (near && !turn.firstChild) turn.innerHTML = '<div data-turn-key="' + prompts[i].id + '"><h4 data-conversation-role="user"></h4><div>' + (i === 1 || i === 3 ? '<button class="image"><img></button>' : "") + (i === 3 ? "" : '<div data-user-message-bubble="true"><div class="whitespace-pre-wrap">' + prompts[i].text + "</div></div>") + '</div><p>Answer</p></div>'
    if (!near && turn.firstChild) turn.replaceChildren()
  })
  scroller.scrollTop = scroller.scrollHeight
  renderNear()
  scroller.addEventListener("scroll", () => requestAnimationFrame(renderNear))
  // Like ChatGPT re-rendering the document after a failed hydration (Dark Reader causes one), drop
  // what it doesn't own from <html> once the rail is up.
  let dropped = false
  const drop = setInterval(() => {
    if (document.querySelectorAll(".zc-pn-item").length < 6) return
    clearInterval(drop)
    for (const node of [...document.documentElement.children]) if (node !== document.head && node !== document.body) node.remove()
    dropped = true
  }, 20)
  // ?switch: like ChatGPT, move to another chat's address first and swap the turns a moment later.
  if (location.search === "?switch") {
    const go = setInterval(() => {
      if (document.querySelectorAll(".zc-pn-item").length < 6) return
      clearInterval(go)
      history.pushState(null, "", "/c/${OTHER_CHAT_ID}")
      document.body.append(document.createElement("div"))
      setTimeout(() => {
        switched = true
        turns.forEach((turn) => turn.replaceChildren())
        turns[0].innerHTML = '<div data-turn-key="other-1"><div data-user-message-bubble="true"><div class="whitespace-pre-wrap">Another chat</div></div></div>'
      }, 400)
    }, 20)
  }
  const loadOlder = setInterval(() => {
    if (!document.querySelector(".zc-pn-landed")) return
    clearInterval(loadOlder)
    setTimeout(() => {
      document.querySelector("#page-header").after(Object.assign(document.createElement("div"), { id: "older" }))
      renderNear()
    }, 300)
  }, 20)
  setInterval(() => {
    const rail = document.querySelector(".zc-pn")
    const rows = rail ? [...rail.querySelectorAll(".zc-pn-item")] : []
    document.title = JSON.stringify({
      top: Math.round(scroller.scrollTop),
      dropped,
      rendered: document.querySelectorAll("[data-turn-key]").length,
      rows: rail ? rows.length : -1,
      open: !!rail && rail.hasAttribute("data-open"),
      active: rows.findIndex((row) => row.hasAttribute("data-active")),
      label: rail?.querySelector(".zc-pn-label")?.textContent ?? "",
      imageLabel: rows[3]?.querySelector(".zc-pn-label")?.textContent ?? "",
      landed: !!document.querySelector(".zc-pn-landed"),
    })
  }, 50)
</script>`

/** The fixture chat as ChatGPT's API returns it: a tree from the root to `current_node`, with a hidden system turn. */
function chatConversation() {
  const mapping: Record<string, { message: unknown; parent: string | null }> = { root: { message: { id: "root", author: { role: "system" }, content: { parts: [""] }, metadata: { is_visually_hidden_from_conversation: true } }, parent: null } }
  let parent = "root"
  for (const { id, text } of CHAT_PROMPTS) {
    const parts = id === IMAGE_PROMPT_ID ? [{ content_type: "image_asset_pointer", asset_pointer: "sediment://file_quokka" }, ""] : [text]
    mapping[id] = { message: { id, author: { role: "user" }, content: { content_type: "text", parts }, metadata: {} }, parent }
    mapping[`${id}-answer`] = { message: { id: `${id}-answer`, author: { role: "assistant" }, content: { parts: ["Answer"] }, metadata: {} }, parent: id }
    parent = `${id}-answer`
  }
  mapping.unshown = { message: { id: "unshown", author: { role: "user" }, content: { content_type: "text", parts: ["A prompt the page never shows"] }, metadata: {} }, parent }
  mapping["unshown-answer"] = { message: { id: "unshown-answer", author: { role: "assistant" }, content: { parts: ["Answer"] }, metadata: {} }, parent: "unshown" }
  return { mapping, current_node: "unshown-answer" }
}

/** A chat as ChatGPT stores one: hidden, thinking, search and interim messages between the prompts and answers. */
function copyConversation() {
  const cite = "\ue200cite\ue202turn0search0\ue201"
  const answer = { channel: "final", recipient: "all" }
  const messages = [
    { author: "system", text: ["Hidden system text"], metadata: { is_visually_hidden_from_conversation: true } },
    {
      author: "user",
      type: "multimodal_text",
      parts: [{ content_type: "image_asset_pointer", asset_pointer: "sediment://file_numbat" }, "What is this?\n\nLine two"],
      metadata: { attachments: [{ id: "file_numbat", name: "numbat.jpg", mime_type: "image/jpeg" }] },
    },
    { author: "assistant", text: ["Let me look."], channel: "commentary", recipient: "all" },
    { author: "assistant", text: ["search numbat"], channel: null, recipient: "web.run" },
    {
      author: "tool",
      text: ["Search results"],
      recipient: "all",
      metadata: {
        search_result_groups: [{ entries: [{ url: "https://park.example/", title: "Park", ref_id: { turn_index: 1, ref_type: "search", ref_index: 0 } }] }],
      },
    },
    { author: "assistant", type: "thoughts", recipient: "all" },
    {
      author: "assistant",
      ...answer,
      text: [`A numbat ${cite}, also seen in \ue200entity\ue202["city","Perth","capital"]\ue201. Eats termites <Cite refs={["turn1search0"]}/>.\n\n<card gap={3}>\n  <title size="lg">Diet</title>\n  <icon name="ant"/>\n  <Chart content={{"xKey":"food","series":[{"dataKey":"share","label":"Share","valueSuffix":"%"}],"data":[{"food":"Termites","share":95}]}}/>\n</card>\n\n` + "```html\n<card>{kept}</card>\n```"],
      metadata: {
        content_references: [
          { type: "grouped_webpages", matched_text: cite, alt: "([Zoo](https://zoo.example/numbat))" },
          { type: "sources_footnote", matched_text: " " },
        ],
      },
    },
    { author: "user", text: ["Thanks"] },
    { author: "assistant", ...answer, text: ["Any time."] },
  ]
  const mapping = Object.fromEntries(
    messages.map(({ author, text, parts, type, metadata, ...rest }, i) => [
      `m${i}`,
      {
        parent: i ? `m${i - 1}` : null,
        message: { id: `m${i}`, author: { role: author }, content: { content_type: type ?? "text", parts: parts ?? text }, metadata: metadata ?? {}, ...rest },
      },
    ]),
  )
  return { title: "Numbats", mapping, current_node: `m${messages.length - 1}` }
}

export async function runScenarios(zen: Zen): Promise<ScenarioResult[]> {
  const server = createServer((request, response) => {
    const json = (body: unknown) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body))
    if (request.url === "/api/auth/session") return json({ accessToken: "fixture-token" })
    if (request.url === `/backend-api/conversation/${CHAT_ID}`) {
      if (request.headers.authorization !== "Bearer fixture-token") return response.writeHead(401).end()
      return json(chatConversation())
    }
    if (request.url === `/backend-api/conversation/${COPY_CHAT_ID}`) return json(copyConversation())
    if (request.url?.startsWith("/backend-api/files/download/file_numbat?")) return json({ download_url: `http://${request.headers.host}/numbat.png` })
    if (request.url === "/numbat.png") return response.writeHead(200, { "content-type": "image/png" }).end(NUMBAT_PNG)
    if (request.url === `/backend-api/conversation/${OTHER_CHAT_ID}`) return response.writeHead(429).end()
    response.writeHead(200, { "content-type": "text/html" }).end(request.url?.split("?")[0] === `/c/${CHAT_ID}` ? CHAT_FIXTURE : `<title>Kiwi dev server ${port}</title>`)
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  const port = String(typeof address === "object" && address ? address.port : 0)
  const results: ScenarioResult[] = []
  for (const scenario of SCENARIOS) {
    console.error(`… ${scenario.name}`)
    const start = performance.now()
    try {
      const value = await zen.run(scenario.body.replaceAll(LOCAL_PORT, port))
      const ok = typeof value === "object" && value !== null && "ok" in value && value.ok === true
      const detail = typeof value === "object" && value !== null && "detail" in value ? String(value.detail) : ""
      results.push({ name: scenario.name, ok, detail, ms: Math.round(performance.now() - start) })
    } catch (error) {
      const message = error instanceof Error ? error.message.split("\n")[0] : String(error)
      results.push({ name: scenario.name, ok: false, detail: message, ms: Math.round(performance.now() - start) })
    }
  }
  server.close()
  return results
}

/** Saves screenshots of the open palette and the folder manager for visual review. */
export async function captureScreens(zen: Zen, dir: string): Promise<string[]> {
  await mkdir(dir, { recursive: true })
  const files: string[] = []
  const shot = async (name: string) => {
    const path = join(dir, `${name}.png`)
    await writeFile(path, await zen.screenshot())
    files.push(path)
  }
  await zen.run(String.raw`${READY}
    gBrowser.selectedTab = gBrowser.tabs[0]
    // Zen focuses the address bar shortly after selecting an empty tab; let that settle first.
    await sleep(300)
    press("ctrl+k", document.documentElement)
    await until(paletteOpen)
    await sleep(300)`)
  await shot("palette")
  await zen.run(String.raw`typeQuery("sett"); await sleep(300)`)
  await shot("palette-search")
  await zen.run(String.raw`press("ctrl+j"); await sleep(300)`)
  await shot("palette-actions")
  await zen.run(String.raw`press("escape"); typeQuery(""); await sleep(100); typeQuery("/"); await sleep(300)`)
  await shot("palette-scope")
  await zen.run(String.raw`press("backspace"); await sleep(100)`)
  // History by day, with ordinary sites visited over the past weeks.
  await zen.run(String.raw`const { PlacesUtils } = ChromeUtils.importESModule("resource://gre/modules/PlacesUtils.sys.mjs")
    const visits = [["https://github.com/", "GitHub", 0.05], ["https://www.google.com/search?q=zen+browser", "zen browser - Google Search", 0.2], ["https://www.youtube.com/", "YouTube", 1.1], ["https://en.wikipedia.org/wiki/Firefox", "Firefox - Wikipedia", 3], ["https://developer.mozilla.org/", "MDN Web Docs", 9]]
    await PlacesUtils.history.insertMany(visits.map(([url, title, days]) => ({ url, title, visits: [{ date: new Date(Date.now() - days * 86_400_000) }] })))
    typeQuery(""); await sleep(100); typeQuery("!"); await sleep(400)`)
  await shot("palette-history")
  await zen.run(String.raw`press("backspace"); await sleep(100)`)
  // Past sessions, with the footer naming what Ctrl+Enter restores.
  await zen.run(String.raw`const dir = PathUtils.join(PathUtils.profileDir, "zencast", "sessions")
    await IOUtils.makeDirectory(dir, { ignoreExisting: true, createAncestors: true })
    const start = Date.now() - 2 * 86_400_000
    const tab = (title, url) => ({ title, url, userContextId: 0 })
    await IOUtils.writeJSON(PathUtils.join(dir, start + ".json"), { start, updated: start, windows: [
      { id: "shot-a", opened: start, spaces: {}, tabs: [tab("GitHub", "https://github.com/"), tab("YouTube", "https://www.youtube.com/")] },
      { id: "shot-b", opened: start, spaces: {}, tabs: [tab("MDN Web Docs", "https://developer.mozilla.org/")] },
    ] })
    await dismiss()
    press("alt+s", document.documentElement)
    await until(paletteOpen)
    await until(() => resultTitles().length > 0, 2000)
    await sleep(300)`)
  await shot("palette-sessions")
  await zen.run(String.raw`await dismiss()`)
  // An engine's search mode, mid hook-in and settled.
  await zen.run(String.raw`if (!paletteOpen()) press("ctrl+k", document.documentElement)
    await until(paletteOpen)
    typeQuery("")
    await sleep(100)
    const { SearchService } = ChromeUtils.importESModule("moz-src:///toolkit/components/search/SearchService.sys.mjs")
    SearchService.getEngineByName("DuckDuckGo").alias = "dk"
    typeQuery("dk")
    await until(() => shadow().querySelector("[data-tab-hint]")?.textContent.includes("DuckDuckGo"), 4000)
    await sleep(250)`)
  await shot("palette-engine-hint")
  await zen.run(String.raw`press("tab")
    typeQuery("zebra")
    await sleep(90)`)
  await shot("palette-engine-in")
  await zen.run(String.raw`await sleep(600)`)
  await shot("palette-engine")
  await zen.run(String.raw`typeQuery(""); press("backspace"); await sleep(100)`)
  await zen.run(String.raw`if (!paletteOpen()) press("ctrl+k", document.documentElement)
    await until(paletteOpen)
    typeQuery("")
    await sleep(100)
    if (gZenWorkspaces.getWorkspaces().length < 2) await gZenWorkspaces.createAndSaveWorkspace("Second")
    press("alt+2"); press("ctrl+2"); await sleep(400)`)
  await shot("palette-targets")
  await zen.run(String.raw`document.documentElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt", code: "AltLeft", altKey: true, bubbles: true, composed: true }))
    await sleep(400)`)
  await shot("palette-spaces")
  await zen.run(String.raw`document.documentElement.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt", code: "AltLeft", bubbles: true, composed: true }))
    await dismiss()
    press("ctrl+/", document.documentElement)
    await sleep(400)`)
  await shot("keysheet")
  await zen.run(String.raw`press("escape", document.documentElement)
    press("ctrl+shift+,", document.documentElement)
    const browser = await until(() => gBrowser.selectedBrowser.currentURI.spec.includes("zencast/settings") && gBrowser.selectedBrowser)
    await until(() => browser.contentDocument?.querySelector("nav a"))
    browser.contentWindow.location.hash = "#keys"
    await sleep(400)`)
  await shot("settings-shortcuts")
  await zen.run(String.raw`gBrowser.selectedBrowser.contentWindow.location.hash = "#folders"; await sleep(400)`)
  await shot("settings-folders")
  await zen.run(String.raw`gBrowser.selectedBrowser.contentWindow.location.hash = "#settings"; await sleep(400)`)
  await shot("settings-zen")
  await zen.run(String.raw`const doc = gBrowser.selectedBrowser.contentDocument
    ;[...doc.querySelectorAll("[role=tab]")].find((tab) => tab.textContent.trim() === "Tabs").focus()
    await sleep(300)`)
  await shot("settings-zen-tabs")
  return files
}

export interface Stats {
  samples: number
  p50: number
  p95: number
  max: number
}

function stats(values: number[]): Stats {
  const sorted = [...values].sort((a, b) => a - b)
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0
  const round = (n: number) => Math.round(n * 100) / 100
  return { samples: sorted.length, p50: round(at(0.5)), p95: round(at(0.95)), max: round(sorted.at(-1) ?? 0) }
}

/**
 * p95 ceilings in milliseconds, allowing some headless timing variation. Open runs from the key
 * press to the first painted frame, including vsync alignment. Keystroke measures blocking work
 * before the next paint; one 60 Hz frame (16.7 ms) remains the goal, below its failure ceiling.
 */
export const BUDGETS = { open: 50, search: 4, keystroke: 25 } as const

export interface BenchResult {
  tabs: number
  metrics: Record<keyof typeof BUDGETS, Stats & { budget: number; ok: boolean }>
  firstOpen: number
}

const QUERIES = ["settings", "pin tab", "github", "contaner", "dark mode", "move to space", "folder", "page 1"]

export async function runBench(zen: Pick<Zen, "run">, options: { tabs: number; opens: number }): Promise<BenchResult> {
  const raw = await zen.run(
    String.raw`${READY}
      const principal = Services.scriptSecurityManager.getSystemPrincipal()
      for (let i = 0; i < ${options.tabs}; i++)
        gBrowser.addTab("https://example.com/page-" + i, { createLazyBrowser: true, lazyTabTitle: "Page " + i + " example", triggeringPrincipal: principal, skipAnimation: true })
      await sleep(500)

      // Opens: key press to the first painted frame, measured by the mod itself.
      Zencast.perf(true)
      const opens = []
      for (let i = 0; i < ${options.opens}; i++) {
        press("ctrl+k", document.documentElement)
        await until(paletteOpen)
        await frame(); await frame()
        const sample = Zencast.perf(true).open.at(-1)
        if (sample !== undefined) opens.push(sample)
        Zencast.close()
        await until(() => !paletteOpen())
        await sleep(30)
      }
      // Typing: each prefix of each query, as a keystroke would produce it.
      press("ctrl+k", document.documentElement)
      await until(paletteOpen)
      Zencast.perf(true)
      const keystrokes = []
      const list = shadow().querySelector("[cmdk-list]")
      for (const query of ${JSON.stringify(QUERIES)}) {
        for (let n = 1; n <= query.length; n++) {
          // Main-thread work a key press blocks before the next paint: React commits input events
          // synchronously, then style and layout are forced. The deferred rest of the list is excluded.
          const t0 = performance.now()
          typeQuery(query.slice(0, n))
          list.getBoundingClientRect()
          keystrokes.push(performance.now() - t0)
          await frame()
          await frame()
        }
        typeQuery("")
        await frame()
      }
      const searches = Zencast.perf().search
      Zencast.close()
      return { tabs: gBrowser.tabs.length, opens, searches, keystrokes }`,
    180000,
  )
  if (typeof raw !== "object" || raw === null) throw new Error("Benchmark returned nothing")
  const numbers = (key: string): number[] => {
    const value: unknown = key in raw ? Reflect.get(raw, key) : []
    return Array.isArray(value) ? value.filter((n): n is number => typeof n === "number") : []
  }
  const opens = numbers("opens")
  const measured = { open: stats(opens.length === 1 ? opens : opens.slice(1)), search: stats(numbers("searches")), keystroke: stats(numbers("keystrokes")) }
  const metrics = {
    open: { ...measured.open, budget: BUDGETS.open, ok: opens.length === options.opens && opens.length > 0 && measured.open.p95 <= BUDGETS.open },
    search: { ...measured.search, budget: BUDGETS.search, ok: measured.search.samples > 0 && measured.search.p95 <= BUDGETS.search },
    keystroke: { ...measured.keystroke, budget: BUDGETS.keystroke, ok: measured.keystroke.samples > 0 && measured.keystroke.p95 <= BUDGETS.keystroke },
  }
  const tabs = "tabs" in raw && typeof raw.tabs === "number" ? raw.tabs : 0
  return { tabs, metrics, firstOpen: Math.round((opens[0] ?? 0) * 100) / 100 }
}
