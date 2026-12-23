// Zen profile discovery and Sine's mod registry (chrome/sine-mods/mods.json).
import { closeSync, existsSync, openSync, readFileSync, readlinkSync } from "node:fs"
import { readFile, rename, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join, resolve } from "node:path"

const ZEN_DIR = process.platform === "win32"
  ? join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "zen")
  : join(homedir(), ".config", "zen")
export const MOD_ID = "zencast"

/** The profile Zen opens by default, preferring the install's choice over a legacy default. */
export function defaultProfile(): string {
  const installs = join(ZEN_DIR, "installs.ini")
  const profiles = join(ZEN_DIR, "profiles.ini")
  const readIni = (path: string) => existsSync(path) ? readFileSync(path, "utf8") : ""
  const installDefault = /^Default=(.+)$/m.exec(readIni(installs))
  if (installDefault) return resolve(ZEN_DIR, installDefault[1].trim())

  const sections = readIni(profiles).split(/(?=^\[)/m)
  const current = sections.find((section) => section.startsWith("[Install") && /^Default=.+$/m.test(section))
  const currentPath = /^Default=(.+)$/m.exec(current ?? "")
  if (currentPath) return resolve(ZEN_DIR, currentPath[1].trim())

  const legacy = sections.find((section) => section.startsWith("[Profile") && /^Default=1\r?$/m.test(section))
  const profilePath = /^Path=(.+)$/m.exec(legacy ?? "")
  if (profilePath) return resolve(ZEN_DIR, profilePath[1].trim())
  throw new Error(`No default Zen profile in ${ZEN_DIR}. Pass --profile <dir> to select one.`)
}

export function modsDir(profile: string): string {
  return join(profile, "chrome", "sine-mods")
}

/** A running Zen holds an exclusive lock file on Windows and a PID symlink on Linux. */
export function isRunning(profile: string): boolean {
  if (process.platform === "win32") {
    try {
      closeSync(openSync(join(profile, "parent.lock"), "r"))
      return false
    } catch (error) {
      return error instanceof Error && "code" in error && error.code === "EBUSY"
    }
  }
  try {
    const target = readlinkSync(join(profile, "lock"))
    const pid = Number(target.split("+").pop())
    if (!pid) return false
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

export function readPref(profile: string, name: string): string | null {
  let value: string | null = null
  // user.js is applied after prefs.js, so its value wins.
  for (const file of ["prefs.js", "user.js"]) {
    const path = join(profile, file)
    if (!existsSync(path)) continue
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    const match = new RegExp(`user_pref\\("${escaped}",\\s*(.+?)\\);`).exec(readFileSync(path, "utf8"))
    if (match) value = match[1]
  }
  return value
}

export type ModEntry = Record<string, unknown> & { enabled?: boolean; version?: string }
export type ModsRegistry = Record<string, ModEntry>

function isRegistry(value: unknown): value is ModsRegistry {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export async function readMods(profile: string): Promise<ModsRegistry> {
  const path = join(modsDir(profile), "mods.json")
  if (!existsSync(path)) return {}
  const parsed: unknown = JSON.parse(await readFile(path, "utf8"))
  if (!isRegistry(parsed)) throw new Error(`${path} is not a mods object`)
  return parsed
}

/** Writes through a temporary file so a crash never leaves Sine a half-written registry. */
export async function writeMods(profile: string, mods: ModsRegistry) {
  const path = join(modsDir(profile), "mods.json")
  const temp = `${path}.zencast-tmp`
  await writeFile(temp, JSON.stringify(mods))
  await rename(temp, path)
}
