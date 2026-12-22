import { execFile } from "node:child_process"
import type { Plugin } from "@opencode/plugin/tui"

const stages = {
  packaging: "Packaging files",
  uploading: "Uploading archive",
  building: "Building site",
  ready: "Published",
  failed: "Deployment failed",
}

function validLink(url: unknown): url is string {
  return typeof url === "string" && /^https:\/\/[a-z0-9-]+\.frontends\.volcano\.run(?:[/?#][^\s\\\x00-\x1f\x7f]*)?$/i.test(url)
}

function copy(ctx: Plugin.Context, url: string) {
  try {
    if (ctx.renderer.copyToClipboardOSC52(url)) {
      ctx.ui.toast.show({ message: "Link sent to terminal clipboard", variant: "success" })
      return
    }
  } catch {
    // The renderer can reject clipboard access in an inactive terminal.
  }
  ctx.ui.toast.show({ title: "Copy unavailable", message: url, variant: "warning" })
}

async function gallery(ctx: Plugin.Context) {
  const { toast, dialog } = ctx.ui
  const location = ctx.location ?? ctx.data.location.default()
  let result
  try {
    result = await ctx.client.experimental.artifacts.list({ location, provider: "volcano" })
  } catch {
    toast.show({ message: "Could not load Volcano artifacts. Check the server and experimental.artifacts.", variant: "error" })
    return
  }
  const options = result.data
    .filter(item => item.provider === "volcano" && validLink(item.url))
    .sort((a, b) => b.time.updated - a.time.updated)
    .map(item => ({ title: item.title || item.id, description: item.url, value: item.url }))
  if (!options.length) {
    toast.show({ message: "No published Volcano artifacts in this location." })
    return
  }
  const url = await dialog.select({
    title: "Volcano artifacts · Enter to open",
    options,
    actions: [{ title: "Copy link", bind: "ctrl+y", onTrigger: value => copy(ctx, value) }],
  })
  if (!url) return
  const command = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer.exe" : "xdg-open"
  execFile(command, [url], error => {
    if (error) toast.show({ title: "Could not open browser", message: url, variant: "warning" })
  })
}

export default {
  id: "volcano-artifacts.tui",
  setup(ctx) {
    ctx.keymap.layer(() => ({
      mode: "global",
      commands: [{
        id: "volcano.artifacts",
        title: "Browse Volcano artifacts",
        palette: true,
        slash: { name: "volcano-artifacts" },
        run: () => gallery(ctx),
      }],
    }))
    return ctx.data.on("rpc.volcanoArtifacts.progress", ({ data }) => {
      if (!data || typeof data !== "object") return
      const { sessionID, title, stage, url } = data as Record<string, unknown>
      if (typeof sessionID !== "string" || typeof title !== "string" ||
        typeof stage !== "string" || !Object.hasOwn(stages, stage)) return
      ctx.ui.toast.show({
        sessionID,
        title: `Volcano · ${title}`,
        message: stage === "ready"
          ? `${validLink(url) ? url : "Published"} · /volcano-artifacts to open or copy`
          : stages[stage as keyof typeof stages],
        variant: stage === "failed" ? "error" : stage === "ready" ? "success" : "info",
        duration: stage === "ready" || stage === "failed" ? 8000 : 3000,
      })
    })
  },
} satisfies Plugin.Definition
