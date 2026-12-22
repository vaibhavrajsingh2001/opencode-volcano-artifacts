import { expect, test } from "bun:test"
import { chooseProject } from "../src/project.js"

function projects(...pages: unknown[]) {
  return (async () => Response.json(pages.shift())) as typeof fetch
}

test("finds the exact project name across pages instead of picking a similarly named project", async () => {
  const request = projects(
    { data: [{ id: "wrong", name: "opencode-artifacts-test" }], has_more: true },
    { data: [{ id: "selected", name: "opencode-artifacts" }] },
  )
  expect(await chooseProject("fake", async () => false, request)).toBe("selected")
})

test("declining project creation makes no write request", async () => {
  const methods: string[] = []
  const request = (async (_url: string, init: RequestInit) => {
    methods.push(init.method!)
    return Response.json({ data: [] })
  }) as typeof fetch
  expect(await chooseProject("fake", async () => false, request)).toBeUndefined()
  expect(methods).toEqual(["GET"])
})

test("first setup creates the dedicated project only after approval and uses the returned ID", async () => {
  let approved = false
  const request = (async (_url: string, init: RequestInit) => {
    if (init.method === "GET") return Response.json({ data: [] })
    expect(approved).toBe(true)
    expect(JSON.parse(String(init.body))).toEqual({ name: "opencode-artifacts", all_regions: true })
    return Response.json({ id: "created" })
  }) as typeof fetch
  expect(await chooseProject("fake", async () => { approved = true; return true }, request)).toBe("created")
})

test("ambiguous project names cannot silently redirect publications", async () => {
  const request = projects({ data: [
    { id: "first", name: "opencode-artifacts" },
    { id: "second", name: "opencode-artifacts" },
  ] })
  await expect(chooseProject("fake", async () => true, request)).rejects.toThrow("Multiple projects")
})
