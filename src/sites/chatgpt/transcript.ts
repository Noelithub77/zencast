// A chat's prompts and final answers as Markdown, from ChatGPT's own API. Thinking, searches and
// tool work stay out; sources become links and files are named.
import type { Chat } from "../copy-chat"
import type { ChatImage, ChatMessage } from "../markdown"
import { chart, plainAnswer, type Sources } from "./answer-markup"
import { branchOf, field, imageIds, isHidden } from "./conversation"

// ChatGPT marks citations and widgets inside an answer's text as \ue200 name \ue202 data \ue201.
const MARK = /\ue200([^\ue200-\ue202]*)(?:\ue202([^\ue200\ue201]*))?\ue201/g

const text = (value: unknown): string => (typeof value === "string" ? value : "")
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

/** A citation as Markdown: ChatGPT's own replacement when it has one, else links to its pages or its file's name. */
function reference(ref: unknown): string {
  const alt = text(field(ref, "alt"))
  if (alt) return alt
  const links = [ref, ...list(field(ref, "items"))].flatMap((item) => {
    const url = text(field(item, "url"))
    return url ? [`[${text(field(item, "attribution")) || text(field(item, "title")) || url}](${url})`] : []
  })
  return links.length ? `(${links.join(", ")})` : text(field(ref, "name"))
}

/** A marked widget's words: an entity's name or a chart's numbers; nothing for the rest. */
function widget(name: string, data: string): string {
  try {
    const value: unknown = JSON.parse(data)
    if (name === "entity") return text(list(value)[1])
    if (name === "genui") return chart(field(field(value, "charts_widget_v2"), "content"))
  } catch {
    // Not data.
  }
  return ""
}

/** An answer's text with its marks and UI markup turned into plain Markdown. */
function answerText(raw: string, references: unknown, sources: Sources): string {
  let out = raw
  for (const ref of list(references)) {
    const mark = text(field(ref, "matched_text"))
    // Some references match a bare space; only marks stand for something.
    if (!/[\ue200\u3010]/.test(mark) || field(ref, "type") === "client_defined_widget") continue
    out = out.replaceAll(mark, () => reference(ref))
  }
  return plainAnswer(
    out.replace(MARK, (_, name: string, data: string | undefined) => widget(name, data ?? "")),
    sources,
  )
}

/** Search results by the name answers cite them with, from every message that carries some. */
function sourcesOf(branch: unknown[]): Sources {
  const sources: Sources = new Map()
  const groups = branch.flatMap((message) => list(field(field(message, "metadata"), "search_result_groups")))
  for (const entry of groups.flatMap((group) => list(field(group, "entries")))) {
    const ref = field(entry, "ref_id")
    sources.set(`turn${String(field(ref, "turn_index"))}${String(field(ref, "ref_type"))}${String(field(ref, "ref_index"))}`, entry)
  }
  return sources
}

/** A message's images, named as they were attached, and the names of its other files. */
function attachments(message: unknown): { images: ChatImage[]; files: string[] } {
  const attached = list(field(field(message, "metadata"), "attachments"))
  const shown = new Set(imageIds(message))
  const images = [...shown].map((id) => ({ id, name: text(field(attached.find((file) => field(file, "id") === id), "name")) || "image" }))
  const files = attached.flatMap((file) => {
    const name = text(field(file, "name"))
    return name && !shown.has(text(field(file, "id"))) ? [`[File: ${name}]`] : []
  })
  return { images, files }
}

/** One message's part of the copy; null for thinking, tool work and anything else the copy leaves out. */
function chatMessage(message: unknown, sources: Sources): ChatMessage | null {
  const content = field(message, "content")
  const kind = field(content, "content_type")
  if (isHidden(message) || (kind !== "text" && kind !== "multimodal_text")) return null
  const role = field(field(message, "author"), "role")
  const { images, files } = attachments(message)
  const body = list(field(content, "parts"))
    .filter((part) => typeof part === "string")
    .join("\n\n")
  const metadata = field(message, "metadata")
  if (role === "user") {
    const quoted = text(field(metadata, "targeted_reply"))
    return { role: "prompt", images, text: [quoted && quoted.replace(/^/gm, "> "), files.join("\n"), body.trim()].filter(Boolean).join("\n\n") }
  }
  // A tool's only part in an answer is the images it made.
  if (role === "tool") return { role: "answer", images, text: "" }
  const channel = field(message, "channel")
  const recipient = field(message, "recipient")
  if (role !== "assistant" || (channel && channel !== "final") || (recipient && recipient !== "all")) return null
  return { role: "answer", images, text: answerText(body, field(metadata, "content_references"), sources).trim() }
}

/**
 * The chat's messages, oldest first, on the branch shown. `last` is the chat's last turn in the page,
 * which ends the copy too: the API can hold turns past it that the page never shows.
 */
export function parseTranscript(conversation: unknown, last: string | null): Chat | null {
  const branch = branchOf(conversation)
  if (!branch) return null
  const sources = sourcesOf(branch)
  const messages: ChatMessage[] = []
  // The turn holding `last` runs to the next prompt.
  let reachedLast = false
  for (const message of branch) {
    const part = chatMessage(message, sources)
    if (part?.role === "prompt" && reachedLast) break
    if (last && field(message, "id") === last) reachedLast = true
    if (!part || (!part.text && !part.images.length)) continue
    const previous = messages[messages.length - 1]
    if (part.role === "answer" && previous?.role === "answer") {
      previous.text = [previous.text, part.text].filter(Boolean).join("\n\n")
      previous.images.push(...part.images)
    } else messages.push(part)
  }
  return { title: text(field(conversation, "title")), messages }
}
