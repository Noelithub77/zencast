// A chat's prompts and final answers as Markdown, from ChatGPT's own API. Thinking, searches and
// tool work stay out; sources become links and files are named.
import type { ChatMessage } from "../markdown"
import { branchOf, field, isHidden, isJson } from "./conversation"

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

/** An answer's text with its marks turned into links, names and chart data; unknown ones are dropped. */
function answerText(raw: string, references: unknown): string {
  let out = raw
  for (const ref of list(references)) {
    const mark = text(field(ref, "matched_text"))
    // Some references match a bare space; only marks stand for something.
    if (!/[\ue200\u3010]/.test(mark) || field(ref, "type") === "client_defined_widget") continue
    out = out.replaceAll(mark, () => reference(ref))
  }
  return out.replace(MARK, (_, name: string, data: string | undefined) => {
    if (name === "genui" && data) return `\n\n\`\`\`json\n${data}\n\`\`\`\n\n`
    if (name !== "entity" || !data) return ""
    try {
      return text(list(JSON.parse(data))[1])
    } catch {
      return ""
    }
  })
}

function promptText(message: unknown, body: string): string {
  const metadata = field(message, "metadata")
  const quoted = text(field(metadata, "targeted_reply"))
  const files = list(field(metadata, "attachments")).flatMap((file) => {
    const name = text(field(file, "name"))
    const kind = text(field(file, "mime_type")).startsWith("image/") ? "Image" : "File"
    return name ? [`[${kind}: ${name}]`] : []
  })
  return [quoted && quoted.replace(/^/gm, "> "), files.join("\n"), body].filter(Boolean).join("\n\n")
}

/**
 * The chat's messages, oldest first, on the branch shown. `last` is the chat's last turn in the page,
 * which ends the copy too: the API can hold turns past it that the page never shows.
 */
export function parseTranscript(conversation: unknown, last: string | null): { title: string; messages: ChatMessage[] } | null {
  const branch = branchOf(conversation)
  if (!branch) return null
  const messages: ChatMessage[] = []
  // The turn holding `last` runs to the next prompt.
  let reachedLast = false
  for (const message of branch) {
    const role = field(field(message, "author"), "role")
    const prompt = role === "user"
    if (prompt && reachedLast) break
    if (last && field(message, "id") === last) reachedLast = true
    const content = field(message, "content")
    const kind = field(content, "content_type")
    if (isHidden(message) || (kind !== "text" && kind !== "multimodal_text")) continue
    const channel = field(message, "channel")
    const recipient = field(message, "recipient")
    if (!prompt && (role !== "assistant" || (channel && channel !== "final") || (recipient && recipient !== "all"))) continue
    const body = list(field(content, "parts"))
      .filter((part) => typeof part === "string")
      .join("\n\n")
    const markdown = (prompt ? promptText(message, body) : answerText(body, field(field(message, "metadata"), "content_references"))).trim()
    if (!markdown) continue
    const previous = messages[messages.length - 1]
    if (!prompt && previous?.role === "answer") previous.text += `\n\n${markdown}`
    else messages.push({ role: prompt ? "prompt" : "answer", text: markdown })
  }
  return isJson(conversation) ? { title: text(conversation.title), messages } : null
}
