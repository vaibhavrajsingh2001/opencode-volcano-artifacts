import { createHash } from "node:crypto"
import type { ArtifactProviderDefinition, ArtifactPublishInput } from "@opencode/plugin/promise/artifact"
import { pack } from "./archive.js"
import { saveDraft } from "./recovery.js"
import type { Progress } from "./progress.js"
import type { Volcano } from "./volcano.js"

type Client = Pick<Volcano, "deploy" | "remove">

function frontendName(id: string) {
  return `artifact-${createHash("sha256").update(id).digest("hex").slice(0, 24)}`
}

function savedFrontend(receipt: unknown, id: string, projectId: string) {
  if (!receipt || typeof receipt !== "object" ||
    !("projectId" in receipt) || receipt.projectId !== projectId ||
    !("name" in receipt) || receipt.name !== frontendName(id) ||
    !("frontendId" in receipt) || typeof receipt.frontendId !== "string" || !receipt.frontendId) {
    throw new Error("Missing or mismatched Volcano deployment receipt. Check the original project before retrying.")
  }
  return {
    id: receipt.frontendId,
    digest: "digest" in receipt ? receipt.digest : undefined,
    deploymentId: "deploymentId" in receipt && typeof receipt.deploymentId === "string" ? receipt.deploymentId : undefined,
  }
}

type Options = {
  recoveryRoot?: string
  emit?: (event: Progress) => Promise<void>
}

export function provider(projectId: string, connect: (signal: AbortSignal) => Promise<Client>, options: Options = {}): ArtifactProviderDefinition {
  const destination = `volcano:${projectId}`

  async function publish(input: ArtifactPublishInput, signal: AbortSignal, previous?: ReturnType<typeof savedFrontend>) {
    if (input.destination !== destination || input.visibility !== "public") {
      throw new Error("Volcano requires an approved public deployment to the configured project.")
    }
    const { manifest } = input
    if (manifest.spa || manifest.server || manifest.bindings.length || manifest.crons.length ||
      Object.keys(input.serverFiles).length) {
      throw new Error("Volcano artifacts support static files only. Supply the built browser assets.")
    }
    const name = frontendName(input.id)
    const { id, title, sessionID } = input
    let events = Promise.resolve()
    function notify(stage: Progress["stage"], url?: string) {
      if (!sessionID || !options.emit) return
      const event = { id, title, sessionID, stage, ...(url ? { url } : {}) }
      // Preserve event order without letting a UI error fail a live deployment.
      events = events.then(() => options.emit?.(event)).catch(error => {
        console.warn(`Volcano progress event failed for ${id}: ${stage}`, error)
      })
    }
    notify("packaging")
    let validated = false
    try {
      const archive = pack(input.entry, input.assets)
      validated = true
      const digest = createHash("sha256").update(archive).digest("hex")
      const client = await connect(signal)
      const result = await client.deploy(name, archive, previous?.id, {
        unchanged: previous?.digest === digest,
        deploymentId: previous?.deploymentId,
        onUploading: () => notify("uploading"),
        onBuilding: () => notify("building"),
      })
      notify("ready", result.url)
      const receipt = { projectId, name, frontendId: result.id, digest,
        ...(result.deploymentId ? { deploymentId: result.deploymentId } : {}) }
      return { url: result.url, receipt }
    } catch (error) {
      notify("failed")
      if (!validated || !options.recoveryRoot || signal.aborted) throw error
      const reason = error instanceof Error ? error.message.replace(/\.+$/, "") : "Volcano publication failed"
      let link: string
      try {
        link = await saveDraft(options.recoveryRoot, input)
      } catch (failure) {
        throw new Error(`${reason}. Local draft could not be saved: ${String(failure)}`, { cause: error })
      }
      throw new Error(`${reason}. Local recovery draft: ${link}. Check frontend ${name} before retrying.`, { cause: error })
    } finally {
      await events
    }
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
      return publish(input, signal, savedFrontend(input.receipt, id, projectId))
    },
    async delete(id, receipt, { signal }) {
      const saved = savedFrontend(receipt, id, projectId)
      const client = await connect(signal)
      await client.remove(saved.id, frontendName(id))
    },
  }
}
