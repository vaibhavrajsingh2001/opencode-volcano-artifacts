import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { pathToFileURL } from "node:url"
import type { ArtifactPublishInput } from "@opencode/plugin/promise/artifact"

// Only called after pack() validates the entry and every relative asset path.
// Keep failed updates separate from OpenCode's snapshot of the last live version.
export async function saveDraft(root: string, input: ArtifactPublishInput) {
  await mkdir(root, { recursive: true, mode: 0o700 })
  const directory = await mkdtemp(join(root, "draft-"))
  try {
    for (const [path, file] of Object.entries(input.assets)) {
      const target = join(directory, path)
      await mkdir(dirname(target), { recursive: true, mode: 0o700 })
      await writeFile(target, file.bytes, { flag: "wx", mode: 0o600 })
    }
    return pathToFileURL(join(directory, input.entry)).href
  } catch (error) {
    await rm(directory, { recursive: true, force: true })
    throw error
  }
}
