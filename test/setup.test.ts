import { expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import jsonc from "jsonc-parser"

test("packaged installer migrates a pinned plugin to @latest without changing project options", () => {
  const dir = mkdtempSync(join(tmpdir(), "volcano-upgrade-"))
  try {
    for (const path of ["setup.mjs", "package.json", "dist"]) {
      cpSync(path, join(dir, path), { recursive: true })
    }
    symlinkSync(join(process.cwd(), "node_modules"), join(dir, "node_modules"), "junction")
    mkdirSync(join(dir, "opencode"))
    const file = join(dir, "opencode/opencode.jsonc")
    writeFileSync(file, JSON.stringify({
      plugins: [{ package: "opencode-volcano-artifacts@0.3.0", options: { projectId: "existing", keep: true } }],
    }))
    const result = spawnSync("node", ["setup.mjs"], {
      cwd: dir, input: "\n", env: { ...process.env, XDG_CONFIG_HOME: dir },
    })
    expect(result.status).toBe(0)
    expect(jsonc.parse(readFileSync(file, "utf8")).plugins).toEqual([
      { package: "opencode-volcano-artifacts@latest", options: { projectId: "existing", keep: true } },
    ])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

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
