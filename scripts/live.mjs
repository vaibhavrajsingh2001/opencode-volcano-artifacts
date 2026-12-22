import assert from "node:assert/strict"
import { isolated } from "./server.mjs"
import { token } from "../dist/auth.js"

const api = "experimental/artifacts"
const projectId = process.argv[3]
if (process.argv[2] !== "--publish-public-test" || !projectId) {
  throw new Error("This creates a public site and uses deployment quota. Pass --publish-public-test PROJECT_ID to consent.")
}
const credential = await token()

const files = version => ({
  "index.html": `<h1>Volcano smoke test ${version}</h1><script src="./check.js"></script>`,
  "check.js": `console.log("smoke test ${version}")`,
})
async function verify(url, version) {
  for (const path of ["", "check.js"]) {
    const response = await fetch(new URL(path, url), { signal: AbortSignal.timeout(20000) })
    assert.ok(response.ok, `Failed to load ${response.url}: ${response.status}`)
    assert.ok((await response.text()).includes(`smoke test ${version}`), `Unexpected contents: ${response.url}`)
  }
}

await isolated(projectId, credential, async call => {
  const site = call("post", api, {
    provider: "volcano", title: "Volcano smoke test", visibility: "public", files: files(1),
  })
  assert.match(site.id, /^art_[a-zA-Z0-9_-]+$/)
  console.log(`Created ${site.id}: ${site.url}`)
  const path = `${api}/${site.id}`
  try {
    await verify(site.url, 1)
    const updated = call("patch", path, { files: files(2) })
    assert.equal(updated.url, site.url)
    await verify(updated.url, 2)
  } finally {
    call("delete", path)
    console.log(`Requested deletion of ${site.id}`)
  }
})
