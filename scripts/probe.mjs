// Guard: a page icon or cover stored in another Notion workspace makes the boards' queries fail
// ("Notion couldn't get the database results"). Lists such pages in every database the boards read.
import fs from "node:fs"
import { execFileSync } from "node:child_process"
const OUR_SPACE = "faa07e73-fce0-810b-941e-0003d1b2bb13"
const ntn = (args) => execFileSync("ntn", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 })
const ids = new Set()
for (const p of JSON.parse(fs.readFileSync("placements.json", "utf8"))) for (const b of p.bindings ?? []) ids.add(b.data_source_id)
const foreign = (x) => {
  if (!x) return null
  const url = x.type === "file" ? x.file.url : x.type === "external" ? x.external.url : ""
  const m = url.match(/amazonaws\.com\/([0-9a-f-]{36})\//)
  return m && m[1] !== OUR_SPACE ? `${x.type} from workspace ${m[1].slice(0, 8)}` : null
}
let bad = 0
for (const id of ids) {
  let cursor, n = 0, hits = []
  do {
    const body = { page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) }
    let j
    try { const o = ntn(["api", `v1/data_sources/${id}/query`, "-X", "POST", "--data", JSON.stringify(body)]); j = JSON.parse(o.slice(o.indexOf("{"))) }
    catch (e) { console.log(`pictures ${id}: could not read (${String(e.stderr || e.message).slice(0, 200)})`); break }
    for (const p of j.results ?? []) {
      n++
      const f = foreign(p.icon) ?? foreign(p.cover)
      if (f) { const t = Object.values(p.properties ?? {}).find(v => v.type === "title")?.title?.map(x => x.plain_text).join("") ?? ""; hits.push(`${t || p.id} (${f}) ${p.url}`) }
    }
    cursor = j.has_more ? j.next_cursor : undefined
  } while (cursor)
  if (hits.length) { bad += hits.length; console.log(`pictures ${id}: ${hits.length} of ${n} pages have a picture from another workspace (titles not printed: they can be people's names)`) }
  else console.log(`pictures ${id}: ok (${n} pages)`)
}
console.log(bad ? `pictures: ${bad} page(s) to fix — replace their icon/cover, or the boards cannot load that list` : "pictures: all clear")
