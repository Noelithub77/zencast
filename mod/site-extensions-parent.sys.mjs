// Parent half of the site extensions actor. It carries no logic: it only lets the browser message
// pages that loaded before Zencast started, so their extensions start too.
export class ZencastSitesParent extends JSWindowActorParent {}
