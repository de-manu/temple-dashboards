import { NotionDataSource } from "@notionhq/custom-blocks/data-sources"
import type { NotionPage } from "@notionhq/custom-blocks/pages"
import { useQuerySubscription } from "@notionhq/custom-blocks/react"
import { useMemo, useState } from "react"
import { useEventPicker } from "../../shared/events"
import { chk, date, fmtDate, gone, multi, pageId, relIds, sel, text, todayIso } from "../../shared/read"
import { MEAL_OPTS, mealsProp, takes } from "./meals"
import { BoardHeader, FullscreenButton, printedStamp, tryPrint } from "../../shared/ui"
import { WalkIns } from "./walkin"

/* Lobby desk board (lobby176): who arrives and leaves on a day, check-in with one tap,
   fix a departure date, and find anyone's room. People who should have arrived on an earlier day and are not
   ticked Arrived stay at the top under "Late" until they arrive or are set to Cancelled / No-show.
   Expected and late guests show their phone number, so the desk can call to check on them. */
const participation = NotionDataSource.fromKey("participation")
const rooms = NotionDataSource.fromKey("rooms")

type Person = {
  page: NotionPage; id: string; name: string; status: string; type: string
  arrival: string | null; departure: string | null; arrived: boolean; arrivedAt: string | null
  roomIds: string[]; lodging: string; comments: string; notes: string; phone: string; waiver: boolean; meals: string[]
}
const LODGING = ["Temple", "Hotel", "Local home", "Airbnb / other"]
const STATUSES = ["Pending", "Confirmed", "Waitlist", "Needs Follow-up", "Cancelled", "No-show"]
const addDays = (iso: string, n: number) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const nowIso = () => { const d = new Date(), z = -d.getTimezoneOffset(), s = z >= 0 ? "+" : "-", a = Math.abs(z)
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:00${s}${p(Math.floor(a / 60))}:${p(a % 60)}` }
const timeOf = (iso: string | null) => iso && iso.length > 10 ? new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : ""

export function App() {
  const ev = useEventPicker("lobby.event")
  const event = ev.current
  const pq = useMemo(() => event ? participation.createQuery({ filter: { key: "event", relation: { contains: event.page } }, sorts: [{ key: "name", direction: "ascending" }] }) : null, [event?.id])
  const rq = useMemo(() => rooms.createQuery({}), [])
  const psnap = useQuerySubscription(pq ?? rq, { limit: 999 })
  const rsnap = useQuerySubscription(rq, { limit: 999 })

  const roomName = useMemo(() => new Map(rsnap.items.map(({ page, data }) => [pageId(page), text(data.getPropertyByKey("title"))])), [rsnap.items])
  const people: Person[] = useMemo(() => !pq ? [] : psnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return {
      page, id: pageId(page), name: text(g("name")) || "(no name)", status: sel(g("status")) || "Pending", type: sel(g("regType")),
      arrival: date(g("arrival")), departure: date(g("departure")), arrived: chk(g("arrived")), arrivedAt: date(g("arrivedAt")),
      roomIds: relIds(g("room")), lodging: sel(g("lodging")), comments: text(g("comments")), notes: text(g("notes")), phone: text(g("phone")), waiver: chk(g("waiver")), meals: multi(g("meals")),
    }
  }), [psnap.items, pq])

  const today = todayIso()
  const [day, setDay] = useState(today)
  const [q, setQ] = useState("")
  const [msg, setMsg] = useState<{ tone: string; text: string } | null>(null)
  const room = (p: Person) => p.roomIds.map(id => roomName.get(id)).filter(Boolean).join(", ")
  const where = (p: Person) => room(p) || (p.lodging && p.lodging !== "Temple" ? p.lodging : "no room yet")

  /* state of one card: pink late or bad dates · amber expected · green arrived · grey cancelled */
  const cardTone = (p: Person) => {
    if (gone(p.status)) return "off"
    if (p.arrived) return "done"
    if (p.arrival && p.departure && p.departure < p.arrival) return "attn"
    if (p.arrival && p.arrival.slice(0, 10) < today) return "attn"
    return "wait"
  }
  const arriving = people.filter(p => p.arrival?.slice(0, 10) === day).sort((a, b) => Number(a.arrived) - Number(b.arrived) || a.name.localeCompare(b.name))
  const late = people.filter(p => !gone(p.status) && !p.arrived && p.arrival && p.arrival.slice(0, 10) < today)
  const leaving = people.filter(p => !gone(p.status) && p.departure?.slice(0, 10) === day)
  const inHouse = people.filter(p => p.arrived && !gone(p.status) && (!p.departure || p.departure.slice(0, 10) >= today))
  const found = q.trim().length > 1 ? people.filter(p => p.name.toLowerCase().includes(q.trim().toLowerCase())) : []

  async function save(p: Person, properties: Record<string, unknown>, label: string) {
    setMsg(null)
    const res = await p.page.updateByKey({ properties: properties as never })
    if (res.status === "error") setMsg({ tone: "attn", text: `Could not save ${label} for ${p.name}: ${res.error.message}` })
    else setMsg({ tone: "done", text: `${p.name}: ${label} saved.` })
  }
  const checkIn = (p: Person) => save(p, { arrived: { type: "checkbox", checkbox: true }, arrivedAt: { type: "date", date: { start: nowIso() } } }, "arrival")
  const undo = (p: Person) => save(p, { arrived: { type: "checkbox", checkbox: false }, arrivedAt: { type: "date", date: null } }, "arrival undone")
  const setDep = (p: Person, v: string) => {
    const start = v && p.departure && p.departure.length > 10 ? v + p.departure.slice(10) : v
    return save(p, { departure: { type: "date", date: start ? { start } : null } }, "departure date")
  }
  const setStatus = (p: Person, s: string) => save(p, { status: { type: "select", select: { name: s } } }, "status")
  /* meals: one tap turns a meal on or off; with none ticked the sign-up says "No Meals" (counts for the kitchen) */
  const toggleMeal = (p: Person, i: number) => { const on = takes(p.meals); on[i] = !on[i]; return save(p, { meals: mealsProp(on) }, `meals (${MEAL_OPTS.filter((_, j) => on[j]).map(m => m[0]).join(", ") || "none"})`) }
  const setLodging = (p: Person, v: string) => save(p, { lodging: { type: "select", select: v ? { name: v } : null } }, "where they stay")
  const [picked, setPicked] = useState<string | null>(null)

  const [stamp, setStamp] = useState(printedStamp())
  const doPrint = () => { setStamp(printedStamp()); setTimeout(() => tryPrint(() => setMsg({ tone: "wait", text: "Could not make the PDF here. Try again, or use Notion's page menu › Export." })), 50) }

  const [sure, setSure] = useState<string | null>(null)
  /* leaving = card in the "Leaving" list: no Arrived / Undo buttons there, so a departure can never erase an arrival */
  const card = (p: Person, leaving = false) => {
    const t = cardTone(p)
    const noRoom = !leaving && !room(p) && (!p.lodging || p.lodging === "Temple") && !gone(p.status)
    return (
      <div key={p.id} className={`card ${t}`}>
        <div className="ch">
          <b>{p.name}</b>
          <span className={`pill p-${t}`}>{t === "done" ? `arrived ${timeOf(p.arrivedAt)}` : t === "off" ? p.status.toLowerCase() : t === "attn" ? (p.arrival && p.departure && p.departure < p.arrival ? "dates wrong" : "late") : "expected"}</span>
        </div>
        <div className="cf">
          <span><small>Room</small>{where(p)}</span>
          <span><small>Arrives</small>{fmtDate(p.arrival) || "?"}{timeOf(p.arrival) ? " " + timeOf(p.arrival) : ""}</span>
          {/* the number is read from Notion when the board opens; it is never stored in the code or logs */}
          {!leaving && !p.arrived && !gone(p.status) && <span><small>Phone</small>{p.phone ? <a className="link" href={`tel:${p.phone}`}>{p.phone}</a> : "none on file"}</span>}
          <label><small>Leaves · please check</small>
            <input type="date" value={p.departure?.slice(0, 10) ?? ""} onChange={e => void setDep(p, e.target.value)} aria-label={`Departure date for ${p.name}`} />
          </label>
        </div>
        {!gone(p.status) && <div className="meals no-print" role="group" aria-label={`Meals for ${p.name}`}>
          <small>Meals</small>
          {MEAL_OPTS.map(([short], i) => { const on = takes(p.meals)[i]; return <button key={short} className={"mchip" + (on ? " on" : "")} aria-pressed={on} onClick={() => void toggleMeal(p, i)}>{on ? "✓ " : ""}{short}</button> })}
          {!takes(p.meals).some(Boolean) && <span className="mnone">{p.meals.length ? "no meals" : "not chosen yet"}</span>}
        </div>}
        {!room(p) && !gone(p.status) && <label className="stay no-print"><small>Staying at</small>
          <select value={p.lodging} onChange={e => void setLodging(p, e.target.value)} aria-label={`Where ${p.name} stays`}>
            <option value="">not set</option>{LODGING.map(l => <option key={l}>{l}</option>)}
          </select></label>}
        {noRoom && <div className="alert">! No room yet — please call the room lead before handing over a key.</div>}
        {!leaving && !p.waiver && !gone(p.status) && <div className="alert">! Liability waiver not signed — please have it signed at the desk, then tick “Liability Waiver” on their sign-up.</div>}
        {(p.notes || p.comments) && <div className="cn">{(p.notes || p.comments).slice(0, 160)}</div>}
        <div className="ca no-print">
          {!leaving && !p.arrived && !gone(p.status) && <button className="btn big" onClick={() => void checkIn(p)}>✓ Arrived</button>}
          {!leaving && p.arrived && <button className="btn g" onClick={() => {
            if (sure === p.id) { setSure(null); void undo(p) } else { setSure(p.id); setTimeout(() => setSure(x => x === p.id ? null : x), 4000) }
          }}>{sure === p.id ? "Tap again to undo" : "Undo arrival"}</button>}
          <select value={p.status} onChange={e => void setStatus(p, e.target.value)} aria-label={`Status for ${p.name}`}>
            {STATUSES.map(s => <option key={s}>{s}</option>)}
          </select>
          {p.phone && (leaving || p.arrived) && <a className="link" href={`tel:${p.phone}`}>Call</a>}
        </div>
      </div>
    )
  }

  return (
    <div className="board">
      <BoardHeader feedback="Lobby desk" eventName={event?.name} title="Lobby Desk" sub={new Date(day + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}
        actions={<>{ev.select}<FullscreenButton onFail={() => setMsg({ tone: "wait", text: "Full screen is not allowed inside Notion here. Use Notion's full-width page instead." })} /><button className="btn g no-print" onClick={doPrint}>Share PDF</button></>} />
      <div className="print-only">{event?.name} · lobby list for {fmtDate(day)} · printed {stamp}</div>

      <div className="search no-print">
        <input placeholder="Who is where? Type a name" value={q} onChange={e => setQ(e.target.value)} aria-label="Find a person" />
        {found.length > 0 && (
          <ul>{found.slice(0, 8).map(p => <li key={p.id} className="pick" role="button" tabIndex={0} onClick={() => setPicked(x => x === p.id ? null : p.id)} onKeyDown={e => { if (e.key === "Enter") setPicked(x => x === p.id ? null : p.id) }}><b>{p.name}</b><span>{where(p)}</span><span className={`pill p-${cardTone(p)}`}>{p.arrived ? "here" : gone(p.status) ? p.status.toLowerCase() : `arrives ${fmtDate(p.arrival) || "?"}`}</span></li>)}</ul>
        )}
        {found.length > 0 && <p className="hint">Tap a name to open their card: meals, departure date, status.</p>}
        {picked && found.some(p => p.id === picked) && <div className="cards">{card(found.find(p => p.id === picked)!)}</div>}
        {q.trim().length > 1 && !found.length && <p className="hint">Nobody with that name is signed up for this class.</p>}
      </div>

      <div className="daybar no-print">
        <button className="btn g" onClick={() => setDay(addDays(day, -1))} aria-label="Previous day">‹</button>
        <button className={`btn ${day === today ? "" : "g"}`} onClick={() => setDay(today)}>Today</button>
        <button className="btn g" onClick={() => setDay(addDays(day, 1))} aria-label="Next day">›</button>
        <input type="date" value={day} onChange={e => e.target.value && setDay(e.target.value)} aria-label="Day shown" />
      </div>

      <div className="kpis no-print">
        <div className="kpi wait"><b>{arriving.filter(p => !p.arrived && !gone(p.status)).length}</b><span>still expected {day === today ? "today" : fmtDate(day)}</span></div>
        <div className="kpi done"><b>{arriving.filter(p => p.arrived).length}</b><span>arrived</span></div>
        <div className={`kpi ${late.length ? "attn" : ""}`}><b>{late.length}</b><span>late (not here yet)</span></div>
        <div className="kpi"><b>{leaving.length}</b><span>leaving {day === today ? "today" : fmtDate(day)}</span></div>
        <div className="kpi info"><b>{inHouse.length}</b><span>in the house</span></div>
      </div>
      <div className="legend no-print">
        <span><i className="wait" />expected</span><span><i className="attn" />late or dates wrong</span><span><i className="done" />arrived</span><span><i className="off" />cancelled / no-show</span>
      </div>
      {psnap.status === "error" && <div className="msg attn" role="alert">Could not load sign-ups: {psnap.error.message}</div>}
      {msg && <div className={`msg ${msg.tone}`} role="status">{msg.text}</div>}

      <WalkIns event={event ? { page: event.page, id: event.id, name: event.name } : null} onMsg={(tone, text) => setMsg({ tone, text })} />

      {late.length > 0 && day === today && <><h3>Late: should have arrived already</h3><div className="cards">{late.map(p => card(p))}</div></>}
      <h3>Arriving {day === today ? "today" : fmtDate(day)} ({arriving.length})</h3>
      <div className="cards">{arriving.map(p => card(p))}{!arriving.length && <p className="hint">Nobody is due on this day.</p>}</div>
      <h3>Leaving {day === today ? "today" : fmtDate(day)} ({leaving.length})</h3>
      <div className="cards">{leaving.map(p => card(p, true))}{!leaving.length && <p className="hint">Nobody leaves on this day.</p>}</div>
    </div>
  )
}
