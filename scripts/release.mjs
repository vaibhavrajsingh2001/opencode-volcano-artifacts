import { execFileSync } from "node:child_process"
import { readFileSync, writeFileSync, appendFileSync } from "node:fs"
import { pathToFileURL } from "node:url"

// The last manually versioned release predates the repository's release tags.
const baseline = "7a273fefdfa293d46cb029fe439636e29141448a"

export function planRelease(version, messages) {
  const sections = { "Breaking changes": [], Features: [], Fixes: [] }
  for (const message of messages) {
    const [subject] = message.split("\n")
    const match = /^([\w-]+)(?:\([^)]+\))?(!)?: (.+)$/.exec(subject)
    if (!match) continue
    const [, type, bang, summary] = match
    const breaking = message.match(/^BREAKING[ -]CHANGE: (.+)$/m)
    if (bang || breaking) sections["Breaking changes"].push(breaking?.[1] ?? summary)
    else if (type === "feat") sections.Features.push(summary)
    else if (type === "fix" || type === "perf") sections.Fixes.push(summary)
  }
  const groups = Object.entries(sections).filter(([, items]) => items.length)
  if (!groups.length) return
  const [major, minor, patch] = version.split(".").map(Number)
  const next = sections["Breaking changes"].length ? `${major + 1}.0.0`
    : sections.Features.length ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`
  const notes = groups.map(([heading, items]) =>
    `### ${heading}\n\n${items.map(item => `- ${item}`).join("\n")}`).join("\n\n")
  return { version: next, notes }
}

function prepare() {
  const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim()
  const read = file => readFileSync(file, "utf8")
  const pkg = read("package.json")
  const { version } = JSON.parse(pkg)
  const gui = read("gui/plugin.toml")
  if (!/^\d+\.\d+\.\d+$/.test(version) || !gui.split("\n").includes(`version = "${version}"`)) {
    throw new Error("Expected matching stable package and Desktop versions")
  }
  const base = git("log", "--first-parent", "-1", "--format=%H", "--extended-regexp",
    "--grep=^chore\\(release\\): v[0-9]+\\.[0-9]+\\.[0-9]+$") || baseline
  const previous = JSON.parse(git("show", `${base}:package.json`)).version
  if (version !== previous) throw new Error("CI manages the version. Revert manual version changes.")
  const messages = git("log", "--no-merges", "-z", "--format=%B", `${base}..HEAD`).split("\0")
  const release = planRelease(version, messages)
  if (!release) return
  const next = release.version
  const date = git("show", "-s", "--format=%cs", "HEAD")
  const changelog = read("CHANGELOG.md")
  if (!changelog.startsWith("# Changelog\n")) throw new Error("Missing changelog heading")
  writeFileSync("CHANGELOG.md", `# Changelog\n\n## ${next} (${date})\n\n${release.notes}\n\n${changelog.slice(12).trim()}\n`)
  writeFileSync("package.json", pkg.replace(`"version": "${version}"`, `"version": "${next}"`))
  writeFileSync("gui/plugin.toml", gui.replace(`version = "${version}"`, `version = "${next}"`))
  appendFileSync(process.env.GITHUB_OUTPUT, `release=${next}\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) prepare()
