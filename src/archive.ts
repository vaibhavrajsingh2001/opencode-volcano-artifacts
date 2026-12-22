import { strToU8, zipSync, type Zippable } from "fflate"
import type { ArtifactFile } from "@opencode/plugin/promise/artifact"

const limit = 256 * 1024 * 1024
const manifest = {
  name: "volcano-artifact",
  private: true,
  scripts: { build: "next build" },
  dependencies: { next: "16.5.3", react: "19.2.9", "react-dom": "19.2.9" },
}

// Keep uploaded bytes out of the build graph. A redirect preserves relative links
// in nested entries, including URLs constructed inside scripts and stylesheets.
export function pack(entry: string, assets: Readonly<Record<string, ArtifactFile>>): Uint8Array {
  if (!Object.hasOwn(assets, entry) || !/^[\w./-]+\.html?$/i.test(entry)) {
    throw new Error("Provide an HTML entry such as index.html with a URL-safe path.")
  }
  const zip: Zippable = {
    "package.json": strToU8(JSON.stringify(manifest)),
    "pages/404.js": strToU8("export default function Missing() { return 'Not found' }"),
    "next.config.mjs": strToU8(`export default {
      async redirects() {
        return [{ source: "/", destination: ${JSON.stringify("/" + entry)}, permanent: false }]
      }
    }`),
  }
  if (Object.keys(assets).length + Object.keys(zip).length > 10_000) {
    throw new Error("Volcano allows at most 10,000 files including the hosting wrapper.")
  }
  let size = 0
  const files = new Set<string>()
  const directories = new Set<string>()
  for (const path of Object.keys(assets).sort()) {
    const asset = assets[path]
    const parts = path.normalize("NFC").toLowerCase().split("/")
    if (path.length > 4096 || /[\x00-\x1f\x7f\\:*?"<>|#%]/.test(path) ||
        parts.some(p => !p || p.startsWith(".") || p !== p.trim() || p.endsWith(".") ||
          ["_next", "_volcano", "node_modules"].includes(p))) {
      throw new Error(`Unsafe artifact path: ${path}`)
    }
    const key = parts.join("/")
    if (files.has(key) || directories.has(key)) throw new Error(`Conflicting artifact path: ${path}`)
    files.add(key)
    let parent = ""
    for (const part of parts.slice(0, -1)) {
      parent = parent ? `${parent}/${part}` : part
      if (files.has(parent)) throw new Error(`Conflicting artifact path: ${path}`)
      directories.add(parent)
    }
    size += asset.bytes.byteLength
    if (size > limit) throw new Error("Artifact exceeds 256 MB.")
    // Avoid recompressing images and other opaque binary assets.
    zip[`public/${path}`] = /\.(?:html?|css|m?js|json|svg|txt|csv|xml)$/i.test(path)
      ? [asset.bytes, { level: 1 }] : asset.bytes
  }
  // A stable file order and ZIP timestamp let the provider compare exact builds.
  const archive = zipSync(zip, { level: 0, mtime: new Date(2000, 0, 1) })
  if (archive.length > limit) throw new Error("Volcano archive exceeds 256 MB.")
  return archive
}
