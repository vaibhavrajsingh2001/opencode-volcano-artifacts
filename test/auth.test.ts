import { expect, test } from "bun:test"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawnSync } from "node:child_process"

test.each([
  ["saved login", '{"user_token":"saved"}', "", "saved"],
  ["environment override", '{"user_token":"saved"}', "override", "override"],
  ["corrupt login", 'not-json-"sensitive"', "", "Cannot read Volcano CLI login"],
] as const)("Volcano credentials: %s", (_, file, override, expected) => {
  const home = mkdtempSync(join(tmpdir(), "volcano-login-"))
  try {
    mkdirSync(join(home, ".volcano"))
    writeFileSync(join(home, ".volcano/config.json"), file)
    const result = spawnSync(process.execPath, ["-e", `
      import { token } from "./src/auth.ts"
      try { console.log(await token()) } catch (error) { console.log(error.message) }
    `], { env: { HOME: home, VOLCANO_TOKEN: override }, encoding: "utf8" })
    expect(result.status).toBe(0)
    expect(result.stdout).toContain(expected)
    expect(result.stdout).not.toContain("sensitive")
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
