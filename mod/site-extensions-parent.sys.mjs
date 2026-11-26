// Parent half of the site extensions actor. It lets the browser message pages that loaded before
// Zencast started, and hands an extension's toasts and images to the window its page is in.
export class ZencastSitesParent extends JSWindowActorParent {
  receiveMessage({ name, data }) {
    // A compromised page process could send anything, so shapes are checked here and in the window.
    const zencast = this.browsingContext?.topChromeWindow?.Zencast
    if (name === "notify" && typeof data === "string") zencast?.notify(data.slice(0, 120))
    if (name === "save-images" && typeof data?.folder === "string" && Array.isArray(data.images)) return zencast?.saveImages(data.folder, data.images)
  }
}
