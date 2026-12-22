import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { isolated } from "./server.mjs"

await isolated("smoke-project", undefined, async (call, home) => {
  const providers = call("get", "experimental/artifacts/providers")
  assert.ok(providers.some(p => p.id === "volcano" && p.default === false))
  assert.ok(providers.some(p => p.id === "local" && p.default === true))
  const skill = call("get", "skill").find(s => s.id === "volcano-artifacts")
  assert.ok(skill)
  assert.ok(call("get", "command").some(c => c.name === "volcano-artifact"))
  console.log("OpenCode loaded the Volcano provider, skill and command. Local remains the default.")
  const html = "<h1>Draft</h1>"
  const draft = call("post", "experimental/artifacts", {
    provider: "local", title: "Draft", files: { "index.html": html },
  })
  const root = join(home, "data", "opencode", "artifacts")
  assert.ok(skill.content.includes(pathToFileURL(root).href))
  assert.equal(readFileSync(join(root, draft.id, draft.entry), "utf8"), html)
  assert.equal(existsSync(join(home, "index.html")), false)
  console.log("Draft link resolves to OpenCode's stored HTML outside the working directory.")
})
