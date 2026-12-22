import { execFileSync, spawn } from "node:child_process"
import { once } from "node:events"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

export async function isolated(projectId, token, check) {
  const home = mkdtempSync(join(tmpdir(), "volcano-opencode-"))
  const env = {
    HOME: home, PATH: process.env.PATH,
    XDG_CONFIG_HOME: join(home, "config"), XDG_DATA_HOME: join(home, "data"),
    XDG_CACHE_HOME: join(home, "cache"), XDG_STATE_HOME: join(home, "state"),
    OPENCODE_PASSWORD: crypto.randomUUID(),
  }
  execFileSync(process.execPath, ["setup.mjs", projectId], { env, input: "y\n" })
  const executable = process.env.OPENCODE_BIN || "opencode"
  const server = spawn(executable, ["serve", "--hostname", "127.0.0.1", "--port", "0"], {
    env: { ...env, VOLCANO_TOKEN: token }, cwd: home,
  })
  const exited = once(server, "exit")
  try {
    let output = ""
    for await (const chunk of server.stdout) {
      output += chunk
      const url = output.match(/http:\/\/127\.0\.0\.1:\d+(?=\s)/)?.[0]
      if (!url) continue
      function call(method, path, data) {
        const args = ["api", "--server", url, method, `/api/${path}`]
        if (data) args.push("--data", JSON.stringify(data))
        const response = execFileSync(executable, args, {
          cwd: home, env, encoding: "utf8", timeout: 900000, stdio: "pipe",
        })
        if (method !== "delete") return JSON.parse(response).data
      }
      // The first request starts asynchronous plugin activation on OpenCode 2.5.
      const deadline = Date.now() + 15000
      while (!call("get", "plugin").some(p => p.id === "volcano-artifacts")) {
        if (Date.now() > deadline) throw new Error("OpenCode failed to activate volcano-artifacts")
      }
      return await check(call, home, url, env.OPENCODE_PASSWORD)
    }
    throw new Error("OpenCode exited before serving")
  } finally {
    server.kill()
    await exited
    rmSync(home, { recursive: true, force: true })
  }
}
