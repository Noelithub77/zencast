// The Markdown a chat copies as, shared by every site's copy extension.

export interface ChatImage {
  /** How its site names it, unique in the chat. */
  id: string
  name: string
}

export interface ChatMessage {
  role: "prompt" | "answer"
  /** Markdown, as the site stores it. */
  text: string
  images: ChatImage[]
}

/** The whole chat, oldest first. Rules part the messages, since answers have headings of their own. */
export function chatMarkdown(title: string, assistant: string, messages: ChatMessage[], paths: Map<string, string>): string {
  const sections = messages.map(({ role, text, images }) => {
    const shown = images.map(({ id, name }) => {
      const path = paths.get(id)
      return path ? `![${name}](<${path.replaceAll("\\", "/")}>)` : `[Image: ${name}]`
    })
    // A prompt shows its images above its words, an answer below.
    const body = role === "prompt" ? [...shown, text] : [text, ...shown]
    return `## ${role === "prompt" ? "You" : assistant}\n\n${body.filter(Boolean).join("\n\n")}`
  })
  return `${[`# ${title.trim() || "Chat"}`, ...sections].join("\n\n---\n\n")}\n`
}
