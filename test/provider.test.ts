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

test("only identical site content qualifies for reuse, even after a rename or asset reorder", async () => {
  const checks: unknown[] = []
  const plugin = provider("example", async () => ({
    async deploy(_, __, id, options) {
      if (id) checks.push([options?.unchanged, options?.deploymentId])
      return { id: "fe-1", deploymentId: "dep-1", url: "https://demo.frontends.volcano.run/" }
    },
    async remove() {},
  }))
  const page = input.assets["index.html"]
  const { receipt } = await plugin.create({ ...input, assets: { ...input.assets, "other.html": page } }, context)
  const assets = { "other.html": page, ...input.assets }
  const update = { ...input, title: "Renamed", assets, receipt }
  await plugin.update(input.id, update, context)
  await plugin.update(input.id, { ...update, entry: "other.html" }, context)
  await plugin.update(input.id, { ...update, assets: { ...assets, "other.html": { ...page, bytes: new Uint8Array([65]) } } }, context)
  expect(checks).toEqual([[true, "dep-1"], [false, "dep-1"], [false, "dep-1"]])
})

test("a failed build ends progress in the requesting session without announcing a live URL", async () => {
  const events: unknown[] = []
  const plugin = provider("example", async () => ({
    async deploy(_, __, ___, options) {
      options?.onUploading?.()
      options?.onBuilding?.()
      throw new Error("Build failed")
    },
    async remove() {},
  }), { emit: async event => { events.push([event.sessionID, event.stage, event.url]) } })
  const sessionID = "ses_example" as ArtifactPublishInput["sessionID"]
  await expect(plugin.create({ ...input, sessionID }, context)).rejects.toThrow("Build failed")
  expect(events).toEqual([
    ["ses_example", "packaging", undefined],
    ["ses_example", "uploading", undefined],
    ["ses_example", "building", undefined],
    ["ses_example", "failed", undefined],
  ])
})
