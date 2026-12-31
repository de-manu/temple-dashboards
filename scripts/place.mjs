// Places boards listed in placements.json on their Notion pages (once each),
// and binds every declared property by name so nobody has to map fields by hand.
// A placed board is bound again only when its binding list changes and "rebind" is true.
import fs from "node:fs"
import crypto from "node:crypto"
import { execFileSync } from "node:child_process"

const ntn = (args) => execFileSync("ntn", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
const schemaCache = new Map()
function propertyIds(dataSourceId) {
  if (!schemaCache.has(dataSourceId)) {
    const out = ntn(["api", `/v1/data_sources/${dataSourceId}`])
    const body = JSON.parse(out.slice(out.indexOf("{")))
    const byName = {}
    for (const [name, def] of Object.entries(body.properties ?? {})) byName[name] = def.id
    schemaCache.set(dataSourceId, byName)
  }
  return schemaCache.get(dataSourceId)
}
function resolve(bindings) {
  return bindings.map(b => {
    const out = { key: b.key, data_source_id: b.data_source_id }
    if (b.properties) {
      const ids = propertyIds(b.data_source_id), map = {}
      for (const [k, name] of Object.entries(b.properties)) {
        // exact name first; then the same name ignoring spaces at the ends (e.g. "Supper Chef ")
        const hit = ids[name] ?? Object.entries(ids).find(([n]) => n.trim() === name.trim())?.[1]
        if (hit) map[k] = hit
        else { console.log(`  ! ${b.key}.${k}: no property named "${name}"`); process.exitCode = 1 }
      }
      out.property_ids_by_key = map
    }
    return out
  })
}

const list = JSON.parse(fs.readFileSync("placements.json", "utf8"))
for (const p of list) {
  // "instance" lets one board have a second placement (e.g. a custom-page test next to the old page)
  const marker = `ci-status/placed-${p.instance ?? p.key}.json`
  const hash = crypto.createHash("sha1").update(JSON.stringify(p.bindings ?? [])).digest("hex").slice(0, 10)
  const old = fs.existsSync(marker) ? JSON.parse(fs.readFileSync(marker, "utf8")) : null
  // "inspect": print what Notion stored for this instance (helps when a board loads no data)
  if (old && p.inspect) {
    try { const out = ntn(["api", `v1/pages/${old.block_id}`]); const body = JSON.parse(out.slice(out.indexOf("{"))); console.log(`${p.instance ?? p.key}: page.custom_page = ${JSON.stringify(body.custom_page ?? body.type ?? null).slice(0, 3000)}`) }
    catch (e) { console.log(`${p.instance ?? p.key}: inspect failed`, String(e.stderr || e.message || "").slice(0, 800)) }
  }
  if (old && p.forceBind !== undefined && old.force_done !== p.forceBind) { old.bindings_hash = "force" }
  // named pages (e.g. the printable lists page) are bound on the definition, not on the instance.
  // Runs after "make" too, so a brand-new board gets its pages on the first deploy.
  const bindPages = (rec) => {
    if (!p.definitionPages || !rec?.definition_id) return
    const ph = crypto.createHash("sha1").update(JSON.stringify([rec.definition_id, p.definitionPages])).digest("hex").slice(0, 10)
    if (rec.pages_hash === ph) return
    try {
      ntn(["api", `v1/custom_block_definitions/${rec.definition_id}`, "-X", "PATCH", "--data", JSON.stringify({ pages: p.definitionPages })])
      rec.pages_hash = ph; fs.writeFileSync(marker, JSON.stringify(rec, null, 2))
      console.log(`${p.instance ?? p.key}: pages bound (${p.definitionPages.map(x => x.key).join(", ")})`)
    } catch (e) { console.log(`${p.instance ?? p.key}: pages FAILED`, String(e.stdout || ""), String(e.stderr || e.message || "").slice(0, 500)); process.exitCode = 1 }
  }
  if (old && (old.bindings_hash === hash || !p.rebind)) { bindPages(old); console.log(`${p.instance ?? p.key}: already placed`); continue }
  try {
    const bindings = p.bindings ? resolve(p.bindings) : null
    const target = old ? old.block_id : p.target
    const args = ["workers", "customblocks", "make", "--key", p.key, "--json"]
    if (target) args.push("--target", target)
    if (bindings) args.push("--bindings", JSON.stringify(bindings))
    // tolerate a warning line before the JSON: the page may already exist in Notion at this point
    const out = ntn(args)
    const res = JSON.parse(out.slice(out.indexOf("{")))
    const rec = { ...(old ?? {}), ...res, bindings_hash: hash, ...(p.forceBind !== undefined ? { force_done: p.forceBind } : {}) }
    fs.writeFileSync(marker, JSON.stringify(rec, null, 2))
    bindPages(rec)
    console.log(`${p.instance ?? p.key}: ${old ? "bound again" : "placed"} → ${res.block_url ?? res.page_url ?? res.url ?? res.block_id ?? ""}`)
    console.log(`  result: ${JSON.stringify(res)}`)
  } catch (e) {
    console.log(`${p.key}: FAILED`, String(e.stdout || ""), String(e.stderr || e.message || ""))
    process.exitCode = 1
  }
}
