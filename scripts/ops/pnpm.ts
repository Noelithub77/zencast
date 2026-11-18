import { spawnSync } from "node:child_process"

/** Reuse the launcher behind pnpm's Windows command shim. Keep subprocess output off stdout. */
export function runPnpm(cwd: string, args: string[], env = process.env): boolean {
  const launcher = process.env.npm_execpath || "pnpm"
  const script = /\.[cm]?js$/i.test(launcher)
  const run = spawnSync(script ? process.execPath : launcher, script ? [launcher, ...args] : args, {
    cwd, env, stdio: ["ignore", 2, 2],
  })
  if (run.error) console.error(run.error.message)
  return run.status === 0
}
