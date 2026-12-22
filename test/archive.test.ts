import { expect, test } from "bun:test"
import { strFromU8, strToU8, unzipSync } from "fflate"
import { pack } from "../src/archive.js"

const html = { bytes: strToU8('<script src="./main.js"></script>'), contentType: "text/html" }

test("nested entries retain relative assets and uploaded files cannot replace build configuration", () => {
  const files = unzipSync(pack("demo/index.html", {
    "demo/index.html": html,
    "demo/main.js": { bytes: strToU8("alert(1)"), contentType: "application/javascript" },
    "next.config.mjs": html,
  }))
  expect(strFromU8(files["next.config.mjs"])).toContain('destination: "/demo/index.html"')
  expect(files["public/demo/index.html"]).toEqual(html.bytes)
  expect(strFromU8(files["public/demo/main.js"])).toBe("alert(1)")
  expect(files["public/next.config.mjs"]).toEqual(html.bytes)
})

test.each(["../package.json", "a\\b", "/file", ".env", "_next/script", "INDEX.html", "index.html/file"])(
  "refuse unsafe or conflicting asset %s", path => {
    expect(() => pack("index.html", { "index.html": html, [path]: html })).toThrow(/artifact path/)
  },
)
