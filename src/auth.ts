import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"

/** Read on demand so renewed CLI credentials take effect without reloading OpenCode. */
export async function savedToken(): Promise<string | undefined> {
  const supplied = process.env.VOLCANO_TOKEN?.trim()
  if (supplied) return supplied

  let saved: unknown
  try {
    saved = JSON.parse(await readFile(join(homedir(), ".volcano", "config.json"), "utf8"))
  } catch (error) {
    // JSON parse errors may contain the token. Never include the raw error in a tool response.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw new Error("Cannot read Volcano CLI login. Check ~/.volcano/config.json or set VOLCANO_TOKEN.")
    }
  }
  if (saved && typeof saved === "object" && "user_token" in saved &&
      typeof saved.user_token === "string" && saved.user_token.trim()) {
    return saved.user_token.trim()
  }
}

export async function token(): Promise<string> {
  const credential = await savedToken()
  if (credential) return credential
  throw new Error("Sign in with `volcano login` or provide VOLCANO_TOKEN to the OpenCode server before publishing.")
}
