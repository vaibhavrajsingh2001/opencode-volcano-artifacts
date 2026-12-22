import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { isolated } from "./server.mjs"

await isolated("smoke-project", undefined, async (call, home, url, password) => {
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
  // No credentials in this isolated home: publication must stop before upload.
  const sessionID = call("post", "session", { title: "Recovery" }).id
  const stream = await fetch(`${url}/api/event`, {
    headers: { Authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}` },
    signal: AbortSignal.timeout(10000),
  })
  assert.ok(stream.ok)
  assert.throws(() => call("post", "experimental/artifacts", {
    sessionID, provider: "volcano", visibility: "public", title: "Recovery",
    files: { "index.html": html, "assets/demo.js": "alert(1)" },
  }), error => {
    const message = `${error.stdout} ${error.stderr}`
    assert.match(message, /VOLCANO_TOKEN/)
    const link = message.match(/Local recovery draft: (file:\/\/.*?\/index\.html)/)?.[1]
    assert.ok(link, message)
    const entry = fileURLToPath(link)
    assert.ok(entry.startsWith(join(home, "data", "opencode", "volcano-artifacts", "recovery") + "/"))
    assert.equal(readFileSync(entry, "utf8"), html)
    assert.equal(readFileSync(new URL("assets/demo.js", link), "utf8"), "alert(1)")
    return true
  })
  console.log("Failed publication returned a working recovery link with nested assets.")
  let buffer = ""
  const stages = []
  for await (const chunk of stream.body.pipeThrough(new TextDecoderStream())) {
    const lines = (buffer + chunk).split("\n")
    buffer = lines.pop()
    for (const line of lines) {
      if (!line.startsWith("data: ")) continue
      const event = JSON.parse(line.slice(6))
      if (event.type !== "rpc.volcanoArtifacts.progress") continue
      assert.equal(event.data.sessionID, sessionID)
      stages.push(event.data.stage)
    }
    if (stages.includes("failed")) break
  }
  assert.deepEqual(stages, ["packaging", "failed"])
  console.log("OpenCode delivered progress events for the correct session.")
  const text = "Create an interactive tree, local only"
  call("post", `session/${sessionID}/command`, { name: "volcano-artifact", text })
  const message = call("get", `session/${sessionID}/message`).find(m => m.type === "user")
  assert.equal(message?.text, text)
  assert.deepEqual(message.skills.map(skill => skill.id), ["volcano-artifacts"])
  console.log("The slash command keeps skill instructions separate from the user's text.")
})
