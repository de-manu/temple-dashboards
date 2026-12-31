import { NotionDataSource } from "@notionhq/custom-blocks/data-sources"
import { useQuerySubscription } from "@notionhq/custom-blocks/react"
import { useMemo, useState } from "react"
import { useEventPicker } from "../../shared/events"
import { chk, date, dayNum, fmtDate, away, multi, num, pageId, relIds, sel, text } from "../../shared/read"
import { BoardHeader, FullscreenButton, ColourKey, printedStamp, tryPrint } from "../../shared/ui"

/* Event Overview (sponsor176): one read-only page with the numbers that matter for a class.
   Nothing on this board changes data. */
const participation = NotionDataSource.fromKey("participation")
const seats = NotionDataSource.fromKey("seats")
const areas = NotionDataSource.fromKey("areas")
const rooms = NotionDataSource.fromKey("rooms")

const dayIso = (n: number) => new Date(n * 86400000).toISOString().slice(0, 10)
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

export function App() {
  const ev = useEventPicker("overview.event")
  const event = ev.current
  const aq = useMemo(() => areas.createQuery({}), [])
  const rq = useMemo(() => rooms.createQuery({}), [])
  const pq = useMemo(() => event ? participation.createQuery({ filter: { key: "event", relation: { contains: event.page } } }) : null, [event?.id])
  const sq = useMemo(() => event ? seats.createQuery({ filter: { key: "event", relation: { contains: event.page } } }) : null, [event?.id])
  const psnap = useQuerySubscription(pq ?? aq, { limit: 999 })
  const ssnap = useQuerySubscription(sq ?? aq, { limit: 999 })
  const asnap = useQuerySubscription(aq, { limit: 999 })
  const rsnap = useQuerySubscription(rq, { limit: 999 })

  const all = useMemo(() => !pq ? [] : psnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return {
      id: pageId(page), name: text(g("name")), status: sel(g("status")) || "Pending", type: sel(g("regType")),
      arrival: date(g("arrival")), departure: date(g("departure")), tbd: chk(g("datesTbd")), lodging: sel(g("lodging")),
      meals: multi(g("meals")), banquets: multi(g("banquets")), rooms: relIds(g("room")).length, first: chk(g("firstTimer")),
      waiver: chk(g("waiver")), volunteer: chk(g("volunteering")),
    }
  }), [psnap.items, pq])
  const people = all.filter(p => !away(p.status))

  const evFrom = event?.start ? dayNum(event.start) : 0
  const evTo = event?.end ? dayNum(event.end) : evFrom
  // show from the earliest arrival (servers come early) to the latest departure, capped to a sensible window
  const span = useMemo(() => {
    let a = evFrom, b = evTo
    for (const p of people) {
      if (p.arrival) a = Math.min(a, Math.max(evFrom - 10, dayNum(p.arrival)))
      if (p.departure) b = Math.max(b, Math.min(evTo + 6, dayNum(p.departure)))
    }
    const out: number[] = []
    for (let n = a; n <= b; n++) out.push(n)
    return out
  }, [people, evFrom, evTo])
  const onSite = (p: (typeof people)[number], n: number) => {
    const a = p.arrival ? dayNum(p.arrival) : evFrom, d = p.departure ? dayNum(p.departure) : evTo + 1
    return a <= n && n < d
  }
  const sleepsHere = (p: (typeof people)[number]) => p.lodging === "Temple" || p.rooms > 0

  const beds = useMemo(() => rsnap.items.map(({ data }) => ({
    title: text(data.getPropertyByKey("title")), type: sel(data.getPropertyByKey("roomType")),
    beds: num(data.getPropertyByKey("beds")) ?? 1, blocked: chk(data.getPropertyByKey("notAvailable")),
  })).filter(r => r.title && !/general/i.test(r.title) && r.type !== "Bed" && r.type !== "Storage" && !r.blocked)
    .reduce((s, r) => s + r.beds, 0), [rsnap.items])

  const nights = span.map(n => ({ n, here: people.filter(p => onSite(p, n)).length, temple: people.filter(p => sleepsHere(p) && onSite(p, n)).length }))
  const peakTemple = Math.max(0, ...nights.map(x => x.temple))
  const maxHere = Math.max(1, ...nights.map(x => x.here), beds)
  const mealDays = nights.filter(x => x.n >= evFrom && x.n <= evTo)
  /* same rule as the kitchen: on the departure day people still have breakfast */
  const atMeal = (p: (typeof people)[number], n: number, key: string) => onSite(p, n) || (key === "Breakfast" && !!p.departure && dayNum(p.departure) === n && (!p.arrival || dayNum(p.arrival) <= n))
  const meal = (n: number, key: string) => people.filter(p => atMeal(p, n, key) && p.meals.some(m => m.startsWith(key))).length
  const banquet = (key: string) => people.filter(p => p.banquets.some(b => b.startsWith(key))).length

  const count = (f: (p: (typeof people)[number]) => boolean) => people.filter(f).length
  const byType = [
    ["Service", count(p => p.type === "Service Program" || p.type === "Server")],
    ["Guests", count(p => p.type === "Guest" || p.type === "Guest - Volunteer")],
    ["Staff", count(p => p.type === "Staff")],
    ["Residents", count(p => p.type === "Resident" || p.type === "Renter")],
    ["Permanent guests", count(p => p.type === "Permanent Guest")],
    ["No type yet", count(p => !p.type)],
  ] as [string, number][]
  const missing = [
    ["Dates", count(p => !p.arrival || !p.departure)],
    ["Meals", count(p => !p.meals.length)],
    ["Waiver (service)", count(p => (p.type === "Service Program" || p.type === "Server") && !p.waiver)],
    ["Sign-up type", count(p => !p.type)],
  ] as [string, number][]

  const areaList = asnap.items.map(({ page, data }) => ({ id: pageId(page), name: text(data.getPropertyByKey("name")), active: chk(data.getPropertyByKey("active")), need: num(data.getPropertyByKey("need")) ?? 2, min: num(data.getPropertyByKey("min")) }))
    .filter(a => a.active)
  const seatList = !sq ? [] : ssnap.items.map(({ data }) => ({ area: relIds(data.getPropertyByKey("area"))[0], state: sel(data.getPropertyByKey("state")), role: sel(data.getPropertyByKey("role")) }))
    .filter(s => s.state !== "Declined" && s.state !== "Swapped")
  const team = areaList.map(a => {
    const n = seatList.filter(s => s.area === a.id).length
    return { ...a, n, lead: seatList.some(s => s.area === a.id && s.role === "Lead"), tone: n === 0 || (a.min != null && n < a.min) ? "attn" : n < a.need ? "wait" : "done" }
  }).sort((a, b) => a.n / a.need - b.n / b.need)

  const needBed = count(p => p.lodging === "Temple" && !p.rooms)
  const [stamp, setStamp] = useState(printedStamp())
  const [msg, setMsg] = useState<string | null>(null)
  const doPrint = () => { setStamp(printedStamp()); setTimeout(() => tryPrint(() => setMsg("Could not make the PDF here. Try again, or use Notion's page menu › Export.")), 50) }

  return (
    <div className="board">
      <BoardHeader feedback="Overview" eventName={event?.name} title="Event Overview" sub={event ? `${event.name} · ${fmtDate(event.start)} – ${fmtDate(event.end)}` : ""}
        actions={<>{ev.select}<FullscreenButton onFail={() => setMsg("Full screen is not allowed inside Notion here. Use Notion's full-width page instead.")} /><button className="btn g no-print" onClick={doPrint}>Share PDF</button></>} />
      <div className="print-only">{event?.name} · overview · printed {stamp}</div>
      {msg && <div className="msg wait">{msg}</div>}
      {psnap.status === "error" && <div className="msg attn">Could not load sign-ups: {psnap.error.message}</div>}

      <div className="kpis">
        <div className="kpi"><b>{people.length}</b><span>signed up</span></div>
        <div className="kpi done"><b>{count(p => p.status === "Confirmed")}</b><span>confirmed</span></div>
        <div className="kpi wait"><b>{count(p => p.status === "Pending" || p.status === "Needs Follow-up")}</b><span>pending</span></div>
        <div className="kpi info"><b>{count(p => p.status === "Waitlist")}</b><span>waitlist</span></div>
        <div className="kpi info"><b>{count(p => p.first)}</b><span>first time</span></div>
        <div className="kpi off"><b>{all.length - people.length}</b><span>cancelled / no-show</span></div>
      </div>
      <div className="no-print" style={{ margin: "6px 0" }}><ColourKey /></div>

      <div className="grid2">
        <section className="panel">
          <h3>Who is coming</h3>
          <ul className="bars-h">{byType.filter(([, n]) => n).map(([l, n]) => (
            <li key={l}><span>{l}</span><i style={{ width: `${(n / Math.max(1, people.length)) * 100}%` }} className={l === "No type yet" ? "wait" : ""} /><b>{n}</b></li>
          ))}</ul>
        </section>
        <section className="panel">
          <h3>Still missing</h3>
          <ul className="bars-h">{missing.map(([l, n]) => (
            <li key={l}><span>{l}</span><i style={{ width: `${(n / Math.max(1, people.length)) * 100}%` }} className={n ? "attn" : "done"} /><b>{n}</b></li>
          ))}</ul>
          <p className="hint">Fix these on the Sign-ups board.</p>
        </section>
      </div>

      <section className="panel">
        <h3>People here each night · beds at the Temple: {beds} · busiest night {peakTemple} sleeping at the Temple</h3>
        <div className="cols">
          {nights.map(x => (
            <div key={x.n} className={`col ${x.n >= evFrom && x.n <= evTo ? "cls" : ""}`} title={`${fmtDate(dayIso(x.n))}: ${x.here} here, ${x.temple} sleeping at the Temple`}>
              <div className="stack">
                <span className="all" style={{ height: `${(x.here / maxHere) * 100}%` }} />
                <span className={`tmp ${x.temple > beds ? "over" : ""}`} style={{ height: `${(x.temple / maxHere) * 100}%` }} />
                <span className="cap" style={{ bottom: `${(beds / maxHere) * 100}%` }} />
              </div>
              <b>{x.here}</b>
              <small>{WD[new Date(x.n * 86400000).getUTCDay()]}<br />{fmtDate(dayIso(x.n))}</small>
            </div>
          ))}
        </div>
        <p className="hint"><span className="sw all" /> everyone here · <span className="sw tmp" /> sleeping at the Temple · dashed line = beds available · shaded days = the class itself. People without dates count for the whole class.</p>
        {needBed > 0 && <div className="msg wait">{needBed} people staying at the Temple have no room yet. Place them on the Room Assignment Board.</div>}
      </section>

      <div className="grid2">
        <section className="panel">
          <h3>Meals for the kitchen</h3>
          <table className="meals"><thead><tr><th>Day</th><th>Breakfast</th><th>Lunch</th><th>Supper</th></tr></thead>
            <tbody>{mealDays.map(x => (
              <tr key={x.n}><td>{WD[new Date(x.n * 86400000).getUTCDay()]} {fmtDate(dayIso(x.n))}</td><td>{meal(x.n, "Breakfast")}</td><td>{meal(x.n, "Lunch")}</td><td>{meal(x.n, "Supper")}</td></tr>
            ))}</tbody></table>
          <p className="hint">Banquets: Christmas Day <b>{banquet("Christmas Day")}</b> · New Year’s Day <b>{banquet("New Year")}</b>. Only people with meals filled in are counted ({count(p => !p.meals.length)} still missing).</p>
        </section>
        <section className="panel">
          <h3>Service teams</h3>
          <ul className="teams">{team.map(t => (
            <li key={t.id} className={t.tone}><span>{t.name}</span><b>{t.n}/{t.need}</b>{!t.lead && <span className="pill p-wait">no lead</span>}</li>
          ))}</ul>
          <p className="hint">Fill teams on the Job Assignment Board.</p>
        </section>
      </div>
    </div>
  )
}
