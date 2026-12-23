// Saves images a site extension hands over into Downloads. The request comes from a page's process,
// so names are reduced to plain file names and only images are written.
import type { SavedImage } from "@/sites/types"

const EXTENSIONS: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif" }
const MAX_IMAGES = 200
const MAX_BYTES = 40 * 1024 * 1024

/** By its tag, since a page process's data arrives from another global. */
const isBuffer = (value: unknown): value is ArrayBuffer => Object.prototype.toString.call(value) === "[object ArrayBuffer]"

const plainName = (name: string, limit: number) =>
  name
    .replace(/[^\p{L}\p{N} _-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limit)
    .trim()

function isImage(value: unknown): value is SavedImage {
  if (typeof value !== "object" || value === null || !("name" in value) || !("type" in value) || !("data" in value)) return false
  const { name, type, data } = value
  return typeof name === "string" && typeof type === "string" && type in EXTENSIONS && isBuffer(data) && data.byteLength <= MAX_BYTES
}

/** Writes the images under `Downloads/Zencast/<folder>` and returns their paths in order, null for one that wasn't saved. */
export async function saveSiteImages(folder: string, images: unknown[]): Promise<Array<string | null>> {
  const { Downloads } = ChromeUtils.importESModule("resource://gre/modules/Downloads.sys.mjs")
  const directory = PathUtils.join(await Downloads.getPreferredDownloadsDirectory(), "Zencast", plainName(folder, 60) || "Chat")
  await IOUtils.makeDirectory(directory, { ignoreExisting: true, createAncestors: true })
  const paths: Array<string | null> = []
  for (const [i, image] of images.slice(0, MAX_IMAGES).entries()) {
    if (!isImage(image)) {
      paths.push(null)
      continue
    }
    // Numbered, since a chat's images often share a name.
    const name = `${String(i + 1).padStart(2, "0")} ${plainName(image.name.replace(/\.[a-z0-9]{2,5}$/i, ""), 60) || "image"}.${EXTENSIONS[image.type]}`
    const path = PathUtils.join(directory, name)
    await IOUtils.write(path, new Uint8Array(image.data))
    paths.push(path)
  }
  return paths
}
