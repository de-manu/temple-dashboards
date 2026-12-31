// Diagnostic: compares each board's declared property types (src/index.ts, via the built manifest if present)
// with the real Notion property types, and prints mismatches.
import fs from "node:fs"
import { execFileSync } from "node:child_process"
const ntn = (args) => execFileSync("ntn", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
const src = fs.readFileSync("src/index.ts", "utf8")
const list = JSON.parse(fs.readFileSync("placements.json", "utf8"))
const cache = new Map()
const schema = (id) => { if (!cache.has(id)) { const o = ntn(["api", `/v1/data_sources/${id}`]); cache.set(id, JSON.parse(o.slice(o.indexOf("{"))).properties) } return cache.get(id) }
for (const p of list) {
  if (p.instance) continue
  const start = src.indexOf(`customBlock("${p.key}"`); const end = src.indexOf("\nworker.customBlock(", start + 10)
  const block = src.slice(start, end < 0 ? undefined : end)
  for (const b of p.bindings) {
    const props = schema(b.data_source_id)
    for (const [k, name] of Object.entries(b.properties ?? {})) {
      const m = block.match(new RegExp(`\\b${k}: \\{ name: "([^"]*)",(?: description: "[^"]*",)? type: "([a-z_]+)"`, "g"))
      // find declaration inside this data source section
      const sec = block.slice(block.indexOf(`${b.key}: {`))
      const d = sec.match(new RegExp(`\\b${k}: \\{ name: "[^"]*",(?: description: "[^"]*",)? type: "([a-z_]+)"`))
      const real = props[name] ?? Object.entries(props).find(([n]) => n.trim() === name.trim())?.[1]
      const want = d?.[1]
      if (!real) console.log(`types ${p.key}.${b.key}.${k}: "${name}" missing`)
      else if (want && real.type !== want) console.log(`types ${p.key}.${b.key}.${k}: declared ${want}, Notion has ${real.type} ("${name}")`)
    }
  }
}
console.log("types: check done")
