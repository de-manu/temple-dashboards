// Stops a deploy when a board asks Notion for a query it refuses.
// Notion's board queries take one property filter, or { and: [...] } of them. "or" is refused at run time
// with "filters and sorts must use exactly one of key or propertyId" and the board shows "Could not load".
// "as never" on a query hides that mistake from the type check, so it is refused here too.
import fs from "node:fs"
import path from "node:path"

const bad = []
const walk = (dir) => {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name)
    if (f.isDirectory()) { if (f.name !== "node_modules" && f.name !== "dist") walk(p); continue }
    if (!/\.(tsx?|jsx?)$/.test(f.name)) continue
    fs.readFileSync(p, "utf8").split("\n").forEach((line, i) => {
      const code = line.replace(/\/\*.*?\*\//g, "").replace(/\/\/.*$/, "")
      if (/filter:\s*\{\s*or\s*:/.test(code)) bad.push(`${p}:${i + 1}  "or" filter (use one query per condition and merge)`)
      if (/createQuery\(/.test(code) && /as never/.test(code)) bad.push(`${p}:${i + 1}  "as never" on a query (fix the filter instead)`)
    })
  }
}
walk("blocks")
if (bad.length) { console.log("Board queries Notion would refuse:\n" + bad.join("\n")); process.exit(1) }
console.log("Board queries: ok")
