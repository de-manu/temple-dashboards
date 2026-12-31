import type { NotionPage, NotionPagePropertyValue } from "@notionhq/custom-blocks/pages"

/* Reading helpers shared by all boards. */
export type P = NotionPagePropertyValue | null

export const text = (p: P): string => {
  if (!p || ("restricted" in p && p.restricted)) return ""
  switch (p.type) {
    case "title": return p.title.map(t => t.plainText ?? "").join("")
    case "rich_text": return p.richText.map(t => t.plainText ?? "").join("")
    case "rollup": return p.rollup
    case "formula": return p.formula
    case "email": return p.email ?? ""
    case "phone_number": return p.phoneNumber ?? ""
    default: return ""
  }
}
export const sel = (p: P): string => (p && p.type === "select" && p.select ? p.select.name ?? "" : "")
export const multi = (p: P): string[] => (p && p.type === "multi_select" && p.multiSelect ? p.multiSelect.map(o => o.name ?? "") : [])
export const date = (p: P): string | null => (p && p.type === "date" && p.date ? p.date.start : null)
export const dateEnd = (p: P): string | null => (p && p.type === "date" && p.date ? (p.date.end ?? null) : null)
export const chk = (p: P): boolean => !!(p && p.type === "checkbox" && p.checkbox)
export const num = (p: P): number | null => (p && p.type === "number" && typeof p.number === "number" ? p.number : null)
/** Page ids in a relation, normalised (no dashes, lower case). */
export const relIds = (p: P): string[] =>
  p && p.type === "relation" && p.relation ? p.relation.map(r => norm(r.id)) : []

export const norm = (id: string) => id.replace(/-/g, "").toLowerCase()
export const pageId = (page: NotionPage): string =>
  page.target.type === "data_source_descendant" ? norm(page.target.pageId) : ""

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
export const fmtDate = (iso: string | null) => {
  if (!iso) return ""
  const m = Number(iso.slice(5, 7)), d = Number(iso.slice(8, 10))
  return `${MON[m - 1]} ${d}`
}
/** Whole days since 1970 for an ISO date (time ignored). */
export const dayNum = (iso: string) => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000)
/** Today in Chicago (the temple's time), so every viewer sees the same "today". */
export const todayIso = () => {
  try { return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date()) }
  catch {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
  }
}
/** A page id with dashes (8-4-4-4-12), the safest form for relation writes. */
export const dash = (id: string) => {
  const n = norm(id)
  return n.length === 32 ? `${n.slice(0, 8)}-${n.slice(8, 12)}-${n.slice(12, 16)}-${n.slice(16, 20)}-${n.slice(20)}` : id
}
/** The raw page id of a data source row, for relation writes. */
export const rawId = (page: NotionPage): string =>
  page.target.type === "data_source_descendant" ? page.target.pageId : ""
/** Same text, ignoring curly vs straight apostrophes and case. */
export const same = (a: string, b: string) => a.replace(/[\u2018\u2019]/g, "'").toLowerCase() === b.replace(/[\u2018\u2019]/g, "'").toLowerCase()
export const gone = (s: string) => s === "Cancelled" || s === "No-show" || s === "Declined"
/* Not counted for beds, meals or crews: gone, or still waiting for a place. */
export const away = (s: string, waitlist = false) => gone(s) || s === "Waitlist" || waitlist
/* Notion cuts one rich-text piece at 2,000 characters; long texts are saved in pieces. */
export const rt = (v: string) => { const out: { plainText: string }[] = []; for (let i = 0; i < v.length; i += 1900) out.push({ plainText: v.slice(i, i + 1900) }); return out }

/** Safe browser storage for small per-viewer settings. */
export const store = {
  get(k: string) { try { return window.localStorage.getItem(k) } catch { return null } },
  set(k: string, v: string) { try { window.localStorage.setItem(k, v) } catch { /* not available */ } },
}
