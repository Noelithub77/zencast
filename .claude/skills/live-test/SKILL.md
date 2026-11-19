---
name: live-test
description: Test a site extension, or any page-level behaviour, against a real website signed in as the owner, in an isolated headless Zen with a copy of their cookies. Use when a site extension misbehaves on the live site, when a site changed its markup, when probing a site's DOM or private API before writing code against it, or when capturing a real page as a local fixture.
---

# Live test with the owner's session

Fixtures in `scripts/ops/e2e.ts` prove behaviour; only the live site shows what it does today. `ops page` opens a real URL in a throwaway headless Zen, runs your JS inside the page and prints what it returns. With `--signed-in` the temporary profile gets a copy of the owner's cookies and containers, so the page is exactly what the owner sees.

The owner allowed copying all their cookies into the temporary profile (2026-11-19). That is the whole grant: never drive, read or change their running Zen or real profile, and never send their data anywhere but the page it came from.

## Run a probe

```bash
pnpm ops build                      # page refuses to run on a stale build
pnpm --silent ops page --signed-in https://chatgpt.com/ "return document.title" --json
pnpm --silent ops page --signed-in --timeout 180 <url> --file probe.js --json
```

- The script runs after `document.readyState` is `complete`, as the body of an async function. Return a JSON-serialisable value; a thrown error comes back with its stack.
- It runs as a custom site extension in a system-principal sandbox: `window`, `document` and `site` (the `SiteApi`) are the page's, and `Services`, `Cc` and `Ci` work. Built-in site extensions stay on, so you test them as shipped.
- Helpers: `sleep(ms)`, `until(fn, ms = 15000)` and `press("shift+up")`, which sends real key events through `nsITextInputProcessor`, as from a keyboard.
- `--timeout <s>` (default 60) bounds the whole run, for `eval` too. `eval --signed-in` drives the browser window instead, for keys sent the way a real keyboard sends them (`nsITextInputProcessor` on the chrome window) or screenshots (`drawSnapshot`). Keep probe scripts in the session's scratchpad, not the repo.
- Headless Zen starts fresh each run: page state (scroll, typed text) does not carry over.

## Write probes that measure

Live pages load, re-render and animate on their own clock. Fixed sleeps give false passes and false failures.

- Wait for a condition with `until`, then for stillness: sample the value a few times and accept it once it stops changing.
- Report numbers and ids (`index@seconds`, scroll tops, counts), not booleans, so one run explains itself.
- Read the extension's state from what it renders (rows, `data-active`, `--zc-*` properties), the way the owner sees it.
- One question per run. A failing step is evidence; rerun once before changing code, since live sites are noisy.

## Capture a real page

Save the page's markup to build a fixture from, or to diff when a site changes:

```bash
pnpm --silent ops page --signed-in <url> --file capture.js --out fixtures/real/<site>-<what>.html
```

```js
// capture.js: the rendered DOM without scripts or Zencast's own nodes
const copy = document.documentElement.cloneNode(true)
for (const node of copy.querySelectorAll('script, noscript, iframe, link[rel="preload"], link[rel="modulepreload"], [class^="zc-"]')) node.remove()
return "<!doctype html>\n" + copy.outerHTML
```

`fixtures/real/` is gitignored: captures hold the owner's chats and account details, and the repository is public. Never commit one, quote its personal content in commits, docs or issues, or copy it into `e2e.ts`. A fixture in `e2e.ts` reproduces only the structure (attributes, nesting, sizes) with made-up text.

## ChatGPT notes (2026-11)

- A prompt is `[data-user-message-bubble]` inside `[data-turn-key]`; its text is in `.whitespace-pre-wrap`. A turn's key is the id of its first message, so a prompt's turn key is its message id. The chat scrolls in `.thread-scroll-container`.
- The page is virtualized: it renders only the turns near the view, loads older ones as you scroll up, and `scrollHeight` changes while it does. A chat opens at its end, with a tall padding under the last turn. Older turns can load a moment after a scroll stops and shift the chat by thousands of pixels, so check positions after the page is still, not right after a jump.
- The dark theme sets `color-scheme: dark` on the root, not a `.dark` class; style with `Canvas` and `CanvasText`.
- Chats can end in long assistant-only turns (scheduled tasks), whose turn keys are assistant message ids.
- With Dark Reader on, hydration fails and ChatGPT re-renders the whole document about 3 s after load, dropping nodes it doesn't own from `<html>`.
- `GET /api/auth/session` gives `accessToken`; `GET /backend-api/conversation/<id>` with `Authorization: Bearer <token>` gives `mapping` and `current_node`. Walk `parent` from `current_node` for the branch shown. The API can hold user messages the page never renders; `src/sites/chatgpt/conversation.ts` reads it.
- Fetch through the page (`window.fetch`) so its cookies apply, and parse with `JSON.parse(await response.text())` to stay clear of the page's compartment.

The temporary profile has none of the owner's browser extensions. When a bug only shows in their Zen, load them in an `eval --signed-in` script with `AddonManager.installTemporaryAddon(new FileUtils.File(path))` from copies of the `.xpi` files in their profile's `extensions/` folder, and bisect. Extensions start with default settings, and a VPN extension can stop pages loading.
