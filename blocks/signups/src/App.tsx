import { createPage, NotionPage } from "@notionhq/custom-blocks/pages"
import type { NotionPagePropertyValue } from "@notionhq/custom-blocks/pages"
import { NotionDataSource } from "@notionhq/custom-blocks/data-sources"
import { useQuerySubscription, useViewer, useUserName } from "@notionhq/custom-blocks/react"
import { useEventPicker } from "../../shared/events"
import type { EventInfo } from "../../shared/events"
import { useEffect, useMemo, useState } from "react"
import { BoardHeader, FullscreenButton, ColourKey, printedStamp, tryPrint } from "../../shared/ui"
import { rt, same } from "../../shared/read"

/* ---------- data bindings (keys declared in src/index.ts) ---------- */
const participation = NotionDataSource.fromKey("participation")
const peopleDs = NotionDataSource.fromKey("people")
type Contact = { page: NotionPage; name: string; email: string }
const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()

const MEALS = [
  { short: "Breakfast", full: "Breakfast (7:45am-8:45am)" },
  { short: "Lunch", full: "Lunch (main meal - right after the Morning Class)" },
  { short: "Supper", full: "Supper (soup +... 5:00pm-5:45pm )" },
]
const BANQUETS = [
  { short: "Christmas Day", full: "Christmas Day Banquet" },
  { short: "New Year's Day", full: "New Year's Day Banquet" },
]
const STATUSES = ["Pending", "Confirmed", "Waitlist", "Needs Follow-up", "Cancelled", "No-show"]
// The five sign-up types. Stored values stay as they are in Notion; the board shows the short label.
// A guest who helps out is a Guest with "Volunteering" ticked.
const TYPES = [
  { value: "Service Program", label: "Service" },
  { value: "Guest", label: "Guest" },
  { value: "Staff", label: "Staff (salaried)" },
  { value: "Resident", label: "Resident (renting)" },
  { value: "Permanent Guest", label: "Permanent guest (supported)" },
]
const isOldType = (v: string) => !!v && !TYPES.some(t => t.value === v)
const LODGING = ["Temple", "Hotel", "Local home", "Airbnb / other"]
const INTAKE = ["Tally form", "Office phone", "Added by staff", "Pre-filled"]

/* ---------- reading helpers ---------- */
type P = NotionPagePropertyValue | null
const text = (p: P): string => {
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
const sel = (p: P): string => (p && p.type === "select" && p.select ? p.select.name ?? "" : "")
const multi = (p: P): string[] => (p && p.type === "multi_select" && p.multiSelect ? p.multiSelect.map(o => o.name ?? "") : [])
const date = (p: P): string | null => (p && p.type === "date" && p.date ? p.date.start : null)
const chk = (p: P): boolean => !!(p && p.type === "checkbox" && p.checkbox)
const rel = (p: P): number => (p && p.type === "relation" && p.relation ? p.relation.length : 0)

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const fmtDate = (iso: string | null) => {
  if (!iso) return ""
  const m = Number(iso.slice(5, 7)), d = Number(iso.slice(8, 10))
  const t = iso.length > 10 ? " " + iso.slice(11, 16) : ""
  return `${MON[m - 1]} ${d}${t}`
}

type Row = {
  page: NotionPage
  id: string
  name: string
  status: string
  type: string
  arrival: string | null
  departure: string | null
  datesTbd: boolean
  lodging: string
  meals: string[]
  banquets: string[]
  waiver: boolean
  fit: boolean
  first: boolean
  volunteer: boolean
  intake: string
  comments: string
  diet: string
  rooms: number
  email: string
  phone: string
  missing: string[]
}

function statusClass(s: string) {
  if (s === "Confirmed") return "pill p-done"
  if (s === "Waitlist") return "pill p-info"
  if (s === "Needs Follow-up") return "pill p-attn"
  if (s === "Cancelled" || s === "No-show" || s === "Declined") return "pill p-off"
  return "pill p-wait"
}
const gone = (s: string) => s === "Cancelled" || s === "No-show" || s === "Declined"

type Lens = "all" | "missing" | "pending" | "confirmed" | "waitlist" | "first" | "gone"

export function App() {
  // Pick the class here; the board opens on the class running now or coming next.
  const ev = useEventPicker("signups.event")
  const event = ev.current
  const eventName = event?.name ?? ""

  const viewer = useViewer()
  const viewerName = useUserName(viewer.status === "success" && viewer.type === "user" ? viewer.user : ("" as never))

  const query = useMemo(
    () => participation.createQuery({
      filter: event
        ? { key: "event", relation: { contains: event.page } }
        : { key: "name", title: { equals: "\u0000no event yet" } },
      sorts: [{ key: "name", direction: "ascending" }],
    }),
    [event?.id],
  )
  const snap = useQuerySubscription(query, { limit: 999 })
  /* everyone in People, so a phone sign-up is linked to the person (email and phone come from there) */
  const cq = useMemo(() => peopleDs.createQuery({}), [])
  const csnap = useQuerySubscription(cq, { limit: 999 })
  const contacts: Contact[] = useMemo(() => csnap.items.map(({ page, data }) => ({ page, name: text(data.getPropertyByKey("name")), email: text(data.getPropertyByKey("email")) })).filter(c => c.name), [csnap.items])

  const rows: Row[] = useMemo(() => !event ? [] : snap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    const r: Row = {
      page, id: page.target.type === "data_source_descendant" ? page.target.pageId : String(Math.random()),
      name: text(g("name")) || "(no name)", status: sel(g("status")) || "Pending", type: sel(g("regType")),
      arrival: date(g("arrival")), departure: date(g("departure")), datesTbd: chk(g("datesTbd")),
      lodging: sel(g("lodging")), meals: multi(g("meals")), banquets: multi(g("banquets")),
      waiver: chk(g("waiver")), fit: chk(g("fit")), first: chk(g("firstTimer")), volunteer: chk(g("volunteering")),
      intake: sel(g("intake")), comments: text(g("comments")), diet: text(g("diet")), rooms: rel(g("room")),
      email: text(g("email")), phone: text(g("phone")), missing: [],
    }
    if (!gone(r.status)) {
      if (!r.arrival || !r.departure) r.missing.push(r.datesTbd ? "dates to come" : "dates")
      if (!r.meals.length) r.missing.push("meals")
      if (!r.type) r.missing.push("sign-up type")
      else if (isOldType(r.type)) r.missing.push("old type: pick one")
      if (r.type === "Service Program" && !r.waiver) r.missing.push("waiver")
      if (r.arrival && r.departure && r.departure < r.arrival) r.missing.push("departure before arrival")
    }
    return r
  }), [snap.items, event])

  const [lens, setLens] = useState<Lens>("all")
  const [q, setQ] = useState("")
  const [typeF, setTypeF] = useState("")
  const [open, setOpen] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)

  const counts = {
    all: rows.filter(r => !gone(r.status)).length,
    missing: rows.filter(r => r.missing.length).length,
    pending: rows.filter(r => r.status === "Pending" || r.status === "Needs Follow-up").length,
    confirmed: rows.filter(r => r.status === "Confirmed").length,
    waitlist: rows.filter(r => r.status === "Waitlist").length,
    first: rows.filter(r => r.first && !gone(r.status)).length,
    gone: rows.filter(r => gone(r.status)).length,
  }
  const shown = rows.filter(r => {
    if (lens === "all" && gone(r.status)) return false
    if (lens === "missing" && !r.missing.length) return false
    if (lens === "pending" && !(r.status === "Pending" || r.status === "Needs Follow-up")) return false
    if (lens === "confirmed" && r.status !== "Confirmed") return false
    if (lens === "waitlist" && r.status !== "Waitlist") return false
    if (lens === "first" && (!r.first || gone(r.status))) return false
    if (lens === "gone" && !gone(r.status)) return false
    if (typeF === "__vol" ? !(r.type === "Guest" && r.volunteer) : typeF && r.type !== typeF) return false
    if (q && !(r.name + " " + r.email + " " + r.comments).toLowerCase().includes(q.toLowerCase())) return false
    return true
  })

  /* ---------- writing ---------- */
  async function save(r: Row, properties: Record<string, unknown>, label: string) {
    setMsg(null)
    const res = await r.page.updateByKey({ properties: properties as never })
    if (res.status === "error") setMsg(`Could not save ${label} for ${r.name}: ${res.error.message}`)
  }
  const setSelect = (r: Row, key: string, name: string, label: string) =>
    save(r, { [key]: { type: "select", select: name ? { name } : null } }, label)
  // Keep an existing time of day when only the date is changed.
  const setDate = (r: Row, key: string, v: string, label: string) => {
    const old = key === "arrival" ? r.arrival : key === "departure" ? r.departure : null
    const start = v && old && old.length > 10 ? v + old.slice(10) : v
    return save(r, { [key]: { type: "date", date: start ? { start } : null } }, label)
  }
  const setCheck = (r: Row, key: string, v: boolean, label: string) =>
    save(r, { [key]: { type: "checkbox", checkbox: v } }, label)
  const setText = (r: Row, key: string, v: string, label: string) =>
    save(r, { [key]: { type: "rich_text", richText: v ? rt(v) : [] } }, label)
  const toggleMulti = (r: Row, key: string, current: string[], full: string, short: string, label: string) => {
    const has = current.some(c => c.startsWith(short))
    const next = has ? current.filter(c => !c.startsWith(short)) : [...current.filter(c => c !== "No Meals" && c !== "I do not eat at the Temple" && c !== "I cannot attend the banquets" && c !== "No Banquet"), full]
    return save(r, { [key]: { type: "multi_select", multiSelect: next.map(name => ({ name })) } }, label)
  }
  const allMeals = (r: Row) => save(r, {
    meals: { type: "multi_select", multiSelect: MEALS.map(m => ({ name: m.full })) },
    banquets: { type: "multi_select", multiSelect: BANQUETS.map(b => ({ name: b.full })) },
  }, "meals and banquets")

  const [stamp, setStamp] = useState(printedStamp())
  const doPrint = () => { setStamp(printedStamp()); setTimeout(() => tryPrint(() => setMsg("Could not make the PDF here. Try again, or use Notion's page menu › Export.")), 50) }

  const loading = snap.status === "loading"
  return (
    <div className="board">
      <BoardHeader feedback="Sign-ups" eventName={event?.name}
        title="Sign-ups board"
        sub={event ? `${fmtDate(event.start)} – ${fmtDate(event.end)}` : "Loading classes…"}
        account={viewerName.status === "success" && viewerName.name ? viewerName.name : undefined}
        actions={<>
          {ev.select}
          <FullscreenButton onFail={() => setMsg("Full screen is not allowed inside Notion here. Use Notion's full-width page instead.")} /><button className="btn g no-print" onClick={doPrint}>Share PDF</button>
          <button className="btn no-print" onClick={() => setAdding(a => !a)}>{adding ? "Close" : "+ Add person"}</button>
        </>}
      />
      <div className="print-only">{eventName} · sign-ups · {shown.length} people · printed {stamp}</div>

      {adding && event && <AddPerson event={event} contacts={contacts} onDone={(m) => { setAdding(false); setMsg(m) }} />}

      <div className="lenses no-print">
        {([
          ["all", "Everyone", counts.all, ""],
          ["missing", "Missing info", counts.missing, "attn"],
          ["pending", "Pending / follow-up", counts.pending, "wait"],
          ["confirmed", "Confirmed", counts.confirmed, "done"],
          ["waitlist", "Waitlist", counts.waitlist, "info"],
          ["first", "First time", counts.first, "info"],
          ["gone", "Cancelled / no-show", counts.gone, "off"],
        ] as [Lens, string, number, string][]).map(([k, label, n, tone]) => (
          <button key={k} className={`lens ${tone} ${lens === k ? "on" : ""}`} onClick={() => setLens(k)} aria-pressed={lens === k}>
            <b>{n}</b> {label}
          </button>
        ))}
        <div style={{ flex: 1 }} />
        <select value={typeF} onChange={e => setTypeF(e.target.value)} aria-label="Sign-up type">
          <option value="">All types</option>
          {TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          <option value="__vol">Guests who volunteer</option>
        </select>
        <input type="search" placeholder="Find a name, email or note…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search" />
      </div>
      <div className="no-print" style={{ margin: "4px 0 8px" }}><ColourKey /></div>

      {msg && <div className="msg" role="status">{msg} <button className="link" onClick={() => setMsg(null)}>dismiss</button></div>}
      {snap.status === "error" && <div className="msg attn" role="alert">Could not load sign-ups: {snap.error.message}</div>}
      {snap.hasMore && <div className="msg wait">More than 999 rows match. Narrow with a filter.</div>}

      <div className="scroll">
        <table className="grid">
          <thead>
            <tr>
              <th>Name</th><th>Type</th><th>Status</th><th>Arrives</th><th>Leaves</th><th>Staying</th>
              <th>Meals</th><th>Banquets</th><th title="Liability waiver">Waiver</th><th title="Fit to serve">Fit</th><th>Intake</th><th>Check</th>
            </tr>
          </thead>
          <tbody>
            {loading && <tr><td colSpan={12} className="empty">Loading sign-ups…</td></tr>}
            {!loading && !shown.length && <tr><td colSpan={12} className="empty">Nobody matches these filters.</td></tr>}
            {shown.map(r => (
              <FragmentRow key={r.id} r={r} open={open === r.id} onToggle={() => setOpen(open === r.id ? null : r.id)}
                setSelect={setSelect} setDate={setDate} setCheck={setCheck} setText={setText} toggleMulti={toggleMulti} allMeals={allMeals} />
            ))}
          </tbody>
        </table>
      </div>
      <p className="foot no-print">Changes save straight to Participation in Notion. Nothing is deleted here: use Cancelled or No-show.</p>
    </div>
  )
}

type Setters = {
  setSelect: (r: Row, key: string, v: string, label: string) => Promise<void>
  setDate: (r: Row, key: string, v: string, label: string) => Promise<void>
  setCheck: (r: Row, key: string, v: boolean, label: string) => Promise<void>
  setText: (r: Row, key: string, v: string, label: string) => Promise<void>
  toggleMulti: (r: Row, key: string, current: string[], full: string, short: string, label: string) => Promise<void>
  allMeals: (r: Row) => Promise<void>
}

function FragmentRow({ r, open, onToggle, ...s }: { r: Row; open: boolean; onToggle: () => void } & Setters) {
  const off = gone(r.status)
  return (
    <>
      <tr className={`${off ? "off" : ""} ${open ? "sel" : ""}`}>
        <td>
          <button className="name" onClick={onToggle} aria-expanded={open}>{r.name}</button>
          {r.first && <span className="pill p-info" style={{ marginLeft: 6 }}>first time</span>}
          {r.volunteer && <span className="pill p-info" style={{ marginLeft: 4 }}>volunteers</span>}
        </td>
        <td>
          <select value={r.type} onChange={e => s.setSelect(r, "regType", e.target.value, "type")} aria-label={`Type for ${r.name}`}>
            <option value="">—</option>
            {isOldType(r.type) && <option value={r.type}>old: {r.type}</option>}
            {TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </td>
        <td>
          <select className={statusClass(r.status)} value={r.status} onChange={e => s.setSelect(r, "status", e.target.value, "status")} aria-label={`Status for ${r.name}`}>
            {STATUSES.map(t => <option key={t}>{t}</option>)}
          </select>
        </td>
        <td><input type="date" value={(r.arrival ?? "").slice(0, 10)} onChange={e => s.setDate(r, "arrival", e.target.value, "arrival")} aria-label={`Arrival for ${r.name}`} /></td>
        <td><input type="date" value={(r.departure ?? "").slice(0, 10)} onChange={e => s.setDate(r, "departure", e.target.value, "departure")} aria-label={`Departure for ${r.name}`} /></td>
        <td>
          <select value={r.lodging} onChange={e => s.setSelect(r, "lodging", e.target.value, "lodging")} aria-label={`Staying for ${r.name}`}>
            <option value="">—</option>{LODGING.map(t => <option key={t}>{t}</option>)}
          </select>
        </td>
        <td className="tog">
          {MEALS.map(m => {
            const on = r.meals.some(x => x.startsWith(m.short))
            return <button key={m.short} className={`t ${on ? "on" : ""}`} aria-pressed={on} title={m.full} onClick={() => s.toggleMulti(r, "meals", r.meals, m.full, m.short, "meals")}>{m.short[0]}</button>
          })}
        </td>
        <td className="tog">
          {BANQUETS.map(b => {
            const stored = r.banquets.find(x => same(x, b.full)) ?? b.full
            const on = r.banquets.some(x => same(x, b.full))
            return <button key={b.short} className={`t ${on ? "on" : ""}`} aria-pressed={on} title={b.full} onClick={() => s.toggleMulti(r, "banquets", r.banquets, stored, stored, "banquets")}>{b.short === "Christmas Day" ? "Xmas" : "NY"}</button>
          })}
        </td>
        <td className="c"><input type="checkbox" checked={r.waiver} onChange={e => s.setCheck(r, "waiver", e.target.checked, "waiver")} aria-label={`Waiver for ${r.name}`} /></td>
        <td className="c"><input type="checkbox" checked={r.fit} onChange={e => s.setCheck(r, "fit", e.target.checked, "fit to serve")} aria-label={`Fit to serve for ${r.name}`} /></td>
        <td>
          <select value={r.intake} onChange={e => s.setSelect(r, "intake", e.target.value, "intake")} aria-label={`Intake for ${r.name}`}>
            <option value="">—</option>{INTAKE.map(t => <option key={t}>{t}</option>)}
          </select>
        </td>
        <td>
          {off ? <span className="pill p-off">{r.status.toLowerCase()}</span>
            : r.missing.length ? r.missing.map(m => <span key={m} className={m === "dates to come" || m.startsWith("old type") ? "pill p-wait" : "pill p-attn"} style={{ marginRight: 3 }}>{m}</span>)
            : <span className="pill p-done">complete</span>}
        </td>
      </tr>
      {open && (
        <tr className="detail">
          <td colSpan={12}>
            <div className="dgrid">
              <div><span className="lb">Email</span>{r.email || <span className="pill p-wait">missing</span>}</div>
              <div><span className="lb">Phone</span>{r.phone || "—"}</div>
              <div><span className="lb">Room</span>{r.rooms ? <span className="pill p-done">assigned</span> : r.lodging && r.lodging !== "Temple" ? <span className="pill p-info">{r.lodging}</span> : <span className="pill p-wait">not yet</span>}</div>
              <div><span className="lb">Dates</span>{fmtDate(r.arrival) || "?"} – {fmtDate(r.departure) || "?"}
                <label style={{ marginLeft: 10 }}><input type="checkbox" checked={r.datesTbd} onChange={e => s.setCheck(r, "datesTbd", e.target.checked, "dates to come")} /> dates still to come</label>
              </div>
              <div><span className="lb">Flags</span>
                <label><input type="checkbox" checked={r.first} onChange={e => s.setCheck(r, "firstTimer", e.target.checked, "first time")} /> first time</label>
                <label style={{ marginLeft: 10 }}><input type="checkbox" checked={r.volunteer} onChange={e => s.setCheck(r, "volunteering", e.target.checked, "volunteering")} /> volunteers</label>
              </div>
              <div><button className="btn g" onClick={() => s.allMeals(r)}>All meals &amp; both banquets</button></div>
              <TextField label="Diet notes" value={r.diet} onSave={v => s.setText(r, "diet", v, "diet notes")} />
              <TextField label="Comments" value={r.comments} onSave={v => s.setText(r, "comments", v, "comments")} wide />
              <div><button className="btn g" onClick={() => void import("@notionhq/custom-blocks/navigation").then(n => n.openPage(r.page, { mode: "side_peek" }))}>Open in Notion</button></div>
            </div>
          </td>
        </tr>
      )}
    </>
  )
}

/* Saves by itself when you leave the field, so closing the row never loses what was typed. */
function TextField({ label, value, onSave, wide }: { label: string; value: string; onSave: (v: string) => void; wide?: boolean }) {
  const [v, setV] = useState(value)
  const [saved, setSaved] = useState(false)
  useEffect(() => setV(value), [value])
  const save = () => { if (v !== value) { onSave(v); setSaved(true); setTimeout(() => setSaved(false), 2500) } }
  return (
    <div style={wide ? { gridColumn: "1 / -1" } : undefined}>
      <span className="lb">{label}{saved && <span className="pill p-done" style={{ marginLeft: 6 }}>saved ✓</span>}</span>
      <textarea rows={wide ? 3 : 2} value={v} onChange={e => setV(e.target.value)} onBlur={save} />
    </div>
  )
}

function AddPerson({ event, contacts, onDone }: { event: EventInfo; contacts: Contact[]; onDone: (msg: string) => void }) {
  const [name, setName] = useState("")
  const [who, setWho] = useState<Contact | null>(null)
  const [email, setEmail] = useState("")
  const [phone, setPhone] = useState("")
  const sugg = useMemo(() => {
    const t = fold(name.trim())
    if (who || t.length < 2) return [] as Contact[]
    return contacts.filter(c => fold(c.name).split(/\s+/).some(w => w.startsWith(t)) || fold(c.name).includes(t)).slice(0, 6)
  }, [name, who, contacts])
  const [type, setType] = useState("Guest")
  const [intake, setIntake] = useState("Office phone")
  const [arr, setArr] = useState("")
  const [dep, setDep] = useState("")
  const [all, setAll] = useState(true)
  const [vol, setVol] = useState(false)
  const [pick, setPick] = useState<string[]>([])
  const flip = (full: string) => setPick(p => p.includes(full) ? p.filter(x => x !== full) : [...p, full])
  const [busy, setBusy] = useState(false)
  async function add() {
    if (!name.trim()) return
    setBusy(true)
    /* link to the person in People; create them there first if they are new */
    let personPage: NotionPage | null = who?.page ?? null
    if (!personPage) {
      const pp: Record<string, unknown> = { name: { type: "title", title: [{ plainText: name.trim() }] } }
      if (email.trim()) pp.email = { type: "email", email: email.trim() }
      if (phone.trim()) pp.phone = { type: "phone_number", phoneNumber: phone.trim() }
      const pr = await createPage({ parent: peopleDs, properties: pp as never })
      if (pr.status === "error") { setBusy(false); onDone(`Could not create ${name.trim()} in People: ${pr.error.message}`); return }
      personPage = pr.page
    }
    const properties: Record<string, unknown> = {
      name: { type: "title", title: [{ plainText: name.trim() }] },
      person: { type: "relation", relation: [personPage] },
      event: { type: "relation", relation: [event.page] },
      status: { type: "select", select: { name: "Pending" } },
      regType: { type: "select", select: { name: type } },
      intake: { type: "select", select: { name: intake } },
    }
    if (arr) properties.arrival = { type: "date", date: { start: arr } }
    if (dep) properties.departure = { type: "date", date: { start: dep } }
    if (!arr || !dep) properties.datesTbd = { type: "checkbox", checkbox: true }
    if (vol) properties.volunteering = { type: "checkbox", checkbox: true }
    const meals = all ? MEALS.map(m => m.full) : MEALS.map(m => m.full).filter(f => pick.includes(f))
    const banq = all ? BANQUETS.map(b => b.full) : BANQUETS.map(b => b.full).filter(f => pick.includes(f))
    if (meals.length) properties.meals = { type: "multi_select", multiSelect: meals.map(name => ({ name })) }
    if (banq.length) properties.banquets = { type: "multi_select", multiSelect: banq.map(name => ({ name })) }
    const res = await createPage({ parent: participation, properties: properties as never })
    setBusy(false)
    onDone(res.status === "success" ? `${name.trim()} added to ${event.name} as Pending.` : `Could not add ${name.trim()}: ${res.error.message}`)
  }
  return (
    <div className="add no-print">
      <b>Add a person to this class</b>
      <div className="arow">
        <label className="namefield">Name<input value={name} onChange={e => { setName(e.target.value); setWho(null) }} placeholder="Type a first or last name" autoComplete="off" />
          {sugg.length > 0 && <span className="sugg">{sugg.map(c => <button key={c.name + c.email} type="button" onClick={() => { setWho(c); setName(c.name) }}>{c.name}{c.email ? <small> · {c.email}</small> : null}</button>)}</span>}
        </label>
        {who ? <span className="pill p-done linked">linked to People ✓ <button type="button" className="link" onClick={() => setWho(null)}>change</button></span>
          : name.trim().length > 1 && <>
            <label>Email<input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="new person" /></label>
            <label>Phone<input type="tel" value={phone} onChange={e => setPhone(e.target.value)} /></label>
          </>}
        <label>Type<select value={type} onChange={e => setType(e.target.value)}>{TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}</select></label>
        <label>How they signed up<select value={intake} onChange={e => setIntake(e.target.value)}>{INTAKE.map(t => <option key={t}>{t}</option>)}</select></label>
        <label>Arrives<input type="date" value={arr} onChange={e => setArr(e.target.value)} /></label>
        <label>Leaves<input type="date" value={dep} onChange={e => setDep(e.target.value)} /></label>
        {type === "Guest" && <label className="inl"><input type="checkbox" checked={vol} onChange={e => setVol(e.target.checked)} /> volunteers</label>}
        <label className="inl"><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} /> all meals &amp; both banquets</label>
        <button className="btn" onClick={add} disabled={busy || !name.trim()}>{busy ? "Adding…" : "Add as Pending"}</button>
      </div>
      {!all && (
        <div className="tog" style={{ flexWrap: "wrap", gap: 6 }}>
          <span className="hint" style={{ alignSelf: "center" }}>Meals and banquets:</span>
          {[...MEALS.map(m => ({ full: m.full, label: m.short })), ...BANQUETS.map(b => ({ full: b.full, label: b.short + " banquet" }))].map(o => (
            <button key={o.full} type="button" className={`t ${pick.includes(o.full) ? "on" : ""}`} aria-pressed={pick.includes(o.full)} onClick={() => flip(o.full)} style={{ height: 32 }}>{pick.includes(o.full) ? "✓ " : ""}{o.label}</button>
          ))}
        </div>
      )}
      <span className="hint">{who ? "This sign-up will be linked to the existing person." : "Pick the person from the list if they are already in People. Otherwise a new contact is created with the email and phone above."}</span>
    </div>
  )
}
