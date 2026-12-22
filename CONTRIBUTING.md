# Contributing

Use Node.js 22 or later and Bun. From a fresh checkout:

```sh
bun install --frozen-lockfile --ignore-scripts
bun run test
npm exec --yes --package=@opencode/cli@2.6.7 -- node scripts/smoke.mjs
npm pack --dry-run --ignore-scripts
```

`bun run test` builds the server, checks the Desktop plugin and runs the tests. The installer imports built files, so build before running individual tests. The smoke test starts a temporary OpenCode server with an isolated home directory and no Volcano credentials. With OpenCode V2 already installed, `bun run smoke` uses the local CLI instead.

## Where to make changes

| Area | Files |
| --- | --- |
| Installer, login and project selection | `setup.mjs`, `src/auth.ts`, `src/project.ts` |
| Command and generation instructions | `src/index.ts`, `skills/volcano-artifacts/SKILL.md` |
| Publishing and deployment lifecycle | `src/provider.ts`, `src/archive.ts`, `src/volcano.ts` |
| Desktop panel | `gui/init.ts`, `gui/plugin.toml` |
| Terminal gallery and notifications | `tui/index.ts` |
| Progress events and recovery files | `src/progress.ts`, `src/recovery.ts` |

Keep the package and Desktop manifest versions aligned. Include a focused regression test for behavior changes. For UI changes, describe what you verified in Desktop. Remove private URLs, credentials and account details from screenshots and logs.

## Optional manual checks

`bun run setup` registers this checkout in your global OpenCode configuration after confirmation. It can replace the npm installation. Keep the checkout in place until you switch back with `npx opencode-volcano-artifacts@latest`.

Only run the live test with a dedicated project you control. It uses real credentials, publishes a public sample and consumes deployment quota:

```sh
node scripts/live.mjs --publish-public-test PROJECT_ID
```

The script verifies the deployed HTML and JavaScript, updates both at the same URL, then requests deletion. Check the Volcano dashboard for leftover resources if the script fails. CI never runs this test.

## Releasing to npm

Bump `version` in `package.json` and `gui/plugin.toml` together. When the change reaches `main`, CI tests and packs the plugin. If its stable version is newer than npm's `latest`, the publish job uploads that tarball with provenance. Pull requests and prerelease versions skip publication. A later push to `main` can retry an unpublished version.

The `npm` GitHub environment permits deployments from `main` only. The npm trusted publisher must match `vaibhavrajsingh2001/opencode-volcano-artifacts`, workflow filename `ci.yml`, environment `npm`, with the **Publish** permission. Only the publish job receives `id-token: write`. No npm token or separate release tag is required.
