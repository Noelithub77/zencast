// Parent half of the site extensions actor. It lets the browser message pages that loaded before
// Zencast started, and shows an extension's toasts in the window its page is in.
export class ZencastSitesParent extends JSWindowActorParent {
  receiveMessage({ name, data }) {
    // Short plain text only: a compromised page process could send anything.
    if (name === "notify" && typeof data === "string") this.browsingContext?.topChromeWindow?.Zencast?.notify(data.slice(0, 120))
  }
}
