// ChatGPT writes some answers in its own UI markup: Markdown with tags such as `<card>`, `<Cite/>` and
// `<Chart/>`, and `{…}` expressions. This flattens one to plain Markdown: layout and controls go, their
// words stay, citations become links and charts become tables. Code blocks are left as they are.
import { field, isJson } from "./conversation"

/** Search results and products by the name answers use for them ("turn12search3"). */
export type Sources = Map<string, unknown>

const text = (value: unknown): string => (typeof value === "string" ? value : "")
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

const REFERENCE = /^turn\d+[a-z_]+\d+/
// Tags whose contents stay.
const LAYOUT = new Set("box row col card grid grid-item text caption title label badge radio-group radio checkbox".split(" "))
const DROPPED = new Set("icon divider spacer slider AsyncImage AsyncImageGroup SuggestAutomation".split(" "))
// Dropped with everything inside them.
const CUT = new Set(["svg", "button"])
// Tags whose contents read as a line of their own.
const LINES = new Set(["text", "caption", "title", "label", "badge", "radio", "checkbox"])
const INLINE: Record<string, (attributes: Map<string, string>, sources: Sources) => string> = {
  Cite: (attributes, sources) => cite([...(attributes.get("ref") ?? attributes.get("refs") ?? "").matchAll(/turn\d+[a-z_]+\d+/g)].map(([name]) => name), sources),
  Entity: (attributes, sources) => resolve(attributes.get("value") ?? "", sources),
  Chart: (attributes) => chart(parse((attributes.get("content") ?? "").slice(1, -1))),
}

interface Tag {
  name: string
  closing: boolean
  selfClosing: boolean
  attributes: Map<string, string>
  end: number
}

/** The end of a `{…}` starting at `start`, past nested braces and quoted ones; -1 when it never closes. */
function braceEnd(source: string, start: number): number {
  let depth = 0
  let quote = ""
  for (let i = start; i < source.length; i++) {
    const char = source[i]
    if (quote) {
      if (char === "\\") i++
      else if (char === quote || (char === "\n" && quote !== "`")) quote = ""
    } else if (char === '"' || char === "'" || char === "`") quote = char
    else if (char === "{") depth++
    else if (char === "}" && --depth === 0) return i + 1
  }
  return -1
}

function readTag(source: string, start: number): Tag | null {
  const open = /<(\/?)([A-Za-z][\w-]*)/y
  open.lastIndex = start
  const match = open.exec(source)
  if (!match) return null
  const [, slash, name] = match
  if (!LAYOUT.has(name) && !DROPPED.has(name) && !CUT.has(name) && !(name in INLINE) && name !== "Link") return null
  const attributes = new Map<string, string>()
  let at = open.lastIndex
  for (;;) {
    const part = /\s*(?:(\/?>)|([\w:-]+)(=?))/y
    part.lastIndex = at
    const next = part.exec(source)
    if (!next) return null
    at = part.lastIndex
    if (next[1]) return { name, closing: !!slash, selfClosing: next[1] === "/>", attributes, end: at }
    if (!next[3]) continue
    const quote = source[at]
    const end = quote === "{" ? braceEnd(source, at) : quote === '"' || quote === "'" ? source.indexOf(quote, at + 1) + 1 : 0
    if (end <= 0) return null
    // `{…}` keeps its braces, so a value can be told from an expression.
    attributes.set(next[2], quote === "{" ? source.slice(at, end) : source.slice(at + 1, end - 1))
    at = end
  }
}

/** A plain value, or what `{turn1product0.title}` points at; other expressions are code, and give nothing. */
function resolve(value: string, sources: Sources): string {
  if (!value.startsWith("{")) return value
  const expression = value.slice(1, -1).trim()
  const name = REFERENCE.exec(expression)?.[0]
  if (!name) return /^"[^"]*"$/.test(expression) ? expression.slice(1, -1) : ""
  const source = sources.get(name)
  const path = expression.slice(name.length + 1).split(".")
  const found = path.reduce<unknown>((at, key) => field(at, key), source)
  return text(found) || (path.at(-1) === "uri" ? text(field(source, "url")) : "")
}

function cite(names: string[], sources: Sources): string {
  const links = names.flatMap((name) => {
    const source = sources.get(name)
    const url = text(field(source, "url"))
    return url ? [`[${text(field(source, "attribution")) || text(field(source, "title")) || url}](${url})`] : []
  })
  return links.length ? `(${[...new Set(links)].join(", ")})` : ""
}

function parse(json: string): unknown {
  try {
    return JSON.parse(json)
  } catch {
    return null
  }
}

/** A chart's numbers as a table; nothing for anything that isn't one. */
export function chart(spec: unknown): string {
  const xKey = text(field(spec, "xKey"))
  const series = list(field(spec, "series")).filter((item) => text(field(item, "dataKey")))
  const rows = list(field(spec, "data")).filter(isJson)
  if (!xKey || !series.length || !rows.length) return ""
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`
  const table = [
    line([xKey, ...series.map((item) => text(field(item, "label")) || text(field(item, "dataKey")))]),
    line(["---", ...series.map(() => "---:")]),
    ...rows.map((row) => line([String(row[xKey] ?? ""), ...series.map((item) => `${String(row[text(field(item, "dataKey"))] ?? "")}${text(field(item, "valueSuffix"))}`)])),
  ]
  return `\n\n${table.join("\n")}\n\n`
}

/** The items of a list an answer declares (`{@body const steps = […]}`), by its name. */
function declaredList(directive: string, lists: Map<string, string[]>) {
  const match = /^\{@body\s+const\s+(\w+)\s*=\s*(\[[\s\S]*\])\s*\}$/.exec(directive)
  if (!match) return
  const items = parse(match[2])
  if (Array.isArray(items)) lists.set(match[1], items.filter((item) => typeof item === "string"))
}

/** The end of the code starting at `at` (a fenced block or an inline span), or 0 when none does. */
function codeEnd(source: string, at: number): number {
  if (source[at] !== "`" && source[at] !== "~") return 0
  const code = /(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n[ \t]*\1[`~]*(?=\n|$)|(`+)[^`\n]+\2(?!`)/y
  code.lastIndex = at
  return code.exec(source) ? code.lastIndex : 0
}

export function plainAnswer(source: string, sources: Sources): string {
  let out = ""
  let depth = 0
  const lists = new Map<string, string[]>()
  const links: string[] = []
  // A layout's own indentation would make code blocks in Markdown.
  const dedent = () => {
    if (depth > 0) out = out.replace(/\n[ \t]+$/, "\n")
  }
  for (let i = 0; i < source.length; ) {
    const code = codeEnd(source, i)
    if (code) {
      out += source.slice(i, code)
      i = code
      continue
    }
    const char = source[i]
    const tag = char === "<" ? readTag(source, i) : null
    if (tag) {
      const { name, closing, selfClosing, attributes } = tag
      i = tag.end
      if (CUT.has(name)) {
        const close = closing || selfClosing ? -1 : source.indexOf(`</${name}>`, i)
        if (close >= 0) i = close + name.length + 3
      } else if (name === "Link") {
        const url = resolve(attributes.get("url") ?? "", sources)
        const title = resolve(attributes.get("title") ?? "", sources)
        if (selfClosing) out += url ? `[${title || url}](${url})` : title
        else if (closing) out += links.pop() ?? ""
        else {
          if (url) out += "["
          links.push(url ? `](${url})` : "")
        }
      } else if (name in INLINE) out += INLINE[name](attributes, sources)
      else if (LAYOUT.has(name) && !selfClosing) {
        depth = Math.max(0, depth + (closing ? -1 : 1))
        if (LINES.has(name)) {
          dedent()
          if (closing) out += "\n\n"
          else if (name === "radio" || name === "checkbox") out += "- "
        }
      }
      continue
    }
    const end = char === "{" && (depth > 0 || /^\{(?:[@#/:]|turn\d)/.test(source.slice(i, i + 8))) ? braceEnd(source, i) : -1
    if (end > 0) {
      const expression = source.slice(i, end)
      const each = /^\{#each\s+(\w+)\s/.exec(expression)
      const close = each ? source.indexOf("{/each}", end) : -1
      declaredList(expression, lists)
      if (each && close >= 0) {
        out += `\n${(lists.get(each[1]) ?? []).map((item) => `- ${item}`).join("\n")}\n`
        i = close + "{/each}".length
        continue
      }
      out += /^\{[@#/:]/.test(expression) ? "" : resolve(expression, sources)
      i = end
      continue
    }
    if (char !== " " && char !== "\t") dedent()
    out += char
    i++
  }
  return tidy(out)
}

/** Drops the blank runs and trailing spaces removed tags leave, outside code blocks. */
function tidy(markdown: string): string {
  return markdown
    .split(/(```[\s\S]*?```)/)
    .map((part, i) => (i % 2 ? part : part.replace(/\*{4}/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n")))
    .join("")
    .trim()
}
