// `ops page`: run JS inside a web page in headless Zen and return what it gives back. The script runs
// as a custom site extension (so `site`, `window` and `document` are the real page's, with full
// privileges) and sends its result to the browser over the process message manager.
import type { Zen } from "./zen.ts"

const MESSAGE = "zencast:ops-page"

/** Helpers every page script gets: sleep, until and press (real key events, as from a keyboard). */
const HELPERS = String.raw`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 15000) => {
  const end = Date.now() + ms
  for (;;) {
    const value = await fn()
    if (value) return value
    if (Date.now() > end) throw new Error("Timed out waiting for " + fn.toString().slice(0, 120))
    await sleep(50)
  }
}
const KEYS = { up: ["ArrowUp", 38], down: ["ArrowDown", 40], left: ["ArrowLeft", 37], right: ["ArrowRight", 39], enter: ["Enter", 13], escape: ["Escape", 27], tab: ["Tab", 9], backspace: ["Backspace", 8], space: [" ", 32] }
const MODIFIERS = { ctrl: ["Control", "ControlLeft", 17], shift: ["Shift", "ShiftLeft", 16], alt: ["Alt", "AltLeft", 18], meta: ["Meta", "MetaLeft", 91] }
const press = (combo) => {
  const tip = Cc["@mozilla.org/text-input-processor;1"].createInstance(Ci.nsITextInputProcessor)
  tip.beginInputTransactionForTests(window)
  const parts = combo.toLowerCase().split("+")
  const name = parts.pop()
  const mods = parts.map((part) => MODIFIERS[part]).map(([key, code, keyCode]) => new KeyboardEvent("", { key, code, keyCode }))
  const [key, keyCode] = KEYS[name] ?? [name, name.toUpperCase().charCodeAt(0)]
  const code = KEYS[name] ? (key === " " ? "Space" : key) : /\d/.test(name) ? "Digit" + name : "Key" + name.toUpperCase()
  const event = new KeyboardEvent("", { key, code, keyCode })
  for (const mod of mods) tip.keydown(mod)
  tip.keydown(event)
  tip.keyup(event)
  for (const mod of mods.reverse()) tip.keyup(mod)
}
`

export async function runInPage(zen: Zen, options: { url: string; code: string; timeoutMs: number }): Promise<unknown> {
  const host = new URL(options.url).hostname.replace(/^www\./, "")
  const js = `${HELPERS}
;(async () => {
  await until(() => document.readyState === "complete")
  return await (async () => { ${options.code}
  })()
})().then(
  (value) => Services.cpmm.sendAsyncMessage(${JSON.stringify(MESSAGE)}, { value: JSON.stringify(value ?? null) }),
  (error) => Services.cpmm.sendAsyncMessage(${JSON.stringify(MESSAGE)}, { error: String(error) + "\\n" + (error?.stack ?? "") }),
)`
  const site = { id: "ops-page", title: "ops page", matches: [host], css: "", js, on: true }
  const body = String.raw`await until(() => window.Zencast, 20000)
    let reply = null
    const listener = { receiveMessage: (message) => { reply = message.data } }
    Services.ppmm.addMessageListener(${JSON.stringify(MESSAGE)}, listener)
    Services.prefs.setStringPref("zencast.config", JSON.stringify({ version: 1, sites: { off: [], custom: [${JSON.stringify(site)}] } }))
    const tab = gBrowser.addTab(${JSON.stringify(options.url)}, { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() })
    gBrowser.selectedTab = tab
    // Focus in the page, so press() reaches its focused element as a keyboard would.
    await sleep(300)
    tab.linkedBrowser.focus()
    await until(() => reply, ${options.timeoutMs - 5000}).catch(() => {
      throw new Error("The page script sent nothing back (a syntax error in it, or it never finished); the page is at " + tab.linkedBrowser.currentURI.spec + " titled " + JSON.stringify(tab.linkedBrowser.contentTitle))
    })
    Services.ppmm.removeMessageListener(${JSON.stringify(MESSAGE)}, listener)
    if (reply.error) throw new Error(reply.error)
    return JSON.parse(reply.value)`
  return zen.run(body, options.timeoutMs)
}
