#!/usr/bin/env node
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, lstatSync } from "node:fs"
import { homedir } from "node:os"
import { basename, isAbsolute, join } from "node:path"
import { createInterface } from "node:readline/promises"
import { fileURLToPath } from "node:url"
import jsonc from "jsonc-parser"
import { savedToken, token } from "./dist/auth.js"
import { chooseProject, projectName, validProjectId } from "./dist/project.js"

const root = fileURLToPath(new URL(".", import.meta.url)).replace(/[/\\]$/, "")
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
const local = existsSync(join(root, "src", "index.ts"))
const target = local ? root : `${pkg.name}@latest`
const directory = join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "opencode")
const files = ["opencode.jsonc", "opencode.json"].map(name => join(directory, name)).filter(path => existsSync(path))
if (files.length > 1) throw new Error("Found both global config files. Use the manual setup in README.md.")
const path = files[0] ?? join(directory, "opencode.jsonc")
if (files.length && !lstatSync(path).isFile()) throw new Error(`Please edit ${path} manually.`)
const original = files.length ? readFileSync(path, "utf8") : "{}\n"
const errors = []
const config = jsonc.parse(original, errors, { allowTrailingComma: true })
if (errors.length || !config || typeof config !== "object" || Array.isArray(config) ||
  (config.plugins !== undefined && !Array.isArray(config.plugins))) {
  throw new Error(`Cannot safely edit ${path}. See README.md for manual setup.`)
}

async function confirm(message) {
  const terminal = createInterface({ input: process.stdin, output: process.stdout })
  try {
    const answer = (await terminal.question(`${message} [Y/n] `)).trim()
    return answer === "" || /^y(es)?$/i.test(answer)
  } finally {
    terminal.close()
  }
}

async function connect() {
  const credential = await savedToken()
  if (credential) return credential
  if (!await confirm("Sign in to Volcano in your browser using the Volcano CLI?")) return
  try {
    execFileSync("volcano", ["login"], { stdio: "inherit" })
  } catch (error) {
    if (error.code !== "ENOENT") throw new Error("Volcano sign-in did not complete. Run setup again to retry.")
    execFileSync("npx", ["--yes", "@volcano.dev/cli@0.85.1", "login"], {
      stdio: "inherit", shell: process.platform === "win32", cwd: homedir(),
    })
  }
  return token()
}

async function setup() {
  const plugins = config.plugins ?? []
  const index = plugins.findIndex(p => {
    const name = p?.package ?? p
    if (typeof name !== "string") return false
    if (name === root || name === pkg.name || name.startsWith(`${pkg.name}@`)) return true
    if (isAbsolute(name) && basename(name) === "opencode-volcano-artifacts" && existsSync(join(name, "package.json"))) {
      const prior = JSON.parse(readFileSync(join(name, "package.json"), "utf8"))
      return prior.name === pkg.name || prior.name === "@volcano.dev/opencode-artifacts"
    }
    return false
  })
  const current = plugins[index]?.options ?? {}
  let projectId = process.argv[2] || current.projectId || process.env.VOLCANO_PROJECT_ID
  if (!projectId) {
    const credential = await connect()
    if (!credential) return
    projectId = await chooseProject(credential, () =>
      confirm(`Create a dedicated "${projectName}" project in your Volcano account?`))
    if (!projectId) return
    console.log(`Using Volcano project "${projectName}".`)
  }
  if (!validProjectId(projectId)) throw new Error("Invalid project ID. Use a project identifier, never a token.")
  const plugin = { package: target, options: { ...current, projectId } }
  let text = original
  function set(keys, value) {
    const formattingOptions = { insertSpaces: true, tabSize: 2 }
    text = jsonc.applyEdits(text, jsonc.modify(text, keys, value, { formattingOptions }))
  }
  if (!config.plugins) set(["plugins"], [plugin])
  else if (index < 0) set(["plugins", -1], plugin)
  else if (current.projectId !== projectId || plugins[index].package !== target) set(["plugins", index], plugin)
  if (config.experimental?.artifacts !== true) set(["experimental", "artifacts"], true)

  if (text !== original) {
    if (index >= 0 && (plugins[index]?.package ?? plugins[index]) !== target) {
      console.log(`Replace the previous Volcano Artifacts installation with ${target}.`)
    }
    if (!local) console.log("OpenCode will automatically follow the latest stable plugin release.")
    console.log("The Volcano command requests public hosting by default. Publishing may use your Volcano quota.")
    if (!await confirm("Enable Volcano Artifacts in OpenCode for all projects?")) process.exitCode = 1
    else {
      mkdirSync(directory, { recursive: true })
      const temporary = `${path}.${process.pid}.tmp`
      if (files.length ? readFileSync(path, "utf8") !== original : existsSync(path)) {
        throw new Error("Config changed during setup. Run setup again.")
      }
      writeFileSync(temporary, text, { flag: "wx", mode: 0o600 })
      renameSync(temporary, path)
    }
  }
  if (!process.exitCode) {
    console.log("Configured. Try /volcano-artifact Create a calculator in OpenCode.")
  }
}

setup().catch(error => {
  console.error(`Setup failed: ${error.message}`)
  process.exitCode = 1
})
