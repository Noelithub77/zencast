// Moves between your own prompts in a ChatGPT chat: Shift+Up/Down jumps with an eased scroll and a
// glow on the prompt it lands on, a rail of ticks on the right marks each prompt, and Shift+Left opens
// the rail into a list of each prompt's first words.
//
// ChatGPT keeps only the turns near the screen in the page and loads older ones as you scroll up, so
// the list comes from three places: the prompts on screen right away, the list this tab saw last
// time, and the chat from ChatGPT's own API in the background. The API also says which prompt every
// message answers, so the prompt being read is known even when its bubble isn't rendered, and API
// prompts the page never shows are dropped. A jump to a prompt that isn't rendered glides toward where
// ChatGPT's own list places it and lands on it once ChatGPT renders it. ChatGPT fetches older turns
// 10 at a time as the reader reaches the top, shifting the chat mid-jump, so each chat's older turns
// are preloaded when it opens.
import type { SiteApi, SiteExtension } from "../types"
import { conversationId, fetchConversation, IMAGE_PROMPT, type Conversation, type Prompt } from "./conversation"
import { turnTops } from "./geometry"
import { preloadChat } from "./preload"
import css from "./prompt-navigator.css?raw"

// ChatGPT's markup, kept in one place for when it changes. Prompts are tried newest markup first
// (2026-11: the block after a turn's "You said" heading, which holds its images and its bubble, then
// the bubble alone, before it `data-message-author-role`); the first that matches wins.
const PROMPTS = ['[data-turn-key] h4[data-conversation-role="user"] + *', "[data-user-message-bubble]", '[data-message-author-role="user"]']
const PROMPT_TEXT = ".whitespace-pre-wrap"
const BUBBLE = '[data-user-message-bubble], [class*="user-message-bubble"]'
// An image-only prompt has no bubble; its image glows instead.
const IMAGE = "button:has(img), img"
// A turn's key is the id of its first message; a prompt's turn is keyed by the prompt's own id.
const TURN = "data-turn-key"
const PROMPT_ID = [TURN, "data-message-id"]
const HEADER = "#page-header"

const LABEL_CHARS = 46
const ROW_PX = 30
const OPEN_MS = 420
const REVEAL_MS = 1500
const LANDING_GAP = 16
const READ_SLACK = 24
const HOLD_STILL_MS = 900
const HOLD_MAX_MS = 5000
const SEEK_PASSES = 60
const SEEK_WAIT_MS = 120
const REFETCH_MS = 5000
// v2: lists saved before 2026-11-19 could hold the previous chat's prompts.
const CACHE_PREFIX = "zencast.prompts.v2."

const isElement = (target: EventTarget | null): target is Element => !!target && "closest" in target
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3
const tidy = (text: string) => text.replace(/\s+/g, " ").trim()

/** The first few words of a prompt, cut at a word. */
function label(text: string): string {
  if (text.length <= LABEL_CHARS) return text || "…"
  const cut = text.slice(0, LABEL_CHARS)
  const space = cut.lastIndexOf(" ")
  return `${(space > LABEL_CHARS / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:]+$/, "")}…`
}

interface Rendered extends Prompt {
  element: Element
}

/** A rendered element and the index of the prompt it belongs to. */
interface Placed {
  index: number
  element: Element
}

/** The prompts ChatGPT has in the page now, in order. */
function renderedPrompts(doc: Document): Rendered[] {
  const found = PROMPTS.map((selector) => [...doc.querySelectorAll(selector)]).find((elements) => elements.length) ?? []
  return found.map((element, i) => {
    let id = ""
    for (const attribute of PROMPT_ID) id ||= element.closest(`[${attribute}]`)?.getAttribute(attribute) ?? ""
    const bubble = element.matches(BUBBLE) ? element : element.querySelector(BUBBLE)
    const words = tidy((bubble ?? element).querySelector(PROMPT_TEXT)?.textContent ?? bubble?.textContent ?? "")
    const text = words || (element.querySelector("img") ? IMAGE_PROMPT : "")
    return { id: id || `page-${i}`, text, element }
  })
}

/** Adds prompts seen in the page that the list doesn't have yet, next to their rendered neighbours. */
function mergeRendered(list: Prompt[], seen: Rendered[]): Prompt[] {
  const next = [...list]
  let previous = -1
  seen.forEach((prompt, i) => {
    let at = next.findIndex((known) => known.id === prompt.id)
    if (at < 0) {
      const later = seen.slice(i + 1).find((other) => next.some((known) => known.id === other.id))
      at = previous >= 0 ? previous + 1 : later ? next.findIndex((known) => known.id === later.id) : next.length
      next.splice(at, 0, { id: prompt.id, text: prompt.text })
    } else if (prompt.text && next[at].text !== prompt.text) {
      next[at] = { id: prompt.id, text: prompt.text }
    }
    previous = at
  })
  return next
}

function start(site: SiteApi) {
  const { window: win, document: doc } = site

  const make = (tag: string, className: string) => {
    const node = doc.createElement(tag)
    node.className = className
    return node
  }
  const root = make("nav", "zc-pn")
  root.setAttribute("aria-label", "Your prompts")
  root.setAttribute("data-empty", "")
  const track = make("div", "zc-pn-track")
  const glide = make("div", "zc-pn-glide")
  const peek = make("div", "zc-pn-peek")
  track.append(glide)
  root.append(track, peek)
  doc.documentElement.append(root)

  let prompts: Prompt[] = []
  let rendered: Rendered[] = []
  let chat: string | null = null
  let fetched: Conversation | null = null
  let hidden = new Set<string>()
  let fetchedAt = 0
  // The last chat's prompts, ignored while its turns are still in the page after a switch.
  let stale = new Set<string>()
  let preloaded: string | null = null
  let tail: string | null = null
  // Whether the reader has scrolled, jumped or clicked since the chat opened.
  let moved = false
  const rows: HTMLElement[] = []
  let active = -1
  let open = false
  let hovering = false
  let scroller: Element | null = null
  let busy = false
  let animation = 0
  let seekTimer = 0
  let target = -1
  // When the jump in progress first landed, so a re-seek during its hold keeps the hold's deadline.
  let landedAt = 0
  let revealTimer = 0
  let openTimer = 0
  let scrollFrame = 0
  let stopped = false

  site.onCleanup(() => {
    stopped = true
    root.remove()
    win.clearTimeout(revealTimer)
    win.clearTimeout(openTimer)
    win.clearTimeout(seekTimer)
    win.cancelAnimationFrame(animation)
    win.cancelAnimationFrame(scrollFrame)
    for (const landed of doc.querySelectorAll(".zc-pn-landed")) landed.classList.remove("zc-pn-landed")
  })

  const reducedMotion = () => win.matchMedia("(prefers-reduced-motion: reduce)").matches

  function readCache(id: string): Prompt[] {
    try {
      const saved: unknown = JSON.parse(win.sessionStorage.getItem(CACHE_PREFIX + id) ?? "[]")
      return Array.isArray(saved) ? saved.filter((item): item is Prompt => typeof item?.id === "string" && typeof item?.text === "string") : []
    } catch {
      return []
    }
  }

  function writeCache() {
    if (!chat) return
    try {
      win.sessionStorage.setItem(CACHE_PREFIX + chat, JSON.stringify(prompts))
    } catch {
      // Storage can be full or blocked; the list still works for this page.
    }
  }

  /** The element that scrolls the chat; ChatGPT scrolls an inner container, not the page. */
  function chatScroller(): Element {
    if (scroller?.isConnected) return scroller
    const start = rendered[0]?.element ?? doc.querySelector(`[${TURN}]`)
    for (let node = start?.parentElement ?? null; node; node = node.parentElement) {
      const { overflowY } = win.getComputedStyle(node)
      if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight) return (scroller = node)
    }
    return doc.scrollingElement ?? doc.documentElement
  }

  function viewport(element: Element): { top: number; height: number } {
    if (element === doc.scrollingElement) return { top: 0, height: win.innerHeight }
    const rect = element.getBoundingClientRect()
    return { top: rect.top, height: rect.height }
  }

  /** Where a prompt's top settles: just under ChatGPT's floating header. */
  function landingLine(view: { top: number }): number {
    const header = doc.querySelector(HEADER)
    const below = header ? header.getBoundingClientRect().bottom - view.top : 0
    return view.top + clamp(below, 0, 140) + LANDING_GAP
  }

  function showPeek(index: number) {
    const row = rows[index]
    if (!row || open) return
    const y = track.offsetTop + row.offsetTop - track.scrollTop + row.offsetHeight / 2
    // A hidden peek appears in place; a shown one glides to the next row.
    if (!peek.hasAttribute("data-show")) {
      peek.setAttribute("data-instant", "")
      peek.style.setProperty("--zc-peek-y", `${y}px`)
      peek.getBoundingClientRect()
      peek.removeAttribute("data-instant")
    } else {
      peek.style.setProperty("--zc-peek-y", `${y}px`)
    }
    peek.textContent = label(prompts[index]?.text ?? "")
    peek.setAttribute("data-show", "")
  }

  const hidePeek = () => peek.removeAttribute("data-show")

  function setActive(index: number) {
    if (index === active) return
    rows[active]?.removeAttribute("data-active")
    active = index
    rows[active]?.setAttribute("data-active", "")
    glide.style.setProperty("--zc-at", String(Math.max(0, active)))
    glide.toggleAttribute("data-on", active >= 0)
    if (open) keepRowInView(active, "smooth")
  }

  function keepRowInView(index: number, behavior: ScrollBehavior) {
    if (index < 0) return
    const top = index * ROW_PX
    const view = track.clientHeight
    if (top < track.scrollTop || top + ROW_PX > track.scrollTop + view) track.scrollTo({ top: top - view / 2 + ROW_PX / 2, behavior })
  }

  const indexOf = (id: string) => prompts.findIndex((prompt) => prompt.id === id)

  /** Rendered prompt bubbles with their place in the list, top to bottom. */
  function bubbles(): Placed[] {
    return rendered.map(({ id, element }) => ({ index: indexOf(id), element })).filter((item) => item.index >= 0 && item.element.isConnected)
  }

  /**
   * Rendered turns with the prompt each belongs to, top to bottom. The API says which prompt a turn
   * answers; without it, a turn belongs to the last prompt rendered above it.
   */
  function turns(): Placed[] {
    const keyed = [...doc.querySelectorAll(`[${TURN}]`)]
    if (!keyed.length) return bubbles()
    let last: string | null = null
    const placed: Placed[] = []
    for (const element of keyed) {
      const key = element.getAttribute(TURN) ?? ""
      const bubble = rendered.find((prompt) => element.contains(prompt.element))
      const owner: string | null = fetched?.owners.get(key) ?? bubble?.id ?? last
      last = owner
      const index = owner ? indexOf(owner) : -1
      if (index >= 0) placed.push({ index, element })
    }
    return placed
  }

  /**
   * The prompt being read: the last one whose turn starts at the top of the chat. Measured at the
   * landing line, not lower, since a short prompt just below the landed one must not take over.
   */
  function currentPrompt(): number {
    const shown = turns()
    if (!shown.length) return prompts.length ? Math.max(0, active) : -1
    const view = viewport(chatScroller())
    const line = landingLine(view) + READ_SLACK
    const above = shown.filter((item) => item.element.getBoundingClientRect().top <= line)
    return above.length ? above[above.length - 1].index : Math.max(0, shown[0].index - 1)
  }

  function renderRows() {
    while (rows.length < prompts.length) {
      const row = make("button", "zc-pn-item")
      row.setAttribute("type", "button")
      row.tabIndex = -1
      row.style.setProperty("--zc-i", String(rows.length))
      row.append(make("span", "zc-pn-label"), make("span", "zc-pn-tick"))
      rows.push(row)
      track.append(row)
    }
    while (rows.length > prompts.length) rows.pop()?.remove()
    prompts.forEach((prompt, i) => {
      const text = label(prompt.text)
      const row = rows[i]
      if (row.getAttribute("aria-label") !== text) row.setAttribute("aria-label", text)
      if (row.firstChild && row.firstChild.textContent !== text) row.firstChild.textContent = text
    })
    root.style.setProperty("--zc-count", String(Math.max(1, prompts.length)))
    root.toggleAttribute("data-empty", prompts.length < 2 && !open)
    if (!busy) {
      for (const row of rows) row.removeAttribute("data-active")
      active = -2
      setActive(currentPrompt())
    }
  }

  function setPrompts(next: Prompt[]) {
    const same = next.length === prompts.length && next.every((prompt, i) => prompt.id === prompts[i].id && prompt.text === prompts[i].text)
    if (same) return
    prompts = next
    writeCache()
    renderRows()
  }

  /**
   * ChatGPT opens a chat at its end, so until the reader moves, the last rendered turn is the chat's
   * last. Its key marks where the page's chat ends, which the API can't say.
   */
  /** Returns whether the tail moved. */
  function noteTail(): boolean {
    if (moved) return false
    const element = chatScroller()
    if (element.scrollHeight - element.scrollTop - element.clientHeight > 2.5 * element.clientHeight) return false
    const keyed = doc.querySelectorAll(`[${TURN}]`)
    const last = keyed[keyed.length - 1]?.getAttribute(TURN) ?? tail
    if (last === tail) return false
    tail = last
    return true
  }

  /**
   * Drops API prompts after the chat's last turn, which the page never shows (ChatGPT's API can hold
   * prompts its page folds away). A prompt the page renders always comes back.
   */
  function prune(all: Prompt[], owners: Map<string, string>) {
    const position = (id: string) => all.findIndex((prompt) => prompt.id === id)
    const end = tail ? position(owners.get(tail) ?? "") : -1
    const shown = new Set(rendered.map((prompt) => prompt.id))
    all.forEach((prompt, i) => {
      if (shown.has(prompt.id)) hidden.delete(prompt.id)
      else if (end >= 0 && i > end) hidden.add(prompt.id)
    })
  }

  /** The full chat from ChatGPT; asked again when the page shows a prompt it didn't have. */
  async function loadChat(id: string) {
    fetchedAt = Date.now()
    const conversation = await fetchConversation(win, id).catch(() => null)
    if (stopped || chat !== id || !conversation?.prompts.length) return
    fetched = conversation
    refresh()
  }

  /** Loads the chat's older turns once its first ones render; ChatGPT needs its first page loaded. */
  function preload() {
    if (!chat || preloaded === chat || !doc.querySelector(`[${TURN}]`)) return
    preloaded = chat
    void preloadChat(site, chat)
      .catch((error: unknown) => String(error))
      .then((result) => {
        if (!result.startsWith("loaded")) console.warn("[zencast] ChatGPT prompt navigator couldn't preload the chat:", result)
      })
  }

  /**
   * The prompts in the page that belong to this chat. ChatGPT changes the address before it swaps
   * the turns, so for a moment the page still shows the chat just left.
   */
  function readRendered(): Rendered[] {
    const all = renderedPrompts(doc)
    if (!stale.size) return all
    if (!all.some((prompt) => stale.has(prompt.id))) {
      stale = new Set()
      return all
    }
    return all.filter((prompt) => !stale.has(prompt.id))
  }

  function refresh() {
    // ChatGPT re-renders the whole document when hydration fails (Dark Reader's edits cause it),
    // which drops nodes it doesn't own.
    if (!root.isConnected) doc.documentElement.append(root)
    const id = conversationId(win.location.pathname)
    if (id !== chat) stale = new Set(prompts.map((prompt) => prompt.id))
    rendered = readRendered()
    if (id !== chat) {
      chat = id
      fetched = null
      hidden = new Set()
      tail = null
      moved = false
      scroller = null
      stopScrolling()
      prompts = []
      setPrompts(mergeRendered(id ? readCache(id) : [], rendered))
      renderRows()
      if (id) void loadChat(id)
      return
    }
    if (rendered[0] && !rendered[0].element.isConnected) scroller = null
    preload()
    noteTail()
    if (!fetched) return setPrompts(mergeRendered(prompts, rendered))
    prune(fetched.prompts, fetched.owners)
    setPrompts(mergeRendered(fetched.prompts.filter((prompt) => !hidden.has(prompt.id)), rendered))
    const known = new Set(fetched.prompts.map((prompt) => prompt.id))
    if (chat && rendered.some((prompt) => !known.has(prompt.id)) && Date.now() - fetchedAt > REFETCH_MS) void loadChat(chat)
  }

  function reveal(index: number) {
    root.setAttribute("data-reveal", "")
    showPeek(index)
    win.clearTimeout(revealTimer)
    revealTimer = win.setTimeout(() => {
      root.removeAttribute("data-reveal")
      if (!hovering) hidePeek()
    }, REVEAL_MS)
  }

  function land(prompt: Element) {
    const bubble = prompt.matches(BUBBLE) ? prompt : (prompt.querySelector(BUBBLE) ?? prompt.querySelector(IMAGE) ?? prompt)
    bubble.classList.remove("zc-pn-landed")
    // Restarts the animation when the same prompt is landed on twice.
    bubble.getBoundingClientRect()
    bubble.classList.add("zc-pn-landed")
    bubble.addEventListener("animationend", () => bubble.classList.remove("zc-pn-landed"), { once: true })
  }

  function stopScrolling() {
    win.cancelAnimationFrame(animation)
    win.clearTimeout(seekTimer)
    animation = 0
    seekTimer = 0
    busy = false
    target = -1
  }

  const elementFor = (index: number) => {
    const id = prompts[index]?.id
    return id ? rendered.find((prompt) => prompt.id === id && prompt.element.isConnected)?.element : undefined
  }

  /** The scroll offset that lands a prompt, exact when it's rendered and estimated from rendered turns when not. */
  function destination(index: number, element: Element): { top: number; exact: boolean } {
    const view = viewport(element)
    const line = landingLine(view)
    const offset = (node: Element) => element.scrollTop + node.getBoundingClientRect().top - line
    const max = element.scrollHeight - element.clientHeight
    const exact = elementFor(index)
    if (exact) return { top: clamp(offset(exact), 0, max), exact: true }
    // ChatGPT's list knows where the prompt's turn sits relative to a rendered one, exactly once it
    // has rendered before; it sits as far into the turn as a rendered prompt's does.
    const tops = turnTops(doc)
    const at = tops?.(prompts[index]?.id ?? "")
    const anchor = doc.querySelector(`[${TURN}]`)
    const from = anchor && tops?.(anchor.getAttribute(TURN) ?? "")
    if (anchor && typeof at === "number" && typeof from === "number") {
      const sample = rendered.find((prompt) => prompt.element.isConnected)?.element
      const turn = sample?.closest(`[${TURN}]`)
      const inset = sample && turn ? sample.getBoundingClientRect().top - turn.getBoundingClientRect().top : 0
      return { top: clamp(offset(anchor) + at - from + inset, 0, max), exact: false }
    }
    const shown = turns()
    const first = shown[0]
    const last = shown[shown.length - 1]
    if (!first || !last) return { top: clamp((index / Math.max(1, prompts.length)) * element.scrollHeight, 0, max), exact: false }
    const span = last.index - first.index
    const perPrompt = span > 0 ? (offset(last.element) - offset(first.element)) / span : 2 * view.height
    // A prompt whose bubble isn't rendered sits above the first rendered turn (even its own answer's) or
    // below the last. Above everything loaded, the top is as far as it goes; ChatGPT loads older turns there.
    const top = index > last.index ? offset(last.element) + (index - last.index) * perPrompt : offset(first.element) - (first.index - index + 1) * perPrompt
    return { top: clamp(top, 0, max), exact: false }
  }

  /**
   * Keeps a landed prompt under the header while ChatGPT settles: loading older turns just after a
   * jump can shift the chat by thousands of pixels. It stays a jump in progress, so another key
   * chains from it, and ends once the chat is still, or when the reader scrolls (stopScrolling).
   */
  function hold(index: number, element: Element) {
    landedAt ||= win.performance.now()
    const start = landedAt
    let still = win.performance.now()
    const check = (now: number) => {
      rendered = readRendered()
      const goal = destination(index, element)
      // ChatGPT re-rendering the turn drops the bubble for a moment, and the chat can shift meanwhile.
      if (!goal.exact && now - start < HOLD_MAX_MS) return scrollToPrompt(index, 1)
      if (goal.exact && Math.abs(goal.top - element.scrollTop) > 2) {
        element.scrollTo({ top: goal.top, behavior: "instant" })
        still = now
      }
      if (goal.exact && now - still < HOLD_STILL_MS && now - start < HOLD_MAX_MS) {
        animation = win.requestAnimationFrame(check)
        return
      }
      animation = 0
      busy = false
      target = -1
    }
    animation = win.requestAnimationFrame(check)
  }

  /**
   * ChatGPT keeps the passage being read in place with its own scroll loop, which pulls a jump back.
   * Pressing on its scroller, as grabbing the scrollbar does, makes it let go.
   */
  function releaseScroll(element: Element) {
    for (const type of ["pointerdown", "pointerup"]) element.dispatchEvent(new win.PointerEvent(type, { pointerType: "mouse", bubbles: true }))
  }

  function scrollToPrompt(index: number, pass = 0) {
    moved = true
    const element = chatScroller()
    const from = element.scrollTop
    win.cancelAnimationFrame(animation)
    win.clearTimeout(seekTimer)
    busy = true
    target = index
    setActive(index)
    if (pass === 0) {
      reveal(index)
      landedAt = 0
    }
    releaseScroll(element)
    const first = destination(index, element)
    const finish = () => {
      animation = 0
      seekTimer = 0
      // Off-screen turns render once the scroll nears them; another short pass lands on the real one.
      rendered = readRendered()
      const landed = elementFor(index)
      const off = !landed || Math.abs(destination(index, element).top - element.scrollTop) > 2
      if (off && pass < SEEK_PASSES) return scrollToPrompt(index, pass + 1)
      if (!landed) {
        busy = false
        target = -1
        setActive(currentPrompt())
        return
      }
      if (!landedAt) land(landed)
      setActive(index)
      hold(index, element)
    }
    // "instant" also overrides a smooth scroll-behavior the page may set.
    if (reducedMotion() || Math.abs(first.top - from) < 2) {
      element.scrollTo({ top: first.top, behavior: "instant" })
      // Nothing moved: give ChatGPT a moment to render or load the turns here before looking again.
      if (first.exact) animation = win.requestAnimationFrame(finish)
      else seekTimer = win.setTimeout(finish, SEEK_WAIT_MS)
      return
    }
    const duration = pass ? 180 : clamp(240 + Math.sqrt(Math.abs(first.top - from)) * 7, 260, 620)
    const begin = win.performance.now()
    let to = first.top
    let exact = first.exact
    const step = (now: number) => {
      const t = Math.min(1, (now - begin) / duration)
      // Follows the estimate as turns render and get measured mid-glide, and the prompt once it renders.
      if (!exact) {
        rendered = readRendered()
        ;({ top: to, exact } = destination(index, element))
      }
      element.scrollTo({ top: from + (to - from) * easeOutCubic(t), behavior: "instant" })
      if (t < 1) {
        animation = win.requestAnimationFrame(step)
        return
      }
      finish()
    }
    animation = win.requestAnimationFrame(step)
  }

  function bump(direction: "up" | "down") {
    root.removeAttribute("data-edge")
    root.getBoundingClientRect()
    root.setAttribute("data-edge", direction)
    reveal(Math.max(0, active))
  }

  function jump(step: 1 | -1) {
    refresh()
    if (!prompts.length) return
    let index: number
    if (busy && target >= 0) {
      index = target + step
    } else {
      const line = landingLine(viewport(chatScroller()))
      const tops = bubbles().map((item) => ({ index: item.index, top: item.element.getBoundingClientRect().top }))
      const current = currentPrompt()
      if (step > 0) {
        index = tops.find((item) => item.top > line + 4)?.index ?? current + 1
      } else {
        // With the current prompt's bubble scrolled out of the page, Shift+Up goes back to its start.
        const above = tops.findLast((item) => item.top < line - 4)
        index = above ? above.index : tops.some((item) => item.index === current) ? current - 1 : current
      }
    }
    if (index < 0 || index >= prompts.length) bump(step > 0 ? "down" : "up")
    else scrollToPrompt(index)
  }

  function setOpen(next: boolean) {
    open = next
    win.clearTimeout(openTimer)
    hidePeek()
    root.toggleAttribute("data-open", open)
    root.toggleAttribute("data-empty", prompts.length < 2 && !open)
    // The list scrolls to the current prompt once its rows have grown.
    if (open) openTimer = win.setTimeout(() => keepRowInView(active, "smooth"), OPEN_MS)
  }

  /** Shift+Left/Right select text while typing, so they toggle the list only from an empty box. */
  function typingText(): boolean {
    // Tag and property checks, since this module's global has no page constructors for instanceof.
    const focused = doc.activeElement
    if (!focused) return false
    if (focused.localName === "input" || focused.localName === "textarea") return "value" in focused && String(focused.value).length > 0
    return "isContentEditable" in focused && focused.isContentEditable === true && !!focused.textContent?.trim()
  }

  site.keys({
    "shift+up": () => jump(-1),
    "shift+down": () => jump(1),
    "shift+left": () => {
      if (typingText()) return false
      setOpen(!open)
    },
    "shift+right": () => {
      if (!open || typingText()) return false
      setOpen(false)
    },
    escape: () => {
      if (!open) return false
      setOpen(false)
    },
  })

  const rowIndex = (event: Event) => {
    const row = isElement(event.target) ? event.target.closest(".zc-pn-item") : null
    return row ? rows.findIndex((candidate) => candidate === row) : -1
  }
  site.listen(track, "click", (event) => {
    const index = rowIndex(event)
    if (index >= 0) scrollToPrompt(index)
  })
  site.listen(track, "mouseover", (event) => {
    hovering = true
    const index = rowIndex(event)
    if (index >= 0) showPeek(index)
  })
  site.listen(root, "mouseleave", () => {
    hovering = false
    if (!root.hasAttribute("data-reveal")) hidePeek()
  })
  site.listen(root, "animationend", () => root.removeAttribute("data-edge"))

  // The reader taking over the scroll ends a jump in progress.
  const takeOver = () => {
    moved = true
    stopScrolling()
  }
  for (const type of ["wheel", "touchstart"]) site.listen(win, type, takeOver, { capture: true, passive: true })
  site.listen(win, "mousedown", () => (moved = true), { capture: true, passive: true })
  site.listen(
    doc,
    "scroll",
    () => {
      if (busy || scrollFrame) return
      scrollFrame = win.requestAnimationFrame(() => {
        scrollFrame = 0
        // ChatGPT scrolls a chat to its end after it renders, so the end can arrive by scroll alone.
        if (noteTail()) refresh()
        setActive(currentPrompt())
      })
    },
    { capture: true, passive: true },
  )

  refresh()
  site.observe(doc.body ?? doc.documentElement, refresh)
  // The rail sits on <html>, outside the body the page re-renders.
  site.observe(doc.documentElement, refresh, { childList: true })
}

export const extension: SiteExtension = {
  id: "chatgpt.prompts",
  title: "Prompt navigator",
  description: "Jump between your prompts and list them on the right",
  matches: ["chatgpt.com", "chat.openai.com"],
  keys: [
    { keys: "shift+up", title: "Previous prompt" },
    { keys: "shift+down", title: "Next prompt" },
    { keys: "shift+left", title: "Show all prompts" },
  ],
  css,
  start,
}
