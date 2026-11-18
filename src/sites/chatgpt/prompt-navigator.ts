// Moves between your own prompts in a ChatGPT chat: Shift+Up/Down jumps with an eased scroll and a
// glow on the prompt it lands on, a rail of ticks on the right marks each prompt, and Shift+Left opens
// the rail into a list of each prompt's first words.
import type { SiteApi, SiteExtension } from "../types"
import css from "./prompt-navigator.css?raw"

// ChatGPT's markup, kept in one place for when it changes.
const PROMPT = '[data-message-author-role="user"]'
const PROMPT_TEXT = ".whitespace-pre-wrap"
const BUBBLE = '[class*="user-message-bubble"]'
const HEADER = "#page-header"

const LABEL_CHARS = 46
const ROW_PX = 30
const OPEN_MS = 420
const REVEAL_MS = 1500
const LANDING_GAP = 16

const isElement = (target: EventTarget | null): target is Element => !!target && "closest" in target
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3

/** The first few words of a prompt, cut at a word. */
function label(prompt: Element): string {
  const text = (prompt.querySelector(PROMPT_TEXT)?.textContent ?? prompt.textContent ?? "").replace(/\s+/g, " ").trim()
  if (text.length <= LABEL_CHARS) return text || "…"
  const cut = text.slice(0, LABEL_CHARS)
  const space = cut.lastIndexOf(" ")
  return `${(space > LABEL_CHARS / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:]+$/, "")}…`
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

  let prompts: Element[] = []
  const rows: HTMLElement[] = []
  const labels: string[] = []
  let active = -1
  let open = false
  let hovering = false
  let scroller: Element | null = null
  let animation = 0
  let target = -1
  let revealTimer = 0
  let openTimer = 0
  let scrollFrame = 0

  site.onCleanup(() => {
    root.remove()
    win.clearTimeout(revealTimer)
    win.clearTimeout(openTimer)
    win.cancelAnimationFrame(animation)
    win.cancelAnimationFrame(scrollFrame)
    for (const landed of doc.querySelectorAll(".zc-pn-landed")) landed.classList.remove("zc-pn-landed")
  })

  const reducedMotion = () => win.matchMedia("(prefers-reduced-motion: reduce)").matches

  /** The element that scrolls the chat; ChatGPT scrolls an inner container, not the page. */
  function chatScroller(): Element {
    if (scroller?.isConnected) return scroller
    for (let node = prompts[0]?.parentElement ?? null; node; node = node.parentElement) {
      const { overflowY } = win.getComputedStyle(node)
      if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight) return (scroller = node)
    }
    return (scroller = doc.scrollingElement ?? doc.documentElement)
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
    peek.textContent = labels[index] ?? ""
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

  /** The prompt being read: the last one whose top is in the upper part of the chat. */
  function currentPrompt(): number {
    if (!prompts.length) return -1
    const view = viewport(chatScroller())
    const line = Math.max(landingLine(view) + 4, view.top + view.height * 0.4)
    let index = 0
    for (let i = 0; i < prompts.length; i++) if (prompts[i].getBoundingClientRect().top <= line) index = i
    return index
  }

  function refresh() {
    const next = [...doc.querySelectorAll(PROMPT)]
    if (next.length === prompts.length && next.every((prompt, i) => prompt === prompts[i])) return
    prompts = next
    scroller = null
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
    labels.length = 0
    prompts.forEach((prompt, i) => {
      const text = label(prompt)
      labels.push(text)
      const row = rows[i]
      row.setAttribute("aria-label", text)
      if (row.firstChild && row.firstChild.textContent !== text) row.firstChild.textContent = text
    })
    root.style.setProperty("--zc-count", String(Math.max(1, prompts.length)))
    root.toggleAttribute("data-empty", prompts.length < 2 && !open)
    if (!animation) {
      for (const row of rows) row.removeAttribute("data-active")
      active = -2
      setActive(currentPrompt())
    }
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
    const bubble = prompt.querySelector(BUBBLE) ?? prompt
    bubble.classList.remove("zc-pn-landed")
    // Restarts the animation when the same prompt is landed on twice.
    bubble.getBoundingClientRect()
    bubble.classList.add("zc-pn-landed")
    bubble.addEventListener("animationend", () => bubble.classList.remove("zc-pn-landed"), { once: true })
  }

  function stopScrolling() {
    if (!animation) return
    win.cancelAnimationFrame(animation)
    animation = 0
    target = -1
  }

  function scrollToPrompt(index: number) {
    const prompt = prompts[index]
    const element = chatScroller()
    const view = viewport(element)
    const from = element.scrollTop
    const max = element.scrollHeight - element.clientHeight
    const to = clamp(from + prompt.getBoundingClientRect().top - landingLine(view), 0, max)
    stopScrolling()
    target = index
    setActive(index)
    reveal(index)
    // "instant" also overrides a smooth scroll-behavior the page may set.
    if (reducedMotion() || Math.abs(to - from) < 2) {
      element.scrollTo({ top: to, behavior: "instant" })
      target = -1
      land(prompt)
      return
    }
    const duration = clamp(240 + Math.sqrt(Math.abs(to - from)) * 7, 260, 620)
    const begin = win.performance.now()
    const step = (now: number) => {
      const t = Math.min(1, (now - begin) / duration)
      element.scrollTo({ top: from + (to - from) * easeOutCubic(t), behavior: "instant" })
      if (t < 1) {
        animation = win.requestAnimationFrame(step)
        return
      }
      animation = 0
      target = -1
      land(prompt)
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
    if (animation && target >= 0) {
      index = target + step
    } else {
      const line = landingLine(viewport(chatScroller()))
      const tops = prompts.map((prompt) => prompt.getBoundingClientRect().top)
      index = step > 0 ? tops.findIndex((top) => top > line + 4) : tops.findLastIndex((top) => top < line - 4)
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
  for (const type of ["wheel", "touchstart"]) site.listen(win, type, stopScrolling, { capture: true, passive: true })
  site.listen(
    doc,
    "scroll",
    () => {
      if (animation || scrollFrame) return
      scrollFrame = win.requestAnimationFrame(() => {
        scrollFrame = 0
        setActive(currentPrompt())
      })
    },
    { capture: true, passive: true },
  )

  refresh()
  site.observe(doc.body ?? doc.documentElement, refresh)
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
