<p align="center">
  <img src="src/shared/logo.svg" width="96" alt="Zencast logo" />
</p>

<h1 align="center">Zencast</h1>

<p align="center">
  <b>Describe the browser you want. Your agent builds it.</b>
</p>

<p align="center">
  A one-shot template for reshaping any Firefox-based browser with your coding agent, and my own setup for Zen: Raycast for Zen, a keyboard-first palette for tabs, spaces, containers, settings and my own keys.
</p>

<p align="center">
  <a href="https://zencast.allpyq.in">Website</a> · <a href="#install">Install</a> · <a href="#features">Features</a> · <a href="#keys">Keys</a> · <a href="#make-it-yours">Make it yours</a> · <a href="#how-do-you-make-a-browser-malleable">Why Firefox</a>
</p>

![Ctrl+K, type, Enter: the palette jumps to a tab in another space](docs/media/hero.gif)

## Install

One command finds your Zen profile, installs [Sine](https://github.com/CosmoCreeper/Sine) if it is missing, installs Zencast and walks you through the rest.

**Linux and macOS**

```bash
curl -fsSL https://raw.githubusercontent.com/Noelithub77/zencast/master/scripts/install/install.sh | bash
```

**Windows** (PowerShell)

```powershell
irm https://raw.githubusercontent.com/Noelithub77/zencast/master/scripts/install/install.ps1 | iex
```

Start Zen and press `Ctrl+K`. Updates arrive through Sine whenever Zen restarts.

> [!IMPORTANT]
> Zencast is not in the Sine store yet. Sine runs scripts from outside its store only when **Allow unsafe JS** is on, so setup asks to turn it on. That lets any mod you install from a link run with full browser access: install only mods you trust. Zencast is open source; every line it runs is in this repository.

<details>
<summary>Install by hand through Sine</summary>

1. Install Sine from its [releases](https://github.com/CosmoCreeper/Sine/releases/latest) and restart Zen.
2. In Zen settings › Sine, turn on "Enable installing JS from unofficial sources".
3. Paste `https://github.com/Noelithub77/zencast/tree/release` into Sine's install field.
4. Restart Zen.

</details>

## Features

**Everything is one search away.** Every tab in every space and folder, including pinned, essential and sleeping ones, plus history, bookmarks, folders, commands and every Zen setting. Loaded and recent tabs rank first; typos are forgiven. Type a key, like `alt s` or `ctrl space`, to see what it runs. Pages from your history, read live from Zen's own history, lead the "Web and history" section, each marked with when you last visited it ("Yesterday", "3 days ago"); searching settings comes after.

**Prefixes.** Start with `@` for tabs, `/` for commands, `#` for bookmarks, `$` for settings, `*` for mods or `!` for history, and the search keeps to that kind. `*` lists every Sine mod, on or off, and `Enter` toggles it. `!` lists recently closed tabs, then every page you visited, newest first under "Today", "Yesterday", "3 days ago", "Last week" and so on; typing searches all of your history, and `Enter` on a closed tab reopens it with its back history and container. `Backspace` on an empty search drops the prefix.

**Open anywhere.** In the palette, `Alt+1…9` aims results at a space and `Ctrl+1…9` at a container. The palette takes that space's colour and name, and `Enter` on an open tab moves it there. Press the key again to clear.

![Alt+2 tints the palette to a space, Ctrl+1 picks a container](docs/media/spaces.gif)

**Hold to reveal.** Hold `Ctrl` or `Alt` and each visible result underlines a letter in its title and shows it at the row's end, both in the same soft colour; the same key plus the letter runs it. Tap `Alt` instead and the letters stay until another tap or `Esc`, and the bare letter runs the row. A strip lists every other key that modifier takes in the palette, and numbers the containers (`Ctrl`) or spaces (`Alt`), so nothing has to be learned first.

![Holding Ctrl marks a letter in every result](docs/media/hints.gif)

**Key sheet.** `Ctrl+/`, anywhere in Zen, shows every Zencast key at once, grouped like the palette. Any other key, `Esc` or a click hides it. Zencast's keys work with the palette open too: `Ctrl+B` bookmarks, `Ctrl+Shift+,` opens settings.

**Search engines.** Type an engine's keyword from Zen's search settings and press `Tab` (`y` then `Tab` for YouTube) to search only that engine, with its suggestions, in a chip coloured from its icon. A keyword shows a dashed "Search YouTube `Tab`" hint right after what you typed, so the key is never a secret. `Backspace` on an empty query leaves it. Keywords and engines come straight from Zen's settings.

**Sessions.** Every run of Zen is saved as a session, named by when it started ("Today 09:12", "Yesterday 22:40", "Sat 18:51"), with each window kept apart, largest first. Pinned tabs and essentials are left out, since Zen keeps them anyway, and an unsynced window kept for one site shows as that site ("ChatGPT", "WhatsApp"). `Alt+S` lists them, newest first; pick one tab or a whole window back into this window, or press `Ctrl+Enter` on a session to restore every tab in it. Sessions older than a week are removed. Settings has a Sessions page too.

**Tab cleanup.** "Clean up tabs" lists the tabs you haven't selected for a week, oldest first; pinned and essential tabs stay. `Enter` on the top row closes them all into a dated bookmark folder under Other bookmarks / Tab cleanup, and `Ctrl+Enter` closes them without one. Undo brings them back asleep, in their spaces and containers. Switching to a tab from the list keeps it.

**Localhost.** `Alt+L` lists the dev servers running on your machine, by page title and port. `Enter` switches to the tab already on one, or opens it. The last list shows at once while a fresh scan updates it.

**Settings in place.** Type a setting's name: switches flip right in the list, and numbers or text open a prompt.

![Typing a setting's name and switching it from the palette](docs/media/settings.gif)

**Bookmarks from the keyboard.** `Ctrl+B` bookmarks the tab in the palette: name, folder, then an optional keyword, with `Esc` stepping back. On a page already bookmarked it opens the same fields to edit (name, URL, folder, keyword), plus its key and Delete. Every bookmark is searchable by title, folder or keyword, and any bookmark row edits with `Ctrl+E`, moves with `Ctrl+M` and deletes with `Ctrl+Shift+Backspace`; moves and deletes have Undo. "Browse bookmarks" walks the folders in Zen's order, and `Ctrl+Enter` on a folder opens its bookmarks as tabs.

**Quick links.** A bookmark's keyword is its quick link: `gh zencast` searches GitHub when the bookmark's URL has `%s`, `gh` alone asks for the query, and a keyword without `%s` opens its page. They are Firefox's own bookmark keywords, so Zen's address bar knows them too. "Add starter quick links" adds `gh`, `yt`, `wiki`, `mdn`, `npm`, `maps`, `gpt`, `claude` and `cf`, keeping any keyword you already use. "Quick links" lists everything you can reach by a word or a key: bookmark keywords, sites and folders given a key with `Ctrl+.`, and search engine keywords.

**Ask your AI.** Under the web search row, any query can open in your AI with it already in the prompt: ChatGPT by default, or Claude, chosen under AI in settings. `Ctrl+Shift+Enter` asks it whichever result is selected, as `Shift+Enter` searches the web. "Ask about this page" sends it a question about the open page with its address, quoting the selected text when there is some; an empty question asks for a summary.

**Your own shortcuts.** `Ctrl+.` records a shortcut for any command, or gives a tab, folder or site its own key. Shortcuts can be chords, like `Ctrl+Space` then `F`.

**Containers and privacy.** Open something new in a container, move a tab to another container with or without its signed-in session, or reset a site's data and history from a tab. "Always open this site in a container" makes a site leave the default container on its own: a page of it opens in that container instead, in the same space, while a tab you put in a container yourself stays where it is.

**Site extensions.** Code for one site, running inside its pages. On ChatGPT, `Shift+Up` and `Shift+Down` glide to the prompt above or below, even while typing, and a rail of ticks on the right marks every prompt, with a preview on hover. `Shift+Left` opens it into a list of each prompt's start; `Shift+Left` again, `Shift+Right` or `Esc` closes it. The palette opens with a "This site" section where `Enter` turns each extension on or off. Settings has a Site extensions page to write your own CSS and JS for any site; it runs with full browser access, so run only code you've read.

**Mod overlap.** Lists the Sine mods you have on that claim one of Zencast's keys or do a job the palette already does, each with a way to turn it off.

**Google account containers.** Zencast finds the Google accounts you're signed in to and gives each one its own container, named after its email. You sign in once in each, with the email already filled in. Signing in to another account offers a container for it. Only the list of emails is kept, never your cookies.

**Fast.** Measured in headless Zen with 300 tabs, at the 95th percentile:

| Open | Search | Keystroke |
| --- | --- | --- |
| 24 ms | 3.4 ms | 11 ms |

<p>
  <img src="docs/media/palette.png" width="49%" alt="The palette with tabs, commands and sites" />
  <img src="docs/media/actions.png" width="49%" alt="The actions panel for a result" />
</p>

## Keys

A site's own shortcuts win: on GitHub, `Ctrl+K` is GitHub's search. A key the page leaves unused comes back to Zencast, and `Ctrl+T`, which pages never get, always opens the palette.

| Key | Action |
| --- | --- |
| `Ctrl+K` | Open the palette |
| `Ctrl+,` | Zen settings |
| `Ctrl+Shift+,` | Zencast settings |
| `Ctrl+B` | Bookmark the tab, or edit its bookmark |
| `Ctrl+/` | Every Zencast key |
| `Alt+1…9` | Move the tab to space 1…9 and follow it |
| `Alt+Shift+1…9` | Switch to space 1…9 |
| `Alt+P` | Pin or unpin the tab; `Alt+Shift+P` sets its pinned URL to the current URL |
| `Ctrl+Shift+N` | New folder, or a subfolder of the current tab's folder |
| `Alt+Shift+C` | Move the tab to a container; `Ctrl+Enter` takes its signed-in session along |
| `Ctrl+Shift+1…9` | Open the page in a new tab in container 1…9 |
| ``Ctrl+Shift+` `` | Open the page in a new tab outside every container |
| `Alt+Shift+W` | Reset the tab's site data and history |
| `Alt+S` | Past sessions |
| `Alt+L` | Local dev servers |
| `Ctrl+Space` then `E`, `F`, `S`, `C` | Toggle essential, move to a folder, move to a space, move to a container |

In the palette:

| Key | Action |
| --- | --- |
| `Enter`, `Ctrl+Enter` | Run the result's first or second action; the footer names both |
| `Ctrl+J` | All actions for the result |
| `Ctrl+K` | Close; whichever key opened the palette closes it |
| Hold `Ctrl` or `Alt` | Letter hints on results and a list of that modifier's keys; numbers on containers or spaces |
| Tap `Alt` | Keep the letter hints up; a bare letter runs the marked result |
| `Alt+1…9`, `Ctrl+1…9` | Open results in that space or container |
| `Ctrl+.` | Record a shortcut, or assign a key to a tab, folder or site |
| `@`, `/`, `#`, `$`, `*`, `!` first | Search only tabs, commands, bookmarks, settings, mods or history |
| `Shift+Enter` | Search the web for the typed text, whatever is selected |
| `Tab`, `→` | Accept the inline completion; after an engine keyword, search that engine |
| `Esc` | Back, then close |

Typing the start of a site completes it inline, even over a command or container with the same start (`allpyq` becomes `allpyq.in`). Your history comes first, most visited first (`amazon` becomes `amazon.in`), then open tabs and the DNS cache, and last a live DNS lookup of the name with common endings (`.com`, `.in`, `.io`, `.dev`, `.app`, `.org`, `.net`). `Enter` opens the completed address; delete the completion and a tab whose title or address starts with what you typed leads instead, `Shift+Enter` searches the web for the typed text whichever result is selected, and `Ctrl+Shift+Enter` asks your AI; the footer names the key. Unloaded tabs are greyed out everywhere, and under `@` they get their own section below the loaded ones, with the current tab among the loaded. The empty palette leads with your last seven loaded tabs, the one you just left first, and the current tab with where it lives, then everything else but tabs; typing searches every tab. Each tab shows where it lives, as space / folder / subfolder. Search reaches every tab in every space, past the result limit, and finds a renamed tab by its page's title too. Close the palette mid-query and the next open brings the text back, selected.

## Make it yours

These defaults are my own setup, built around how I use Zen, and some of them replace Zen's keys:

| Key | Zen's own action, replaced |
| --- | --- |
| `Alt+1…9` | Select tab 1…9 on Linux (Zencast moves the tab to that space, only while it exists) |
| `Ctrl+K` | Focus web search |
| `Ctrl+Shift+N` | New unsynced window |

Change any of them in settings (`Ctrl+Shift+,`, or the gear on Zencast's card in Sine).

![The settings page: shortcuts, Zen settings, folders and general](docs/media/settings.png)

### Make it look like anything

A look is one CSS file for Zen's own window. These four are real Zen, restyled by the files in [`src/looks/`](src/looks) and captured by `pnpm ops look`:

<p>
  <img src="docs/media/looks/candy.webp" width="49%" alt="Candy: a pastel gradient browser with rounded tabs" />
  <img src="docs/media/looks/pink.webp" width="49%" alt="Pink: sidebar, tabs and pages all in pink" />
  <img src="docs/media/looks/terminal.webp" width="49%" alt="Terminal: black, phosphor green and monospace" />
  <img src="docs/media/looks/paper.webp" width="49%" alt="Paper: cream pages, ink outlines and a serif face" />
</p>

Ask your agent for a look; the `restyle` skill has it write the CSS, preview it headless and ship it.

### Fork it

Zencast is a template for customising Zen, or any Firefox, from the inside. A Sine mod runs with full browser access, so anything the browser's own UI can do, a fork can do. Fork the repository and point your agent at it; everything it needs to start is here:

| | |
| --- | --- |
| [`AGENTS.md`](AGENTS.md) | Map of the code and its conventions |
| [`.claude/skills/`](.claude/skills) | Add a command, restyle Zen, find Zen and Firefox internals, ship a release |
| `pnpm ops` | Build, install into a profile, probe a live Zen with `eval` and real sites with `page`, preview looks, run e2e and benchmarks headless |
| [`scripts/install/`](scripts/install) | The one-line setup, ready to point at your fork |
| [`docs/distribution.md`](docs/distribution.md) | How the mod ships and updates through Sine |

```bash
pnpm install
```

```bash
pnpm ops --help
```

## How do you make a browser malleable?

Malleable software is "a software ecosystem where anyone can adapt their tools to their needs with minimal friction".[^malleable] The browser is where most of us work all day, and it is one of the hardest tools to change. There are four ways in:

| Route | How deep it goes | What a change costs | Security updates |
| --- | --- | --- | --- |
| Chrome extension | Web pages and a sandboxed API | Reload the extension | Chrome's own |
| Vivaldi JS mods | Vivaldi's HTML interface | Copy the scripts back after every update[^vivaldi] | Vivaldi's own |
| Fork Chromium | Everything | Rebuild the browser | Only as fast as you rebase |
| **Firefox with a script loader** | **Everything the browser's own interface can do** | **Edit and restart; CSS applies live** | **Firefox's or Zen's own** |

**Extensions stop at the sandbox.** Chrome's toolbar, tab strip and dialogs are native C++ views,[^views] not a page a script can reach. An extension gets the tabs, history and a small part of settings; it cannot change the interface, it may suggest at most four shortcuts, and some Chrome shortcuts "always take priority" over it.[^commands] Spaces, folders and containers do not exist there to script.

**Forking Chromium means owning a browser.** The source alone needs at least 100 GB of disk and half an hour to download on a fast connection,[^chromium-build] every change means a rebuild, and nothing loads live. Chrome now ships a major version every two weeks with security fixes weekly in between,[^cadence] and a fork is exposed for as long as it trails: attackers already exploit the gap between a fix landing in Chromium and browsers shipping it.[^patch-gap] Vivaldi is the closest Chromium gets to modding, and its JS mods are wiped by every update.[^vivaldi]

**Firefox still lets you in.** Its interface is built from markup, CSS and JavaScript, like a web page. Firefox 57 retired the old add-ons that could change it,[^ff57] but a script loader in the install folder still runs your files "in Firefox browser context", with the same reach as the browser's own code.[^fx-autoconfig] The browser updates as usual underneath, so security fixes arrive on the vendor's schedule, and your mod is a few files in your profile.

**Zen is the best starting point.** It is Firefox with spaces, folders, essentials, split view and compact mode already built, and a community that mods it daily: its interface can be restyled live from the Browser Toolbox,[^zen-live] and [Sine](https://github.com/CosmoCreeper/Sine) adds the script loader with installs and updates from a link. Zencast builds on all of it, and as of October 2026 no other setup gets this deep at this cost.

[^malleable]: Geoffrey Litt, Josh Horowitz, Peter van Hardenberg and Todd Matthews, [Malleable software: Restoring user agency in a world of locked-down apps](https://www.inkandswitch.com/essay/malleable-software/), Ink & Switch, June 2025.
[^views]: Chromium, [Browser Views](https://chromium.googlesource.com/chromium/src.git/+/main/chrome/browser/ui/views/README.md): the browser window, tabs and dialogs are implemented in Views, Chromium's C++ UI toolkit.
[^commands]: Chrome for Developers, [chrome.commands](https://developer.chrome.com/docs/extensions/reference/api/commands).
[^chromium-build]: Chromium, [Checking out and building Chromium on Linux](https://chromium.googlesource.com/chromium/src/+/main/docs/linux/build_instructions.md): at least 100 GB of free disk and 8 GB of RAM, with more than 16 GB "highly recommended"; the checkout alone takes "30 minutes on even a fast connection".
[^cadence]: Chrome for Developers, [Fresher features, faster fixes: the two-week release cycle is here](https://developer.chrome.com/blog/chrome-two-week-start), September 2026.
[^patch-gap]: CSO Online, [Attackers are weaponizing the gap between Chromium fixes and Chrome patches](https://www.csoonline.com/article/4220939/attackers-are-weaponizing-the-gap-between-chromium-fixes-and-chrome-patches.html), September 2026.
[^vivaldi]: Vivaldi forum, [Modding Vivaldi](https://forum.vivaldi.net/topic/10549/modding-vivaldi): "Functional changes (JS files) however will get wiped after each update".
[^ff57]: Mozilla Add-ons Blog, [The road to Firefox 57: compatibility milestones](https://blog.mozilla.org/addons/2017/02/16/the-road-to-firefox-57-compatibility-milestones/), February 2017.
[^fx-autoconfig]: MrOtherGuy, [fx-autoconfig](https://github.com/MrOtherGuy/fx-autoconfig), a minimal loader using Firefox's AutoConfig. Sine installs a loader the same way.
[^zen-live]: Zen docs, [Live editing Zen theme](https://docs.zen-browser.app/guides/live-editing).
