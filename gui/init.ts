// Window half of the Volcano Artifacts GUI plugin. The host strips types and
// loads this file directly; `@opencode/plugin` and `@opencode/ui` are provided
// by OpenCode Desktop, never bundled.
import plugin from "@opencode/plugin"
import ui from "@opencode/ui"

const PROVIDER = "volcano"
const ROUTE = "/api/experimental/artifacts"
const FRONTEND = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.frontends\.volcano\.run(?:[/?#][^\s\\\x00-\x1f\x7f]*)?$/i
const PROGRESS = "rpc.volcanoArtifacts.progress"
const stages = {
  packaging: "Packaging files",
  uploading: "Uploading",
  building: "Building site",
  ready: "Published",
  failed: "Publish failed",
}

type Progress = {
  id: string
  sessionID: string
  title: string
  stage: keyof typeof stages
  url?: string
}

type Artifact = {
  id: string
  sessionID?: string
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
function validVolcanoUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null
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
  const search = ctx.CreateEditor("")
  const changed = ctx.CreateSignal()
  const Store = ctx.GetService("Store")
  const lastUrl = Store.SessionValue<string>("last-url", "")
  const autoPreview = Store.Value<boolean>("auto-preview", true)

  let state: Load = { tag: "idle" }
  let loadedFor = ""
  let all = false
  const deployments = new Map<string, Progress & { serverId: string; started: number }>()

  function updatesFor(sessionId: string, serverId: string) {
    return [...deployments.values()].filter(item => item.sessionID === sessionId && item.serverId === serverId)
  }

  Sessions.RoutedChanged.Connect(() => {
    loadedFor = ""
    state = { tag: "idle", attempt: (state.attempt ?? 0) + 1 }
    all = false
    search.SetText("")
    urlEditor.SetText("")
    changed.Fire()
  })

  // Each request carries an attempt number so a slow answer for an earlier
  // session cannot overwrite a newer one.
  function refresh(sessionId: string) {
    const session = Sessions.Routed()
    if (!session || session.id !== sessionId) return
    const includeAll = all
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
    const path = includeAll ? ROUTE : `${ROUTE}?sessionID=${Server.EncodeUri(sessionId)}`
    task.spawn(async () => {
      const res = await Server.RequestAsync("GET", path, undefined, { server: session.serverId })
        .catch(() => ({ ok: false, status: 0, error: "Could not reach the server.", json: undefined }))
      if ((state.attempt ?? 0) !== next) return
      if (!res.ok) {
        state = { tag: "error", message: fail(res), attempt: next }
      } else {
        const data = (res.json as { data?: Artifact[] } | undefined)?.data ?? []
        // The ready event can precede the server's snapshot write.
        for (const result of updatesFor(sessionId, session.serverId)) {
          if (result.stage === "ready" && result.url && validVolcanoUrl(result.url) && !data.some(item => item.id === result.id)) {
            data.unshift({ ...result, url: result.url, provider: PROVIDER, entry: "", time: { updated: System.Now() } })
          }
        }
        const items = data
          .filter(item => includeAll || item.sessionID === sessionId)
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
  async function openDraft(item: Artifact, sessionId: string) {
    const session = Sessions.Routed()
    if (!session || session.id !== sessionId) return
    const current = () => Sessions.Routed()?.id === sessionId && Sessions.Routed()?.serverId === session.serverId
    try {
      const res = await Server.RequestAsync("GET", `${ROUTE}/${Server.EncodeUri(item.id)}`, undefined, { server: session.serverId })
      if (!current()) return
      if (!res.ok) throw new Error(fail(res))
      const draft = res.json?.data
      const html = draft?.files?.[item.entry]
      if (draft?.info?.provider !== "local" || draft.info.id !== item.id ||
          draft.info.sessionID !== item.sessionID || !/\.html?$/i.test(item.entry) ||
          typeof html !== "string" || Object.keys(draft.files).length !== 1 ||
          Object.keys(draft.omitted ?? {}).length) {
        throw new Error("Use the original file link in chat for large or multi-file drafts.")
      }
      const name = `${System.RandomId()}.html`
      const result = await App.WriteDataFileAsync(name, html, { temp: true })
      if (!current()) return
      if (!result.ok) throw new Error(result.error ?? "Could not prepare this draft.")
      if (!System.OpenPath(`${App.TempDir()}/${name}`)) throw new Error("Use the original file link in chat.")
    } catch (error) {
      Toast.Error("Could not open draft", error instanceof Error ? error.message : "Refresh and try again.")
    }
  }

  function preview(sessionId: string, url: string) {
    if (Sessions.Routed()?.id !== sessionId || !validVolcanoUrl(url)) return
    const browser = Contracts.Use("browser").Get()
    if (!browser || !browser.canOpen(sessionId, url)) {
      Toast.Error("Browser pane unavailable", "This session cannot open a browser tab right now.")
      return
    }
    browser.open(sessionId, url)
    lastUrl.Set(sessionId, url)
  }

  // The native record may be saved after the provider reports success.
  // List reads, including the first one after routing, never trigger previews.
  Server.OnEvent("artifact.").Connect(event => {
    const session = Sessions.Routed()
    if (session && session.serverId === event.serverId && loadedFor === session.id) refresh(session.id)
  })

  Server.OnEvent<Progress>(PROGRESS).Connect(({ type, data, serverId }) => {
    const session = Sessions.Routed()
    if (type !== PROGRESS || typeof data?.sessionID !== "string" || typeof data.id !== "string" || !data.id ||
        typeof data.title !== "string" || !Object.prototype.hasOwnProperty.call(stages, data.stage)) return

    const key = `${serverId}:${data.sessionID}:${data.id}`
    const previous = deployments.get(key)
    const finished = data.stage === "ready" || data.stage === "failed"
    const running = previous && previous.stage !== "ready" && previous.stage !== "failed"
    if (finished && !running) return
    const update = { ...data, serverId, started: running ? previous.started : System.Now() }
    deployments.set(key, update)
    changed.Fire()
    if (!finished) {
      function tick() {
        if (deployments.get(key) !== update) return
        const active = Sessions.Routed()
        if (active?.id === data.sessionID && active.serverId === serverId) changed.Fire()
        task.delay(1, tick)
      }
      task.delay(1, tick)
    }
    // Expire missed completions after the provider's ten-minute timeout.
    task.delay(finished ? 30 : 660, () => {
      if (deployments.get(key) !== update) return
      deployments.delete(key)
      changed.Fire()
    })
    if (data.stage === "ready" && session?.id === data.sessionID && session.serverId === serverId) {
      if (loadedFor === session.id) refresh(session.id)
      const url = validVolcanoUrl(data.url)
      if (url && autoPreview.Get()) preview(session.id, url)
    }
  })

  function openPanel() {
    const session = Sessions.Routed()
    if (!session) {
      Toast.Error("No session", "Open a session to preview its Volcano artifact.")
      return
    }
    refresh(session.id)
    Layout.OpenPanel("main")
  }

  ctx.AddSlot({
    id: "gallery",
    at: "session.header",
    render(view, props) {
      if (!props.sessionId) return null
      return ui.button({
        icon: "globe", text: props.compact ? "Volcano" : "Volcano artifacts",
        size: "small", variant: "ghost", help: "Open the Volcano panel to browse drafts and published sites",
        onPress: view.Handler(openPanel),
      })
    },
  })

  // This slot stays visible while the user watches the conversation with the panel closed.
  ctx.AddSlot({
    id: "deployment",
    at: "composer.before",
    render(view, props) {
      const session = Sessions.Routed()
      if (props.draft || !session || props.sessionId !== session.id ||
          (props.server && props.server !== session.serverId)) return null
      const updates = updatesFor(session.id, session.serverId)
      if (!updates.length) return null
      return ui.col({ gap: 6 }, updates.map(update => {
        const failed = update.stage === "failed"
        const done = failed || update.stage === "ready"
        const url = update.stage === "ready" && validVolcanoUrl(update.url)
        const seconds = Math.max(0, Math.floor((System.Now() - update.started) / 1000))
        return ui.row({ key: update.id, gap: 8, align: "center" }, [
          done ? null : ui.loader({}),
          ui.badge({
            text: stages[update.stage],
            variant: failed ? "danger" : done ? "success" : "accent",
          }),
          ui.text(update.title, { grow: 1, minW: 0, noWrap: true, truncate: true, help: update.title }),
          done ? null : ui.text(`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`, {
            size: 12, color: "text-weak",
          }),
          url ? ui.button({
            text: "Open", size: "small", variant: "primary",
            onPress: view.Handler(() => preview(session.id, url)),
          }) : null,
          url ? ui.button({
            text: "Copy link", size: "small", variant: "outline",
            onPress: view.Handler(() => {
              System.CopyText(url)
              Toast.Success("Link copied")
            }),
          }) : null,
          ui.button({
            text: "Volcano panel", size: "small", variant: "ghost",
            onPress: view.Handler(openPanel),
          }),
        ])
      }))
    },
  })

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
    run: openPanel,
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
        `${sessionId}:${changed.Version()}:${editorVersion}:${search.Version()}:${autoPreview.Version()}:${lastUrl.Version()}:${live}:${state.tag}`,
        () => {
          const muted = (text: string) =>
            ui.text(text, { size: 12, color: "text-weak", wrap: true })
          const query = search.Text().trim().toLowerCase()
          const updates = updatesFor(sessionId, Sessions.Routed()?.serverId ?? "")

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
                muted(all ? "No drafts or Volcano sites on this server." : "Choose All sessions or start a draft with /volcano-artifact."),
              ])
              break
            case "ready": {
              const items = state.items.filter(item => item.title.toLowerCase().includes(query))
              body = ui.col({ gap: 8 }, [
                muted(items.length ? `${items.length} ${items.length === 1 ? "artifact" : "artifacts"} · Recently updated first` : "No matching titles. Try a different search."),
                ...items.map((item, index) => {
                  const local = item.provider === "local"
                  const source = item.sessionID === sessionId ? "This session"
                    : item.sessionID ? Sessions.Get(item.sessionID)?.title || item.sessionID : "No session"
                  return ui.col({ key: item.id, gap: 6 }, [
                    ui.divider(),
                    ui.row({ gap: 6 }, [
                      ui.badge({ text: local ? "Local draft" : "Published", variant: local ? "neutral" : "success" }),
                      all ? muted(source) : null,
                    ]),
                    ui.text(titleOf(item, index), { weight: "semibold", wrap: true }),
                    muted(local ? item.id : item.url),
                    ui.row({ gap: 8 }, [
                      ui.button({
                        text: local ? "Open draft" : "Open site",
                        size: "small",
                        variant: "primary",
                        onPress: view.Handler(() => {
                          if (local) task.spawn(() => openDraft(item, sessionId))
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
            }
            default:
              body = ui.button({
                text: "Load artifacts",
                size: "small",
                variant: "outline",
                onPress: view.Handler(() => refresh(sessionId)),
              })
          }

          const children: (ui.Node | null)[] = [
            ui.row({ gap: 8, align: "center" }, [
              ui.text("Volcano Artifacts", { grow: 1, size: 13, weight: "semibold", color: "text-base" }),
              ui.button({
                text: "Refresh list",
                size: "small",
                variant: "outline",
                onPress: view.Handler(() => refresh(sessionId)),
              }),
            ]),
            ui.row({ gap: 8, align: "center" }, [
              ui.text("Preview on publish", { grow: 1, size: 12 }),
              ui.switch({
                label: "Auto-preview sites published in the active session",
                checked: autoPreview.Get(),
                onChange: view.Handler(event => autoPreview.Set(event.checked === true)),
              }),
            ]),
            ...updates.map(update => ui.col({ key: `publish:${update.id}`, gap: 4 }, [
              ui.badge({
                text: stages[update.stage],
                variant: update.stage === "failed" ? "danger" : update.stage === "ready" ? "success" : "accent",
              }),
              muted(update.title),
            ])),
            ui.segmented({
              label: "Gallery scope",
              items: [{ id: "current", label: "This session" }, { id: "all", label: "All sessions" }],
              showLabels: true,
              value: all ? "all" : "current",
              onChange: view.Handler(event => {
                all = event.value === "all"
                refresh(sessionId)
              }),
            }),
            ui.field({
              key: "search",
              editor: search,
              label: "Search by title",
              placeholder: "Search by title",
              size: "small",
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
