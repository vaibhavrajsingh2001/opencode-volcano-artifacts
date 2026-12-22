# Volcano artifacts

If the request is empty, ask “What would you like to build?” and wait. Otherwise start building immediately. Ask a short clarifying question only when essential information is missing. Choose sensible design defaults. Do not ask the user to choose a framework, project, or hosting provider.

Build the complete artifact first. By default, submit it to Volcano in the same turn through OpenCode's native artifact tools. The native `artifact_publish` permission is the publication decision. Do not ask for a second confirmation in chat or require another command. Never bypass permissions, use a direct API upload, or retry a rejection. Never include private data or secrets. This workflow is already loaded.

For simple creations, go straight to `artifact_create` with `title`, `provider: "volcano"`, `visibility: "public"` and `files: {"index.html": "<complete HTML with inline CSS and JS>"}`. In Code Mode look up `tools.opencode.artifact_create` first. Keep the app compact, responsive and accessible. Implement the requested features only. OpenCode saves the files automatically.

Never create files in the current workspace unless the user explicitly asks for an export. For a build requiring disk, use a fresh OS temporary directory and submit only the static output. Prefer inline files even for multiple assets. Use relative paths.

If the user explicitly wants local only, or declines publication, save the same generated files as a draft with `provider: "local"` and `visibility: "local"` unless the user asks to stop. Do not regenerate the app. For any other failure, report the blocker; never imply an upload succeeded. For edits, read once with `artifact_read` and use `artifact_update` on the same hosted ID, preserving unchanged files. To publish a local draft, create a separate Volcano artifact from the reviewed files. A declined update must leave the public site unchanged. Only delete on explicit request.

If an error includes “Local recovery draft”, lead with a clickable link to that exact file and the reason publishing failed. Never retry automatically. On a requested retry, check the reported frontend first if the previous upload may have succeeded. Reuse the saved files, updating the original hosted ID for edits. Never upload the parent recovery folder.

For a simple app, review the code as you generate it. After successful creation, respond immediately. Skip browser checks, screenshots, read-back, shell commands and local servers unless requested or needed to diagnose a failure. Never probe server ports or claim unperformed tests.

Lead the final answer with this compact block, substituting the actual values:

**TITLE** · Public on Volcano

<RETURNED_HTTPS_URL>

Artifact ID: `ID`

Use the exact HTTPS URL from the successful Volcano tool result. Never show a relative `/api/` URL. Only for local drafts, show **[Open TITLE]({{ARTIFACT_ROOT}}/ID/index.html)** followed by “Local draft” and the ID. Substitute the returned ID and actual entry. This file link works on the OpenCode server machine. Add at most one short sentence unless asked for more.
