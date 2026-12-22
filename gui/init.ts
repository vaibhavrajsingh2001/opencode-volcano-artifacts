// Window half of the Volcano Artifacts GUI plugin. The host strips types and
// loads this file directly; `@opencode/plugin` and `@opencode/ui` are provided
// by OpenCode Desktop, never bundled.
import plugin from "@opencode/plugin"
import ui from "@opencode/ui"

const PROVIDER = "volcano"
const ROUTE = "/api/experimental/artifacts"
const FRONTEND = /^https:\/\/[a-z0-9-]+\.frontends\.volcano\.run(?:[/?#][^\s\\]*)?$/i

type Artifact = {
  id: string
  entry: string
  provider: string
  title: string
  url: string
  time?: { created?: number; updated?: number }
}

type Load =
  | { tag: "idle"; attempt?: number }
  | { tag: "loading"; attempt: number }
  | { tag: "ready"; items: Artifact[]; attempt: number }
  | { tag: "empty"; attempt: number }
  | { tag: "error"; message: string; attempt: number }

// Only a plain HTTPS URL on a Volcano host is opened. Credentials, non-web
// schemes and other hosts are refused rather than repaired.
function validVolcanoUrl(raw: string): string | null {
  const text = raw.trim()
  return FRONTEND.test(text) ? text : null
}

function fail(res: { status: number; error?: string; json?: unknown }): string {
  const tag = (res.json as { _tag?: string } | undefined)?._tag
  if (res.status === 403 || tag === "ForbiddenError") {
    return "Artifacts are disabled for this server. Turn on experimental.artifacts in opencode.json."
  }
  return res.error ?? `The server answered with status ${res.status}.`
}

function titleOf(item: Artifact, index: number) {
  return item.title.trim() || `Volcano artifact ${index + 1}`
}

export default plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server")
  const App = ctx.GetService("App")
  const System = ctx.GetService("System")
  const Sessions = ctx.GetService("Sessions")
  const Toast = ctx.GetService("Toast")
  const Layout = ctx.GetService("Layout")
  const Contracts = ctx.GetService("Contracts")

  const urlEditor = ctx.CreateEditor("")
  const changed = ctx.CreateSignal()
  const lastUrl = ctx.GetService("Store").SessionValue<string>("last-url", "")

  let state: Load = { tag: "idle" }
  let loadedFor = ""

  // Each request carries an attempt number so a slow answer for an earlier
  // session cannot overwrite a newer one.
  function refresh(sessionId: string) {
    const attempt = state.attempt ?? 0
    const next = attempt + 1
    loadedFor = sessionId
    if (!Server.IsLive()) {
      state = { tag: "error", message: "The OpenCode server is offline.", attempt: next }
      changed.Fire()
      return
    }
    state = { tag: "loading", attempt: next }
    changed.Fire()
    const path = `${ROUTE}?${Server.EncodeUri("sessionID")}=${Server.EncodeUri(sessionId)}`
    task.spawn(async () => {
      const res = await Server.RequestAsync("GET", path)
      if ((state.attempt ?? 0) !== next) return
      if (!res.ok) {
        state = { tag: "error", message: fail(res), attempt: next }
      } else {
        const data = (res.json as { data?: Artifact[] } | undefined)?.data ?? []
        const items = data
          .filter(item => item.provider === "local" ||
            (item.provider === PROVIDER && validVolcanoUrl(item.url) !== null))
          .sort((a, b) => (b.time?.updated ?? 0) - (a.time?.updated ?? 0))
        state = items.length ? { tag: "ready", items, attempt: next } : { tag: "empty", attempt: next }
      }
      changed.Fire()
    })
  }

  // The native /view route requires server authentication. Open a single HTML
  // snapshot in the system browser without sharing credentials with the page.
  async function openDraft(item: Artifact) {
    try {
      const res = await Server.RequestAsync("GET", `${ROUTE}/${Server.EncodeUri(item.id)}`)
      if (!res.ok) throw new Error(fail(res))
      const draft = res.json?.data
      const html = draft?.files?.[item.entry]
      if (draft?.info?.provider !== "local" || !/\.html?$/i.test(item.entry) ||
          typeof html !== "string" || Object.keys(draft.files).length !== 1 ||
          Object.keys(draft.omitted ?? {}).length) {
        throw new Error("Use the original file link in chat for large or multi-file drafts.")
      }
      const name = `${System.RandomId()}.html`
      const result = await App.WriteDataFileAsync(name, html, { temp: true })
      if (!result.ok) throw new Error(result.error ?? "Could not prepare this draft.")
      if (!System.OpenPath(`${App.TempDir()}/${name}`)) throw new Error("Use the original file link in chat.")
    } catch (error) {
      Toast.Error("Could not open draft", error instanceof Error ? error.message : "Refresh and try again.")
    }
  }

  function openInBrowser(sessionId: string, url: string) {
    const browser = Contracts.Use("browser").Get()
    if (!browser || !browser.canOpen(sessionId, url)) {
      Toast.Error("Browser pane unavailable", "This session cannot open a browser tab right now.")
      return
    }
    browser.open(sessionId, url)
  }

  function preview(sessionId: string, url: string) {
    lastUrl.Set(sessionId, url)
    openInBrowser(sessionId, url)
  }

  function submitPasted(sessionId: string) {
    const url = validVolcanoUrl(urlEditor.Text())
    if (!url) {
      Toast.Error("Not a Volcano URL", "Paste an HTTPS address on frontends.volcano.run.")
      return
    }
    preview(sessionId, url)
  }

  ctx.AddCommand({
    id: "preview",
    title: "Volcano: Preview artifact",
    description: "Open local drafts and published Volcano sites",
    keywords: "volcano artifact preview publish frontend",
    requiresSession: true,
    run: async () => {
      const session = Sessions.Routed()
      if (!session) {
        Toast.Error("No session", "Open a session to preview its Volcano artifact.")
        return
      }
      refresh(session.id)
      Layout.OpenPanel("main")
    },
  })

  ctx.AddPanel({
    id: "main",
    title: "Volcano",
    description: "Preview local drafts and published Volcano sites",
    icon: "globe",
    render: (view, props) => {
      const sessionId = props.sessionId
      if (loadedFor !== sessionId) refresh(sessionId)
      const live = Server.IsLive()
      const editorVersion = urlEditor.Version()
      return view.Memo(
        "panel",
        `${sessionId}:${changed.Version()}:${editorVersion}:${live}:${state.tag}`,
        () => {
          const header = ui.text("Volcano Artifacts", { size: 13, weight: "semibold", color: "text-base" })
          const muted = (text: string) =>
            ui.text(text, { size: 12, color: "text-weak", wrap: true })

          let body: ui.Node
          switch (state.tag) {
            case "loading":
              body = ui.button({ text: "Refreshing", size: "small", loading: true })
              break
            case "error":
              body = ui.col({ gap: 8 }, [
                ui.badge({ text: "Unavailable", variant: "danger" }),
                muted(state.message),
                ui.button({
                  text: "Try again",
                  size: "small",
                  variant: "outline",
                  onPress: view.Handler(() => refresh(sessionId)),
                }),
              ])
              break
            case "empty":
              body = ui.col({ gap: 8 }, [
                ui.badge({ text: "No artifacts yet", variant: "neutral" }),
                muted("Try /volcano-artifact Create a calculator, then refresh this list."),
              ])
              break
            case "ready":
              body = ui.col({ gap: 8 }, [
                ...state.items.map((item, index) => {
                  const local = item.provider === "local"
                  return ui.col({ key: item.id, gap: 6 }, [
                    ui.divider(),
                    ui.text(titleOf(item, index), { weight: "semibold", wrap: true }),
                    muted(local ? "Local draft" : "Public on Volcano"),
                    local ? null : muted(item.url),
                    muted(item.id),
                    ui.row({ gap: 8 }, [
                      ui.button({
                        text: local ? "Open draft" : "Open site",
                        size: "small",
                        variant: "primary",
                        onPress: view.Handler(() => {
                          if (local) task.spawn(() => openDraft(item))
                          else preview(sessionId, item.url)
                        }),
                      }),
                      ui.button({
                        text: local ? "Copy ID" : "Copy link",
                        size: "small",
                        variant: "outline",
                        onPress: view.Handler(() => {
                          System.CopyText(local ? item.id : item.url)
                          Toast.Success(local ? "Artifact ID copied" : "Link copied")
                        }),
                      }),
                    ]),
                  ])
                }),
              ])
              break
            default:
              body = ui.button({
                text: "Load artifacts",
                size: "small",
                variant: "outline",
                onPress: view.Handler(() => refresh(sessionId)),
              })
          }

          const children: (ui.Node | null)[] = [
            header,
            ui.button({
              text: "Refresh list",
              size: "small",
              variant: "outline",
              onPress: view.Handler(() => refresh(sessionId)),
            }),
            body,
            ui.divider(),
            ui.text("Or open a Volcano URL", { size: 12, color: "text-weak" }),
            ui.field({
              key: "url",
              editor: urlEditor,
              placeholder: "https://example.frontends.volcano.run",
              size: "small",
              mono: true,
              onSubmit: view.Handler(() => submitPasted(sessionId)),
            }),
            ui.button({
              text: "Open in browser",
              size: "small",
              variant: "primary",
              onPress: view.Handler(() => submitPasted(sessionId)),
            }),
          ]

          if (lastUrl.Get(sessionId)) {
            children.push(
              ui.button({
                text: "Reopen last opened",
                size: "small",
                variant: "ghost",
                onPress: view.Handler(() => {
                  const url = validVolcanoUrl(lastUrl.Get(sessionId))
                  if (url) preview(sessionId, url)
                  else Toast.Error("Saved address is not a Volcano URL")
                }),
              }),
            )
          }

          return ui.col({ w: "full", pad: 12, gap: 10, scrollY: true }, children)
        },
      )
    },
  })
})
