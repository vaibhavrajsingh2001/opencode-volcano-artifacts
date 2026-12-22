import { expect, test } from "bun:test"
import type { ArtifactPublishInput } from "@opencode/plugin/promise/artifact"
import { provider } from "../src/provider.js"

const context = { signal: new AbortController().signal }
const input: ArtifactPublishInput = {
  id: "art_sample" as ArtifactPublishInput["id"],
  title: "Revenue",
  entry: "index.html",
  visibility: "public",
  destination: "volcano:example",
  manifest: { spa: false, bindings: [], crons: [] },
  serverFiles: {},
  assets: { "index.html": { bytes: new TextEncoder().encode("<h1>Hello</h1>"), contentType: "text/html" } },
}

test("a renamed artifact updates and deletes the same frontend using its saved receipt", async () => {
  const targets: string[] = []
  const plugin = provider("example", async () => ({
    async deploy(name, _, id) {
      targets.push(`${name}:${id ?? "new"}`)
      return { id: "frontend-1", url: "https://demo.frontends.volcano.run" }
    },
    async remove(id, name) {
      targets.push(`${name}:delete:${id}`)
    },
  }))
  const created = await plugin.create(input, context)
  const updated = await plugin.update(input.id, { ...input, title: "New title", receipt: created.receipt }, context)
  await plugin.delete(input.id, updated.receipt, context)
  const name = targets[0].split(":")[0]
  expect(targets).toEqual([`${name}:new`, `${name}:frontend-1`, `${name}:delete:frontend-1`])
  expect(updated.url).toBe("https://demo.frontends.volcano.run")
})

test("deletion refuses a receipt from a different project before connecting", async () => {
  const plugin = provider("other", async () => { throw new Error("Unexpected connection") })
  await expect(plugin.delete(input.id, { projectId: "example", frontendId: "existing" }, context))
    .rejects.toThrow("mismatched Volcano")
})

test("private data cannot silently become a public deployment", async () => {
  const plugin = provider("example", async () => { throw new Error("Unexpected connection") })
  await expect(plugin.create({ ...input, visibility: "private" }, context)).rejects.toThrow("approved public")
})
