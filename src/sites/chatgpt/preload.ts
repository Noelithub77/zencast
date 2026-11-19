// Loads every older turn of a chat as soon as it opens, with ChatGPT's own loader, so jumps never
// wait on (or get shifted by) the pages ChatGPT otherwise fetches 10 turns at a time as you reach
// the top. ChatGPT keeps the view anchored while turns load above it. Private internals: when they
// change, this reports what it couldn't find and the navigator works as before.
import type { SiteApi } from "../types"

// Runs in the page's realm, where ChatGPT's modules are live. Its Rspack runtime is the preloaded
// chunk that ends by exporting `__webpack_require__`; the module cache holds the loader (the export
// whose source names `skipEmptyPages`), which takes the state store found in the React tree. Each
// call loads one older page and does nothing once the chat is complete. Kept as a string so the
// bundler leaves its `import()` alone.
const PRELOAD = String.raw`async (chat) => {
  const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  let require = null
  for (const link of document.querySelectorAll('link[rel="modulepreload"][href]')) {
    const source = await (await fetch(link.href)).text()
    if (!source.slice(-200).includes(" as __webpack_require__}")) continue
    require = (await import(link.href)).__webpack_require__
    break
  }
  if (!require?.c) return "missing: runtime"
  let loader = null
  for (const module of Object.values(require.c)) {
    const exports = module?.exports
    if (!exports || typeof exports !== "object") continue
    for (const name of Object.keys(exports)) {
      let value
      try { value = exports[name] } catch { continue }
      if (typeof value === "function" && Function.prototype.toString.call(value).includes("skipEmptyPages")) loader = value
    }
    if (loader) break
  }
  if (!loader) return "missing: loader"
  // React fibers above a rendered turn, nearest first.
  const fibers = function* () {
    const turn = document.querySelector("[data-turn-key]")
    const key = turn && Object.keys(turn).find((name) => name.startsWith("__reactFiber"))
    for (let fiber = key && turn[key]; fiber; fiber = fiber.return) yield fiber
  }
  const isStore = (value) => !!value && typeof value.get === "function" && typeof value.set === "function" && "queryClient" in value
  let store = null
  for (const fiber of fibers()) {
    store = [fiber.memoizedProps?.value, fiber.memoizedProps?.store].find(isStore) ?? null
    if (store) break
  }
  if (!store) return "missing: store"
  // The turns ChatGPT holds: the entries of its transcript component.
  const loaded = () => {
    for (const fiber of fibers()) if (fiber.memoizedProps && "historyLoadingContent" in fiber.memoizedProps) return fiber.memoizedProps.entries?.length ?? 0
    return 0
  }
  let pages = 0
  for (let idle = 0; idle < 2 && pages < 200; ) {
    const before = loaded()
    await loader(store, chat, (apply) => apply())
    await frames()
    if (loaded() > before) {
      pages++
      idle = 0
    } else {
      idle++
      // ChatGPT may be loading a page itself; give it a moment before deciding the chat is complete.
      if (idle < 2) await new Promise((done) => setTimeout(done, 600))
    }
  }
  return "loaded " + pages
}`

/** Loads every older page of `chat`; resolves with "loaded <pages>" or what it couldn't find. */
export function preloadChat(site: SiteApi, chat: string): Promise<string> {
  return site.runInPage(`(${PRELOAD})(${JSON.stringify(chat)})`, 60_000)
}
