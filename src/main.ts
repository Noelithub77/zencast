// Mod entry: Sine imports this module once per browser window.
import { watchBookmarks } from "@/browser/bookmarks"
import { watchEngines } from "@/browser/engines"
import { watchGoogleSignIns } from "@/browser/google"
import { historySearch } from "@/browser/history"
import { watchNewTabButtons } from "@/browser/new-tab-buttons"
import { watchSessions } from "@/browser/sessions"
import { watchSiteContainers } from "@/browser/site-containers"
import { watchSiteExtensions } from "@/browser/site-extensions"
import { saveSiteImages } from "@/browser/site-files"
import { addSineSettingsButton } from "@/browser/sine-card"
import { notify, registerToasts } from "@/browser/toast"
import { pageSeesKeyFirst } from "@/browser/zen-shortcuts"
import { openSettings } from "@/commands/catalog"
import { offerGoogleContainers } from "@/commands/google"
import { buildIndex, paletteOnCtrlT } from "@/keys/bindings"
import { startKeyEngine } from "@/keys/engine"
import { siteKeepsKey } from "@/keys/site-keys"
import { closePalette, commandContext, disposeController, initController, openPalette, runCommand } from "@/palette/controller"
import { mountPalette } from "@/palette/host"
import { perfSnapshot } from "@/palette/perf"
import { getState, setState } from "@/palette/store"
import { onConfigChange, readConfig } from "@/shared/config"

function start(win: Window): () => void {
  const disposers: Array<() => void> = []
  initController(win)
  disposers.push(
    disposeController,
    registerToasts(win),
    watchBookmarks(),
    watchEngines(win),
    watchGoogleSignIns(win, (emails) => offerGoogleContainers(win, emails)),
    watchSessions(win),
    watchSiteContainers(win),
    watchSiteExtensions(win),
  )
  try {
    disposers.push(historySearch().attach())
  } catch (error) {
    console.error("[zencast] attaching history search", error)
  }

  // Also keeps readConfig current when the settings page writes the pref.
  let index = buildIndex(readConfig())
  let recording = false
  disposers.push(onConfigChange((config) => (index = buildIndex(config))))

  disposers.push(
    startKeyEngine(win, {
      index: () => index,
      context: commandContext,
      paused: () => recording || getState().open,
      pageFirst: (event, combo) => pageSeesKeyFirst(win, event, combo),
      siteKeeps: (event, combo) => siteKeepsKey(win, readConfig(), event, combo),
      // The engine stops a bound key before the key sheet sees it, so running another command hides it here.
      dispatch: (command) => {
        if (command.id !== "zencast.keys") setState({ keySheet: false })
        void runCommand(command)
      },
      onChord: (chord) => setState({ chord }),
    }),
  )

  // Mounting is the slowest step, so it happens at idle; a key pressed before then only updates the
  // store and the palette renders open as soon as it mounts.
  let unmount: (() => void) | null = null
  const idle = win.requestIdleCallback(() => (unmount = mountPalette(win)))
  const historyIdle = win.requestIdleCallback(() => {
    try {
      historySearch().warm()
    } catch (error) {
      console.error("[zencast] loading history search", error)
    }
  })
  disposers.push(() => {
    win.cancelIdleCallback(idle)
    win.cancelIdleCallback(historyIdle)
    unmount?.()
  })

  disposers.push(watchNewTabButtons(win, () => paletteOnCtrlT(readConfig()), () => openPalette()))

  disposers.push(addSineSettingsButton(win, () => openSettings(win)))

  win.Zencast = {
    open: () => openPalette(),
    close: () => closePalette(false),
    perf: perfSnapshot,
    setRecording: (on) => (recording = on),
    notify: (text) => notify(win, text),
    saveImages: saveSiteImages,
  }
  disposers.push(() => delete win.Zencast)

  return () => {
    for (const dispose of disposers.splice(0).reverse()) dispose()
  }
}

void window.delayedStartupPromise.then(() => {
  const dispose = start(window)
  const stop = () => {
    window.removeEventListener("unload", stop)
    dispose()
  }
  window.addEventListener("unload", stop)
  window.addUnloadListener?.(stop)
})
