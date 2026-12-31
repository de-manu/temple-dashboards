import { NotionDataSource } from "@notionhq/custom-blocks/data-sources"
import { NotionPage } from "@notionhq/custom-blocks/pages"
import { openPage } from "@notionhq/custom-blocks/navigation"
import { useQuerySubscription } from "@notionhq/custom-blocks/react"
import { useEffect, useMemo, useRef, useState } from "react"
import type { DragEvent as RDragEvent } from "react"
import { useEventPicker } from "../../shared/events"
import { chk, dash, multi, date, dayNum, gone, num, pageId, relIds, rt, sel, store, text, todayIso } from "../../shared/read"
import { FeedbackButton } from "../../shared/feedback"
import { DateField } from "../../shared/datefield"

/* Room Assignment Board v2 — the mockup design ("V5 · print room list") on live Notion data.
   A room is assigned on the person's sign-up (Participation → Room Assigned), as before.
   The board lays each room out as beds and fills them night by night from the people in that room.
   "Presets" are suggestions only (a returning person's room from last time, if it is free); confirming one assigns it.
   "Waiting" = Participation → Waiting for a bed (they still count for meals and crews). Nothing is deleted. */

const participation = NotionDataSource.fromKey("participation")
const rooms = NotionDataSource.fromKey("rooms")
const seats = NotionDataSource.fromKey("seats")
const areas = NotionDataSource.fromKey("areas")
const peopleDs = NotionDataSource.fromKey("people")

type Person = {
  page: NotionPage; id: string; name: string; status: string; t: "G" | "S"; type: string
  aIso: string | null; dIso: string | null; a: number; d: number; datesKnown: boolean; at: string
  lodging: string; classWait: boolean; bedWait: boolean; roomIds: string[]; personIds: string[]
  note: string; music: string
}
/* Room notes live one per line in the room's Comment. A handled note is kept, marked "✓ <date> · ", and hidden. */
const DONE = /^✓\s*(\d{4}-\d{2}-\d{2})?\s*·?\s*/
const lines = (c: string) => c.split(/\n+/).map(t => t.trim()).filter(Boolean)
const openNotes = (c: string) => lines(c).filter(t => !DONE.test(t))
const doneNotes = (c: string) => lines(c).filter(t => DONE.test(t)).map(t => ({ raw: t, when: (t.match(DONE)?.[1]) ?? "", text: t.replace(DONE, "") }))
const fmtIso = (d: string) => { const [, m, dd] = d.split("-"); return `${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][Number(m) - 1]} ${Number(dd)}` }
type Room = { page: NotionPage; id: string; title: string; short: string; floor: string; beds: number; blocked: boolean; comment: string; residentIds: string[]; usualIds: string[] }
type Occ = { pid: string | null; name: string; a: number; d: number; pre: boolean; fixed: boolean; roomId: string; usual?: boolean; personId?: string }
type Bed = { key: string; room: Room; idx: number; label: string; occ: Occ[] }

const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const WK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const floorName = (f: string) => f === "8½" ? "8½" : f === "01" ? "1st" : f === "02" ? "2nd" : f === "03" ? "3rd" : Number.isNaN(Number(f)) ? f : `${Number(f)}th`
const FLOOR_SUB: Record<string, string> = { "07": "Dorm · usually ladies", "06": "Usually gentlemen", "03": "Dorm · usually gentlemen", "08": "Special rooms", "8½": "Usually gentlemen", "02": "Leaders room" }
const shortName = (title: string, floor: string) => title.replace(new RegExp(`^${floor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[\\s-]*`), "").replace(/\(.*?\)/g, "").replace(/Dormitory/i, "Dorm").replace(/only if everything else is full/i, "· overflow").trim() || title
const firstLast = (n: string) => { const w = n.split(/\s+/); return w.length > 1 && w[0].length > 2 ? `${w[0]} ${w[w.length - 1][0]}.` : n }

export function App() {
  const ev = useEventPicker("rooms2.event")
  const event = ev.current
  const start = event?.start ? dayNum(event.start) : dayNum(todayIso())
  const end = event?.end ? dayNum(event.end) : start
  const N = Math.max(0, end - start)

  /* ---------- data ---------- */
  const pq = useMemo(() => event ? participation.createQuery({ filter: { key: "event", relation: { contains: event.page } }, sorts: [{ key: "name", direction: "ascending" }] }) : null, [event?.id])
  const sq = useMemo(() => event ? seats.createQuery({ filter: { key: "event", relation: { contains: event.page } } }) : null, [event?.id])
  const rq = useMemo(() => rooms.createQuery({ sorts: [{ key: "title", direction: "ascending" }] }), [])
  const aq = useMemo(() => areas.createQuery({}), [])
  /* only people who live in a room or have a fixed room: their names show on the beds */
  /* Notion's board queries accept one filter or an "and" list, never "or": one query per condition, merged below. */
  const yq1 = useMemo(() => peopleDs.createQuery({ filter: { key: "permRoom", relation: { isNotEmpty: true } } }), [])
  const yq2 = useMemo(() => peopleDs.createQuery({ filter: { key: "fixedRoom", relation: { isNotEmpty: true } } }), [])
  const hq = useMemo(() => participation.createQuery({ filter: { key: "room", relation: { isNotEmpty: true } }, sorts: [{ key: "arrival", direction: "descending" }] }), [])
  const psnap = useQuerySubscription(pq ?? rq, { limit: 999 })
  const ssnap = useQuerySubscription(sq ?? rq, { limit: 999 })
  const rsnap = useQuerySubscription(rq, { limit: 999 })
  const asnap = useQuerySubscription(aq, { limit: 200 })
  const hsnap = useQuerySubscription(hq, { limit: 999 })
  const ysnap1 = useQuerySubscription(yq1, { limit: 999 })
  const ysnap2 = useQuerySubscription(yq2, { limit: 999 })
  const yItems = useMemo(() => { const seen = new Set<string>(); return [...ysnap1.items, ...ysnap2.items].filter(({ page }) => { const id = pageId(page); if (seen.has(id)) return false; seen.add(id); return true }) }, [ysnap1.items, ysnap2.items])
  /* People (contacts): names for residents who did not sign up, and Staff / Local tags */
  const who = useMemo(() => new Map(yItems.map(({ page, data }) => [pageId(page), { name: text(data.getPropertyByKey("title")), tags: multi(data.getPropertyByKey("tags")) }])), [yItems])

  const all: Person[] = useMemo(() => !pq ? [] : psnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    const aIso = date(g("arrival")), dIso = date(g("departure")), type = sel(g("regType"))
    const a = aIso ? dayNum(aIso) - start : 0
    let d = dIso ? dayNum(dIso) - start : N + 1
    if (d <= a) d = a + 1
    return {
      page, id: pageId(page), name: text(g("name")) || "(no name)", status: sel(g("status")) || "Pending", type,
      t: /service|staff|server/i.test(type) ? "S" : "G", aIso, dIso, a, d, datesKnown: !!(aIso && dIso),
      at: aIso && aIso.length > 10 ? new Date(aIso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" }).replace(":00", "").replace(" ", "").toLowerCase() : "",
      lodging: sel(g("lodging")), classWait: chk(g("waitlist")) || sel(g("status")) === "Waitlist", bedWait: chk(g("bedWait")),
      roomIds: relIds(g("room")), personIds: relIds(g("person")), note: (text(g("comments")) || text(g("notes"))).trim(), music: sel(g("music")),
    }
  }), [psnap.items, pq, start, N])
  const people = all.filter(p => !gone(p.status))
  const P = useMemo(() => new Map(all.map(p => [p.id, p])), [all])

  const roomList: Room[] = useMemo(() => rsnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    const title = text(g("title")), floor = sel(g("floor"))
    return { page, id: pageId(page), title, short: shortName(title, floor), floor, beds: Math.max(1, num(g("beds")) ?? 1), blocked: chk(g("notAvailable")), comment: text(g("comment")), residentIds: relIds(g("residents")), usualIds: relIds(g("usual")), _type: sel(g("roomType")) }
  }).filter(r => r.title && r.floor && !/general/i.test(r.title) && (r as Room & { _type: string })._type !== "Bed" && (r as Room & { _type: string })._type !== "Storage")
    .sort((x, y) => natural(x.title, y.title)), [rsnap.items])
  const R = useMemo(() => new Map(roomList.map(r => [r.id, r])), [roomList])

  /* jobs (for the job filter and the cards) */
  const areaName = useMemo(() => new Map(asnap.items.map(({ page, data }) => [pageId(page), text(data.getPropertyByKey("name"))])), [asnap.items])
  const jobOf = useMemo(() => {
    const m = new Map<string, string[]>()
    for (const { data } of (sq ? ssnap.items : [])) {
      const stt = sel(data.getPropertyByKey("state")); if (stt === "Declined" || stt === "Swapped") continue
      const pid = relIds(data.getPropertyByKey("person"))[0], an = areaName.get(relIds(data.getPropertyByKey("area"))[0] ?? "")
      if (pid && an && !(m.get(pid) ?? []).includes(an)) m.set(pid, [...(m.get(pid) ?? []), an])
    }
    return m
  }, [ssnap.items, sq, areaName])
  const jobsOf = (p: Person) => jobOf.get(p.id) ?? []

  /* last room each person had in an earlier class */
  const lastRoom = useMemo(() => {
    const startOf = new Map(ev.list.map(e => [e.id, e.start ?? ""])), nameOf = new Map(ev.list.map(e => [e.id, e.name]))
    const best = new Map<string, { room: string; event: string; start: string }>()
    for (const { data } of hsnap.items) {
      const evId = relIds(data.getPropertyByKey("event"))[0] ?? ""
      if (!evId || evId === event?.id || gone(sel(data.getPropertyByKey("status")))) continue
      const s = startOf.get(evId) ?? "", room = relIds(data.getPropertyByKey("room"))[0]
      for (const pid of relIds(data.getPropertyByKey("person"))) { const cur = best.get(pid); if (room && (!cur || s > cur.start)) best.set(pid, { room, event: nameOf.get(evId) ?? "", start: s }) }
    }
    return best
  }, [hsnap.items, ev.list, event?.id])
  const lastOf = (p: Person) => p.personIds.map(id => lastRoom.get(id)).find(Boolean)
  const usualOf = (p: Person) => roomList.find(r => r.usualIds.some(id => p.personIds.includes(id)))
  /* "Keep this room for next time": usual = their room whenever they come (room free otherwise); lives = permanent resident (bed always taken) */
  const keepOf = (personId: string, room: Room) => room.residentIds.includes(personId) ? "lives" : room.usualIds.includes(personId) ? "usual" : ""

  /* window of nights */
  const winFrom = Math.max(-10, Math.min(-1, ...people.map(p => p.a)))
  const winTo = Math.min(N + 8, Math.max(N + 1, ...people.map(p => p.d)))

  /* ---------- view state ---------- */
  const [mode, setMode] = useState<"event" | "day">("event")
  const [day, setDay] = useState(0)
  const [q, setQ] = useState("")
  const [lens, setLens] = useState("all")
  const [job, setJob] = useState("")
  const [dense, setDense] = useState(() => store.get("rooms2.dense") !== "0")
  const [panel, setPanel] = useState(true)
  const [list, setList] = useState<"place" | "wait">("place")
  const [filter, setFilter] = useState("all")
  const [selP, setSelP] = useState<string | null>(null)
  const [bedSel, setBedSel] = useState<string | null>(null)
  const [noteDraft, setNoteDraft] = useState("")
  const [showDone, setShowDone] = useState(false)
  const [floorZ, setFloorZ] = useState<string | null>(null)
  const [zo, setZo] = useState<[number, number] | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [dragging, setDragging] = useState<string | null>(null)
  const [landed, setLanded] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ tone: string; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [undo, setUndo] = useState<{ label: string; run: () => Promise<unknown> }[]>([])
  const ghost = useRef<HTMLDivElement | null>(null)
  const lock = useRef(false)
  const dragRef = useRef<{ pid: string; fromRoom: string | null } | null>(null)
  const dayMode = mode === "day"
  /* another class: nothing from the previous one may be undone or stay selected */
  useEffect(() => { setUndo([]); setSelP(null); setBedSel(null); setFloorZ(null); setDay(0); setMode("event"); setMsg(null) }, [event?.id])
  const dt = (d: number) => new Date((start + d) * 86400000)
  const fmt = (d: number) => `${MON[dt(d).getUTCMonth()]} ${dt(d).getUTCDate()}`
  const fmtW = (d: number) => `${WK[dt(d).getUTCDay()]}, ${fmt(d)}`
  const inNight = (o: { a: number; d: number }, n: number) => o.a <= n && n < o.d
  const lensDay = dayMode ? day : Math.max(winFrom, Math.min(winTo - 1, dayNum(todayIso()) - start))

  /* ---------- who needs a bed, presets ---------- */
  const residentOf = useMemo(() => { const m = new Map<string, Room>(); for (const r of roomList) for (const pid of r.residentIds) m.set(pid, r); return m }, [roomList])
  const homeRoom = (p: Person) => p.personIds.map(id => residentOf.get(id)).find(Boolean)
  const needsTemple = (p: Person) => (p.lodging === "Temple" || p.lodging === "") && !p.classWait && !homeRoom(p)
  const realOcc = useMemo(() => {
    const m = new Map<string, Occ[]>()
    const add = (rid: string, o: Occ) => m.set(rid, [...(m.get(rid) ?? []), o])
    for (const p of people) for (const rid of p.roomIds) add(rid, { pid: p.id, name: p.name, a: p.a, d: p.d, pre: false, fixed: false, roomId: rid })
    for (const r of roomList) for (const pid of r.residentIds) {
      const p = people.find(x => x.personIds.includes(pid))
      if (p && p.roomIds.includes(r.id)) { const l = m.get(r.id)!; l.forEach(o => { if (o.pid === p.id) o.fixed = true }); continue }
      add(r.id, { pid: p?.id ?? null, name: p?.name ?? who.get(pid)?.name ?? "Resident", a: winFrom - 400, d: winTo + 400, pre: false, fixed: true, roomId: r.id, personId: pid })
    }
    return m
  }, [people, roomList, winFrom, winTo, who])
  const load = (rid: string, a: number, b: number, extra: Occ[] = []) => {
    const l = [...(realOcc.get(rid) ?? []), ...extra]; let mx = 0
    for (let n = a; n < b; n++) mx = Math.max(mx, l.filter(o => inNight(o, n)).length)
    return mx
  }
  const fits = (r: Room, p: Person, extra: Occ[] = []) => !r.blocked && !p.roomIds.includes(r.id) && load(r.id, p.a, p.d, [...extra, { pid: p.id, name: p.name, a: p.a, d: p.d, pre: false, fixed: false, roomId: r.id }]) <= r.beds
  const unplacedAll = useMemo(() => people.filter(p => needsTemple(p) && !p.roomIds.length), [people, residentOf])
  const presets = useMemo(() => {
    const m = new Map<string, Occ[]>(); const byP = new Map<string, string>()
    for (const p of unplacedAll) {
      if (p.bedWait) continue
      /* their usual room comes first, then the room they had last time */
      const u = usualOf(p)
      const l = lastOf(p); const r = u && fits(u, p, m.get(u.id) ?? []) ? u : l ? R.get(l.room) : undefined
      if (!r || !fits(r, p, m.get(r.id) ?? [])) continue
      m.set(r.id, [...(m.get(r.id) ?? []), { pid: p.id, name: p.name, a: p.a, d: p.d, pre: true, fixed: false, roomId: r.id, usual: r === u }]); byP.set(p.id, r.id)
    }
    return { m, byP }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unplacedAll, realOcc, lastRoom, R, roomList])

  /* ---------- lay each room out as beds (people placed night by night) ---------- */
  const bedsOf = useMemo(() => {
    const m = new Map<string, Bed[]>()
    for (const r of roomList) {
      const num = /^\d{3,4}$/.test(r.title) ? String(Number(r.title)) : null
      const ini = r.short.split(/[\s-]+/).filter(w => /^[A-Za-z0-9]/.test(w) && !/^(room|by|the|and|only|if|dorm)$/i.test(w)).map(w => w[0].toUpperCase()).join("").slice(0, 3) || r.short.slice(0, 2)
      const beds: Bed[] = Array.from({ length: r.beds }, (_, i) => ({ key: `${r.id}#${i}`, room: r, idx: i,
        label: num ? (r.beds === 1 ? num : num + "abcdefgh"[i]) : r.beds === 1 ? ini : `${ini.slice(0, 1)}${i + 1}`, occ: [] }))
      const occ = [...(realOcc.get(r.id) ?? []), ...(presets.m.get(r.id) ?? [])].sort((x, y) => (y.fixed ? 1 : 0) - (x.fixed ? 1 : 0) || x.a - y.a || x.d - y.d)
      for (const o of occ) {
        const freeBed = beds.find(b => b.occ.every(x => x.d <= o.a || o.d <= x.a))
        /* really overbooked: put the extra stay on the bed it overlaps least, never on a resident's bed if avoidable */
        const nightsWith = (b: Bed) => b.occ.reduce((n, x) => n + Math.max(0, Math.min(x.d, o.d) - Math.max(x.a, o.a)), 0)
        const pool = beds.filter(b => !b.occ.some(x => x.fixed)).length ? beds.filter(b => !b.occ.some(x => x.fixed)) : beds
        ;(freeBed ?? pool.reduce((m2, b) => (nightsWith(b) < nightsWith(m2) ? b : m2), pool[0])).occ.push(o)
      }
      m.set(r.id, beds)
    }
    return m
  }, [roomList, realOcc, presets])

  /* ---------- writing (undo for every change) ---------- */
  const push = (label: string, run: () => Promise<unknown>) => setUndo(u => [...u.slice(-29), { label, run }])
  async function run(fn: () => Promise<void>) {
    if (lock.current) { setMsg({ tone: "wait", text: "Still saving the last change… try again in a moment." }); return }
    lock.current = true; setBusy(true); setMsg(null)
    try { await fn() } finally { lock.current = false; setBusy(false) }
  }
  /* undo steps throw on failure, so a failed undo stays on the stack */
  const W = async (page: NotionPage, props: unknown) => { const r = await page.updateByKey({ properties: props as never }); if (r.status === "error") throw new Error(r.error.message) }
  const relTo = (ids: string[]) => ({ type: "relation", relation: ids.map(id => ({ id: dash(id) })) })
  async function setP(p: Person, props: Record<string, unknown>, what: string, undoProps?: Record<string, unknown>) {
    const r = await p.page.updateByKey({ properties: props as never })
    if (r.status === "error") { setMsg({ tone: "attn", text: `Could not ${what}: ${r.error.message}` }); return false }
    if (undoProps) push(`${what} · ${p.name.split(" ")[0]}`, () => W(p.page, undoProps))
    return true
  }
  const land = (k: string) => { setLanded(k); window.setTimeout(() => setLanded(null), 650) }
  const assign = (pid: string, rid: string, fromRoom: string | null, key?: string) => run(async () => {
    const p = P.get(pid), r = R.get(rid); if (!p || !r) return
    setSelP(null); setDragging(null); setOver(null)
    if (fromRoom === rid) return
    const next = [...p.roomIds.filter(id => id !== fromRoom && id !== rid), rid]
    const props: Record<string, unknown> = { room: relTo(next), bedWait: { type: "checkbox", checkbox: false } }
    if (!p.lodging) props.lodging = { type: "select", select: { name: "Temple" } }
    if (await setP(p, props, `${fromRoom ? "move" : "place"} ${p.name}`, { room: relTo(p.roomIds), bedWait: { type: "checkbox", checkbox: p.bedWait }, ...(p.lodging ? {} : { lodging: { type: "select", select: null } }) })) {
      const over2 = load(rid, p.a, p.d, [{ pid, name: p.name, a: p.a, d: p.d, pre: false, fixed: false, roomId: rid }]) > r.beds
      setMsg({ tone: over2 ? "wait" : "done", text: `${p.name} → ${r.title}${over2 ? " · check: more people than beds on some nights" : ""}` })
      if (key) land(key)
    }
  })
  const takeOut = (pid: string, rid: string, park: boolean) => run(async () => {
    const p = P.get(pid); if (!p) return
    setDragging(null); setOver(null)
    if (await setP(p, { room: relTo(p.roomIds.filter(id => id !== rid)), bedWait: { type: "checkbox", checkbox: park } }, park ? `move ${p.name} to waiting` : `take ${p.name} off the bed`, { room: relTo(p.roomIds), bedWait: { type: "checkbox", checkbox: p.bedWait } }))
      setMsg({ tone: "wait", text: park ? `${p.name} is waiting for a bed.` : `${p.name} is back in the To place list.` })
  })
  const park = (pid: string, v: boolean) => run(async () => { const p = P.get(pid); if (p) await setP(p, { bedWait: { type: "checkbox", checkbox: v } }, v ? "move to waiting" : "move to To place", { bedWait: { type: "checkbox", checkbox: p.bedWait } }) })
  const confirmAll = () => run(async () => {
    let ok = 0; const done: Person[] = []; const extra: Occ[] = []
    for (const [pid, rid] of presets.byP) { const p = P.get(pid), rm = R.get(rid); if (!p || !rm) continue
      /* check again just before writing: still unplaced, not waiting, and still fits with the ones placed in this run */
      if (p.bedWait || p.roomIds.length || gone(p.status) || !fits(rm, p, extra.filter(o => o.roomId === rid))) continue
      const r = await p.page.updateByKey({ properties: { room: relTo([...p.roomIds, rid]), ...(p.lodging ? {} : { lodging: { type: "select", select: { name: "Temple" } } }) } as never })
      if (r.status === "success") { ok++; done.push(p); extra.push({ pid: p.id, name: p.name, a: p.a, d: p.d, pre: false, fixed: false, roomId: rid }) } }
    if (ok) push(`confirm ${ok} presets`, async () => { for (const p of done) await W(p.page, { room: relTo(p.roomIds), ...(p.lodging ? {} : { lodging: { type: "select", select: null } }) }) })
    setMsg({ tone: "done", text: ok ? `${ok} people placed in their room from last time.` : "No presets to confirm." })
  })
  const toggleBlock = (r: Room) => run(async () => {
    const res = await r.page.updateByKey({ properties: { notAvailable: { type: "checkbox", checkbox: !r.blocked } } as never })
    if (res.status === "error") setMsg({ tone: "attn", text: `Could not change ${r.title}: ${res.error.message}` })
    else push(`${r.blocked ? "open" : "block"} ${r.title}`, () => W(r.page, { notAvailable: { type: "checkbox", checkbox: r.blocked } }))
  })
  const addNote = (r: Room) => run(async () => {
    const t = noteDraft.trim(); if (!t) return
    const next = (r.comment ? r.comment.trim() + "\n" : "") + t
    const res = await r.page.updateByKey({ properties: { comment: { type: "rich_text", richText: rt(next) } } as never })
    if (res.status === "error") setMsg({ tone: "attn", text: `Could not save the note: ${res.error.message}` })
    else { setNoteDraft(""); push(`note on ${r.title}`, () => W(r.page, { comment: { type: "rich_text", richText: rt(r.comment) } })) }
  })
  const setNoteLine = (r: Room, from: string, to: string, label: string) => run(async () => {
    const ls = lines(r.comment); const i = ls.indexOf(from); if (i < 0) return
    ls[i] = to
    const res = await r.page.updateByKey({ properties: { comment: { type: "rich_text", richText: rt(ls.join("\n")) } } as never })
    if (res.status === "error") setMsg({ tone: "attn", text: `Could not change the note: ${res.error.message}` })
    else push(`${label} on ${r.title}`, () => W(r.page, { comment: { type: "rich_text", richText: rt(r.comment) } }))
  })
  const setKeep = (personId: string, name: string, room: Room, mode: "" | "usual" | "lives") => run(async () => {
    const changes: { r: Room; props: Record<string, unknown>; back: Record<string, unknown> }[] = []
    for (const r of roomList) {
      const u = r.usualIds.filter(id => id !== personId), res = r.residentIds.filter(id => id !== personId)
      if (r.id === room.id && mode === "usual") u.push(personId)
      if (r.id === room.id && mode === "lives") res.push(personId)
      const props: Record<string, unknown> = {}, back: Record<string, unknown> = {}
      if (u.length !== r.usualIds.length || u.some((id, i) => id !== r.usualIds[i])) { props.usual = relTo(u); back.usual = relTo(r.usualIds) }
      if (res.length !== r.residentIds.length || res.some((id, i) => id !== r.residentIds[i])) { props.residents = relTo(res); back.residents = relTo(r.residentIds) }
      if (Object.keys(props).length) changes.push({ r, props, back })
    }
    for (const c of changes) {
      const res = await c.r.page.updateByKey({ properties: c.props as never })
      if (res.status === "error") { setMsg({ tone: "attn", text: `Could not change ${c.r.title}: ${res.error.message}` }); return }
    }
    const first = name.split(" ")[0]
    push(mode ? `keep ${room.title} for ${first}` : `stop keeping ${room.title} for ${first}`, async () => { for (const c of changes) await W(c.r.page, c.back) })
    setMsg({ tone: "done", text: mode === "usual" ? `${room.title} is now ${first}'s fixed room whenever ${first} comes. It stays free when ${first} is not signed up.`
      : mode === "lives" ? `${first} now lives in ${room.title}: that bed is always taken.` : `${room.title} is no longer kept for ${first}.` })
  })
  const doneNote = (r: Room, t: string) => setNoteLine(r, t, `✓ ${todayIso()} · ${t}`, "note marked done")
  const restoreNote = (r: Room, raw: string) => setNoteLine(r, raw, raw.replace(DONE, ""), "note restored")
  const doUndo = () => run(async () => { const l = undo[undo.length - 1]; if (!l) return
    try { await l.run() } catch (e) { setMsg({ tone: "attn", text: `Could not undo ${l.label}: ${(e as Error).message}. Try Undo again.` }); return }
    setUndo(u => u.filter(x => x !== l)); setMsg({ tone: "info", text: `Undone: ${l.label}.` }) })

  /* ---------- drag & drop ---------- */
  const dragStart = (pid: string, fromRoom: string | null) => (e: RDragEvent) => {
    dragRef.current = { pid, fromRoom }
    try { e.dataTransfer.setData("text/plain", pid); e.dataTransfer.effectAllowed = "move"; if (ghost.current) { ghost.current.textContent = P.get(pid)?.name ?? ""; e.dataTransfer.setDragImage(ghost.current, 14, 14) } } catch { /* ignore */ }
    window.setTimeout(() => setDragging(pid), 0)
  }
  const dragEnd = () => { setDragging(null); setOver(null); dragRef.current = null }

  /* ---------- bed views and counts ---------- */
  const ql = q.trim().toLowerCase()
  const jobOk = (pid: string | null) => { if (!job) return true; const p = pid ? P.get(pid) : null; if (!p) return false; return job === "none" ? p.t === "S" && !jobsOf(p).length : jobsOf(p).includes(job) }
  const counted = new Set<string>()
  let avail = 0, taken = 0, nPre = 0, conflicts = 0, inHouse = 0, arriving = 0, arrAll = 0, nFix = 0, nG = 0, nS = 0, nMus = 0
  type BedView = { b: Bed; cls: string; st: string; free: number; name: string; extra: string; pop: [string, string][]; title: string; canDrop: boolean; first: Occ | null }
  const bedView = (b: Bed): BedView => {
    const r = b.room, isOff = r.blocked, fixed = b.occ.length > 0 && b.occ.every(o => o.fixed)
    let maxN = 0; for (let n = winFrom; n < winTo; n++) maxN = Math.max(maxN, b.occ.filter(o => inNight(o, n)).length)
    const shown = dayMode ? b.occ.filter(o => inNight(o, day)) : b.occ
    const cnt = dayMode ? shown.length : maxN
    if (!isOff) { avail++; taken += Math.min(cnt, 1) }
    nPre += b.occ.filter(o => o.pre).length
    const arr = shown.filter(o => o.a === day && !o.fixed)
    arrAll += b.occ.filter(o => o.a === lensDay && !o.fixed).length
    const lv = dayMode ? b.occ.filter(o => o.d === day && !o.fixed) : []
    if (dayMode) { inHouse += shown.length; arriving += arr.length }
    if (fixed && !isOff) nFix++
    shown.forEach(o => { const p = o.pid ? P.get(o.pid) : null; if (!p || o.fixed || o.pre || counted.has(p.id)) return; counted.add(p.id); if (p.t === "G") nG++; else nS++; if (p.music) nMus++ })
    const st = isOff ? "off" : fixed ? "fix" : !shown.length ? "free" : cnt > 1 ? "cf" : shown.every(o => o.pre) ? "pre" : "asg"
    if (st === "cf") conflicts++
    const hitQ = !!ql && shown.some(o => o.name.toLowerCase().includes(ql))
    const pOf = (o: Occ) => (o.pid ? P.get(o.pid) : undefined)
    const lensOk = lens === "all" || (lens === "free" ? st === "free" : lens === "pre" ? shown.some(o => o.pre) : lens === "cf" ? st === "cf" : lens === "arr" ? b.occ.some(o => o.a === lensDay && !o.fixed) : lens === "fix" ? st === "fix"
      : lens === "G" || lens === "S" ? shown.some(o => pOf(o)?.t === lens && !o.fixed) : lens === "mus" ? shown.some(o => !!pOf(o)?.music) : true)
    const jobMatch = !job || shown.some(o => jobOk(o.pid))
    const canDrop = !isOff && !fixed
    let cls = "b " + st + (dense ? "" : " c")
    if (ql) cls += hitQ ? " hit" : " dim"; else if (!lensOk || !jobMatch) cls += " dim"
    if (dayMode && arr.length && !isOff) cls += " hot"
    if (dayMode && lv.length && !arr.length) cls += " lv"
    if ((selP || dragging) && canDrop && st === "free" && over !== b.key) cls += " tgt"
    const dp = dragging ? P.get(dragging) : null
    const clash = !!dp && canDrop && !dp.roomIds.includes(r.id) && !fits(r, dp)
    if (over === b.key) cls += canDrop && !clash ? " over" : " no"
    if (landed === b.key) cls += " landed"
    if (bedSel === r.id) cls += " sel"
    const first = shown[0] ?? null
    const word = ({ off: "blocked", fix: "fixed", free: dayMode && b.occ.length ? "empty" : "free", cf: "double-booked", pre: "preset", asg: "assigned" } as Record<string, string>)[st]
    const name = first ? (dense ? firstLast(first.name) : first.name) : st === "off" ? "blocked" : st === "free" ? word : ""
    const notes = openNotes(r.comment)
    const pop: [string, string][] = [["ph", `${b.label} · ${r.short !== b.label ? r.short + " · " : ""}${word}`]]
    if (shown.length) shown.forEach(o => { const p = pOf(o); pop.push(["pn", o.name + (o.pre ? (o.usual ? " (fixed room)" : " (preset)") : "") + (p && p.status !== "Confirmed" ? " · " + p.status : "")]); if (p) { pop.push(["pm", `${p.t === "G" ? "Guest" : "Service"} · ${fmt(p.a)} – ${fmt(p.d)}`]); if (dayMode && p.a === day && !o.fixed) pop.push(["pa", `Arrives today${p.at ? " " + p.at : ""}`]); const j = [...jobsOf(p), p.music ? `Music · ${p.music}` : ""].filter(Boolean); if (j.length) pop.push(["pm", j.join(" · ")]) } else pop.push(["pm", "Lives here"]) })
    else pop.push(["pm", isOff ? "Blocked · click the dot to open" : "Drag someone here"])
    notes.forEach(n => pop.push(["pm", "Note: " + n]))
    return { b, cls, st, free: canDrop ? 1 - Math.min(cnt, 1) : 0, name, first,
      extra: dayMode && arr.length ? (P.get(arr[0].pid ?? "")?.at || "arr.") : shown.length > 1 ? `+${shown.length - 1}` : notes.length ? "note" : "",
      pop, title: `${b.label} · ${shown.map(o => o.name).join(" + ") || word}`, canDrop }
  }

  /* floors: numbered guest floors in a row, dorm floors below */
  const floors = [...new Set(roomList.map(r => r.floor))]
  const fnum = (f: string) => (f === "8½" ? 8.5 : Number(f))
  const guestFloors = floors.filter(f => { const rs = roomList.filter(r => r.floor === f); return rs.filter(r => /^\d{3,4}$/.test(r.title)).length >= rs.length * 0.7 }).sort((a, b) => fnum(b) - fnum(a))
  const dormByBeds = floors.filter(f => !guestFloors.includes(f)).sort((a, b) => roomList.filter(r => r.floor === b).reduce((s, r) => s + r.beds, 0) - roomList.filter(r => r.floor === a).reduce((s, r) => s + r.beds, 0))
  const dormFloors = [dormByBeds[0], ...dormByBeds.slice(1).sort((a, b) => fnum(b) - fnum(a))].filter(Boolean)
  const floorView = (f: string) => {
    const rs = roomList.filter(r => r.floor === f).sort((x, y) => (y.beds > 1 ? 1 : 0) - (x.beds > 1 ? 1 : 0) || natural(x.title, y.title))
    const groups = rs.map(r => ({ r, beds: (bedsOf.get(r.id) ?? []).map(bedView) }))
    const bv = groups.flatMap(g => g.beds)
    const total = bv.filter(b => b.st !== "off").length, free = bv.reduce((n, b) => n + b.free, 0)
    return { f, name: floorName(f), sub: guestFloors.includes(f) ? "Guest rooms" : FLOOR_SUB[f] ?? "", groups, bv, free, pct: total ? Math.round(100 * (total - free) / total) : 0 }
  }
  const gViews = guestFloors.map(floorView)
  const dViews = dormFloors.map(floorView)
  const [wide, ...smalls] = dViews
  const half = Math.ceil(smalls.length / 2)
  const smallCols = [smalls.slice(0, half), smalls.slice(half)]

  /* lists */
  const unplaced = unplacedAll.filter(p => !p.bedWait)
  const parked = unplacedAll.filter(p => p.bedWait)
  const match = (p: Person) => (filter === "all" || p.t === filter) && (!ql || p.name.toLowerCase().includes(ql)) && jobOk(p.id)
  const cards = (list === "wait" ? parked : unplaced).filter(match)
  const gonePeople = all.filter(p => gone(p.status) && (p.roomIds.length || needsTemple(p)))
  const signed = people.filter(p => needsTemple(p) || p.roomIds.length)
  const placedN = signed.filter(p => p.roomIds.length).length
  const progPct = signed.length ? Math.round(100 * placedN / signed.length) : 0

  /* spark: people with a bed, night by night */
  const spark = useMemo(() => {
    const out: { d: number; c: number; h: number }[] = [], cs: number[] = []
    for (let d = winFrom; d < winTo; d++) cs.push(people.filter(p => p.roomIds.length && p.a <= d && d < p.d).length)
    const mx = Math.max(1, ...cs); cs.forEach((c, i) => out.push({ d: winFrom + i, c, h: Math.max(8, Math.round(100 * c / mx)) }))
    return out
  }, [people, winFrom, winTo])

  const lensDefs: [string, number | string, string, boolean][] = [
    ["all", dayMode ? inHouse : people.filter(p => p.roomIds.length).length, dayMode ? " all tonight" : " all in beds", false], ["free", avail - taken, dayMode ? " free this night" : " free", false],
    ["pre", nPre, " presets", nPre > 0], ["fix", nFix, " fixed", false], ["cf", conflicts, " double-booked", conflicts > 0], ["arr", arrAll, ` arriving ${fmt(lensDay)}`, false],
    ["G", nG, " guests", false], ["S", nS, " service", false], ["mus", nMus, " musicians", false],
  ]
  const jobOptions = [...new Set([...jobOf.values()].flat())].sort()

  /* inspector (a room) */
  const room = bedSel ? R.get(bedSel) ?? null : null
  const roomOcc = room ? [...(realOcc.get(room.id) ?? []), ...(presets.m.get(room.id) ?? [])] : []
  const roomBeds = room ? (bedsOf.get(room.id) ?? []).map(bedView) : []
  const roomStatus = !room ? "" : room.blocked ? "Blocked for this class" : roomBeds.some(b => b.st === "cf") ? "Double-booked · dates overlap" : roomBeds.every(b => b.st === "fix") ? "Lives here · bed always taken" : roomBeds.every(b => b.st === "free") ? "Free" : roomBeds.some(b => b.st === "free") ? `${roomBeds.filter(b => b.st === "free").length} of ${room.beds} beds free` : roomBeds.every(b => b.st === "pre") ? (roomBeds.some(b => b.b.occ.some(o => o.usual)) ? "Their fixed room · not confirmed" : "Preset from last time · not confirmed") : "Full"

  const loading = !event || psnap.status === "loading" || rsnap.status === "loading"
  const errors = [psnap, rsnap, ssnap, asnap, hsnap, ysnap1, ysnap2].filter(s => s.status === "error").map(s => (s as { error: { message: string } }).error.message)
  const doPdf = () => { void openPage(NotionPage.fromKey("printouts"), { mode: "center_peek" }).then(r => { if (r.status === "error") setMsg({ tone: "wait", text: `Could not open the printable lists: ${r.error.message}` }) }) }

  /* ---------- one bed ---------- */
  const BedEl = (v: BedView) => {
    const r = v.b.room
    return (
      <div key={v.b.key} className={v.cls}
        onDragOver={e => { if (v.canDrop) e.preventDefault() }}
        onDragEnter={() => over !== v.b.key && setOver(v.b.key)}
        onDragLeave={e => { if ((e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) return; if (over === v.b.key) setOver(null) }}
        onDrop={e => { e.preventDefault(); const d = dragRef.current; if (d && v.canDrop) void assign(d.pid, r.id, d.fromRoom, v.b.key); dragEnd() }}
        draggable={!!v.first?.pid && !v.first.fixed && !v.first.pre} onDragStart={v.first?.pid ? dragStart(v.first.pid, r.id) : undefined} onDragEnd={dragEnd}>
        <button className="bh" onClick={() => { if (selP) { if (v.canDrop) void assign(selP, r.id, null, v.b.key) } else { setBedSel(r.id); setNoteDraft("") } }} aria-label={`${v.b.label}, ${v.first?.name ?? v.st}${selP ? `. Place ${P.get(selP)?.name} here` : ". Show details"}`} title={v.title}>
          <span className="tl">{v.b.label}</span><span className="nm">{v.name}</span><span className="x">{v.extra}</span>
        </button>
        {v.st !== "fix" && <button className="dot" onClick={() => void toggleBlock(r)} aria-label={`${r.blocked ? "Open" : "Block"} room ${r.title}`} title={`${r.blocked ? "Open" : "Block"} room ${r.title}`}><i /></button>}
        <div className="pop" aria-hidden="true">{v.pop.map((l, i) => <div key={i} className={l[0]}>{l[1]}</div>)}</div>
      </div>
    )
  }
  const FloorHead = (f: ReturnType<typeof floorView>, inline: boolean) => (<>
    <button className="fh fbtn" onClick={e => { setFloorZ(f.f); setZo([e.clientX, e.clientY]) }} title={`Open the ${f.name} floor: night-by-night beds, arrivals, notes`} aria-label={`Open ${f.name} floor details`}><b>{f.name}</b>{inline && <span className="fs">{f.sub}</span>}<span className={f.free ? "ff" : "full"}>{f.free ? `${f.free} free` : "Full"}</span><span className="zoomi" aria-hidden="true">⤢</span></button>
    {!inline && <div className="fs" style={{ marginTop: -4 }}>{f.sub}</div>}
    <div className="bar"><i style={{ width: `${f.pct}%` }} /></div>
  </>)

  return (
    <div className={`board rb2 ${dragging ? "drag" : ""}`}>
      <div className="ghost" ref={ghost} aria-hidden="true">Name</div>
      <header style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 16px", borderBottom: "1px solid #e1e7f5" }}>
        <h1 style={{ margin: 0, fontSize: 18, fontWeight: 700, padding: "6px 0" }}>Room assignment board</h1>
        <div style={{ flex: "1 1 200px" }} />
        <div role="group" aria-label="Density" style={{ display: "flex", border: "1px solid #c5cfe6", borderRadius: 8, overflow: "hidden" }}>
          <button className={"seg" + (dense ? " on" : "")} onClick={() => { setDense(true); store.set("rooms2.dense", "1") }}>Compact</button>
          <button className={"seg" + (dense ? "" : " on")} onClick={() => { setDense(false); store.set("rooms2.dense", "0") }}>Comfortable</button>
        </div>
        <button className="btn g" onClick={() => setPanel(!panel)}>{panel ? "Hide lists" : `Lists (${unplaced.length})`}</button>
        {ev.select}
        <button className="btn" onClick={doPdf} title="Opens the printable room list in Notion: ••• → Print, or Export → PDF">🖨 Print / PDF</button>
        <FeedbackButton board="Room board" eventName={event?.name} className="btn g" />
      </header>
      <div className="po print-only">{event?.name} · room list · {dayMode ? fmtW(day) : "whole class"}</div>
      {errors.map((e, i) => <div key={i} className="msg attn" role="alert">Could not load: {e}</div>)}
      {msg && <div className={`msg ${msg.tone}`} role="status">{msg.text}</div>}
      {loading ? <div className="loading">Loading rooms…</div> : <>

      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <div role="group" aria-label="Date view" style={{ display: "flex", border: "1px solid #c5cfe6", borderRadius: 8, overflow: "hidden" }}>
          <button className={"seg" + (dayMode ? "" : " on")} onClick={() => setMode("event")}>Whole event</button>
          <button className={"seg" + (dayMode ? " on" : "")} onClick={() => setMode("day")}>Day by day</button>
        </div>
        <button className="btn g" onClick={() => { setMode("day"); setDay(Math.max(winFrom, Math.min(winTo - 1, dayNum(todayIso()) - start))) }}>Today</button>
        <button className="mini" onClick={() => { setMode("day"); setDay(Math.max(winFrom, day - 1)) }} aria-label="Previous day" style={{ minHeight: 34, minWidth: 34 }}>‹</button>
        <div style={{ flex: "1 1 280px", maxWidth: 460, display: "flex", flexDirection: "column", gap: 1 }}>
          <div className="spark">{spark.map(s => <button key={s.d} className={"sp" + (s.d >= 0 && s.d <= N ? " cls" : "") + (dayMode && s.d === day ? " on" : "")} style={{ height: `${s.h}%` }} onClick={() => { setMode("day"); setDay(s.d) }} aria-label={`${fmtW(s.d)}: ${s.c} in the house`} title={`${fmtW(s.d)}: ${s.c} in the house`} />)}</div>
          <input type="range" min={winFrom} max={winTo - 1} step={1} value={day} onChange={e => { setMode("day"); setDay(Number(e.target.value)) }} aria-label="Pick a day" style={{ width: "100%", margin: 0, height: 14, accentColor: "#1f3266" }} />
        </div>
        <button className="mini" onClick={() => { setMode("day"); setDay(Math.min(winTo - 1, day + 1)) }} aria-label="Next day" style={{ minHeight: 34, minWidth: 34 }}>›</button>
        <div style={{ minWidth: 190, lineHeight: 1.25 }}>
          <div style={{ fontSize: 14, fontWeight: 700 }}>{dayMode ? fmtW(day) : `Whole event · ${fmt(winFrom)} – ${fmt(winTo)}`}</div>
          <div style={{ fontSize: 11, color: "#4a5a85" }}>{dayMode ? `${day < 0 ? "Before class · early helpers" : day > N ? "After class · clean-up" : `Class day ${day + 1} of ${N + 1}`} · ${inHouse} in the house · ${arriving} arriving` : `Class ${fmt(0)} – ${fmt(N)} · bars = people with a bed`}</div>
        </div>
        <div style={{ flex: "1 1 10px" }} />
        <div className="prog" title="People staying at the Temple with a bed, out of everyone who needs one (fixed residents not counted)"><span className="pb"><i style={{ width: `${progPct}%` }} /></span><span className={placedN === signed.length ? "yay" : ""}>{placedN === signed.length ? "Everyone has a bed!" : `${placedN} of ${signed.length} have a bed`}</span></div>
        <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Find a person…" aria-label="Find a person" style={{ font: "inherit", fontSize: 13, padding: "6px 10px", border: "1px solid #c5cfe6", borderRadius: 8, width: 170, minHeight: 34 }} />
        <button className="btn g" onClick={() => void doUndo()} disabled={!undo.length || busy}>Undo{undo.length ? ` (${undo.length})` : ""}</button>
        <button className="btn" onClick={() => void confirmAll()} disabled={busy || !presets.byP.size} title="Place everyone in their room from last time, where it is free">Confirm presets</button>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
        {lensDefs.map(f => <button key={f[0]} className={"lz" + (lens === f[0] ? " on" : f[3] ? " w" : "")} onClick={() => setLens(lens === f[0] ? "all" : f[0])} aria-pressed={lens === f[0]}><b>{f[1]}</b>{f[2]}</button>)}
        <select className={"jsel" + (job ? " on" : "")} value={job} onChange={e => setJob(e.target.value)} aria-label="Filter by service area">
          <option value="">All jobs</option>{jobOptions.map(j => <option key={j} value={j}>{j}</option>)}<option value="none">Service, no job yet</option>
        </select>
      </div>
      {selP && (
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "6px 12px", borderRadius: 8, background: "#2348a8", color: "#fff", fontSize: 13 }}>
          <span>Placing <b>{P.get(selP)?.name}</b> · tap a pulsing green bed</span><div style={{ flex: 1 }} /><button className="mini" onClick={() => setSelP(null)}>Cancel</button>
        </div>
      )}

      <div className="rb2-main" style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
        <div style={{ flex: "1 1 auto", minWidth: 0, display: "flex", flexDirection: "column", gap: 8 }}>
          <div className="gfl" style={{ display: "grid", gridTemplateColumns: `repeat(${Math.min(4, Math.max(1, gViews.length))}, minmax(0, 1fr))`, gap: 8 }}>
            {gViews.map(f => <section key={f.f} className="fl kG">{FloorHead(f, true)}<div className="g2">{f.bv.map(BedEl)}</div></section>)}
          </div>
          {wide && (
            <div className="dfl" style={{ display: "grid", gridTemplateColumns: smalls.length ? "minmax(0, 2.5fr) minmax(0, 0.75fr) minmax(0, 0.75fr)" : "1fr", gap: 8, alignItems: "start" }}>
              <section className="fl kS">{FloorHead(wide, true)}
                <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 8 }}>
                  {wide.groups.filter(g => g.r.beds > 1).map(g => <div key={g.r.id} style={{ display: "flex", flexDirection: "column", gap: 3, minWidth: 0 }}><div className="gt" title={g.r.title}>{g.r.short}</div><div className="g2">{g.beds.map(BedEl)}</div></div>)}
                  {wide.groups.some(g => g.r.beds === 1) && <div style={{ display: "flex", flexDirection: "column", gap: 3, minWidth: 0 }}><div className="gt">Single rooms</div><div className="g2">{wide.groups.filter(g => g.r.beds === 1).flatMap(g => g.beds).map(BedEl)}</div></div>}
                </div>
              </section>
              {smallCols.filter(c => c.length).map((col, i) => (
                <div key={i} style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
                  {col.map(f => <section key={f.f} className="fl kS">{FloorHead(f, false)}<div className="g2">{f.bv.map(BedEl)}</div></section>)}
                </div>
              ))}
            </div>
          )}
          <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", fontSize: 11, color: "#4a5a85" }}>
            <span className="lg"><i className="sw free" />Free</span><span className="lg"><i className="sw asg" />Assigned</span><span className="lg"><i className="sw pre" />Preset · last time (italic)</span>
            <span className="lg"><i className="sw fix" />Fixed</span><span className="lg"><i className="sw off" />Blocked · click a bed’s dot to block or open the room</span><span className="lg"><i className="sw cf" />Double-booked</span>
            <span className="lg"><i className="sw" style={{ border: "2px solid #c026d3" }} />Arriving (day view)</span><span className="lg"><b>+1</b> two stays on one bed</span>
            <span>Hover a bed for full name and dates · click it for details</span>
          </div>
        </div>

        {panel && (
          <aside style={{ flex: "0 0 250px", display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
            {room && (
              <section style={{ border: "2px solid #1f3266", borderRadius: 10, padding: "9px 10px", display: "flex", flexDirection: "column", gap: 6, background: "#fff" }}>
                <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 6 }}>
                  <div><div style={{ fontSize: 11, color: "#4a5a85" }}>{floorName(room.floor)} floor · {room.beds} bed{room.beds > 1 ? "s" : ""}</div><h2 style={{ margin: 0, fontSize: 16 }}>{room.title}</h2></div>
                  <div style={{ display: "flex", gap: 4 }}><button className="mini" onClick={() => void openPage(room.page, { mode: "center_peek" })}>Open</button><button className="mini" onClick={() => setBedSel(null)}>Close</button></div>
                </div>
                <div style={{ fontSize: 12, fontWeight: 600 }}>{roomStatus}</div>
                {roomOcc.map((o, i) => {
                  const p = o.pid ? P.get(o.pid) : null
                  return (
                    <div key={i} style={{ display: "flex", flexDirection: "column", gap: 3, padding: "6px 7px", borderRadius: 7, background: "#f4f7fd" }}>
                      <b style={{ fontSize: 13 }}>{o.name}{o.pre ? (o.usual ? " (fixed room)" : " (preset)") : ""}</b>
                      <div style={{ fontSize: 11, color: "#4a5a85" }}>{o.fixed ? "Lives here" : p ? `${p.t === "G" ? "Guest" : "Service"} · ${fmt(p.a)} – ${fmt(p.d)}${jobsOf(p).length ? " · " + jobsOf(p).join(", ") : ""}${p.music ? " · Music: " + p.music : ""}` : ""}</div>
                      {(() => {
                        const personId = o.personId ?? p?.personIds[0]
                        if (!personId || o.pre && !o.usual) return null
                        const k = keepOf(personId, room)
                        return <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: k ? "#2348a8" : "#4a5a85", fontWeight: k ? 700 : 400 }} title="Keep this room for this person. Fixed room: always their room when they come (free when they are not signed up). Lives here: the bed is always taken, whether they sign up or not.">📌
                          <select value={k} disabled={busy} aria-label={`Keep ${room.title} for ${o.name}`} onChange={e => void setKeep(personId, o.name, room, e.target.value as "" | "usual" | "lives")}
                            style={{ flex: 1, minWidth: 0, width: "100%", maxWidth: "100%", font: "inherit", fontSize: 12, padding: "3px 6px", border: `1px solid ${k ? "#2348a8" : "#c5cfe6"}`, borderRadius: 6, background: k ? "#eaf0ff" : "#fff" }}>
                            <option value="">Not kept</option>
                            <option value="usual">Fixed room</option>
                            <option value="lives">Lives here</option>
                          </select></label>
                      })()}
                      {p && !o.fixed && <>
                        <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                          {o.pre ? <button className="mini" onClick={() => void assign(p.id, room.id, null)}>Confirm</button> : <>
                            <button className="mini" onClick={() => void takeOut(p.id, room.id, false)}>Off bed</button>
                            <button className="mini" onClick={() => void takeOut(p.id, room.id, true)}>Waiting list</button></>}
                          <button className="mini" onClick={() => void openPage(p.page, { mode: "center_peek" })}>Sign-up</button>
                        </div>
                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4, marginTop: 2 }}>
                          <DateField label="Arrives" iso={p.aIso} onCommit={v => void run(async () => { await setP(p, { arrival: { type: "date", date: v ? { start: v } : null } }, "change the arrival", { arrival: { type: "date", date: p.aIso ? { start: p.aIso } : null } }) })} style={{ display: "flex", flexDirection: "column", fontSize: 10.5, color: "#4a5a85" }} inputStyle={{ font: "inherit", fontSize: 11.5, padding: "3px 4px", border: "1px solid #c5cfe6", borderRadius: 6, minWidth: 0 }} />
                          <DateField label="Leaves" iso={p.dIso} onCommit={v => void run(async () => { await setP(p, { departure: { type: "date", date: v ? { start: v } : null } }, "change the departure", { departure: { type: "date", date: p.dIso ? { start: p.dIso } : null } }) })} style={{ display: "flex", flexDirection: "column", fontSize: 10.5, color: "#4a5a85" }} inputStyle={{ font: "inherit", fontSize: 11.5, padding: "3px 4px", border: "1px solid #c5cfe6", borderRadius: 6, minWidth: 0 }} />
                        </div>
                        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: "#4a5a85" }}>Status
                          <select value={p.status} onChange={e => { const v = e.target.value, frees = gone(v); void run(async () => { await setP(p, { status: { type: "select", select: { name: v } }, ...(frees ? { room: relTo([]) } : {}) }, "change the status", { status: { type: "select", select: { name: p.status } }, ...(frees ? { room: relTo(p.roomIds) } : {}) }) }) }} style={{ flex: 1, font: "inherit", fontSize: 12, padding: "3px 6px", border: "1px solid #c5cfe6", borderRadius: 6 }}>
                            {["Confirmed", "Pending", "Needs Follow-up"].map(o2 => <option key={o2}>{o2}</option>)}<option value="Cancelled">Cancelled · frees the bed</option><option value="No-show">No-show · frees the bed</option>
                          </select></label>
                      </>}
                    </div>
                  )
                })}
                {room.usualIds.filter(id => !roomOcc.some(o => o.personId === id || (o.pid && P.get(o.pid)?.personIds.includes(id)))).map(id => <div key={"u" + id} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, padding: "4px 7px", borderRadius: 7, background: "#eaf0ff", color: "#2348a8" }}>
                  <span style={{ flex: 1, minWidth: 0 }}>📌 Fixed room of <b>{who.get(id)?.name ?? "someone"}</b> · not signed up for this class</span>
                  <button className="mini" disabled={busy} onClick={() => void setKeep(id, who.get(id)?.name ?? "them", room, "")}>Stop keeping</button></div>)}
                {!roomOcc.length && <div style={{ fontSize: 12, color: "#4a5a85" }}>Nobody in this room yet. Drag someone here or press Place.</div>}
                <button className="mini" onClick={() => void toggleBlock(room)} style={{ minHeight: 32 }}>{room.blocked ? "Open room again" : "Block room for this class"}</button>
                {openNotes(room.comment).map((n, i) => <div key={i} style={{ display: "flex", gap: 6, alignItems: "flex-start", fontSize: 12, padding: "4px 4px 4px 7px", borderLeft: "3px solid #f2b705", background: "#fffbea" }}>
                  <span style={{ flex: 1, minWidth: 0 }}>{n}</span>
                  <button className="mini" onClick={() => void doneNote(room, n)} disabled={busy} title="Taken care of: hide this note (kept in the room's history, can be restored)" aria-label={`Mark note done: ${n}`} style={{ flexShrink: 0 }}>✓ Done</button>
                </div>)}
                {doneNotes(room.comment).length > 0 && <button type="button" onClick={() => setShowDone(!showDone)} aria-expanded={showDone} style={{ border: 0, background: "none", padding: 0, textAlign: "left", cursor: "pointer", font: "inherit", fontSize: 11.5, color: "#4a5a85", textDecoration: "underline" }}>
                  {showDone ? "Hide" : "Show"} {doneNotes(room.comment).length} done note{doneNotes(room.comment).length === 1 ? "" : "s"}</button>}
                {showDone && doneNotes(room.comment).map((n, i) => <div key={"d" + i} style={{ display: "flex", gap: 6, alignItems: "flex-start", fontSize: 12, padding: "4px 4px 4px 7px", borderLeft: "3px solid #c5cfe6", background: "#f4f6fa", color: "#6b7591" }}>
                  <span style={{ flex: 1, minWidth: 0, textDecoration: "line-through" }}>{n.text}{n.when && <small style={{ textDecoration: "none", display: "inline-block", marginLeft: 4 }}>· done {fmtIso(n.when)}</small>}</span>
                  <button className="mini" onClick={() => void restoreNote(room, n.raw)} disabled={busy} title="Show this note again" style={{ flexShrink: 0 }}>Restore</button>
                </div>)}
                <div style={{ display: "flex", gap: 4 }}>
                  <input value={noteDraft} onChange={e => setNoteDraft(e.target.value)} onKeyDown={e => { if (e.key === "Enter") void addNote(room) }} placeholder="Room note…" aria-label="New room note" style={{ flex: 1, minWidth: 0, font: "inherit", fontSize: 12, padding: "5px 7px", border: "1px solid #c5cfe6", borderRadius: 6 }} />
                  <button className="mini" onClick={() => void addNote(room)} disabled={!noteDraft.trim() || busy}>Add</button>
                </div>
              </section>
            )}
            <div role="tablist" aria-label="Lists" style={{ display: "flex", border: "1px solid #c5cfe6", borderRadius: 8, overflow: "hidden" }}>
              <button className={"seg" + (list === "place" ? " on" : "")} style={{ flex: 1 }} onClick={() => setList("place")}
                onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); e.stopPropagation(); const d = dragRef.current; if (d) { if (d.fromRoom) void takeOut(d.pid, d.fromRoom, false); else if (P.get(d.pid)?.bedWait) void park(d.pid, false) } dragEnd() }}>To place {unplaced.length}</button>
              <button className={"seg" + (list === "wait" ? " on" : "")} style={{ flex: 1 }} onClick={() => setList("wait")}
                onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); e.stopPropagation(); const d = dragRef.current; if (d) { if (d.fromRoom) void takeOut(d.pid, d.fromRoom, true); else void park(d.pid, true) } dragEnd() }}>Waiting {parked.length}</button>
            </div>
            <section onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); const d = dragRef.current; if (d) { if (d.fromRoom) void takeOut(d.pid, d.fromRoom, list === "wait"); else void park(d.pid, list === "wait") } dragEnd() }}
              style={{ border: "1px solid #e1e7f5", borderRadius: 10, background: list === "wait" ? "#fff8e1" : "#f4f7fd", padding: 8, display: "flex", flexDirection: "column", gap: 6 }}>
              {list === "place" && <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>{([["all", "All"], ["G", "Guests"], ["S", "Service"]] as [string, string][]).map(([k, l]) => <button key={k} className={"fc" + (filter === k ? " on" : "")} onClick={() => setFilter(k)}>{l}</button>)}</div>}
              <div style={{ fontSize: 11, color: "#4a5a85", lineHeight: 1.35 }}>{list === "wait" ? "Parked while the house is full. Drag onto a bed when one opens." : "People staying at the Temple (or lodging not set yet). Drag onto a green bed, or press Place then tap a bed. Drop a bed’s name here to take it off."}</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 5, maxHeight: "calc(100vh - 300px)", minHeight: 200, overflowY: "auto", padding: 1 }}>
                {cards.map(p => {
                  const l = lastOf(p), lr = l ? R.get(l.room) : undefined, pre = presets.byP.get(p.id)
                  const retText = l ? `Returning · last time ${lr?.title ?? "a room"}${lr?.blocked ? " (blocked)" : pre ? " (free · preset)" : " (taken)"}` : ""
                  const j = [...jobsOf(p), p.music ? `Music · ${p.music}` : ""].filter(Boolean)
                  return (
                    <div key={p.id} className={"card" + (selP === p.id ? " on" : "")} draggable onDragStart={dragStart(p.id, null)} onDragEnd={dragEnd}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}><b style={{ fontSize: 12.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{p.name}</b>
                        <span style={{ display: "flex", gap: 3 }}>{pre && <button className="mini" onClick={() => void assign(p.id, pre, null)} title="Place in the same room as last time" style={{ padding: "2px 7px" }}>Same room</button>}<button className="mini" onClick={() => { setSelP(selP === p.id ? null : p.id); setBedSel(null) }} style={{ padding: "2px 7px" }}>{selP === p.id ? "Cancel" : "Place"}</button></span></div>
                      <div style={{ fontSize: 11, color: "#4a5a85" }}><span className={p.t === "G" ? "tG" : "tS"}>{p.t === "G" ? "Guest" : "Service"}</span> · {p.datesKnown ? (p.a === 0 && p.d === N + 1 ? "full class" : `${fmt(p.a)}–${fmt(p.d)}`) : "dates to come"}{p.status === "Pending" ? " · pending" : ""}{!p.lodging ? " · staying where?" : ""}</div>
                      {j.length > 0 && <div><span className="jb">{j.join(" · ")}</span></div>}
                      {retText && <div style={{ fontSize: 10.5, color: "#a8590a" }}>{retText}</div>}
                      {p.note && <div style={{ fontSize: 10.5, color: "#4a5a85" }} title={p.note}>Note: {p.note.length > 70 ? p.note.slice(0, 70) + "…" : p.note}</div>}
                    </div>
                  )
                })}
                {!cards.length && <div className="empty">Nobody here</div>}
              </div>
            </section>
            {gonePeople.length > 0 && (
              <section style={{ border: "1px dashed #c5cfe6", borderRadius: 10, padding: 8, display: "flex", flexDirection: "column", gap: 5, background: "#fff" }}>
                <b style={{ fontSize: 12 }}>Cancelled &amp; no-show · {gonePeople.length}</b>
                {gonePeople.map(p => <div key={p.id} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}><span style={{ flex: 1, textDecoration: "line-through", color: "#4a5a85" }}>{p.name}</span><span style={{ fontSize: 10.5, color: "#a8590a" }}>{p.status}</span><button className="mini" onClick={() => void run(async () => { await setP(p, { status: { type: "select", select: { name: "Confirmed" } } }, "restore", { status: { type: "select", select: { name: p.status } } }) })}>Restore</button></div>)}
              </section>
            )}
          </aside>
        )}
      </div>
      </>}
      {floorZ && renderFloor(floorZ)}
      {undo.length > 0 && !busy && <div className="toast no-print" role="status">{undo[undo.length - 1].label} <button onClick={() => void doUndo()}>Undo</button></div>}
    </div>
  )

  /* ================= one floor, zoomed ================= */
  function renderFloor(fk: string) {
    const f = floorView(fk)
    const nights: number[] = []; for (let n = winFrom; n < winTo; n++) nights.push(n)
    const short = (n: number) => `${WK[dt(n).getUTCDay()].slice(0, 2)} ${dt(n).getUTCDate()}`
    const beds = f.bv
    const occOf = (b: BedView, n: number) => b.b.occ.filter(o => inNight(o, n))
    const usedPerNight = nights.map(n => beds.filter(b => b.st !== "off" && occOf(b, n).length > 0).length)
    const openBeds = beds.filter(b => b.st !== "off").length
    const peak = Math.max(0, ...usedPerNight)
    const rs = roomList.filter(r => r.floor === fk)
    const people2 = [...new Set(beds.flatMap(b => b.b.occ).filter(o => !o.fixed && o.pid).map(o => o.pid as string))].map(id => P.get(id)!).filter(Boolean)
    const moves = nights.map(n => ({ n, arr: people2.filter(p => p.a === n), dep: people2.filter(p => p.d === n) })).filter(x => x.arr.length || x.dep.length)
    const fitters = unplaced.filter(p => rs.some(r => fits(r, p))).slice(0, 12)
    const notes = rs.flatMap(r => openNotes(r.comment).map(t => ({ r, t })))
    const stats: [string | number, string][] = [[beds.length, "beds"], [openBeds - peak, "free on the busiest night"], [beds.filter(b => b.st === "off").length, "blocked"],
      [beds.filter(b => b.st === "fix").length, "fixed residents"], [beds.filter(b => b.st === "pre").length, "suggestions"], [beds.filter(b => b.st === "cf").length, "double-booked"], [people2.length, "people on this floor"]]
    const cellCls = (o: Occ[]) => !o.length ? "" : o.length > 1 ? "cf" : o[0].fixed ? "fx" : o[0].pre ? "pr" : (P.get(o[0].pid ?? "")?.t === "G" ? "g" : "s")
    const origin = zo ? `${Math.max(0, zo[0] - 30)}px ${Math.max(0, zo[1] - 22)}px` : "50% 30%"
    const close = () => setFloorZ(null)
    return (
      <div className="zw on">
        <button className="zbg" onClick={close} aria-label="Close the floor" />
        <section className="zm" role="dialog" aria-modal="true" aria-label={`${f.name} floor`} tabIndex={-1} ref={el => el?.focus()} onKeyDown={e => { if (e.key === "Escape") close() }} style={{ transformOrigin: origin, outline: "none" }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px 14px", padding: "14px 18px", borderBottom: "1px solid #e1e7f5", background: guestFloors.includes(fk) ? "#f3efff" : "#e9f8fb" }}>
            <span style={{ fontSize: 30 }} aria-hidden="true">🛏️</span>
            <div style={{ flex: "1 1 320px", minWidth: 0 }}><h2 style={{ margin: 0, fontSize: 22, fontWeight: 800 }}>{f.name} floor</h2><div style={{ fontSize: 12.5, color: "#4a5a85" }}>{f.sub} · {rs.length} room{rs.length === 1 ? "" : "s"} · {event?.name}</div></div>
            <span className={f.free ? "ff" : "full"} style={{ fontSize: 13 }}>{f.free ? `${f.free} free` : "Full"}</span>
            <button className="btn g" onClick={doPdf}>🖨 Print / PDF</button>
            <button className="btn" onClick={close}>Close</button>
          </div>
          <div style={{ flex: 1, overflow: "auto", padding: "14px 18px 18px", display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>{stats.map((x, i) => <div key={i} className="zst zi" style={{ animationDelay: `${60 + i * 30}ms` }}><b>{String(x[0])}</b><span>{x[1]}</span></div>)}</div>
            <div className="zgrid2" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 320px", gap: 16, alignItems: "start" }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
                <div className="zh">Who sleeps where, night by night</div>
                <div className="zi" style={{ overflowX: "auto", animationDelay: "120ms" }}>
                  <div className="gantt" style={{ gridTemplateColumns: `150px repeat(${nights.length}, minmax(22px, 1fr))` }}>
                    <span />{nights.map(n => <span key={n} className={"gh" + (n >= 0 && n <= N ? " cls" : "") + (dayMode && n === day ? " on" : "")}>{short(n)}</span>)}
                    <span className="gl">beds in use</span>{nights.map((n, i) => <span key={"u" + n} className={"gu" + (usedPerNight[i] >= openBeds ? " full" : "")} title={`${short(n)}: ${usedPerNight[i]} of ${openBeds} beds in use`}>{usedPerNight[i]}</span>)}
                    {beds.map(b => [
                      <button key={b.b.key + "n"} className="gl gb" onClick={() => { setBedSel(b.b.room.id); close() }} title={`${b.b.room.title} · open the room panel`}>{b.b.label}{b.b.room.beds > 1 ? <small> · {b.b.room.short}</small> : null}</button>,
                      ...nights.map(n => { const o = occOf(b, n); const first = o[0]; return (
                        <span key={b.b.key + n} className={"gc " + (b.st === "off" ? "off" : cellCls(o)) + (first && first.a === n && !first.fixed ? " st" : "")}
                          title={`${b.b.label} · ${short(n)}: ${b.st === "off" ? "blocked" : o.length ? o.map(x => x.name + (x.pre ? " (suggestion)" : "")).join(" + ") : "free"}`}>
                          {first && first.a === n && !first.fixed ? first.name.split(" ")[0] : ""}
                        </span>) })
                    ])}
                  </div>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 12px", fontSize: 11, color: "#4a5a85" }}>
                  <span className="lg"><i className="sw gc s" />service</span><span className="lg"><i className="sw gc g" />guest</span><span className="lg"><i className="sw gc fx" />fixed resident</span>
                  <span className="lg"><i className="sw gc pr" />suggestion (last time)</span><span className="lg"><i className="sw gc cf" />double-booked</span><span className="lg"><i className="sw gc off" />blocked</span>
                  <span>a name marks the night someone arrives · tap a bed to open its room</span>
                </div>
                <div className="zh">Arrivals and departures on this floor</div>
                {moves.length ? (
                  <div className="zi" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 8, animationDelay: "180ms" }}>
                    {moves.map(m => (
                      <div key={m.n} style={{ border: "1px solid #e1e7f5", borderRadius: 10, padding: "7px 9px", background: "#fff" }}>
                        <b style={{ fontSize: 12.5 }}>{fmtW(m.n)}</b>
                        {m.arr.map(p => <div key={"a" + p.id} style={{ fontSize: 12, color: "#86198f" }}>→ {p.name}{p.at ? ` · ${p.at}` : ""} <span style={{ color: "#4a5a85" }}>({rs.find(r => p.roomIds.includes(r.id))?.title ?? "suggested"})</span></div>)}
                        {m.dep.map(p => <div key={"d" + p.id} style={{ fontSize: 12, color: "#4a5a85" }}>← {p.name} leaves · bed to clean</div>)}
                      </div>
                    ))}
                  </div>
                ) : <div className="empty" style={{ textAlign: "left", padding: 0 }}>Nobody arrives or leaves on this floor yet.</div>}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
                <section className="zi" style={{ border: "1.5px solid #c5cfe6", borderRadius: 12, padding: "11px 12px", background: "#f4f7fd", display: "flex", flexDirection: "column", gap: 6, animationDelay: "140ms" }}>
                  <b style={{ fontSize: 14 }}>Fits a free bed here · {fitters.length}</b>
                  <div style={{ fontSize: 11.5, color: "#4a5a85" }}>People still to place whose dates fit a free bed on this floor.</div>
                  {fitters.map(p => {
                    const r = rs.find(r2 => fits(r2, p))!
                    return <div key={p.id} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5 }}><span style={{ flex: 1, minWidth: 0 }}><b>{p.name}</b><br /><span style={{ fontSize: 11, color: "#4a5a85" }}>{p.t === "G" ? "Guest" : "Service"} · {p.datesKnown ? `${fmt(p.a)}–${fmt(p.d)}` : "dates to come"} · fits {r.title}</span></span><button className="mini" onClick={() => void assign(p.id, r.id, null)} disabled={busy}>Place</button></div>
                  })}
                  {!fitters.length && <div style={{ fontSize: 12, color: "#4a5a85" }}>Nobody waiting fits here right now.</div>}
                </section>
                <section className="zi" style={{ border: "1px solid #e1e7f5", borderRadius: 12, padding: "11px 12px", display: "flex", flexDirection: "column", gap: 6, animationDelay: "200ms" }}>
                  <b style={{ fontSize: 14 }}>Room notes · {notes.length}</b>
                  {notes.map((n, i) => <div key={i} style={{ fontSize: 12, padding: "4px 7px", borderLeft: "3px solid #f2b705", background: "#fffbea" }}><b>{n.r.title}:</b> {n.t}</div>)}
                  {!notes.length && <div style={{ fontSize: 12, color: "#4a5a85" }}>No notes. Add one from a room’s panel.</div>}
                </section>
                <section className="zi" style={{ border: "1px solid #e1e7f5", borderRadius: 12, padding: "11px 12px", display: "flex", flexDirection: "column", gap: 4, fontSize: 12, animationDelay: "260ms" }}>
                  <b style={{ fontSize: 14 }}>Rooms on this floor</b>
                  {rs.map(r => { const bv = (bedsOf.get(r.id) ?? []).map(bedView); const free = bv.reduce((m, b) => m + b.free, 0)
                    return <button key={r.id} className="rrow" onClick={() => { setBedSel(r.id); close() }}><span style={{ flex: 1 }}>{r.title}</span><span style={{ color: "#4a5a85" }}>{r.beds} bed{r.beds > 1 ? "s" : ""}</span><span className={r.blocked ? "rb off" : free ? "rb fr" : "rb fu"}>{r.blocked ? "blocked" : free ? `${free} free` : "full"}</span></button> })}
                </section>
              </div>
            </div>
          </div>
        </section>
      </div>
    )
  }
}
