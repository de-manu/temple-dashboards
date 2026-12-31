import { openPage } from "@notionhq/custom-blocks/navigation"
import { NotionDataSource } from "@notionhq/custom-blocks/data-sources"
import { createPage, NotionPage } from "@notionhq/custom-blocks/pages"
import { useQuerySubscription } from "@notionhq/custom-blocks/react"
import { useEffect, useMemo, useRef, useState } from "react"
import type { DragEvent as RDragEvent, MouseEvent as RMouseEvent } from "react"
import { useEventPicker } from "../../shared/events"
import { DateField } from "../../shared/datefield"
import { NamePick } from "../../shared/namepick"
import { chk, dash, date, dayNum, gone, multi, num, pageId, rawId, relIds, sel, store, text, todayIso } from "../../shared/read"
import { FeedbackButton } from "../../shared/feedback"

/* Job Assignment Board v2 — the mockup design ("seat view & zoom") on live Notion data.
   Every seat is a row in Service Seats. Nothing is deleted: taking someone off sets State = Declined,
   a hand-over sets State = Swapped with "Taken over by". On-call cover for one day = a seat whose Days
   holds that date (YYYY-MM-DD). Morning meeting leaders = seats on the "Morning Meeting" crew, one per day. */

const participation = NotionDataSource.fromKey("participation")
const seats = NotionDataSource.fromKey("seats")
const areas = NotionDataSource.fromKey("areas")
const sops = NotionDataSource.fromKey("sops")
const peopleDs = NotionDataSource.fromKey("people")
const comms = NotionDataSource.fromKey("comms")

/* ---------- types ---------- */
type Tag = "S" | "V" | "T" | "L"
type Person = {
  page: NotionPage; id: string; name: string; tag: Tag; type: string; status: string
  a: number | null; d: number | null; aIso: string | null; dIso: string | null
  note: string; miss: string[]; first: boolean; personId: string; email: string
}
type Seat = {
  page: NotionPage; id: string; personId: string; areaId: string; role: string; state: string
  phase: Ph; days: string; notes: string; notified: boolean; takenOver: string
  star: boolean; suggest: string; starNote: string
}
type Area = {
  page: NotionPage; id: string; name: string; sec: Sec; icon: string; tint: string; lead: string
  mn: number; ideal: number; mx: number; min: number; core: boolean; when: Ph[]; covers: string; sopIds: string[]
}
type Ph = "pre" | "dur" | "post"
type Sec = "kd" | "hb" | "sv"
type Hist = { usual: string[]; leads: string[]; target: number | null }

const PH_LABEL: Record<Ph, string> = { pre: "Before", dur: "During", post: "After" }
const PH_FROM: Record<string, Ph> = { Before: "pre", During: "dur", After: "post" }
const KIND: Record<Tag, string> = { S: "Service program", V: "Guest & volunteer", T: "Staff", L: "Local" }
const ROLE_C: Record<Tag, [string, string]> = { S: ["#d3e5ff", "#93bbff"], V: ["#cdf3df", "#86ddb2"], T: ["#e6dcff", "#c2adff"], L: ["#ffe2cc", "#ffc08f"] }
const SECS: Record<Sec, [string, string]> = {
  kd: ["Kitchen & dining", "5th floor · one unit, each person works one shift"],
  hb: ["House & building", "one lead each, most with a team"],
  sv: ["Program, office & volunteers", "extra hands, guests welcome"],
}
const SEC_MK: Record<Sec, string> = { kd: "#ff9f5a", hb: "#22b38a", sv: "#8b5cf6" }
const MEETING = "morning meeting"
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

/* the mockup's crew icons and tints, chosen by crew name */
const IC: Record<string, string> = {
  hat: "M6 13a4 4 0 0 1-.8-7.9A5 5 0 0 1 12 3a5 5 0 0 1 6.8 2.1A4 4 0 0 1 18 13v6H6z M6 16h12",
  pot: "M4 10h16v7a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3z M2 10h20 M9 6c0-1 1-2 3-2s3 1 3 2",
  fork: "M7 3v8 M5 3v5a2 2 0 0 0 4 0V3 M7 11v10 M17 3c-2 0-3 2-3 5v4h3v9",
  cart: "M3 4h3l2 11h11l2-8H7 M10 20a1 1 0 1 0 0 .01 M17 20a1 1 0 1 0 0 .01",
  bed: "M3 18V8 M3 14h18v4 M21 14v-3a3 3 0 0 0-3-3h-7v6 M7 10.5a1.5 1.5 0 1 0 0 .01",
  bell: "M6 16v-5a6 6 0 0 1 12 0v5l2 2H4z M10 21h4",
  book: "M4 19V5a2 2 0 0 1 2-2h14v16H6a2 2 0 0 0-2 2 M20 19v2H6",
  flame: "M12 3c3 4 6 6 6 11a6 6 0 0 1-12 0c0-3 2-5 3-7 1 2 2 3 3 3 0-2-1-4 0-7z",
  flower: "M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z M12 9a3 3 0 1 1 0-6a3 3 0 1 1 0 6 M12 15a3 3 0 1 1 0 6a3 3 0 1 1 0-6 M9 12a3 3 0 1 1-6 0a3 3 0 1 1 6 0 M15 12a3 3 0 1 1 6 0a3 3 0 1 1-6 0",
  trash: "M4 7h16 M10 11v6 M14 11v6 M6 7l1 13h10l1-13 M9 7V4h6v3",
  wrench: "M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.5-2.5z",
  shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z",
  user: "M12 12a4 4 0 1 0 0-8a4 4 0 1 0 0 8z M4 21a8 8 0 0 1 16 0",
  case: "M3 8h18v12H3z M9 8V5h6v3 M3 13h18",
  sun: "M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8z M12 2v2 M12 20v2 M4 12H2 M22 12h-2 M5 5l1.5 1.5 M17.5 17.5L19 19 M5 19l1.5-1.5 M17.5 6.5L19 5",
  spark: "M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z",
}
const LOOK: [RegExp, string, string, string][] = [
  [/cook|kitchen/i, "hat", "#ffe9d6", "Cook"], [/dish|pot/i, "pot", "#dbf3fb", "Lead"], [/dining/i, "fork", "#fde4f1", "Lead"],
  [/shop|suppl/i, "cart", "#fff3c4", "Lead"], [/housekeep|floor|bath/i, "bed", "#dcf7e8", "Lead"], [/lobby|desk|guard/i, "bell", "#e0ecff", "Lead"],
  [/book/i, "book", "#efe6ff", "Lead"], [/sanctu/i, "flame", "#fff0d6", "Lead"], [/flower|plant/i, "flower", "#ffe3ec", "Lead"],
  [/garbage|stair|sidewalk/i, "trash", "#e7f6dc", "Lead"], [/mainten|handy/i, "wrench", "#ffeede", "Handyman"], [/security|night/i, "shield", "#e5e9ff", "Lead"],
  [/music|program/i, "user", "#fdf2d0", "Lead"], [/organi|admin|office/i, "case", "#eef0f6", "Lead"],
]
const lookOf = (name: string) => LOOK.find(l => l[0].test(name)) ?? [/./, "spark", "#f3f0fb", "Lead"] as [RegExp, string, string, string]
const secOf = (name: string, location: string): Sec =>
  /kitchen|dining/i.test(location) ? "kd" : /music|program|organi|admin|office|volunteer/i.test(name) ? "sv" : "hb"

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const WK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const isoOf = (n: number) => new Date(n * 86400000).toISOString().slice(0, 10)
const initials = (n: string) => n.split(/\s+/).filter(Boolean).map(w => w[0]).join("").slice(0, 2).toUpperCase()
const first = (n: string) => n.split(/\s+/)[0] ?? n

export function App() {
  const ev = useEventPicker("jobs2.event")
  const event = ev.current

  /* ---------- queries ---------- */
  const evFilter = (key: string) => event ? { filter: { key, relation: { contains: event.page } } } : {}
  const pq = useMemo(() => event ? participation.createQuery({ ...evFilter("event"), sorts: [{ key: "name", direction: "ascending" }] }) : null, [event?.id])
  const sq = useMemo(() => event ? seats.createQuery(evFilter("event")) : null, [event?.id])
  const cq = useMemo(() => event ? comms.createQuery(evFilter("event")) : null, [event?.id])
  const aq = useMemo(() => areas.createQuery({ sorts: [{ key: "name", direction: "ascending" }] }), [])
  const oq = useMemo(() => sops.createQuery({}), [])
  /* Notion's board queries accept one filter or an "and" list, never "or": one query per condition, merged below. */
  const hq1 = useMemo(() => peopleDs.createQuery({ filter: { key: "usual", relation: { isNotEmpty: true } } }), [])
  const hq2 = useMemo(() => peopleDs.createQuery({ filter: { key: "leads", relation: { isNotEmpty: true } } }), [])
  const hq3 = useMemo(() => peopleDs.createQuery({ filter: { key: "target", number: { isNotEmpty: true } } }), [])
  const psnap = useQuerySubscription(pq ?? aq, { limit: 999 })
  const ssnap = useQuerySubscription(sq ?? aq, { limit: 999 })
  const csnap = useQuerySubscription(cq ?? aq, { limit: 999 })
  const asnap = useQuerySubscription(aq, { limit: 200 })
  const osnap = useQuerySubscription(oq, { limit: 300 })
  const hsnap1 = useQuerySubscription(hq1, { limit: 999 })
  const hsnap2 = useQuerySubscription(hq2, { limit: 999 })
  const hsnap3 = useQuerySubscription(hq3, { limit: 999 })
  /* stars from every class: a lead's star on a seat, mapped to the person through their sign-up */
  const stq = useMemo(() => seats.createQuery({ filter: { key: "star", checkbox: { equals: true } } }), [])
  const apq = useMemo(() => participation.createQuery({ filter: { key: "person", relation: { isNotEmpty: true } } }), [])
  const stsnap = useQuerySubscription(stq, { limit: 999 })
  const apsnap = useQuerySubscription(apq, { limit: 2000 })
  const hItems = useMemo(() => { const seen = new Set<string>(); return [...hsnap1.items, ...hsnap2.items, ...hsnap3.items].filter(({ page }) => { const id = pageId(page); if (seen.has(id)) return false; seen.add(id); return true }) }, [hsnap1.items, hsnap2.items, hsnap3.items])

  const start = event?.start ? dayNum(event.start) : dayNum(todayIso())
  const end = event?.end ? dayNum(event.end) : start
  const N = Math.max(0, end - start)
  const rel = (iso: string | null) => (iso ? dayNum(iso) - start : null)

  /* ---------- people (this class) ---------- */
  const everyone: Person[] = useMemo(() => !pq ? [] : psnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    const type = sel(g("regType")), vol = chk(g("volunteering"))
    const tag: Tag = type === "Service Program" ? "S" : type === "Staff" ? "T" : /resident|permanent/i.test(type) ? "L" : "V"
    const aIso = date(g("arrival")), dIso = date(g("departure"))
    const miss: string[] = []
    if (!aIso || !dIso) miss.push("dates")
    if (!multi(g("meals")).length) miss.push("meals")
    if (!chk(g("waiver"))) miss.push("waiver")
    if (tag === "S" && !chk(g("fit"))) miss.push("fit to serve")
    const note = (text(g("comments")) || text(g("notes"))).trim()
    return {
      page, id: pageId(page), name: text(g("name")) || "(no name)", tag, type,
      status: sel(g("status")) || "Pending", aIso, dIso, a: aIso ? dayNum(aIso) - start : null, d: dIso ? dayNum(dIso) - start : null,
      note: note.length > 220 ? note.slice(0, 220) + "…" : note, miss, first: chk(g("firstTimer")), personId: relIds(g("person"))[0] ?? "",
      email: text(g("email")),
      _vol: vol,
    } as Person & { _vol: boolean }
  }), [psnap.items, pq, start])
  /* who can serve: service program, staff, locals, and guests who ticked Volunteering */
  const servers = useMemo(() => everyone.filter(p => p.tag !== "V" || (p as Person & { _vol: boolean })._vol), [everyone])
  const P = useMemo(() => new Map(everyone.map(p => [p.id, p])), [everyone])

  const hist = useMemo(() => new Map<string, Hist>(hItems.map(({ page, data }) => [pageId(page), {
    usual: relIds(data.getPropertyByKey("usual")), leads: relIds(data.getPropertyByKey("leads")), target: num(data.getPropertyByKey("target")),
  }])), [hItems])
  const histOf = (p: Person): Hist => hist.get(p.personId) ?? { usual: [], leads: [], target: null }

  /* ---------- crews ---------- */
  const allAreas: Area[] = useMemo(() => asnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    const name = text(g("name")), lk = lookOf(name)
    const need = num(g("need")) ?? 2, mnRaw = num(g("min")), mxRaw = num(g("max"))
    const alone = chk(g("alone"))
    const mn = Math.max(0, (mnRaw ?? need) - 1), mx = Math.max(mn, (mxRaw ?? need + 1) - 1), ideal = Math.min(mx, Math.max(mn, need - 1))
    const when = multi(g("when")).map(w => PH_FROM[w]).filter(Boolean) as Ph[]
    return {
      page, id: pageId(page), name, sec: secOf(name, sel(g("location"))), icon: IC[lk[1]] ?? IC.spark, tint: lk[2], lead: lk[3],
      mn: alone ? 0 : mn, ideal: alone ? 0 : ideal, mx: alone ? Math.max(0, mx) : mx, min: num(g("minutes")) ?? 60, core: chk(g("core")),
      when: when.length ? when : ["dur"], covers: text(g("covers")), sopIds: relIds(g("sop")),
      _active: chk(g("active")),
    } as Area & { _active: boolean }
  }).filter(a => (a as Area & { _active: boolean })._active && a.name), [asnap.items])
  const meetArea = allAreas.find(a => a.name.toLowerCase().includes(MEETING)) ?? null
  const crewAreas = allAreas.filter(a => a !== meetArea)
  const AR = useMemo(() => new Map(allAreas.map(a => [a.id, a])), [allAreas])
  const SOP = useMemo(() => new Map(osnap.items.map(({ page, data }) => [pageId(page), { page, title: text(data.getPropertyByKey("title")), checked: date(data.getPropertyByKey("checked")),
    guides: relIds(data.getPropertyByKey("guides")), questions: text(data.getPropertyByKey("questions")).split("\n").map(q => q.trim()).filter(Boolean), subs: relIds(data.getPropertyByKey("subs")) }])), [osnap.items])
  const peopleOfPart = useMemo(() => new Map(apsnap.items.map(({ page, data }) => [pageId(page), relIds(data.getPropertyByKey("person"))[0] ?? ""])), [apsnap.items])
  type StarRec = { areaId: string; suggest: string; note: string; eventId: string }
  const starsByPeople = useMemo(() => {
    const m = new Map<string, StarRec[]>()
    for (const { data } of stsnap.items) {
      const g = (k: string) => data.getPropertyByKey(k)
      const ev = relIds(g("event"))[0] ?? ""
      if (event && ev === event.id) continue
      const pid = peopleOfPart.get(relIds(g("person"))[0] ?? "")
      if (!pid) continue
      const r = { areaId: relIds(g("area"))[0] ?? "", suggest: sel(g("suggest")), note: text(g("starNote")), eventId: ev }
      m.set(pid, [...(m.get(pid) ?? []), r])
    }
    return m
  }, [stsnap.items, peopleOfPart, event?.id])
  /* reflection form for crew leads (not sent by the board: the link is only copied) */
  const REFLECT_FORM = "https://tally.so/r/ArxyYW"

  /* ---------- seats ---------- */
  const seatAll: Seat[] = useMemo(() => !sq ? [] : ssnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return {
      page, id: pageId(page), personId: relIds(g("person"))[0] ?? "", areaId: relIds(g("area"))[0] ?? "",
      role: sel(g("role")) || "Helper", state: sel(g("state")) || "Preset", phase: PH_FROM[sel(g("phase"))] ?? "dur",
      days: text(g("days")).trim(), notes: text(g("notes")), notified: chk(g("notified")), takenOver: relIds(g("takenOver"))[0] ?? "",
      star: chk(g("star")), suggest: sel(g("suggest")), starNote: text(g("starNote")),
    }
  }), [ssnap.items, sq])
  const liveSeat = (s: Seat) => s.state !== "Declined" && s.state !== "Swapped"
  const seatList = seatAll.filter(s => liveSeat(s) && P.has(s.personId) && !gone(P.get(s.personId)!.status))
  const drafted = useMemo(() => {
    const m = new Set<string>()
    for (const { data } of (cq ? csnap.items : [])) {
      if (sel(data.getPropertyByKey("letterType")) !== "Confirmation") continue
      const part = relIds(data.getPropertyByKey("participation"))[0], subj = text(data.getPropertyByKey("title"))
      if (part) m.add(part + "|" + subj)
    }
    return m
  }, [csnap.items, cq])

  /* ---------- view state ---------- */
  const [phase, setPhase] = useState<Ph>("dur")
  const [mode, setMode] = useState<"phase" | "day">("phase")
  const [day, setDay] = useState(0)
  const [q, setQ] = useState("")
  const [lens, setLens] = useState("all")
  const [pool, setPool] = useState("S")
  const [onlyFree, setOnlyFree] = useState(true)
  const [selP, setSelP] = useState<string | null>(null)
  const [insp, setInsp] = useState<string | null>(null)
  const [tinsp, setTinsp] = useState<string | null>(null)
  const [zo, setZo] = useState<[number, number] | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [overSeat, setOverSeat] = useState<string | null>(null)
  const [dragging, setDragging] = useState<{ pid: string; from: string | null } | null>(null)
  const [landed, setLanded] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => { try { return JSON.parse(store.get("jobs2.collapsed") ?? "{}") } catch { return {} } })
  const [coreOnly, setCoreOnly] = useState(false)
  const [msg, setMsg] = useState<{ tone: string; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [meetPick, setMeetPick] = useState<number | null>(null)
  const [undo, setUndo] = useState<{ label: string; run: () => Promise<unknown> }[]>([])
  /* people moved from service to guest on this board: kept per class on this device, so a later mistake is one tap to fix */
  type Recent = { pid: string; name: string; to: string; prevType: string; prevVol: boolean; seats: { id: string; state: string }[]; at: string }
  const recentKey = "jobs2.toGuest." + (event?.id ?? "")
  const [recent, setRecent] = useState<Recent[]>([])
  useEffect(() => { try { setRecent(JSON.parse(store.get(recentKey) ?? "[]")) } catch { setRecent([]) } }, [recentKey])
  const saveRecent = (r: Recent[]) => { setRecent(r); store.set(recentKey, JSON.stringify(r.slice(0, 20))) }
  const [copied, setCopied] = useState<string | null>(null)
  const [swapTo, setSwapTo] = useState("")
  const ghost = useRef<HTMLDivElement | null>(null)
  const lock = useRef(false)
  const [pcPop, setPcPop] = useState<{ pid: string; x: number; y: number } | null>(null)
  const dragRef = useRef<{ pid: string; from: string | null } | null>(null)
  useEffect(() => { store.set("jobs2.collapsed", JSON.stringify(collapsed)) }, [collapsed])
  /* another class: nothing from the previous one may be undone or stay selected */
  useEffect(() => { setUndo([]); setSelP(null); setInsp(null); setTinsp(null); setDay(0); setMode("phase"); setMsg(null); setSwapTo("") }, [event?.id])

  /* phase windows (days relative to the first class day) */
  const svc = servers.filter(p => p.tag !== "V")
  const preStart = Math.max(-10, Math.min(-1, ...svc.map(p => p.a ?? 0)))
  const postEnd = Math.min(N + 7, Math.max(N + 1, ...svc.map(p => p.d ?? N)))
  const WIN: Record<Ph, [number, number]> = { pre: [preStart, -1], dur: [0, N], post: [N + 1, postEnd] }
  const [w0, w1] = WIN[phase]
  const dayMode = mode === "day"
  const phaseOfDay = (d: number): Ph => (d < 0 ? "pre" : d > N ? "post" : "dur")
  const dt = (d: number) => new Date((start + d) * 86400000)
  const fmt = (d: number | null) => (d == null ? "?" : `${MON[dt(d).getUTCMonth()]} ${dt(d).getUTCDate()}`)
  const dshort = (d: number) => `${WK[dt(d).getUTCDay()].slice(0, 2)} ${dt(d).getUTCDate()}`
  const inHouse = (p: Person, d: number) => (p.a == null || p.a <= d) && (p.d == null || (d < p.d || (d === p.d && d === p.a)))
  const presentPhase = (p: Person) => (p.a == null || p.a <= w1) && (p.d == null || p.d >= w0)
  const present = (p: Person) => (dayMode ? inHouse(p, day) : presentPhase(p))
  const goDay = (d: number) => { const v = Math.max(preStart, Math.min(postEnd, d)); setMode("day"); setDay(v); setPhase(phaseOfDay(v)) }

  /* seats in this phase: regular seats (whole phase or written days) and one-day covers */
  const coverDay = (s: Seat) => (ISO_DAY.test(s.days) ? dayNum(s.days) - start : null)
  const phaseSeats = seatList.filter(s => s.phase === phase && s.areaId !== meetArea?.id)
  const regular = useMemo(() => phaseSeats.filter(s => coverDay(s) == null), [ssnap.items, phase, meetArea?.id, P, start])
  const covers = phaseSeats.filter(s => coverDay(s) != null)
  const dayCovers = dayMode ? covers.filter(s => coverDay(s) === day) : []
  /* indexes, so hovering while dragging stays fast with ~300 sign-ups */
  const byArea = useMemo(() => { const m = new Map<string, Seat[]>(); for (const s of regular) m.set(s.areaId, [...(m.get(s.areaId) ?? []), s]); for (const l of m.values()) l.sort((x, y) => (y.role === "Lead" ? 1 : 0) - (x.role === "Lead" ? 1 : 0)); return m }, [regular])
  const byPerson = useMemo(() => { const m = new Map<string, Seat[]>(); for (const s of regular) m.set(s.personId, [...(m.get(s.personId) ?? []), s]); return m }, [regular])
  const seatsOf = (aid: string) => byArea.get(aid) ?? []
  const jobsOf = (pid: string) => byPerson.get(pid) ?? []
  const coverOf = (pid: string) => dayCovers.filter(s => s.personId === pid)
  const minutesOf = (pid: string) => jobsOf(pid).reduce((m, s) => m + (AR.get(s.areaId)?.min ?? 0), 0)
  const targetOf = (p: Person) => histOf(p).target ?? (p.tag === "V" ? 120 : 300)
  const ledLast = (p: Person) => histOf(p).leads.length > 0
  const bgOf = (pid: string) => { const p = P.get(pid); return p ? ROLE_C[p.tag][ledLast(p) ? 1 : 0] : "#ece6fb" }
  const lateFlag = (p: Person) => phase === "dur" && p.tag === "S" && p.a != null && p.a > -1
  const earlyFlag = (p: Person) => phase === "dur" && p.tag !== "L" && p.tag !== "T" && p.d != null && p.d < N
  const usualText = (p: Person) => { const h = histOf(p); return h.usual.map(id => (AR.get(id)?.name ?? "") + (h.leads.includes(id) ? " ★" : "")).filter(Boolean) }

  /* ---------- writing (each change can be undone) ---------- */
  const push = (label: string, run: () => Promise<unknown>) => setUndo(u => [...u.slice(-29), { label, run }])
  /* undo steps throw on failure, so a failed undo stays on the stack */
  const W = async (page: NotionPage, props: unknown) => { const r = await page.updateByKey({ properties: props as never }); if (r.status === "error") throw new Error(r.error.message) }
  const fail = (what: string, e: { message: string }) => setMsg({ tone: "attn", text: `Could not ${what}: ${e.message}` })
  async function upd(s: Seat, props: Record<string, unknown>, what: string) {
    const r = await s.page.updateByKey({ properties: props as never })
    if (r.status === "error") { fail(what, r.error); return false }
    return true
  }
  const st = (name: string) => ({ type: "select", select: { name } })
  const toggleStar = (sx: Seat) => void run(async () => { await W(sx.page, { star: { type: "checkbox", checkbox: !sx.star } }) })
  const setSuggest = (sx: Seat, v: string) => void run(async () => { await W(sx.page, { suggest: v ? st(v) : { type: "select", select: null } }) })
  const setStarNote = (sx: Seat, v: string) => void run(async () => { await W(sx.page, { starNote: { type: "rich_text", richText: v ? [{ plainText: v }] : [] } }) })
  const pastStars = (p: Person) => starsByPeople.get(p.personId) ?? []
  const title = (pname: string, aname: string) => ({ type: "title", title: [{ plainText: `${pname} — ${aname}` }] })
  const areaRel = (a: Area) => ({ type: "relation", relation: [{ id: rawId(a.page) }] })
  async function addSeat(a: Area, p: Person, role: "Lead" | "Helper", opts: { phase?: Ph; days?: string; notes?: string } = {}) {
    if (!event) return null
    const ph = opts.phase ?? phase, days = opts.days ?? ""
    const notes = { type: "rich_text", richText: opts.notes ? [{ plainText: opts.notes }] : [] }
    const old = seatAll.find(s => s.personId === p.id && s.areaId === a.id && s.phase === ph && (s.days || "") === days && !liveSeat(s))
    if (old) {
      /* a declined / swapped row is reused: clear what belonged to the old assignment */
      const ok = await upd(old, { state: st("Confirmed"), role: st(role), title: title(p.name, a.name), notes,
        takenOver: { type: "relation", relation: [] }, notified: { type: "checkbox", checkbox: false } }, `add ${p.name}`)
      return ok ? old.page : null
    }
    const props: Record<string, unknown> = {
      title: title(p.name, a.name),
      event: { type: "relation", relation: [{ id: rawId(event.page) || dash(event.id) }] },
      person: { type: "relation", relation: [{ id: rawId(p.page) }] },
      area: areaRel(a),
      role: st(role), state: st("Confirmed"), phase: st(PH_LABEL[ph]),
    }
    if (days) props.days = { type: "rich_text", richText: [{ plainText: days }] }
    if (opts.notes) props.notes = notes
    const r = await createPage({ parent: seats, properties: props as never })
    if (r.status === "error") { fail(`add ${p.name}`, r.error); return null }
    return r.page
  }
  const land = (aid: string | null) => { setLanded(aid); window.setTimeout(() => setLanded(null), 600) }
  async function run(fn: () => Promise<void>) {
    if (lock.current) { setMsg({ tone: "wait", text: "Still saving the last change… try again in a moment." }); return }
    lock.current = true; setBusy(true); setMsg(null)
    try { await fn() } finally { lock.current = false; setBusy(false) }
  }

  /* place a person on a crew: day view = cover that day only; otherwise a regular seat (lead seat first if open) */
  const place = (pid: string, aid: string, from: string | null, kind?: "lead" | "help", target?: string | null) => run(async () => {
    const p = P.get(pid), a = AR.get(aid); if (!p || !a) return
    setSelP(null); setDragging(null); setOver(null); setOverSeat(null)
    const fromCover = from?.startsWith("cov:")
    if (dayMode && (!from || fromCover)) {
      if (dayCovers.some(s => s.personId === pid && s.areaId === aid) || seatsOf(aid).some(s => s.personId === pid)) { setMsg({ tone: "info", text: `${p.name} is already on ${a.name} that day.` }); return }
      const old = fromCover ? dayCovers.find(s => s.id === from!.slice(4)) : undefined
      const oldState = old?.state
      if (old && !(await upd(old, { state: st("Declined") }, "move the cover"))) return
      const pg = await addSeat(a, p, "Helper", { days: isoOf(start + day), notes: "On call (one day)" })
      if (pg) {
        push(`${first(p.name)} covers ${a.name}`, async () => { await W(pg, { state: st("Declined") }); if (old) await W(old.page, { state: st(oldState!) }) })
        land(aid); setMsg({ tone: "done", text: `${p.name} covers ${a.name} on ${fmt(day)} only.` })
      }
      return
    }
    const src = from ? regular.find(s => s.id === from) : null
    const team = seatsOf(aid)
    const tgt = target ? team.find(s => s.personId === target) : null
    const hasLead = team.some(s => s.role === "Lead")
    const role: "Lead" | "Helper" = kind === "lead" || (!kind && !hasLead && !tgt) ? "Lead" : "Helper"
    if (src && src.areaId === aid && !tgt) return
    /* already on this crew in this phase: never make a second seat */
    const mine = team.find(s => s.personId === pid && s !== src)
    if (mine && !(src && tgt)) {
      const steps: (() => Promise<void>)[] = []
      if (role === "Lead" && mine.role !== "Lead") {
        for (const o of team.filter(s => s.role === "Lead")) if (await upd(o, { role: st("Helper") }, "change the lead")) steps.push(() => W(o.page, { role: st("Lead") }))
        if (await upd(mine, { role: st("Lead") }, "change the lead")) steps.push(() => W(mine.page, { role: st("Helper") }))
      }
      if (src) { const prev = src.state; if (await upd(src, { state: st("Declined") }, `move ${p.name}`)) steps.push(() => W(src.page, { state: st(prev) })) }
      if (steps.length) push(`${first(p.name)} → ${a.name}`, async () => { for (const f of steps.reverse()) await f() })
      setMsg({ tone: "info", text: `${p.name} is already on ${a.name}${src ? `; taken off ${AR.get(src.areaId)?.name}` : ""}.` })
      land(aid); return
    }
    if (src && tgt) {
      /* swap: the two people trade places (and roles); undo puts back area, role, title and state */
      const srcArea = AR.get(src.areaId)!, sB = { role: src.role, state: src.state }, tB = { role: tgt.role, state: tgt.state }
      const tName = P.get(tgt.personId)?.name ?? ""
      if (await upd(src, { area: areaRel(a), role: st(tB.role), title: title(p.name, a.name) }, "swap")
        && await upd(tgt, { area: areaRel(srcArea), role: st(sB.role), title: title(tName, srcArea.name) }, "swap")) {
        push(`${first(p.name)} ⇄ ${first(tName)}`, async () => {
          await W(src.page, { area: areaRel(srcArea), role: st(sB.role), state: st(sB.state), title: title(p.name, srcArea.name) })
          await W(tgt.page, { area: areaRel(a), role: st(tB.role), state: st(tB.state), title: title(tName, a.name) })
        })
        land(aid)
      }
      return
    }
    /* a new lead: the old lead(s) become helpers, and undo makes them lead again */
    const demoted: Seat[] = []
    if (role === "Lead") for (const s of team.filter(s => s.role === "Lead")) if (await upd(s, { role: st("Helper") }, "change the lead")) demoted.push(s)
    const reLead = async () => { for (const s of demoted) await W(s.page, { role: st("Lead") }) }
    if (src) {
      const srcArea = AR.get(src.areaId)!, before = { role: src.role, state: src.state }
      if (await upd(src, { area: areaRel(a), role: st(role), state: st("Confirmed"), title: title(p.name, a.name) }, `move ${p.name}`)) {
        push(`${first(p.name)} → ${a.name}`, async () => { await W(src.page, { area: areaRel(srcArea), role: st(before.role), state: st(before.state), title: title(p.name, srcArea.name) }); await reLead() })
        land(aid)
      }
      return
    }
    const pg = await addSeat(a, p, role)
    if (pg) {
      push(`${first(p.name)} → ${a.name}`, async () => { await W(pg, { state: st("Declined") }); await reLead() })
      land(aid); setMsg({ tone: "done", text: `${p.name} joins ${a.name}${role === "Lead" ? ` as ${a.lead.toLowerCase()}` : ""}.` })
    }
  })
  const takeOff = (s: Seat) => run(async () => {
    const prev = s.state
    if (await upd(s, { state: st("Declined") }, "take this person off")) push(`${first(P.get(s.personId)?.name ?? "")} off ${AR.get(s.areaId)?.name}`, () => W(s.page, { state: st(prev) }))
  })
  const makeLead = (s: Seat) => run(async () => {
    const others = seatsOf(s.areaId).filter(x => x.role === "Lead" && x.id !== s.id)
    for (const o of others) await upd(o, { role: st("Helper") }, "change the lead")
    if (await upd(s, { role: st("Lead") }, "change the lead"))
      push(`${first(P.get(s.personId)?.name ?? "")} leads`, async () => { await W(s.page, { role: st("Helper") }); for (const o of others) await W(o.page, { role: st("Lead") }) })
  })
  const confirm = (s: Seat) => run(async () => { if (await upd(s, { state: st("Confirmed") }, "confirm")) push("confirm", () => W(s.page, { state: st("Preset") })) })
  const confirmAll = () => run(async () => {
    const list = regular.filter(s => s.state === "Preset"); let ok = 0; const bad: string[] = []
    for (const s of list) { if (await upd(s, { state: st("Confirmed") }, "confirm")) ok++; else bad.push(P.get(s.personId)?.name ?? "?") }
    if (ok) push(`confirm ${ok} presets`, async () => { for (const s of list) await W(s.page, { state: st("Preset") }) })
    setMsg(bad.length ? { tone: "attn", text: `${ok} confirmed. Could not confirm: ${bad.join(", ")}.` } : { tone: "done", text: ok ? `${ok} presets confirmed (${PH_LABEL[phase]}).` : "No presets to confirm." })
  })
  const doUndo = () => run(async () => {
    const last = undo[undo.length - 1]; if (!last) return
    try { await last.run() } catch (e) { setMsg({ tone: "attn", text: `Could not undo ${last.label}: ${(e as Error).message}. Try Undo again.` }); return }
    setUndo(u => u.filter(x => x !== last)); setMsg({ tone: "info", text: `Undone: ${last.label}.` })
  })
  /* person: dates and status live on their sign-up (Participation) */
  async function setPerson(p: Person, props: Record<string, unknown>, what: string, undoProps?: Record<string, unknown>) {
    const r = await p.page.updateByKey({ properties: props as never })
    if (r.status === "error") { fail(what, r.error); return false }
    if (undoProps) push(`${what} (${first(p.name)})`, () => W(p.page, undoProps))
    return true
  }
  const dateProp = (v: string | null) => ({ type: "date", date: v ? { start: v } : null })
  const setStatus = (p: Person, v: string) => run(async () => {
    const prev = p.status
    const r = await p.page.updateByKey({ properties: { status: st(v) } as never })
    if (r.status === "error") { fail("change the status", r.error); return }
    const freed: { s: Seat; state: string }[] = []
    if (v === "Cancelled" || v === "No-show") {
      for (const s of seatList.filter(s => s.personId === p.id)) if (await upd(s, { state: st("Declined") }, "free the seats")) freed.push({ s, state: s.state })
      setMsg({ tone: "info", text: `${p.name}: ${v}. ${freed.length} seat${freed.length === 1 ? "" : "s"} freed (kept as Declined, nothing deleted). Undo brings them back.` })
      setInsp(null)
    }
    push(`${v} (${first(p.name)})`, async () => { await W(p.page, { status: st(prev) }); for (const f of freed) await W(f.s.page, { state: st(f.state) }) })
  })
  /* signed up the wrong way: Service Program (or other) -> guest. Registration Type and Volunteering change on the sign-up;
     their job seats are freed (Declined, nothing deleted). Undo and "Recently changed" put everything back. */
  const toGuest = (p: Person, withVol: boolean) => run(async () => {
    const prevType = p.type, prevVol = (p as Person & { _vol: boolean })._vol
    const type = withVol ? "Guest - Volunteer" : "Guest"
    const r = await p.page.updateByKey({ properties: { regType: st(type), volunteering: { type: "checkbox", checkbox: withVol } } as never })
    if (r.status === "error") { fail("change to guest", r.error); return }
    const freed: { s: Seat; state: string }[] = []
    for (const sx of seatList.filter(x => x.personId === p.id)) if (await upd(sx, { state: st("Declined") }, "free the seats")) freed.push({ s: sx, state: sx.state })
    const label = withVol ? "guest who volunteers" : "guest only"
    const restore = async () => {
      await W(p.page, { regType: prevType ? st(prevType) : { type: "select", select: null }, volunteering: { type: "checkbox", checkbox: prevVol } })
      for (const f of freed) await W(f.s.page, { state: st(f.state) })
    }
    push(`${first(p.name)} → ${label}`, async () => { await restore(); saveRecentRemove(p.id) })
    saveRecent([{ pid: p.id, name: p.name, to: label, prevType, prevVol, seats: freed.map(f => ({ id: f.s.id, state: f.state })), at: new Date().toISOString() }, ...recent.filter(x => x.pid !== p.id)])
    setInsp(null)
    setMsg({ tone: "info", text: `${p.name} is now a ${label}. ${freed.length} job seat${freed.length === 1 ? "" : "s"} freed (kept as Declined, nothing deleted). Undo, or "Recently changed" below, puts it back.` })
  })
  const saveRecentRemove = (pid: string) => setRecent(cur => { const n = cur.filter(x => x.pid !== pid); store.set(recentKey, JSON.stringify(n)); return n })
  const restoreRecent = (rc: Recent) => run(async () => {
    const p = P.get(rc.pid)
    if (!p) { setMsg({ tone: "attn", text: `Could not find ${rc.name}'s sign-up for this class any more.` }); return }
    const r = await p.page.updateByKey({ properties: { regType: rc.prevType ? st(rc.prevType) : { type: "select", select: null }, volunteering: { type: "checkbox", checkbox: rc.prevVol } } as never })
    if (r.status === "error") { fail("put the status back", r.error); return }
    let back = 0
    for (const sv of rc.seats) { const sx = seatAll.find(x => x.id === sv.id); if (sx && await upd(sx, { state: st(sv.state) }, "put the seat back")) back++ }
    saveRecentRemove(rc.pid)
    setMsg({ tone: "done", text: `${rc.name} is back as ${rc.prevType || "before"}${back ? `, with ${back} job seat${back === 1 ? "" : "s"}` : ""}.` })
  })
  const handOver = (p: Person, toId: string) => run(async () => {
    const to = P.get(toId); if (!to) return
    /* every live seat moves, the morning meeting included: the new person takes the same jobs and days */
    const mine = seatList.filter(s => s.personId === p.id)
    const done: { s: Seat; state: string; pg: NotionPage | null }[] = []
    for (const s of mine) {
      const a = AR.get(s.areaId); if (!a) continue
      if (!(await upd(s, { state: st("Swapped"), takenOver: { type: "relation", relation: [{ id: rawId(to.page) }] } }, "hand over"))) continue
      const pg = await addSeat(a, to, s.role === "Lead" ? "Lead" : "Helper", { phase: s.phase, days: s.days, notes: s.notes || undefined })
      done.push({ s, state: s.state, pg })
    }
    if (done.length) push(`${first(p.name)} → ${first(to.name)}`, async () => { for (const d of done) { if (d.pg) await W(d.pg, { state: st("Declined") }); await W(d.s.page, { state: st(d.state), takenOver: { type: "relation", relation: [] } }) } })
    setMsg({ tone: "done", text: `${to.name} takes over ${done.length} seat${done.length === 1 ? "" : "s"} from ${p.name} (same jobs and days).` })
    setInsp(null)
  })
  const sopToggle = (a: Area) => run(async () => {
    const o = a.sopIds.map(id => SOP.get(id)).find(Boolean); if (!o) { setMsg({ tone: "wait", text: "No SOP linked to this crew yet." }); return }
    const r = await o.page.updateByKey({ properties: { checked: dateProp(o.checked ? null : todayIso()) } as never })
    if (r.status === "error") fail("mark the SOP", r.error)
  })
  const prepareLetters = (a: Area) => run(async () => {
    const list = seatsOf(a.id); let ok = 0; const now = new Set(drafted)
    for (const s of list) {
      const p = P.get(s.personId); if (!p || !event) continue
      const subject = `${event.name} — your service: ${a.name}`
      if (now.has(p.id + "|" + subject)) continue
      now.add(p.id + "|" + subject)
      const props: Record<string, unknown> = {
        title: { type: "title", title: [{ plainText: subject }] }, status: st("Needs approval"), letterType: st("Confirmation"),
        event: { type: "relation", relation: [{ id: rawId(event.page) || dash(event.id) }] },
        participation: { type: "relation", relation: [{ id: rawId(p.page) }] },
      }
      if (p.email) props.toEmail = { type: "email", email: p.email.split(/[,\s]+/)[0] }
      const r = await createPage({ parent: comms, properties: props as never })
      if (r.status === "error") { fail(`prepare ${p.name}'s letter`, r.error); continue }
      ok++
      if (s.state === "Preset") await upd(s, { state: st("Confirmed") }, "confirm")
    }
    setMsg({ tone: "done", text: `${ok} confirmation${ok === 1 ? "" : "s"} drafted in Communications as “Needs approval”. Nothing was sent.` })
  })
  const setNotified = (pid: string, v: boolean) => run(async () => { for (const s of covers.filter(c => c.personId === pid)) await upd(s, { notified: { type: "checkbox", checkbox: v } }, "mark notified") })
  const autoFill = () => run(async () => {
    const used = new Set(dayCovers.map(s => s.personId)); let n = 0; const made: NotionPage[] = []
    const vols = servers.filter(p => p.tag === "V" && inHouse(p, day) && !gone(p.status) && !jobsOf(p.id).length && !used.has(p.id))
    for (const a of teamsNow) {
      const have = seatsOf(a.id).filter(s => inHouse(P.get(s.personId)!, day)).length + dayCovers.filter(s => s.areaId === a.id).length
      let need = Math.max(0, 1 + a.mn - have)
      while (need-- > 0 && vols.length) { const v = vols.shift()!; const pg = await addSeat(a, v, "Helper", { days: isoOf(start + day), notes: "On call (one day)" }); if (pg) { made.push(pg); n++ } }
    }
    if (made.length) push(`${made.length} on call for ${fmt(day)}`, async () => { for (const pg of made) await W(pg, { state: st("Declined") }) })
    setMsg({ tone: n ? "done" : "info", text: n ? `${n} volunteer${n === 1 ? "" : "s"} put on call for ${fmt(day)}. Tell each one (On call list).` : "No gaps that free volunteers can fill on this day." })
  })
  const setMeet = (d: number, pid: string) => run(async () => {
    if (!meetArea) return
    const p = P.get(pid); if (!p) return
    const iso = isoOf(start + d)
    const old = seatList.filter(s => s.areaId === meetArea.id && s.days === iso)
    for (const s of old) await upd(s, { state: st("Declined") }, "change the leader")
    const pg = await addSeat(meetArea, p, "Lead", { phase: "dur", days: iso, notes: "Morning meeting leader" })
    if (pg) push(`${first(p.name)} leads the morning meeting ${fmt(d)}`, async () => { await W(pg, { state: st("Declined") }); for (const s of old) await W(s.page, { state: st("Confirmed") }) })
    setSelP(null); setMeetPick(null)
  })
  const clearMeet = (d: number) => run(async () => {
    if (!meetArea) return
    const iso = isoOf(start + d)
    const old = seatList.filter(s => s.areaId === meetArea.id && s.days === iso)
    const done: Seat[] = []
    for (const s of old) if (await upd(s, { state: st("Declined") }, "remove the leader")) done.push(s)
    if (done.length) push(`no leader ${fmt(d)}`, async () => { for (const s of done) await W(s.page, { state: st("Confirmed") }) })
    setMeetPick(null)
  })

  /* ---------- drag & drop (mouse) + tap to place (tablet) ---------- */
  const dragStart = (pid: string, from: string | null) => (e: RDragEvent) => {
    dragRef.current = { pid, from }
    try {
      e.dataTransfer.setData("text/plain", pid); e.dataTransfer.effectAllowed = "move"
      if (ghost.current) { ghost.current.textContent = P.get(pid)?.name ?? ""; e.dataTransfer.setDragImage(ghost.current, 14, 14) }
    } catch { /* ignore */ }
    window.setTimeout(() => setDragging({ pid, from }), 0)
  }
  const dragEnd = () => { setDragging(null); setOver(null); setOverSeat(null); dragRef.current = null }
  const allow = (e: RDragEvent) => e.preventDefault()

  /* ---------- the crews for this phase ---------- */
  const teamsNow = crewAreas.filter(a => a.when.includes(phase))
  const ql = q.trim().toLowerCase()
  let covered = 0, total = 0, needSeats = 0, presets = 0, overN = 0
  type TeamView = { a: Area; ok: boolean; open: boolean; chip: string; chipCls: string; seatsV: SeatView[]; cls: string }
  type SeatView = { key: string; cls: string; bg: string; txt: string; star: boolean; pid: string | null; seat: Seat | null; kind: "lead" | "help"; aria: string; pop: [string, string, string?][]; dragOk: boolean; from: string | null }
  const popFor = (p: Person): [string, string, string?][] => {
    const L: [string, string, string?][] = [["", p.name], ["pm", `${KIND[p.tag]} · ${fmt(p.a)} – ${fmt(p.d)}`]]
    if (p.note) L.push(["pw", "Note: " + p.note])
    if (lateFlag(p)) L.push(["pw", `Arrives ${fmt(p.a)} · after the day before class`])
    const u = usualText(p)
    L.push(["ph", "Usually serves"])
    if (u.length) u.slice(0, 3).forEach(x => L.push(["hi", x, AR.get(histOf(p).usual.find(id => x.startsWith(AR.get(id)?.name ?? "\u0000")) ?? "")?.tint ?? "#fff"]))
    else L.push(["pm", p.first ? "First time" : "Not recorded"])
    return L
  }
  const views: TeamView[] = teamsNow.map(a => {
    const listAll = seatsOf(a.id)
    const list = dayMode ? listAll.filter(s => inHouse(P.get(s.personId)!, day)) : listAll
    const away = dayMode ? listAll.filter(s => !inHouse(P.get(s.personId)!, day)) : []
    const covs = dayMode ? dayCovers.filter(s => s.areaId === a.id) : []
    const leadX = list.find(s => s.role === "Lead")
    const hasLead = !!leadX || covs.some(s => s.role === "Lead")
    const helpers = list.filter(s => s.role !== "Lead").length + covs.filter(s => s.role !== "Lead").length
    const maxTotal = 1 + a.mx
    const isOpenTeam = false
    const ok = hasLead && helpers >= a.mn
    if (!isOpenTeam) { total++; if (ok) covered++ }
    needSeats += (!hasLead ? 1 : 0) + Math.max(0, a.mn - helpers)
    presets += list.filter(s => s.state === "Preset").length
    const n = list.length + covs.length
    let chip: string, chipCls: string
    if (!hasLead) { chip = away.some(s => s.role === "Lead") ? "lead away" : "needs lead"; chipCls = "chip c-need" }
    else if (helpers < a.mn) { chip = `needs ${a.mn - helpers}`; chipCls = "chip c-need" }
    else if (n > maxTotal) { chip = `+${n - maxTotal} extra`; chipCls = "chip c-extra" }
    else if (n === maxTotal) { chip = "full"; chipCls = "chip c-full" }
    else { chip = "covered"; chipCls = "chip c-ok" }
    const isOver = n > maxTotal; if (isOver) overN++
    const sv: SeatView[] = []
    const filled = (s: Seat, idx: number, isLead: boolean): SeatView => {
      const p = P.get(s.personId)!
      let cls = "st" + (s.state === "Preset" ? " pre" : "") + (isLead ? " lead" : "") + (idx >= maxTotal ? " xtra" : "")
      if (ql && p.name.toLowerCase().includes(ql)) cls += " hit"
      if (insp === p.id) cls += " selp"
      const key = `${a.id}|${isLead ? "lead" : "help"}|${p.id}|${s.id}`
      if (overSeat === key) cls += " ov sw"
      if (dragging?.pid === p.id) cls += " src"
      return { key, cls, bg: bgOf(p.id), txt: initials(p.name), star: isLead, pid: p.id, seat: s, kind: isLead ? "lead" : "help", dragOk: true, from: s.id,
        aria: `${p.name}${isLead ? ", lead of " : ", in "}${a.name}${s.state === "Preset" ? ", preset" : ""}`,
        pop: [...popFor(p), ...(s.state === "Preset" ? [["pm", "Preset · not confirmed yet"] as [string, string]] : []), ...(s.days ? [["pm", "Days: " + s.days] as [string, string]] : [])] }
    }
    const awayV = (s: Seat, isLead: boolean): SeatView => {
      const p = P.get(s.personId)!
      return { key: `${a.id}|away|${p.id}|${s.id}`, cls: "st away", bg: bgOf(p.id), txt: initials(p.name), star: isLead, pid: p.id, seat: s, kind: "help", dragOk: false, from: null,
        aria: `${p.name} is not in the house on ${fmt(day)}`, pop: [["", p.name], ["pw", `Not here ${fmt(day)} · here ${fmt(p.a)} – ${fmt(p.d)}`], ["pm", "Add a volunteer for this day"]] }
    }
    const covV = (s: Seat): SeatView => {
      const p = P.get(s.personId)!
      return { key: `${a.id}|cov|${p.id}|${s.id}`, cls: "st cov" + (dragging?.pid === p.id ? " src" : ""), bg: bgOf(p.id), txt: initials(p.name), star: false, pid: p.id, seat: s, kind: "help", dragOk: true, from: "cov:" + s.id,
        aria: `${p.name} covers ${a.name} on ${fmt(day)}`, pop: [["", p.name], ["pm", `Covers ${a.name} on ${fmt(day)} only`], ["pm", s.notified ? "Notified" : "Not notified yet"]] }
    }
    const awayLead = away.find(s => s.role === "Lead")
    if (!leadX && awayLead) sv.push(awayV(awayLead, true))
    else if (leadX) sv.push(filled(leadX, 0, true))
    else {
      const key = `${a.id}|lead|`
      sv.push({ key, cls: "st e-lead" + (overSeat === key ? " ov jn" : ""), bg: "#fff5fa", txt: "+", star: true, pid: null, seat: null, kind: "lead", dragOk: false, from: null, aria: `Empty lead seat: ${a.lead}`, pop: [["", `${a.lead} · lead seat`], ["pm", "Fill this first"]] })
    }
    const others = list.filter(s => s !== leadX)
    others.forEach((s, i) => sv.push(filled(s, 1 + i, s.role === "Lead")))
    covs.forEach(s => sv.push(covV(s)))
    away.filter(s => s.role !== "Lead").forEach(s => sv.push(awayV(s, false)))
    const takes = !leadX && covs.some(s => s.role === "Lead") ? 1 : 0
    for (let i = others.length + covs.length - takes; i < a.mx; i++) {
      const needed = i < a.mn, key = `${a.id}|help|e${i}`
      sv.push({ key, cls: "st " + (needed ? "e-need" : i < a.ideal ? "e-opt" : "e-max") + (overSeat === key ? " ov jn" : ""), bg: "#fff", txt: "+", star: false, pid: null, seat: null, kind: "help", dragOk: false, from: null,
        aria: `${needed ? "Needed seat" : i < a.ideal ? "Ideal seat" : "Extra seat if needed"} in ${a.name}`, pop: [["", needed ? "Needed seat" : i < a.ideal ? "Ideal crew" : "Up to max · only if needed"], ["pm", a.name]] })
    }
    const hasHit = !!ql && [...list, ...covs].some(s => P.get(s.personId)!.name.toLowerCase().includes(ql))
    let cls = "tm" + (!ok && !isOpenTeam ? " need" : "")
    if (over === a.id || tinsp === a.id) cls += " over"
    else if ((dragging || selP) && !ok && !isOpenTeam) cls += " tgt"
    if (landed === a.id) cls += " landed"
    if ((lens === "gaps" && (ok || isOpenTeam)) || (ql && !hasHit) || (lens === "pre" && !list.some(s => s.state === "Preset")) || (lens === "over" && !isOver) || (coreOnly && !a.core)) cls += " dim"
    return { a, ok, open: isOpenTeam, chip, chipCls, seatsV: sv, cls }
  })
  const secList = (["kd", "hb", "sv"] as Sec[]).map(k => {
    const ts = views.filter(v => v.a.sec === k)
    const nT = ts.filter(v => !v.open).length, nOk = ts.filter(v => v.ok && !v.open).length
    const nNeed = ts.reduce((m, v) => m + (v.seatsV.some(s => s.cls.includes("e-lead")) ? 1 : 0) + v.seatsV.filter(s => s.cls.includes("e-need")).length, 0)
    return { k, ts, sum: `${nOk}/${nT} covered${nNeed ? ` · ${nNeed} seat${nNeed === 1 ? "" : "s"} needed` : ""}` }
  }).filter(s => s.ts.length)

  /* ---------- people list on the right ---------- */
  const here = servers.filter(p => present(p) && !gone(p.status))
  const busyP = (pid: string) => jobsOf(pid).length > 0 || (dayMode && coverOf(pid).length > 0)
  const free = here.filter(p => !busyP(p.id) && p.tag !== "T" && p.tag !== "L")
  const notes = here.filter(p => p.note && !busyP(p.id))
  const late = here.filter(p => lateFlag(p))
  const missN = here.filter(p => p.miss.length).length
  const ocMap = new Map<string, Seat[]>()
  for (const s of covers) { const d = coverDay(s)!; if (d < w0 || d > w1) continue; ocMap.set(s.personId, [...(ocMap.get(s.personId) ?? []), s]) }
  const toNotify = [...ocMap.entries()].filter(([, l]) => l.some(s => !s.notified)).length
  const poolList = here
    .filter(p => pool === "all" || pool === "oc" ? true : pool === "V" ? p.tag === "V" : p.tag !== "V")
    .filter(p => !onlyFree || !busyP(p.id))
    .filter(p => lens !== "free" || (p.tag !== "T" && p.tag !== "L"))
    .filter(p => !ql || p.name.toLowerCase().includes(ql))
    .filter(p => lens === "notes" ? !!p.note : lens === "late" ? lateFlag(p) : lens === "miss" ? p.miss.length > 0 : true)
    .sort((x, y) => (y.note ? 1 : 0) - (x.note ? 1 : 0) || x.name.localeCompare(y.name))
  const gonePeople = everyone.filter(p => gone(p.status) && (p.tag !== "V" || (p as Person & { _vol: boolean })._vol))
  const flagsOf = (p: Person) => {
    const f: [string, string][] = []
    if (p.note) f.push(["fl f-note", "Read note"])
    if (p.miss.length) f.push(["fl f-miss", "missing: " + p.miss.join(", ")])
    if (p.status === "Pending") f.push(["fl f-late", "pending"])
    if (p.first) f.push(["fl f-new", "first time"])
    if (lateFlag(p)) f.push(["fl f-late", "arrives " + fmt(p.a)])
    if (earlyFlag(p)) f.push(["fl f-late", "leaves " + fmt(p.d)])
    jobsOf(p.id).forEach(s => f.push(["fl f-job", (AR.get(s.areaId)?.name ?? "") + (s.role === "Lead" ? " ★" : "")]))
    if (dayMode) coverOf(p.id).forEach(s => f.push(["fl f-job", "covers " + AR.get(s.areaId)?.name]))
    const u = usualText(p); if (!jobsOf(p.id).length && u.length) f.push(["fl f-last", "usually: " + u[0]])
    return f
  }

  /* ---------- spark line: service people in the house per day ---------- */
  const spark = useMemo(() => {
    const cs: { d: number; c: number }[] = []
    for (let d = preStart; d <= postEnd; d++) cs.push({ d, c: servers.filter(p => p.tag !== "V" && !gone(p.status) && inHouse(p, d)).length })
    const mx = Math.max(1, ...cs.map(x => x.c))
    return cs.map(x => ({ ...x, h: Math.max(10, Math.round(100 * x.c / mx)) }))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [servers, preStart, postEnd, start])

  /* ---------- morning meeting ---------- */
  const meetSeats = meetArea ? seatList.filter(s => s.areaId === meetArea.id && ISO_DAY.test(s.days)) : []
  const meetDays = Array.from({ length: N + 1 }, (_, d) => ({ d, who: meetSeats.find(s => s.days === isoOf(start + d)) }))

  /* ---------- the zoomed crew ---------- */
  const zA = tinsp ? AR.get(tinsp) ?? null : null
  const zRef = useRef<HTMLElement | null>(null)
  useEffect(() => { if (zA) zRef.current?.focus() }, [zA?.id])

  /* ---------- inspector ---------- */
  const ip = insp ? P.get(insp) ?? null : null

  const todayRel = dayNum(todayIso()) - start
  const loading = !event || psnap.status === "loading" || ssnap.status === "loading" || asnap.status === "loading"
  const errors = [psnap, ssnap, asnap, osnap, hsnap1, hsnap2, hsnap3, csnap].filter(s => s.status === "error").map(s => (s as { error: { message: string } }).error.message)

  const lensDefs: [string, string | number, string, boolean, string][] = [
    ["all", covered === total ? `All ${total}` : `${covered}/${total}`, dayMode ? " covered today" : " teams covered", false, "All teams. Covered = lead plus minimum crew."],
    ["gaps", needSeats, " seats needed", needSeats > 0, "Highlights teams still missing their lead or minimum crew"],
    ["over", overN, " overfilled", overN > 0, "Teams with more people than their maximum"],
    ["free", free.length, " no job yet", false, "Shows them in the list on the right"],
    ["notes", notes.length, " notes", notes.length > 0, "People who wrote a note on their sign-up"],
    ["late", late.length, " late", late.length > 0, "Service people arriving after the day before class"],
    ["miss", missN, " missing info", missN > 0, "Still owe dates, meals, waiver or fit-to-serve confirmation"],
    ["pre", presets, " presets", false, "Seats suggested from last time · confirm or change"],
    ["oc", toNotify, " to notify", toNotify > 0, "On-call list: volunteers covering single days"],
  ]
  const pickLens = (k: string) => {
    const off = lens === k
    if (k === "free") { setLens(off ? "all" : "free"); setPool(off ? "S" : "all"); setOnlyFree(true) }
    else if (k === "oc") { setLens(off ? "all" : "oc"); setPool(off ? "S" : "oc") }
    else if (k === "notes" || k === "late" || k === "miss") { setLens(off ? "all" : k); setPool(off ? "S" : "all"); setOnlyFree(false) }
    else setLens(off ? "all" : k)
  }

  /* drag hint (what will happen on drop) */
  const hint = (() => {
    const d = dragging; if (!d) return null
    const p = P.get(d.pid); if (!p) return null
    const srcSeat = d.from && !d.from.startsWith("cov:") ? regular.find(s => s.id === d.from) : null
    const srcA = srcSeat ? AR.get(srcSeat.areaId) : null
    if (dayMode && (!d.from || d.from.startsWith("cov:")) && (overSeat || over)) { const a = AR.get((overSeat ?? over)!.split("|")[0]); return a ? ["COVER", "#99f6e4", `${first(p.name)} covers ${a.name} on ${fmt(day)} only`] : null }
    if (overSeat) {
      const [aid, kind, target] = overSeat.split("|"); const a = AR.get(aid); if (!a) return null
      if (target === d.pid) return ["SAME", "#e3dcf6", `That is ${first(p.name)}’s own seat`]
      if (!target || target.startsWith("e")) return ["JOIN", "#ddd6fe", kind === "lead" ? `${first(p.name)} becomes ${a.lead.toLowerCase()} of ${a.name}` : `${first(p.name)} joins ${a.name}`]
      const t = P.get(target)
      return srcA ? ["SWAP", "#fde68a", `${first(p.name)} swaps with ${first(t?.name ?? "")} · ${first(t?.name ?? "")} moves to ${srcA.name}`] : ["JOIN", "#ddd6fe", `${first(p.name)} takes this seat · ${first(t?.name ?? "")} stays in ${a.name}`]
    }
    if (over && AR.get(over)) { const a = AR.get(over)!; const hasL = seatsOf(over).some(s => s.role === "Lead"); return ["ADD", "#ddd6fe", `${first(p.name)} joins ${a.name}${!hasL ? ` as ${a.lead.toLowerCase()}` : ""}${srcA && srcA.id !== over ? ` · leaves ${srcA.name}` : ""}`] }
    return ["DRAG", "#e3dcf6", `Drop on a seat to swap, an empty seat to join, a card to add${srcA ? `, or the list to take ${first(p.name)} off ${srcA.name}` : ""}`]
  })()

  /* Boards cannot download files inside Notion; the printable lists live on a Notion page that Notion can print or export as PDF. */
  const doPdf = () => { void openPage(NotionPage.fromKey("printouts"), { mode: "center_peek" }).then(r => { if (r.status === "error") setMsg({ tone: "wait", text: `Could not open the printable lists: ${r.error.message}` }) }) }

  /* ================= render ================= */
  return (
    <div className={`board jb2 ${dragging ? "drag" : ""} ${zA ? "zopen" : ""} ${busy ? "busyc" : ""}`}>
      <div className="ghost" ref={ghost} aria-hidden="true">Name</div>

      {/* ---------- header ---------- */}
      <header style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 16px", borderBottom: "1px solid #ece6fb" }}>
        <h1 style={{ margin: 0, fontSize: 18, fontWeight: 800, padding: "6px 0" }}>Job assignment board</h1>
        <div style={{ flex: "1 1 200px" }} />
        {ev.select}
        <button className="btn g" onClick={doPdf} title="Opens the printable crew list in Notion: ••• → Print, or Export → PDF">🖨 Print / PDF</button>
        <FeedbackButton board="Job board" eventName={event?.name} />
      </header>
      <div className="po print-only">{event?.name} · service board · {fmt(dayMode ? day : w0)}</div>
      {errors.map((e, i) => <div key={i} className="msg attn" role="alert">Could not load: {e}</div>)}
      {msg && <div className={`msg ${msg.tone}`} role="status">{msg.text}</div>}
      {loading ? <div className="loading">Loading the service board…</div> : <>

      {/* ---------- phase, day scrubber ---------- */}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <div role="group" aria-label="Phase" style={{ display: "flex", border: "1px solid #d6ccf2", borderRadius: 8, overflow: "hidden" }}>
          {(["pre", "dur", "post"] as Ph[]).map(ph => (
            <button key={ph} className={"seg" + (phase === ph ? " on" : "")} onClick={() => { setPhase(ph); setInsp(null); setSelP(null); setTinsp(null); if (dayMode && (day < WIN[ph][0] || day > WIN[ph][1])) setDay(WIN[ph][0]) }}>
              {PH_LABEL[ph]} · {fmt(WIN[ph][0])}–{fmt(WIN[ph][1])}
            </button>
          ))}
        </div>
        <div role="group" aria-label="Date view" style={{ display: "flex", border: "1px solid #d6ccf2", borderRadius: 8, overflow: "hidden" }}>
          <button className={"seg" + (dayMode ? "" : " on")} onClick={() => setMode("phase")}>Whole phase</button>
          <button className={"seg" + (dayMode ? " on" : "")} onClick={() => { setMode("day"); if (day < w0 || day > w1) setDay(w0) }}>Day by day</button>
        </div>
        <button className="btn g" onClick={() => goDay(todayRel)}>Today</button>
        <button className="btn g" onClick={() => goDay((dayMode ? day : w0 + 1) - 1)} aria-label="Previous day" style={{ padding: "4px 9px" }}>‹</button>
        <div style={{ flex: "1 1 300px", minWidth: 260, display: "flex", flexDirection: "column", gap: 1 }}>
          <div className="spark">{spark.map(b => {
            const ph = phaseOfDay(b.d)
            return <button key={b.d} className={`sp ${({ pre: "pb", dur: "pd", post: "pa" })[ph]}${ph === phase ? " act" : ""}${dayMode && b.d === day ? " on" : ""}`} style={{ height: `${b.h}%` }} onClick={() => goDay(b.d)} aria-label={`${fmt(b.d)}: ${b.c} service people here`} title={`${fmt(b.d)}: ${b.c} service people here`} />
          })}</div>
          <input type="range" min={preStart} max={postEnd} step={1} value={dayMode ? day : Math.round((w0 + w1) / 2)} onChange={e => goDay(Number(e.target.value))} aria-label="Pick a day" style={{ width: "100%", margin: 0, height: 14, accentColor: "#5b2bc4" }} />
          <div className="phl">
            <span className={phase === "pre" ? "act" : ""} style={{ flex: -preStart }}>Before</span>
            <span className={phase === "dur" ? "act" : ""} style={{ flex: N + 1 }}>During</span>
            <span className={phase === "post" ? "act" : ""} style={{ flex: postEnd - N }}>After</span>
          </div>
        </div>
        <button className="btn g" onClick={() => goDay((dayMode ? day : w0 - 1) + 1)} aria-label="Next day" style={{ padding: "4px 9px" }}>›</button>
        <div style={{ minWidth: 150, lineHeight: 1.2 }}>
          <div style={{ fontSize: 13, fontWeight: 700 }}>{dayMode ? `${WK[dt(day).getUTCDay()]}, ${fmt(day)}` : "Whole phase"}</div>
          <div style={{ fontSize: 10.5, color: "#5d4f8a" }}>{dayMode ? `${servers.filter(p => p.tag !== "V" && !gone(p.status) && inHouse(p, day)).length} service people here` : `${fmt(w0)} – ${fmt(w1)}`}</div>
        </div>
      </div>

      {/* ---------- lenses ---------- */}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
        {lensDefs.map(f => <button key={f[0]} className={"lz" + (lens === f[0] ? " on" : f[3] ? (f[0] === "over" ? " wo" : " w") : "")} onClick={() => pickLens(f[0])} aria-pressed={lens === f[0]} title={f[4]}><b>{f[1]}</b>{f[2]}</button>)}
        <div style={{ flex: "1 1 10px" }} />
        <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Find a person…" aria-label="Find a person" style={{ font: "inherit", fontSize: 13, padding: "6px 10px", border: "1px solid #d6ccf2", borderRadius: 8, width: 150, minHeight: 34, color: "#2a1b5e" }} />
        <button className="btn g" onClick={() => void doUndo()} disabled={!undo.length || busy} title={undo.length ? "Undo: " + undo[undo.length - 1].label : ""}>Undo{undo.length ? ` (${undo.length})` : ""}</button>
        <button className="btn" onClick={() => void confirmAll()} disabled={busy}>Confirm presets</button>
      </div>
      {dayMode && (
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, padding: "6px 12px", borderRadius: 8, background: "#e6faf6", border: "1px solid #9ee6d8", fontSize: 12.5, color: "#0f5f55" }}>
          <span><b>Day view · {fmt(day)}:</b> faded seats are people not in the house that day. Adding someone from the list covers <b>this day only</b> (teal dot, on-call list). Moving people between seats changes the whole phase.</span>
          <div style={{ flex: "1 1 10px" }} />
          <button className="btn" onClick={() => void autoFill()} disabled={busy} style={{ background: "#0f9d8a", borderColor: "#0f9d8a" }}>Fill gaps with free volunteers</button>
        </div>
      )}
      {hint && (
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "7px 12px", borderRadius: 8, background: "#2a1b5e", color: "#fff", fontSize: 13 }}>
          <span style={{ fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 999, background: hint[1], color: "#2a1b5e" }}>{hint[0]}</span><span>{hint[2]}</span>
        </div>
      )}
      {selP && (
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "6px 12px", borderRadius: 8, background: "#5b2bc4", color: "#fff", fontSize: 13 }}>
          <span>Placing <b>{P.get(selP)?.name}</b> · tap a team card (fills the lead first){meetArea && phase === "dur" ? " or a morning-meeting day" : ""}</span>
          <div style={{ flex: 1 }} />
          <button className="btn g" onClick={() => setSelP(null)} style={{ minHeight: 28, padding: "3px 10px" }}>Cancel</button>
        </div>
      )}

      {/* ---------- crews + people ---------- */}
      <div className="jb2-main" style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
        <div style={{ flex: "1 1 auto", minWidth: 0, display: "flex", flexDirection: "column", gap: 8 }}>
          {!teamsNow.length && <div className="empty">No crews are marked for “{PH_LABEL[phase]}” in Service Areas (field “When”).</div>}
          {secList.map(g => {
            const isC = !!collapsed[g.k]
            return (
              <section key={g.k} className={`sx sx-${g.k}`}>
                <button className="sxh" onClick={() => setCollapsed(c => ({ ...c, [g.k]: !c[g.k] }))} aria-expanded={!isC}>
                  <span className="ar">{isC ? "▸" : "▾"}</span><i className="mk" style={{ background: SEC_MK[g.k] }} /><b>{SECS[g.k][0]}</b><span className="sd">{SECS[g.k][1]}</span><span className="cv">{g.sum}</span>
                </button>
                {!isC && (
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(188px, 1fr))", gap: 7 }}>
                    {g.ts.map(v => {
                      const a = v.a, sentN = seatsOf(a.id).filter(s => drafted.has(s.personId + "|" + `${event?.name} — your service: ${a.name}`)).length
                      return (
                        <section key={a.id} className={v.cls}
                          onDragOver={allow}
                          onDragEnter={() => over !== a.id && setOver(a.id)}
                          onDragLeave={e => { if ((e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) return; if (over === a.id) setOver(null) }}
                          onDrop={e => { e.preventDefault(); const d = dragRef.current; if (d) void place(d.pid, a.id, d.from) }}>
                          <button className="th" onClick={(e: RMouseEvent) => { if (selP) void place(selP, a.id, null); else { setTinsp(a.id); setInsp(null); setZo([e.clientX, e.clientY]) } }} aria-label={`${a.name}, ${v.chip}${selP ? `. Place ${P.get(selP)?.name} here` : ""}`}>
                            <span className="ic" style={{ background: a.tint }}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={a.icon} /></svg></span>
                            <span className="tn"><b>{a.name}</b><span className="ts"><span className={v.chipCls}>{v.chip}</span>{sentN > 0 && <> <span className="chip c-full">{sentN === seatsOf(a.id).length ? "drafted" : `${sentN} drafted`}</span></>} {a.covers}</span></span>
                          </button>
                          <div className="seats">
                            {v.seatsV.map(s => (
                              <span key={s.key} className={s.cls} role="button" tabIndex={0} style={{ background: s.bg }} draggable={s.dragOk}
                                onDragStart={s.dragOk && s.pid ? dragStart(s.pid, s.from) : undefined} onDragEnd={dragEnd}
                                onDragOver={e => { e.preventDefault(); e.stopPropagation() }}
                                onDragEnter={e => { e.stopPropagation(); if (overSeat !== s.key) { setOverSeat(s.key); setOver(a.id) } }}
                                onDragLeave={e => { if ((e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) return; if (overSeat === s.key) setOverSeat(null) }}
                                onDrop={e => { e.preventDefault(); e.stopPropagation(); const d = dragRef.current; if (d) void place(d.pid, a.id, d.from, s.kind, s.pid) }}
                                onClick={() => { if (s.pid) { setInsp(s.pid); setTinsp(null) } else if (selP) void place(selP, a.id, null, s.kind, null) }}
                                onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (s.pid) setInsp(s.pid); else if (selP) void place(selP, a.id, null, s.kind, null) } }}
                                aria-label={s.aria}>
                                {s.txt}{s.star && <i className="star">★</i>}
                                <span className="pop" aria-hidden="true">{s.pop.map((l, i) => <span key={i} className={l[0]}>{l[0] === "hi" && <i className="dt" style={{ background: l[2] ?? "transparent" }} />}{l[1]}</span>)}</span>
                              </span>
                            ))}
                          </div>
                        </section>
                      )
                    })}
                  </div>
                )}
              </section>
            )
          })}
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 14px", fontSize: 11, color: "#5d4f8a" }}>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontWeight: 600, color: "#2a1b5e" }}><input type="checkbox" checked={coreOnly} onChange={() => setCoreOnly(!coreOnly)} /> Core jobs only</label>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>{(["S", "V", "T", "L"] as Tag[]).map(t => <span key={t} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><i style={{ width: 11, height: 11, borderRadius: "50%", background: ROLE_C[t][0], display: "inline-block" }} />{({ S: "Service", V: "Volunteer", T: "Staff", L: "Local" })[t]}</span>)} · darker = usually leads</span>
            <span>Click a team’s title to zoom in: names, days, SOP and confirmations</span>
            <span style={{ display: "inline-flex", flexWrap: "wrap", gap: "4px 10px", alignItems: "center", color: "#4a4466" }}><b style={{ fontWeight: 700 }}>Colours:</b>
              {[["#f9c6df", "needs attention"], ["#ffd9a8", "waiting / check"], ["#bfeccf", "done / ready"], ["#cfe2ff", "information"], ["#ddd8e6", "cancelled / away"], ["#5b2bc4", "selected"]].map(([c, l]) => <span key={l}><i style={{ display: "inline-block", width: 10, height: 10, borderRadius: 3, background: c, verticalAlign: -1 }} /> {l}</span>)}
            </span>
            <span>★ lead · solid ring = needed · dashed = ideal · dotted = up to max · gold dashed = preset · teal dot = covers one day · faded = not in the house that day</span>
          </div>

          {meetArea && phase === "dur" && (
            <section style={{ border: "1px solid #e3dcf6", borderRadius: 12, padding: "7px 9px", display: "flex", flexDirection: "column", gap: 6, background: "#faf8ff" }}>
              <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}><b style={{ fontSize: 12.5 }}>Morning meeting leaders</b><span style={{ fontSize: 11, color: "#5d4f8a" }}>30 min each class day · a privilege people sign up for · tap a day to type a name, or drag one in</span><span style={{ marginLeft: "auto", fontSize: 11, fontWeight: 700, color: "#5b2bc4" }}>{meetDays.filter(m => m.who).length} of {meetDays.length} days taken</span></div>
              <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                {meetDays.map(m => {
                  const who = m.who ? P.get(m.who.personId) : null
                  return (
                    <button key={m.d} className={"md" + (who ? " f" : "") + (over === "m" + m.d ? " over" : "")}
                      onClick={() => { if (selP) void setMeet(m.d, selP); else setMeetPick(m.d) }}
                      onDragOver={allow} onDragEnter={() => setOver("m" + m.d)} onDragLeave={e => { if ((e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) return; if (over === "m" + m.d) setOver(null) }}
                      onDrop={e => { e.preventDefault(); const d = dragRef.current; if (d) void setMeet(m.d, d.pid); dragEnd() }}
                      aria-label={`Morning meeting ${fmt(m.d)}: ${who?.name ?? "open"}`}>
                      <b>{WK[dt(m.d).getUTCDay()]} {dt(m.d).getUTCDate()}</b><span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{who?.name ?? "open +"}</span>
                    </button>
                  )
                })}
              </div>
              {meetPick != null && (() => {
                const cur = meetDays.find(m => m.d === meetPick)?.who
                const curP = cur ? P.get(cur.personId) : null
                const people = servers.filter(p => inHouse(p, meetPick) && !gone(p.status)).map(p => ({ id: p.id, name: p.name, sub: p.tag === "V" ? "volunteer" : p.type || "" }))
                return <NamePick title={`Morning meeting leader · ${fmt(meetPick)}`} people={people} current={curP?.name ?? null} busy={busy}
                  onPick={id => void setMeet(meetPick, id)} onClear={cur ? () => void clearMeet(meetPick) : undefined} onClose={() => setMeetPick(null)} />
              })()}
            </section>
          )}
        </div>

        {/* ---------- right column ---------- */}
        <aside style={{ flex: "0 0 290px", display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
          {ip && <div key={ip.id}>{renderInspector()}</div>}
          <div role="tablist" aria-label="People pools" style={{ display: "flex", border: "1px solid #d6ccf2", borderRadius: 8, overflow: "hidden" }}>
            {([["S", `Service ${here.filter(p => p.tag !== "V").length}`], ["V", `Volunteers ${here.filter(p => p.tag === "V").length}`], ["all", "All"], ["oc", `On call ${ocMap.size}`]] as [string, string][]).map(([k, l]) =>
              <button key={k} className={"seg" + (pool === k ? " on" : "")} style={{ flex: 1 }} onClick={() => { setPool(k); setLens(k === "oc" ? "oc" : lens === "oc" ? "all" : lens) }}>{l}</button>)}
          </div>
          {pool === "oc" ? (
            <section style={{ border: "1px solid #9ee6d8", borderRadius: 12, background: "#f2fcfa", padding: 8, display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ fontSize: 12, color: "#0f5f55", lineHeight: 1.4 }}><b>On-call volunteers.</b> They don’t have a regular job, so tell each one which days and services they’re needed for.</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 600, overflowY: "auto" }}>
                {[...ocMap.entries()].map(([pid, list]) => {
                  const p = P.get(pid)!; const done = list.every(s => s.notified)
                  const items = list.sort((x, y) => coverDay(x)! - coverDay(y)!).map(s => `${WK[dt(coverDay(s)!).getUTCDay()]} ${fmt(coverDay(s))} · ${AR.get(s.areaId)?.name}`)
                  const text1 = `Dear ${first(p.name)}, could you help us with: ${items.join("; ")}? Thank you for your service in the Light.`
                  return (
                    <div key={pid} className={"oc" + (done ? " done" : "")}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}><span className="av" style={{ background: bgOf(pid), flexBasis: 26, height: 26, fontSize: 10 }}>{initials(p.name)}</span><b style={{ fontSize: 12.5, flex: 1 }}>{p.name}</b><span className={done ? "fl f-job" : "fl f-note"}>{done ? "Notified" : "Not notified"}</span></div>
                      {items.map(it => <div key={it} style={{ fontSize: 11.5, paddingLeft: 32 }}>{it}</div>)}
                      <div style={{ display: "flex", gap: 5, paddingLeft: 32 }}>
                        <button className="btn g" style={{ minHeight: 26, padding: "2px 8px", fontSize: 11 }} onClick={() => { try { void navigator.clipboard.writeText(text1) } catch { /* ignore */ } setCopied(pid) }}>{copied === pid ? "Copied" : "Copy message"}</button>
                        <button className="btn g" style={{ minHeight: 26, padding: "2px 8px", fontSize: 11 }} onClick={() => void setNotified(pid, !done)}>{done ? "Undo" : "Mark notified"}</button>
                      </div>
                    </div>
                  )
                })}
                {!ocMap.size && <div style={{ fontSize: 12, color: "#0f5f55", textAlign: "center", padding: 10 }}>Nobody on call yet. Switch to Day by day and fill a gap with a volunteer.</div>}
              </div>
            </section>
          ) : (
            <section onDragOver={allow} onDrop={e => { e.preventDefault(); const d = dragRef.current; if (d?.from) { const s = d.from.startsWith("cov:") ? covers.find(c => c.id === d.from!.slice(4)) : regular.find(r => r.id === d.from); if (s) void takeOff(s) } dragEnd() }}
              style={{ border: "1px solid #e3dcf6", borderRadius: 12, background: "#faf8ff", padding: 8, display: "flex", flexDirection: "column", gap: 6 }}>
              {lens === "free" || lens === "notes" || lens === "late" || lens === "miss" ? <div style={{ fontSize: 12, fontWeight: 700, color: "#5b2bc4" }}>{({ free: `People without a job (${free.length})`, notes: "People with a note to read", late: "Arriving late", miss: "Missing sign-up info · ask before assigning" } as Record<string, string>)[lens]}</div> : null}
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}><input type="checkbox" checked={onlyFree} onChange={() => setOnlyFree(!onlyFree)} /> Only people without a job yet</label>
              <div style={{ fontSize: 11, color: "#5d4f8a", lineHeight: 1.35 }}>Drag onto a team, or press Place (tablet). Drop a seat here to take someone off. Hover for details.</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 5, maxHeight: "calc(100vh - 260px)", minHeight: 200, overflowY: "auto", padding: 1 }}>
                {poolList.map(p => {
                  const mins = minutesOf(p.id), target = targetOf(p), pct = Math.min(100, Math.round(100 * mins / target))
                  const showPop = (el: HTMLElement) => { const r = el.getBoundingClientRect(); setPcPop({ pid: p.id, x: r.left, y: r.top }) }
                  return (
                    <div key={p.id} className={"pc" + (selP === p.id ? " on" : "")} draggable onDragStart={e => { setPcPop(null); dragStart(p.id, null)(e) }} onDragEnd={dragEnd}
                      onMouseEnter={e => showPop(e.currentTarget)} onMouseLeave={() => setPcPop(null)} onFocus={e => showPop(e.currentTarget)} onBlur={() => setPcPop(null)}>
                      <span className="av" style={{ background: bgOf(p.id) }}>{initials(p.name)}</span>
                      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 4 }}><b style={{ fontSize: 12.5, flex: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{p.name}</b>
                          <button className="btn g" onClick={() => setSelP(selP === p.id ? null : p.id)} style={{ minHeight: 24, padding: "1px 8px", fontSize: 11 }}>{selP === p.id ? "Cancel" : "Place"}</button>
                          <button className="btn g" onClick={() => { setInsp(p.id); setTinsp(null) }} aria-label={`Details for ${p.name}`} style={{ minHeight: 24, padding: "1px 7px", fontSize: 11 }}>i</button></div>
                        <div style={{ fontSize: 11, color: "#5d4f8a" }}>{({ S: "Service", V: "Guest & volunteer", T: "Staff", L: "Local" })[p.tag]} · {fmt(p.a)}–{fmt(p.d)}</div>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 3 }}>{flagsOf(p).map(([c, t], i) => <span key={i} className={c}>{t}</span>)}</div>
                        {mins > 0 && <div className="ld" title={`${mins} of about ${target} min a day`}><i style={{ width: `${pct}%`, background: mins > target * 1.1 ? "#f472b6" : mins >= target * .7 ? "#3cbf75" : "#8b5cf6" }} /></div>}
                      </div>
                    </div>
                  )
                })}
                {!poolList.length && <div className="empty">{onlyFree ? "Everyone here has a job" : "Nobody here"}</div>}
              </div>
            </section>
          )}
          {gonePeople.length > 0 && (
            <section style={{ border: "1px dashed #d6ccf2", borderRadius: 12, padding: 8, display: "flex", flexDirection: "column", gap: 5, background: "#fff" }}>
              <b style={{ fontSize: 12 }}>Cancelled &amp; no-show · {gonePeople.length}</b>
              {gonePeople.map(p => <div key={p.id} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}><span style={{ flex: 1, textDecoration: "line-through", color: "#5d4f8a" }}>{p.name}</span><span style={{ fontSize: 10.5, color: "#a8590a" }}>{p.status}</span><button className="btn g" onClick={() => void run(async () => { await setPerson(p, { status: st("Confirmed") }, "restore", { status: st(p.status) }) })} style={{ minHeight: 24, padding: "1px 8px", fontSize: 11 }}>Restore</button></div>)}
            </section>
          )}
        </aside>
      </div>
      </>}

      {/* ---------- zoomed team ---------- */}
      {zA && renderZoom(zA)}
      {pcPop && !dragging && P.get(pcPop.pid) && (
        <span className="pop pfix" aria-hidden="true" style={{ left: Math.max(8, pcPop.x - 248), top: Math.max(8, Math.min(pcPop.y, window.innerHeight - 220)) }}>
          {popFor(P.get(pcPop.pid)!).map((l, i) => <span key={i} className={l[0]}>{l[0] === "hi" && <i className="dt" style={{ background: l[2] ?? "transparent" }} />}{l[1]}</span>)}</span>)}
      {recent.length > 0 && <section className="no-print" style={{ marginTop: 12, border: "1.5px solid #cfe0ff", borderRadius: 12, padding: "9px 12px", background: "#f5f9ff", display: "flex", flexDirection: "column", gap: 5 }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: "#1d4fb8", textTransform: "uppercase", letterSpacing: ".04em" }}>Recently changed to guest</div>
        {recent.map(rc => <div key={rc.pid} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
          <span style={{ flex: 1, minWidth: 0 }}><b>{rc.name}</b> · {rc.to} (was {rc.prevType || "no type"}){rc.seats.length ? ` · ${rc.seats.length} seat${rc.seats.length === 1 ? "" : "s"} freed` : ""}</span>
          <button className="btn g" disabled={busy} onClick={() => void restoreRecent(rc)} style={{ minHeight: 26, padding: "2px 8px" }}>Put back</button>
          <button className="btn g" onClick={() => saveRecentRemove(rc.pid)} style={{ minHeight: 26, padding: "2px 8px" }} title="Remove from this list (keeps the change)">Keep</button>
        </div>)}
      </section>}
      {undo.length > 0 && !busy && <div className="toast no-print" role="status">{undo[undo.length - 1].label} <button onClick={() => void doUndo()}>Undo</button></div>}
    </div>
  )

  /* ================= inspector (right column) ================= */
  function renderInspector() {
    const p = ip!
    const jobs = seatList.filter(s => s.personId === p.id)
    const mins = minutesOf(p.id), target = targetOf(p), pct = Math.min(100, Math.round(100 * mins / target))
    return (
      <section style={{ border: "2px solid #5b2bc4", borderRadius: 12, padding: "9px 10px", display: "flex", flexDirection: "column", gap: 6, background: "#fff" }}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
          <span className="av" style={{ background: bgOf(p.id) }}>{initials(p.name)}</span>
          <div style={{ flex: 1, minWidth: 0 }}><h2 style={{ margin: 0, fontSize: 15 }}>{p.name}</h2><div style={{ fontSize: 11, color: "#5d4f8a" }}>{KIND[p.tag]} · {fmt(p.a)} – {fmt(p.d)}</div></div>
          <button className="btn g" onClick={() => void openPage(p.page, { mode: "center_peek" })} style={{ minHeight: 28, padding: "3px 9px" }} title="Open the sign-up in Notion">Open</button>
          <button className="btn g" onClick={() => setInsp(null)} style={{ minHeight: 28, padding: "3px 9px" }}>Close</button>
        </div>
        {p.note && <div style={{ fontSize: 12, padding: "6px 8px", borderRadius: 8, background: "#fde6f2", color: "#8a1257" }}><b>Their note:</b> {p.note}</div>}
        {(lateFlag(p) || earlyFlag(p)) && <div style={{ fontSize: 12, color: "#a8590a", fontWeight: 600 }}>{[lateFlag(p) ? `Arrives ${fmt(p.a)} – after the day before class` : "", earlyFlag(p) ? `Leaves early, ${fmt(p.d)}` : ""].filter(Boolean).join(" · ")}</div>}
        {p.miss.length > 0 && <div style={{ fontSize: 12, color: "#a8440a" }}>Missing on the sign-up: {p.miss.join(", ")}</div>}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
          <DateField label="Arrives" iso={p.aIso} onCommit={v => void run(async () => { await setPerson(p, { arrival: dateProp(v) }, "change the arrival", { arrival: dateProp(p.aIso) }) })} style={{ display: "flex", flexDirection: "column", fontSize: 10.5, color: "#5d4f8a" }} inputStyle={{ font: "inherit", fontSize: 12, padding: "3px 5px", border: "1px solid #d6ccf2", borderRadius: 6, minWidth: 0 }} />
          <DateField label="Leaves" iso={p.dIso} onCommit={v => void run(async () => { await setPerson(p, { departure: dateProp(v) }, "change the departure", { departure: dateProp(p.dIso) }) })} style={{ display: "flex", flexDirection: "column", fontSize: 10.5, color: "#5d4f8a" }} inputStyle={{ font: "inherit", fontSize: 12, padding: "3px 5px", border: "1px solid #d6ccf2", borderRadius: 6, minWidth: 0 }} />
        </div>
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "#5d4f8a" }}>Status
          <select value={p.status} onChange={e => void setStatus(p, e.target.value)} style={{ flex: 1, font: "inherit", fontSize: 12, padding: "4px 6px", border: "1px solid #d6ccf2", borderRadius: 6 }}>
            {["Confirmed", "Pending", "Needs Follow-up", "Waitlist"].map(o => <option key={o}>{o}</option>)}
            <option value="Cancelled">Cancelled · frees all seats</option><option value="No-show">No-show · frees all seats</option>
          </select></label>
        {p.tag !== "V" && <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, fontSize: 11.5, color: "#1d4fb8", background: "#eef4ff", padding: "5px 7px", borderRadius: 8 }}>
          <span style={{ flex: "1 1 100%" }}>Signed up the wrong way? Change to guest (frees their job seats):</span>
          <button className="btn g" disabled={busy} onClick={() => void toGuest(p, true)} style={{ minHeight: 26, padding: "2px 8px" }}>Guest who volunteers</button>
          <button className="btn g" disabled={busy} onClick={() => void toGuest(p, false)} style={{ minHeight: 26, padding: "2px 8px" }}>Guest only</button>
        </div>}
        {jobs.length > 0 && <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "#8a1257", background: "#fde6f2", padding: "5px 7px", borderRadius: 8 }}>Hand over to
          <select value={swapTo} onChange={e => setSwapTo(e.target.value)} style={{ flex: 1, font: "inherit", fontSize: 12, padding: "3px 6px", border: "1px solid #f3a6cf", borderRadius: 6, minWidth: 0 }}>
            <option value="">choose a person…</option>
            {servers.filter(x => !gone(x.status) && x.id !== p.id && !jobsOf(x.id).length).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
          <button className="btn g" disabled={!swapTo || busy} onClick={() => { void handOver(p, swapTo); setSwapTo("") }} style={{ minHeight: 26, padding: "2px 8px" }}>Swap</button></label>}
        <div style={{ fontSize: 11, fontWeight: 700, color: "#5b2bc4", textTransform: "uppercase", letterSpacing: ".04em" }}>{PH_LABEL[phase]} · {mins} of about {target} min a day</div>
        <div className="ld"><i style={{ width: `${pct}%`, background: mins > target * 1.1 ? "#f472b6" : mins >= target * .7 ? "#3cbf75" : "#8b5cf6" }} /></div>
        {jobs.map(s => {
          const a = AR.get(s.areaId); if (!a) return null
          return (
            <div key={s.id} style={{ display: "flex", flexDirection: "column", gap: 3 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}><span style={{ flex: 1 }}>{a.name} · {PH_LABEL[s.phase]}{s.role === "Lead" && a !== meetArea ? " · lead" : ""}{s.state === "Preset" ? " · preset" : ""}{s.days ? ` · ${s.days}` : ""}</span>
                {s.role !== "Lead" && a !== meetArea && <button className="btn g" onClick={() => void makeLead(s)} style={{ minHeight: 26, padding: "2px 8px" }}>Make lead</button>}
                {s.state === "Preset" && <button className="btn g" onClick={() => void confirm(s)} style={{ minHeight: 26, padding: "2px 8px" }}>Confirm</button>}
                <button className="btn g" onClick={() => void takeOff(s)} style={{ minHeight: 26, padding: "2px 8px" }}>Remove</button></div>
              {a !== meetArea && <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, fontSize: 11.5, color: "#5d4f8a", paddingLeft: 2 }}>
                <button className="btn g" aria-pressed={s.star} onClick={() => toggleStar(s)} style={{ minHeight: 26, padding: "2px 8px", color: s.star ? "#b7791f" : undefined }} title="An excellent job this class (seen by leads and guides)">{s.star ? "★ Starred" : "☆ Star"}</button>
                {s.star && <select value={s.suggest} onChange={e => setSuggest(s, e.target.value)} aria-label="Suggest next time" style={{ font: "inherit", fontSize: 12, padding: "3px 6px", border: "1px solid #d6ccf2", borderRadius: 6 }}>
                  <option value="">next time…</option><option>Guide</option><option>Helper</option><option>Lead</option></select>}
                {s.star && <input defaultValue={s.starNote} placeholder="what they did well" onBlur={e => { if (e.target.value !== s.starNote) setStarNote(s, e.target.value) }} style={{ flex: "1 1 120px", font: "inherit", fontSize: 12, padding: "3px 6px", border: "1px solid #d6ccf2", borderRadius: 6, minWidth: 0 }} />}
              </div>}
              {s.phase === phase && !ISO_DAY.test(s.days) && a !== meetArea && <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "#5d4f8a", paddingLeft: 2 }}>Move to
                <select value="" onChange={e => { if (e.target.value) void place(p.id, e.target.value, s.id, "help", null) }} aria-label={`Move ${p.name} from ${a.name} to another team`} style={{ font: "inherit", fontSize: 12, padding: "3px 6px", border: "1px solid #d6ccf2", borderRadius: 6, flex: 1, minWidth: 0 }}>
                  <option value="">choose a team…</option>{teamsNow.filter(t => t.id !== a.id).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select></label>}
            </div>
          )
        })}
        <div style={{ fontSize: 11, fontWeight: 700, color: "#5b2bc4", textTransform: "uppercase", letterSpacing: ".04em" }}>Usually serves</div>
        {usualText(p).length ? usualText(p).map(u => <div key={u} style={{ fontSize: 12 }}>{u}</div>) : <div style={{ fontSize: 12, color: "#5d4f8a" }}>{p.first ? "First time at a class" : "Not recorded on their People page"}</div>}
        {pastStars(p).length > 0 && <>
          <div style={{ fontSize: 11, fontWeight: 700, color: "#b7791f", textTransform: "uppercase", letterSpacing: ".04em" }}>★ Stars from earlier classes</div>
          {pastStars(p).map((r, i) => <div key={i} style={{ fontSize: 12 }}>{AR.get(r.areaId)?.name ?? "a crew"}{r.suggest ? ` · suggested as ${r.suggest.toLowerCase()}` : ""}{r.note ? ` · ${r.note}` : ""}</div>)}
        </>}
      </section>
    )
  }

  /* ================= zoomed crew ================= */
  function renderZoom(a: Area) {
    const mem = seatsOf(a.id)
    const need = 1 + a.mn, ideal = 1 + a.ideal, max = 1 + a.mx
    const hasLead = mem.some(s => s.role === "Lead")
    const helpers = mem.filter(s => s.role !== "Lead").length
    let chip = "covered", chipCls = "chip c-ok"
    if (!hasLead) { chip = "needs lead"; chipCls = "chip c-need" } else if (helpers < a.mn) { chip = `needs ${a.mn - helpers}`; chipCls = "chip c-need" } else if (mem.length > max) { chip = `+${mem.length - max} extra`; chipCls = "chip c-extra" } else if (mem.length === max) { chip = "full"; chipCls = "chip c-full" }
    const days: number[] = []; for (let d = w0; d <= w1; d++) days.push(d)
    const cover = days.map(d => {
      const n = mem.filter(s => inHouse(P.get(s.personId)!, d)).length + covers.filter(s => s.areaId === a.id && coverDay(s) === d).length
      const low = n < need
      return { d, n, low, h: Math.min(100, Math.round(n / Math.max(max, 1) * 100)), bg: low ? "#f472b6" : n > max ? "#8b5cf6" : "#3cbf75" }
    })
    const lowDays = cover.filter(c => c.low).map(c => dshort(c.d))
    const sop = a.sopIds.map(id => SOP.get(id)).find(Boolean)
    const here = [...P.values()].filter(x => !gone(x.status))
    const guideIds = new Set<string>(); a.sopIds.forEach(id => { const o = SOP.get(id); o?.guides.forEach(g => guideIds.add(g)); o?.subs.forEach(x => SOP.get(x)?.guides.forEach(g => guideIds.add(g))) })
    const guidesHere = here.filter(x => x.personId && guideIds.has(x.personId))
    const starred = here.map(x => ({ x, recs: pastStars(x).filter(r => r.areaId === a.id) })).filter(o => o.recs.length > 0)
    const leadSeat = mem.find(s => s.role === "Lead")
    const reflectLink = leadSeat && sop && sop.questions.length ? REFLECT_FORM + "?" + new URLSearchParams({
      lead: first(P.get(leadSeat.personId)?.name ?? ""), crew: a.name, sop: sop.title, class: event?.name ?? "",
      ...Object.fromEntries(sop.questions.slice(0, 4).map((q, i) => ["q" + (i + 1), q])),
    }).toString() : ""
    const subject = `${event?.name} — your service: ${a.name}`
    const draftedN = mem.filter(s => drafted.has(s.personId + "|" + subject)).length
    const allDrafted = mem.length > 0 && draftedN === mem.length
    const freeOpts = free.filter(p => !mem.some(s => s.personId === p.id))
    const origin = zo ? `${Math.max(0, zo[0] - 30)}px ${Math.max(0, zo[1] - 22)}px` : "50% 30%"
    const stats: [string | number, string][] = [[`${mem.length} / ${max}`, "people / max"], [need, "needed"], [ideal, "ideal"], [helpers, "helpers"], [hasLead ? "yes" : "open", "lead"], [`${a.min} min`, "a day per person"], [lowDays.length, "days short"]]
    return (
      <div className="zw on">
        <button className="zbg" onClick={() => setTinsp(null)} aria-label="Close the zoomed team" />
        <section ref={zRef} tabIndex={-1} className="zm" role="dialog" aria-modal="true" aria-label={a.name} onKeyDown={e => { if (e.key === "Escape") setTinsp(null) }} style={{ transformOrigin: origin, outline: "none" }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px 14px", padding: "14px 18px", borderBottom: "1px solid #ece6fb", background: a.tint }}>
            <span className="ic" style={{ flexBasis: 46, height: 46, borderRadius: 12, background: "#fff" }}><svg viewBox="0 0 24 24" aria-hidden="true" style={{ width: 26, height: 26 }}><path d={a.icon} /></svg></span>
            <div style={{ flex: "1 1 320px", minWidth: 0 }}><h2 style={{ margin: 0, fontSize: 22, fontWeight: 800 }}>{a.name}</h2><div style={{ fontSize: 12.5, color: "#4a3d78" }}>{a.covers}</div></div>
            <span className={chipCls} style={{ fontSize: 12, padding: "4px 10px" }}>{chip}</span>
            {sop && <button className="btn g" onClick={() => void openPage(sop.page, { mode: "center_peek" })}>Open SOP ↗</button>}
            <button className="btn g" onClick={doPdf}>🖨 Print / PDF</button>
            <button className="btn" onClick={() => setTinsp(null)}>Close</button>
          </div>
          <div className="zsc" style={{ flex: 1, overflow: "auto", padding: "14px 18px 18px", display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>{stats.map((s, i) => <div key={i} className="zst zi" style={{ animationDelay: `${60 + i * 30}ms` }}><b>{String(s[0])}</b><span>{s[1]}</span></div>)}</div>
            <div className="zgrid2" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 330px", gap: 16, alignItems: "start" }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
                <div className="zh">People in this job · {mem.length} {mem.length === 1 ? "person" : "people"}</div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(255px, 1fr))", gap: 10 }}>
                  {mem.map((s, i) => {
                    const p = P.get(s.personId)!; const lead = s.role === "Lead"
                    const others = jobsOf(p.id).filter(j => j.areaId !== a.id).map(j => AR.get(j.areaId)?.name ?? "")
                    const fl: [string, string][] = []
                    if (s.state === "Preset") fl.push(["fl f-last", "preset · confirm"])
                    if (p.first) fl.push(["fl f-new", "first time"])
                    if (lateFlag(p)) fl.push(["fl f-late", "arrives " + fmt(p.a)])
                    p.miss.forEach(m => fl.push(["fl f-miss", "missing " + m]))
                    others.forEach(n => fl.push(["fl f-job", "also " + n]))
                    fl.push(["fl f-last", `${minutesOf(p.id)} min a day`])
                    if (s.days) fl.push(["fl f-last", "days: " + s.days])
                    const isDrafted = drafted.has(p.id + "|" + subject)
                    return (
                      <article key={s.id} className={"zc zi" + (lead ? " lead" : s.state === "Preset" ? " pre" : "")} style={{ animationDelay: `${140 + i * 45}ms` }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                          <span className="zav" style={{ background: bgOf(p.id), animationDelay: `${140 + i * 45}ms` }}>{initials(p.name)}</span>
                          <div style={{ flex: 1, minWidth: 0 }}><b style={{ fontSize: 15, display: "block" }}>{p.name}</b><span style={{ fontSize: 12, color: "#5d4f8a" }}>{lead ? `${a.lead} · leads this team` : "Helper"}</span></div>
                        </div>
                        <div style={{ fontSize: 12, lineHeight: 1.45 }}><b style={{ fontWeight: 600 }}>{KIND[p.tag]}</b> · {fmt(p.a)} – {fmt(p.d)}<br />{p.status !== "Confirmed" ? `Sign-up: ${p.status}` : s.state === "Preset" ? "Preset from last time, not confirmed yet" : isDrafted ? "Confirmation drafted · waiting for approval" : "Confirmed for this job"}</div>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>{fl.map(([c, t], k) => <span key={k} className={c}>{t}</span>)}</div>
                        {p.note && <div style={{ fontSize: 12, padding: "6px 8px", borderRadius: 8, background: "#fde6f2", color: "#8a1257" }}><b>Their note:</b> {p.note}</div>}
                        {usualText(p).length > 0 && <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>{usualText(p).slice(0, 3).map(u => <div key={u} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5 }}><i style={{ flex: "0 0 9px", height: 9, borderRadius: "50%", background: AR.get(histOf(p).usual.find(id => u.startsWith(AR.get(id)?.name ?? "\u0000")) ?? "")?.tint ?? "#fff", border: "1px solid rgba(42,27,94,.25)" }} /><span style={{ color: "#5d4f8a", width: 90 }}>usually</span><span>{u}</span></div>)}</div>}
                        <div className="np" style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                          <button className="btn g" onClick={() => { setInsp(p.id); setTinsp(null) }} style={{ minHeight: 30, padding: "3px 10px" }}>Profile &amp; dates</button>
                          {!lead && <button className="btn g" onClick={() => void makeLead(s)} style={{ minHeight: 30, padding: "3px 10px" }}>Make lead</button>}
                          {s.state === "Preset" && <button className="btn g" onClick={() => void confirm(s)} style={{ minHeight: 30, padding: "3px 10px" }}>Confirm</button>}
                          <button className="btn g" onClick={() => void takeOff(s)} style={{ minHeight: 30, padding: "3px 10px" }}>Take off this job</button>
                        </div>
                      </article>
                    )
                  })}
                  {(!hasLead || helpers < a.ideal) && (
                    <div className="zc open zi" style={{ animationDelay: `${180 + mem.length * 45}ms` }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}><span className="zav" style={{ background: "#fff", border: "2px dashed #b79cf2", color: "#7c5ad6" }}>+</span><div><b style={{ fontSize: 14, display: "block" }}>{!hasLead ? `${a.lead} · lead seat open` : `${a.ideal - helpers} helper seat${a.ideal - helpers === 1 ? "" : "s"} open`}</b><span style={{ fontSize: 12, color: "#5d4f8a" }}>{!hasLead ? "Fill this first" : `${Math.max(0, a.mn - helpers)} needed · up to ${a.mx}`}</span></div></div>
                      <label className="np" style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5, color: "#5d4f8a" }}>Add someone without a job
                        <select value="" onChange={e => { if (e.target.value) void place(e.target.value, a.id, null) }} style={{ font: "inherit", fontSize: 12.5, padding: "5px 7px", border: "1px solid #d6ccf2", borderRadius: 8, color: "#2a1b5e" }}>
                          <option value="">choose a person…</option>{freeOpts.map(p => <option key={p.id} value={p.id}>{p.name} · {KIND[p.tag]} · {fmt(p.a)}–{fmt(p.d)}</option>)}
                        </select></label>
                    </div>
                  )}
                </div>
                {!mem.length && <div style={{ fontSize: 13, color: "#5d4f8a", padding: 12, border: "1px dashed #d6ccf2", borderRadius: 12 }}>Nobody is in this job yet.</div>}
                {mem.length > 0 && <>
                  <div className="zh">Who is in the house each day</div>
                  <div className="zdy" style={{ gridTemplateColumns: `150px repeat(${days.length}, minmax(0, 1fr))` }}>
                    <span />{days.map(d => <span key={d} style={{ textAlign: "center", color: "#5d4f8a", fontWeight: 600 }}>{dshort(d)}</span>)}
                    {mem.map(s => { const p = P.get(s.personId)!; return [<span key={s.id + "n"} style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", fontWeight: 600 }}>{p.name}{s.role === "Lead" ? " ★" : ""}</span>, ...days.map(d => { const inn = inHouse(p, d); return <i key={s.id + d} className={inn ? (s.role === "Lead" ? "l" : "y") : ""} title={`${p.name} · ${dshort(d)}${inn ? " · here" : " · not here"}`} /> })] })}
                  </div>
                </>}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
                <section className="zi" style={{ border: "1.5px solid #cfe0ff", borderRadius: 12, padding: "11px 12px", background: "#f5f9ff", display: "flex", flexDirection: "column", gap: 6, animationDelay: "100ms" }}>
                  <div className="zh" style={{ color: "#1d4fb8" }}>Guides here this class</div>
                  {guidesHere.length ? guidesHere.map(x => <div key={x.id} style={{ fontSize: 12.5 }}>{x.name}{jobsOf(x.id).length ? " · serving" : " · free to guide"}</div>)
                    : <div style={{ fontSize: 12, color: "#5d4f8a" }}>No guide for this crew is here. Add guides on the SOP.</div>}
                  {starred.length > 0 && <>
                    <div className="zh" style={{ color: "#b7791f", marginTop: 4 }}>★ Starred here before</div>
                    {starred.map(({ x, recs }) => { const sug = recs.map(r => r.suggest).find(Boolean); return <div key={x.id} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5 }}>
                      <span style={{ flex: 1, minWidth: 0 }}>{x.name}{sug ? ` · suggested as ${sug.toLowerCase()}` : ""}{jobsOf(x.id).length ? "" : " · no job yet"}</span>
                      {!mem.some(s => s.personId === x.id) && <button className="btn g np" onClick={() => void place(x.id, a.id, null)} style={{ minHeight: 26, padding: "2px 8px" }}>Add</button>}
                    </div> })}
                  </>}
                  {reflectLink && <button className="btn g np" onClick={() => { try { void navigator.clipboard.writeText(reflectLink) } catch { /* ignore */ } setCopied("reflect-" + a.id) }} style={{ minHeight: 28, alignSelf: "flex-start" }} title="Copies the lead's personal after-class reflection link. Nothing is sent.">{copied === "reflect-" + a.id ? "Copied" : "Copy lead reflection link"}</button>}
                </section>
                <section className="zi" style={{ border: "1.5px solid #d8cdfb", borderRadius: 12, padding: "11px 12px", background: "#faf8ff", display: "flex", flexDirection: "column", gap: 7, animationDelay: "120ms" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}><b style={{ fontSize: 14, flex: 1 }}>SOP · {a.name}</b><span className={sop?.checked ? "chip c-ok" : "chip c-need"}>{!sop ? "no SOP linked" : sop.checked ? `checked ${fmt(rel(sop.checked))}` : "not checked yet"}</span></div>
                  <div style={{ fontSize: 11.5, color: "#5d4f8a" }}>{sop ? `${sop.title} · sent with every confirmation for this team` : "Link one in Service Areas → “SOP / job description”."}</div>
                  <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, lineHeight: 1.5 }}>{a.covers.split(/[,·.;]/).map(x => x.trim()).filter(Boolean).map(x => <li key={x}>{x.charAt(0).toUpperCase() + x.slice(1)}</li>)}</ul>
                  {sop && <div className="np" style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    <button className="btn" onClick={() => void openPage(sop.page, { mode: "center_peek" })}>Open and edit the SOP ↗</button>
                    <button className="btn g" onClick={() => void sopToggle(a)} disabled={busy}>{sop.checked ? "Mark as not checked" : "Mark SOP checked for this class"}</button>
                  </div>}
                </section>
                <section className="zi" style={{ border: "1px solid #e3dcf6", borderRadius: 12, padding: "11px 12px", display: "flex", flexDirection: "column", gap: 7, animationDelay: "180ms" }}>
                  <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}><b style={{ fontSize: 14, flex: 1 }}>Cover per day</b><span style={{ fontSize: 11, color: "#5d4f8a" }}>needed: {need}</span></div>
                  <div style={{ display: "flex", gap: 3, alignItems: "flex-end" }}>{cover.map(c => <div key={c.d} className={"zbar" + (c.low ? " lo" : "")} title={`${dshort(c.d)}: ${c.n} in the house, ${need} needed`}><b>{c.n}</b><span className="tr"><i style={{ height: `${c.h}%`, background: c.bg }} /></span><span>{dshort(c.d)}</span></div>)}</div>
                  <div style={{ fontSize: 11.5, color: "#5d4f8a" }}>{lowDays.length ? `Short on ${lowDays.join(", ")}. Switch to Day by day to fill those days with volunteers.` : `Every day has at least ${need} people.`}</div>
                </section>
                <section className="zi np" style={{ border: "1px solid #e3dcf6", borderRadius: 12, padding: "11px 12px", display: "flex", flexDirection: "column", gap: 7, animationDelay: "240ms" }}>
                  <b style={{ fontSize: 14 }}>Letters for this team</b>
                  <div style={{ fontSize: 12, color: "#5d4f8a", lineHeight: 1.45 }}>One confirmation per person. Drafts go to Communications as “Needs approval”; nothing is sent from here.</div>
                  <button className={allDrafted ? "btn g" : "btn"} onClick={() => void prepareLetters(a)} disabled={allDrafted || !mem.length || busy}>{allDrafted ? "Confirmations drafted · waiting for approval" : `Prepare ${mem.length - draftedN} confirmation${mem.length - draftedN === 1 ? "" : "s"} (for approval)`}</button>
                </section>
                <section className="zi" style={{ border: "1px solid #e3dcf6", borderRadius: 12, padding: "11px 12px", display: "flex", flexDirection: "column", gap: 4, fontSize: 12, lineHeight: 1.5, animationDelay: "300ms" }}>
                  <b style={{ fontSize: 14 }}>About this job</b>
                  <span>{a.lead} + min {a.mn} · ideal {a.ideal} · max {a.mx} helpers</span>
                  <span>{a.core ? "Core job" : "Extra / nice to have"} · about {a.min} min a day per person</span>
                  <span>Runs: {a.when.map(w => PH_LABEL[w]).join(", ")} · this view: {PH_LABEL[phase]} ({fmt(w0)} – {fmt(w1)})</span>
                </section>
              </div>
            </div>
          </div>
        </section>
      </div>
    )
  }
}
