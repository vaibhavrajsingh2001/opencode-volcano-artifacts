import { expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import jsonc from "jsonc-parser"

test("setup preserves existing plugins, comments and flags across repeated installations", () => {
  const dir = mkdtempSync(join(tmpdir(), "volcano-setup-"))
  try {
    mkdirSync(join(dir, "opencode"))
    const file = join(dir, "opencode/opencode.jsonc")
    writeFileSync(file, `{
      // my team settings
      "plugins": ["example"],
      "experimental": { "todo": true },
    }\n`)
    for (const id of ["test-id", "replacement-id", "replacement-id"]) {
      const result = spawnSync("node", ["setup.mjs", id], {
        input: "\n",
        env: { ...process.env, XDG_CONFIG_HOME: dir },
      })
      expect(result.status).toBe(0)
    }
    const text = readFileSync(file, "utf8")
    expect(text).toContain("// my team settings")
    const config = jsonc.parse(text)
    expect(config.plugins).toEqual(["example", { package: process.cwd(), options: { projectId: "replacement-id" } }])
    expect(config.experimental).toEqual({ todo: true, artifacts: true })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
