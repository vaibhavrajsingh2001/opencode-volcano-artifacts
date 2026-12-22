# Volcano Artifacts for OpenCode

[![npm version](https://img.shields.io/npm/v/opencode-volcano-artifacts)](https://www.npmjs.com/package/opencode-volcano-artifacts)

Build an interactive web page in [OpenCode](https://opencode.ai) and share it with a [Volcano](https://volcano.dev) link. Describe a dashboard, report or demo. Edit it in the same conversation and keep the same URL.

```text
/volcano-artifact Build a trip budget calculator with a per-person breakdown.
```

## Install

With OpenCode V2 and [Node.js 22+](https://nodejs.org/) installed, run:

```sh
npx opencode-volcano-artifacts@latest
```

1. Sign in to Volcano in your browser if prompted. The installer can run the Volcano CLI for you.
2. Confirm creation of the `opencode-artifacts` project if it doesn't already exist. No project ID is required.
3. Enable the plugin in OpenCode. On Desktop, approve the embedded browser capability when prompted.

Press **Enter** to accept a setup prompt or type **n** to decline. The installer updates your global OpenCode configuration and enables `experimental.artifacts`. If you installed an earlier pinned version, rerun the installer once to switch to `@latest` while keeping your selected project. [OpenCode](https://opencode.ai/docs/plugins/) checks for updates on startup and every 24 hours. To stay on a specific release, replace `@latest` with the exact version in your configuration.

## Create and share

Run `/volcano-artifact` by itself to start with a question, or include a description. The command requests public hosting by default. OpenCode applies your `artifact_publish` permissions, including saved decisions.

| What you want | What to do |
| --- | --- |
| Share a site | Approve publication and copy the HTTPS link from the reply. A build can take several minutes. |
| Keep a draft | Decline publication or include **local only** in your prompt. |
| Update the same site | Ask “Add a currency selector and update the same artifact.” |
| Take it down | Ask “Delete the hosted artifact with ID `<id>`.” |

> **Published sites are public.** Anyone with the link can open them. Keep secrets and private data out of the files. Deployments use Volcano quota and may incur charges.

### Open an artifact

In **OpenCode Desktop**, click **Volcano artifacts** in the conversation header or **Volcano panel** above the message box during deployment. You can also run **Volcano: Preview artifact** from the command palette. Select **This session** or **All sessions** and search by title. Choose **Open site** or **Copy link** for a published artifact. **Open draft** opens a temporary HTML copy in your system browser for small, single-file drafts. **Preview on publish** opens new results in the active session by default. Turn it off in the panel to open links manually.

In the **terminal**, run `/volcano-artifacts` to search published sites across sessions in the current location. Press **Enter** to open a site or **Ctrl+Y** to copy its link in terminals supporting OSC 52.

### Deployment progress and recovery

After publication approval, Desktop shows the stage and elapsed time above the message box even when the Volcano panel is closed. **Open** and **Copy link** remain there for 30 seconds after success. The Desktop panel and terminal notifications also show packaging, upload, build and the result. New and changed sites still require a Volcano build. For identical uploads, the plugin skips rebuilding only if Volcano confirms that the saved deployment is active with no pending update.

If sign-in or deployment fails after validation, the plugin saves a separate copy under `$XDG_DATA_HOME/opencode/volcano-artifacts/recovery/` (normally `~/.local/share/opencode/volcano-artifacts/recovery/`). Open the file link in the error to inspect it. These copies are outside the gallery and stay on disk until you remove them. After a timeout, check the named frontend in Volcano before requesting another publish. A remote build may still finish.

Local file links work on the machine running the OpenCode server. OpenCode keeps snapshots in `$XDG_DATA_HOME/opencode/artifacts/<id>/`, usually `~/.local/share/opencode/artifacts/<id>/`. The skill uses inline files for simple artifacts and requests temporary storage for builds.

## Compatibility

This independent plugin uses experimental OpenCode APIs. The server component has been tested with OpenCode 2.5.1 and 2.6.7. The Desktop panel targets 2.6.7. Volcano MCP is optional.

- **Supported:** static HTML, CSS, JavaScript, images and prebuilt frontend assets. Use `index.html` at the root, relative asset paths and hash navigation.
- **Unsupported:** server code, database bindings, scheduled jobs, SPA route fallback and private cloud hosting.

## Configuration and troubleshooting

**Missing provider?** Run `opencode api get /api/experimental/artifacts/providers` in the affected project. Check for `volcano` and confirm that a project-level `experimental` section hasn't overridden `experimental.artifacts`. The plugin leaves the default provider for unrelated OpenCode tasks unchanged.

**Sign-in failed?** Sign in again with `volcano login` if the CLI is installed. The provider checks `VOLCANO_TOKEN` in the server environment first, then reads `user_token` from `~/.volcano/config.json`. The [frontend API](https://docs.volcano.dev/platform/api-reference/frontend-endpoints) uses a platform token that can access multiple projects. Use a trusted OpenCode server and never paste tokens into chat, configuration files or issues.

**Prefer manual setup?** Merge these entries into `opencode.jsonc`, keeping existing plugins and flags:

```jsonc
{
  "experimental": { "artifacts": true },
  "plugins": [
    {
      "package": "opencode-volcano-artifacts@latest",
      "options": { "projectId": "YOUR_PROJECT_ID" }
    }
  ]
}
```

If `projectId` is omitted, the plugin checks `VOLCANO_PROJECT_ID`. Without either value, only the skill and command register.

**Uninstalling?** Remove the plugin entry from `opencode.jsonc` or `opencode.json`, usually under `~/.config/opencode`. Remove `experimental.artifacts` only if you no longer need it. Published sites remain online until you delete them.

## Development

See [Contributing](https://github.com/vaibhavrajsingh2001/opencode-volcano-artifacts/blob/main/CONTRIBUTING.md) for local setup, tests and the optional live deployment check.
