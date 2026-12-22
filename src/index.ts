import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { Plugin, Skill } from "@opencode/plugin"
import { provider } from "./provider.js"
import { Volcano } from "./volcano.js"
import { token } from "./auth.js"
import { validProjectId } from "./project.js"
import { VolcanoEvents } from "./progress.js"

export default Plugin.define({
  id: "volcano-artifacts",
  async setup(ctx) {
    const path = fileURLToPath(new URL("../skills/volcano-artifacts/SKILL.md", import.meta.url))
    const data = process.env.XDG_DATA_HOME || join(homedir(), ".local", "share")
    const root = pathToFileURL(join(data, "opencode", "artifacts")).href
    const content = (await readFile(path, "utf8")).replace("{{ARTIFACT_ROOT}}", () => root)
    await ctx.skill.transform(editor => {
      if (editor.get("volcano-artifacts")) return
      editor.add({
        id: Skill.ID.make("volcano-artifacts"),
        name: Skill.Name.make("Volcano Artifacts"),
        description: "Create and publish a static web artifact on Volcano with approval, or update an existing artifact.",
        path: Skill.Info.fields.path.make(path),
        content,
      })
    })
    await ctx.command.transform(editor => {
      editor.add({
        name: "volcano-artifact",
        description: "Describe what to build, then approve or decline public hosting on Volcano.",
        async execute({ sessionID, prompt, delivery }) {
          await ctx.session.prompt({
            ...prompt,
            sessionID,
            delivery,
            text: prompt.text.trim() ? prompt.text : "Ask me what I would like to build and wait for my answer.",
            skills: prompt.skills?.some(skill => skill.id === "volcano-artifacts")
              ? prompt.skills
              : [...(prompt.skills ?? []), { id: Skill.ID.make("volcano-artifacts") }],
          })
        },
      })
    })

    const projectId = ctx.options.projectId ?? process.env.VOLCANO_PROJECT_ID
    if (!projectId) return
    if (!validProjectId(projectId)) {
      throw new Error("Invalid Volcano project ID. Check the plugin's projectId option.")
    }
    const progress = await ctx.rpc.register(VolcanoEvents, {})
    await ctx.experimental.artifact.transform(editor => {
      editor.add(provider(projectId, async signal => {
        const credential = await token()
        return new Volcano({
          projectId,
          token: credential,
          signal,
        })
      }, {
        recoveryRoot: join(data, "opencode", "volcano-artifacts", "recovery"),
        emit: event => progress.events.emit("progress", event),
      }))
    })
  },
})
