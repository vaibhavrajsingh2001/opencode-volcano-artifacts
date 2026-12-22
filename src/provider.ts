import { createHash } from "node:crypto"
import type { ArtifactProviderDefinition, ArtifactPublishInput } from "@opencode/plugin/promise/artifact"
import { pack } from "./archive.js"
import type { Volcano } from "./volcano.js"

type Client = Pick<Volcano, "deploy" | "remove">

function frontendName(id: string) {
  return `artifact-${createHash("sha256").update(id).digest("hex").slice(0, 24)}`
}

function frontendId(receipt: unknown, id: string, projectId: string) {
  if (!receipt || typeof receipt !== "object" ||
    !("projectId" in receipt) || receipt.projectId !== projectId ||
    !("name" in receipt) || receipt.name !== frontendName(id) ||
    !("frontendId" in receipt) || typeof receipt.frontendId !== "string" || !receipt.frontendId) {
    throw new Error("Missing or mismatched Volcano deployment receipt. Check the original project before retrying.")
  }
  return receipt.frontendId
}

export function provider(projectId: string, connect: (signal: AbortSignal) => Promise<Client>): ArtifactProviderDefinition {
  const destination = `volcano:${projectId}`

  async function publish(input: ArtifactPublishInput, signal: AbortSignal, existingId?: string) {
    if (input.destination !== destination || input.visibility !== "public") {
      throw new Error("Volcano requires an approved public deployment to the configured project.")
    }
    const { manifest } = input
    if (manifest.spa || manifest.server || manifest.bindings.length || manifest.crons.length ||
      Object.keys(input.serverFiles).length) {
      throw new Error("Volcano artifacts support static files only. Supply the built browser assets.")
    }
    const name = frontendName(input.id)
    const archive = pack(input.entry, input.assets)
    const client = await connect(signal)
    const result = await client.deploy(name, archive, existingId)
    return { url: result.url, receipt: { projectId, name, frontendId: result.id } }
  }

  return {
    id: "volcano",
    name: "Volcano",
    capabilities: ["static"],
    audiences: ["public"],
    defaultAudience: "public",
    prompt: "Volcano publishes static browser files publicly. Use index.html and relative assets. Never include secrets or source directories.",
    destination: async () => destination,
    create: (input, { signal }) => publish(input, signal),
    async update(id, input, { signal }) {
      if (id !== input.id) throw new Error("Volcano artifact ID changed during update.")
      return publish(input, signal, frontendId(input.receipt, id, projectId))
    },
    async delete(id, receipt, { signal }) {
      const saved = frontendId(receipt, id, projectId)
      const client = await connect(signal)
      await client.remove(saved, frontendName(id))
    },
  }
}
