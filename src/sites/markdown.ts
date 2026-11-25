// The Markdown a chat copies as, shared by every site's copy extension.

export interface ChatMessage {
  role: "prompt" | "answer"
  /** Markdown, as the site stores it. */
  text: string
}

/** The whole chat, oldest first. Rules part the messages, since answers have headings of their own. */
export function chatMarkdown(title: string, assistant: string, messages: ChatMessage[]): string {
  const sections = messages.map(({ role, text }) => `## ${role === "prompt" ? "You" : assistant}\n\n${text.trim()}`)
  return `${[`# ${title.trim() || "Chat"}`, ...sections].join("\n\n---\n\n")}\n`
}
