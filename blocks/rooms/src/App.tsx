import { NotionDataSource } from "@notionhq/custom-blocks/data-sources"
import type { NotionPage } from "@notionhq/custom-blocks/pages"
import { useQuerySubscription } from "@notionhq/custom-blocks/react"
import { useMemo, useState } from "react"
import { useEventPicker } from "../../shared/events"
import { chk, date, dayNum, fmtDate, gone, num, pageId, relIds, sel, text, dash } from "../../shared/read"
import { BoardHeader, FullscreenButton, ColourKey, printedStamp, tryPrint } from "../../shared/ui"

/* Room Assignment Board (rooms176).
   Who still needs a bed, which rooms have space on which nights, and one click to place a person.
   A room is assigned on the person's Participation row (Room Assigned), as in earlier classes. */
const participation = NotionDataSource.fromKey("participation")
const rooms = NotionDataSource.fromKey("rooms")

type Person = {
  page: NotionPage; id: string; name: string; status: string; type: string
  arrival: string | null; departure: string | null; lodging: string; waitlist: boolean
  roomIds: string[]; personIds: string[]; comments: string; notes: string
  from: number; to: number; datesKnown: boolean
}
type Room = {
  page: NotionPage; id: string; title: string; floor: string; roomType: string; beds: number
  blocked: boolean; comment: string; residentIds: string[]
}
type Occ = { name: string; from: number; to: number; who?: Person; resident?: boolean }

const TYPE_LABEL: Record<string, string> = {
  "Service Program": "Service", "Guest": "Guest", "Staff": "Staff", "Resident": "Resident", "Permanent Guest": "Perm. guest",
}
const shortType = (t: string) => TYPE_LABEL[t] ?? (t || "no type")
const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })
const dayIso = (n: number) => new Date(n * 86400000).toISOString().slice(0, 10)

export function App() {
  const ev = useEventPicker("rooms.event")
  const event = ev.current
  const evFrom = event?.start ? dayNum(event.start) : 0
  const evTo = event?.end ? dayNum(event.end) + 1 : evFrom + 1 // nights end the morning after the last day

  /* ---------- data ---------- */
  const pq = useMemo(() => event
    ? participation.createQuery({ filter: { key: "event", relation: { contains: event.page } }, sorts: [{ key: "name", direction: "ascending" }] })
    : null, [event?.id])
  const rq = useMemo(() => rooms.createQuery({ sorts: [{ key: "title", direction: "ascending" }] }), [])
  const psnap = useQuerySubscription(pq ?? rq, { limit: 999 })
  // room history: every earlier sign-up that had a room
  const hq = useMemo(() => participation.createQuery({ filter: { key: "room", relation: { isNotEmpty: true } }, sorts: [{ key: "arrival", direction: "descending" }] }), [])
  const hsnap = useQuerySubscription(hq, { limit: 999 })
  const rsnap = useQuerySubscription(rq, { limit: 999 })

  const people: Person[] = useMemo(() => !pq ? [] : psnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    const arrival = date(g("arrival")), departure = date(g("departure"))
    const from = arrival ? dayNum(arrival) : evFrom
    let to = departure ? dayNum(departure) : evTo
    if (to <= from) to = from + 1
    return {
      page, id: pageId(page), name: text(g("name")) || "(no name)", status: sel(g("status")) || "Pending",
      type: sel(g("regType")), arrival, departure, lodging: sel(g("lodging")), waitlist: chk(g("waitlist")),
      roomIds: relIds(g("room")), personIds: relIds(g("person")), comments: text(g("comments")), notes: text(g("notes")),
      from, to, datesKnown: !!(arrival && departure),
    }
  }).filter(p => !gone(p.status)), [psnap.items, pq, evFrom, evTo])
  /* The nights to check: from the first arrival (servers come a week early) to the last departure. */
  const winFrom = people.reduce((m, p) => Math.min(m, p.from), evFrom)
  const winTo = people.reduce((m, p) => Math.max(m, p.to), evTo)

  const roomList: Room[] = useMemo(() => rsnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return {
      page, id: pageId(page), title: text(g("title")), floor: sel(g("floor")), roomType: sel(g("roomType")),
      beds: num(g("beds")) ?? 1, blocked: chk(g("notAvailable")), comment: text(g("comment")), residentIds: relIds(g("residents")),
    }
  }).filter(r => r.title && !/general/i.test(r.title) && r.roomType !== "Bed" && r.roomType !== "Storage")
    .sort((a, b) => natural(a.floor, b.floor) || natural(a.title, b.title)), [rsnap.items])

  /* last room each person had in an earlier class */
  const lastRoom = useMemo(() => {
    const startOf = new Map(ev.list.map(e => [e.id, e.start ?? ""]))
    const nameOf = new Map(ev.list.map(e => [e.id, e.name]))
    const best = new Map<string, { room: string; event: string; start: string }>()
    for (const { data } of hsnap.items) {
      const evId = relIds(data.getPropertyByKey("event"))[0] ?? ""
      if (!evId || evId === event?.id) continue
      const start = startOf.get(evId) ?? ""
      const room = relIds(data.getPropertyByKey("room"))[0]
      for (const pid of relIds(data.getPropertyByKey("person"))) {
        const cur = best.get(pid)
        if (room && (!cur || start > cur.start)) best.set(pid, { room, event: nameOf.get(evId) ?? "", start })
      }
    }
    return best
  }, [hsnap.items, ev.list, event?.id])
  const lastOf = (p: Person) => p.personIds.map(id => lastRoom.get(id)).find(Boolean)

  /* who lives where all year (People → Permanent room) */
  const residentRoomOf = useMemo(() => {
    const m = new Map<string, Room>()
    for (const r of roomList) for (const pid of r.residentIds) m.set(pid, r)
    return m
  }, [roomList])
  const homeRoom = (p: Person) => p.personIds.map(id => residentRoomOf.get(id)).find(Boolean)

  /* occupants per room, night by night */
  const occ = useMemo(() => {
    const m = new Map<string, Occ[]>()
    const add = (roomId: string, o: Occ) => { const l = m.get(roomId) ?? []; l.push(o); m.set(roomId, l) }
    const placedPersonIds = new Set<string>()
    for (const p of people) {
      for (const rid of p.roomIds) add(rid, { name: p.name, from: p.from, to: p.to, who: p })
      p.personIds.forEach(id => placedPersonIds.add(id))
    }
    for (const r of roomList) for (const pid of r.residentIds) {
      const p = people.find(x => x.personIds.includes(pid))
      if (p && p.roomIds.includes(r.id)) continue // already counted above
      add(r.id, { name: p ? p.name : "Resident", from: evFrom - 365, to: evTo + 365, who: p, resident: true })
    }
    return m
  }, [people, roomList, evFrom, evTo])

  const nightsLoad = (roomId: string, from: number, to: number, extra?: Occ) => {
    const list = [...(occ.get(roomId) ?? []), ...(extra ? [extra] : [])]
    let max = 0
    for (let n = from; n < to; n++) max = Math.max(max, list.filter(o => o.from <= n && n < o.to).length)
    return max
  }
  const roomState = (r: Room) => {
    const list = occ.get(r.id) ?? []
    const peak = nightsLoad(r.id, winFrom, winTo)
    if (r.blocked && list.some(o => !o.resident)) return { cls: "attn", label: "blocked but has guests", peak }
    if (r.blocked) return { cls: "off", label: "not available", peak }
    if (peak > r.beds) return { cls: "attn", label: `${peak} people on ${r.beds} bed${r.beds > 1 ? "s" : ""}`, peak }
    if (list.length && list.every(o => o.resident)) return { cls: "info", label: "resident", peak }
    if (peak >= r.beds) return { cls: "done", label: "full", peak }
    if (peak > 0) return { cls: "wait", label: `${r.beds - peak} bed${r.beds - peak > 1 ? "s" : ""} free`, peak }
    return { cls: "", label: `${r.beds} bed${r.beds > 1 ? "s" : ""} free`, peak }
  }

  /* ---------- who still needs a bed ---------- */
  const needsBed = people.filter(p => !p.roomIds.length && !homeRoom(p) && (p.lodging === "Temple" || p.lodging === ""))
  const [q, setQ] = useState("")
  const [floorF, setFloorF] = useState("")
  const [onlyFit, setOnlyFit] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ tone: string; text: string } | null>(null)
  const pickedP = people.find(p => p.id === picked) ?? null
  const fits = (r: Room, p: Person) => !r.blocked && !p.roomIds.includes(r.id) &&
    nightsLoad(r.id, p.from, p.to, { name: p.name, from: p.from, to: p.to }) <= r.beds

  async function assign(p: Person, r: Room) {
    setMsg(null)
    const props: Record<string, unknown> = { room: { type: "relation", relation: [{ id: r.page.target.type === "data_source_descendant" ? r.page.target.pageId : r.id }] } }
    if (!p.lodging) props.lodging = { type: "select", select: { name: "Temple" } }
    const res = await p.page.updateByKey({ properties: props as never })
    if (res.status === "error") setMsg({ tone: "attn", text: `Could not place ${p.name}: ${res.error.message}` })
    else { setMsg({ tone: "done", text: `${p.name} → ${r.title}` }); setPicked(null) }
  }
  async function unassign(p: Person, r: Room) {
    setMsg(null)
    /* Only this room: a person can be linked to more than one room. */
    const keep = p.roomIds.filter(id => id !== r.id).map(id => ({ id: dash(id) }))
    const res = await p.page.updateByKey({ properties: { room: { type: "relation", relation: keep } } as never })
    if (res.status === "error") setMsg({ tone: "attn", text: `Could not take ${p.name} out of ${r.title}: ${res.error.message}` })
    else setMsg({ tone: "wait", text: `${p.name} taken out of ${r.title}. They are back in the list on the left.` })
  }
  async function toggleBlocked(r: Room) {
    const res = await r.page.updateByKey({ properties: { notAvailable: { type: "checkbox", checkbox: !r.blocked } } as never })
    if (res.status === "error") setMsg({ tone: "attn", text: `Could not change ${r.title}: ${res.error.message}` })
  }

  /* ---------- numbers ---------- */
  const openRooms = roomList.filter(r => !r.blocked)
  const totalBeds = openRooms.reduce((s, r) => s + r.beds, 0)
  const busiest = (() => {
    let best = { n: winFrom, used: 0 }
    for (let n = winFrom; n < winTo; n++) {
      let used = 0
      for (const r of openRooms) used += Math.min(r.beds, nightsLoad(r.id, n, n + 1))
      if (used > best.used) best = { n, used }
    }
    return best
  })()
  const conflicts = roomList.filter(r => roomState(r).cls === "attn")
  const floors = [...new Set(roomList.map(r => r.floor || "—"))]
  const shownRooms = roomList.filter(r => (!floorF || (r.floor || "—") === floorF) && (!onlyFit || !pickedP || fits(r, pickedP)))

  const [stamp, setStamp] = useState(printedStamp())
  const doPrint = () => { setStamp(printedStamp()); setTimeout(() => tryPrint(() => setMsg({ tone: "wait", text: "Could not make the PDF here. Try again, or use Notion's page menu › Export." })), 50) }

  const span = (p: Person) => p.datesKnown ? `${fmtDate(p.arrival)} – ${fmtDate(p.departure)}` : "dates to come"
  const loadingRooms = rsnap.status === "loading"

  return (
    <div className="board">
      <BoardHeader feedback="Room board" eventName={event?.name} title="Room Assignment Board" sub={event ? `${fmtDate(event.start)} – ${fmtDate(event.end)}` : ""}
        actions={<>{ev.select}<FullscreenButton onFail={() => setMsg({ tone: "wait", text: "Full screen is not allowed inside Notion here. Use Notion's full-width page instead." })} /><button className="btn g no-print" onClick={doPrint}>Share PDF</button></>} />
      <div className="print-only">{event?.name} · room list · printed {stamp}</div>

      <div className="kpis no-print">
        <div className={`kpi ${needsBed.length ? "wait" : "done"}`}><b>{needsBed.length}</b><span>still need a bed</span></div>
        <div className="kpi"><b>{people.filter(p => p.roomIds.length).length}</b><span>placed</span></div>
        <div className="kpi"><b>{busiest.used}/{totalBeds}</b><span>beds used on the busiest night{busiest.used ? ` (${fmtDate(dayIso(busiest.n))})` : ""}</span></div>
        <div className={`kpi ${conflicts.length ? "attn" : ""}`}><b>{conflicts.length}</b><span>rooms to check</span></div>
        <div className="kpi off"><b>{roomList.filter(r => r.blocked).length}</b><span>rooms not available</span></div>
      </div>
      <div className="no-print" style={{ margin: "6px 0" }}><ColourKey /></div>
      {psnap.status === "error" && <div className="msg attn" role="alert">Could not load sign-ups: {psnap.error.message}</div>}
      {rsnap.status === "error" && <div className="msg attn" role="alert">Could not load rooms: {rsnap.error.message}</div>}
      {msg && <div className={`msg ${msg.tone}`} role="status">{msg.text}</div>}

      <div className="split">
        <aside className="queue no-print" aria-label="People who still need a bed">
          <div className="qhead">
            <b>Still need a bed</b>
            <input placeholder="Search name" value={q} onChange={e => setQ(e.target.value)} aria-label="Search people" />
          </div>
          {needsBed.length === 0 && <div className="empty">Everyone staying at the Temple has a room.</div>}
          {needsBed.filter(p => !q || p.name.toLowerCase().includes(q.toLowerCase()))
            .sort((a, b) => (a.lodging === "Temple" ? 0 : 1) - (b.lodging === "Temple" ? 0 : 1) || a.from - b.from)
            .map(p => (
              <button key={p.id} className={`pcard ${picked === p.id ? "on" : ""}`} aria-pressed={picked === p.id}
                onClick={() => setPicked(picked === p.id ? null : p.id)}>
                <span className="pn">{p.name}</span>
                <span className="pm">
                  <span className="pill p-info">{shortType(p.type)}</span>
                  <span className={p.datesKnown ? "" : "pill p-wait"}>{span(p)}</span>
                  {p.waitlist && <span className="pill p-wait">waitlist</span>}
                  {!p.lodging && <span className="pill p-wait">staying where?</span>}
                </span>
                {(() => {
                  const l = lastOf(p); const lr = l && roomList.find(r => r.id === l.room)
                  if (!l || !lr) return null
                  const ok = fits(lr, p)
                  return (
                    <span className="last">
                      Last time: <b>{lr.title}</b> ({l.event})
                      {ok && p.lodging && !p.waitlist && <span role="button" tabIndex={0} className="same" onClick={e => { e.stopPropagation(); void assign(p, lr) }}
                        onKeyDown={e => { if (e.key === "Enter") { e.stopPropagation(); void assign(p, lr) } }}>Same room again</span>}
                      {!ok && <span className="pill p-wait">not free now</span>}
                    </span>
                  )
                })()}
                {(p.comments || p.notes) && <span className="pc">{(p.comments || p.notes).slice(0, 110)}{(p.comments || p.notes).length > 110 ? "…" : ""}</span>}
              </button>
            ))}
          <p className="hint">Pick a person, then click a room on the right. Rooms that have a free bed on all of their nights are marked “fits”.</p>
        </aside>

        <section className="floors">
          <div className="lenses no-print">
            <select value={floorF} onChange={e => setFloorF(e.target.value)} aria-label="Floor">
              <option value="">All floors</option>{floors.map(f => <option key={f} value={f}>Floor {f}</option>)}
            </select>
            {pickedP && <label className="inl"><input type="checkbox" checked={onlyFit} onChange={e => setOnlyFit(e.target.checked)} /> only rooms that fit {pickedP.name.split(" ")[0]}</label>}
            {pickedP && <span className="pill p-sel">Placing: {pickedP.name} · {span(pickedP)}</span>}
          </div>
          {loadingRooms && <div className="empty">Loading rooms…</div>}
          {floors.filter(f => !floorF || f === floorF).map(f => {
            const list = shownRooms.filter(r => (r.floor || "—") === f)
            if (!list.length) return null
            return (
              <div key={f} className="floor">
                <h3>Floor {f}</h3>
                <div className="rooms">
                  {list.map(r => {
                    const st = roomState(r)
                    const can = pickedP ? fits(r, pickedP) : false
                    const os = (occ.get(r.id) ?? []).sort((a, b) => a.from - b.from)
                    return (
                      <div key={r.id} className={`room ${st.cls} ${pickedP ? (can ? "fit" : "nofit") : ""}`}>
                        <div className="rt">
                          <b>{r.title}</b>
                          <span className="rb">{r.beds} bed{r.beds > 1 ? "s" : ""}</span>
                          <span className={`pill ${st.cls ? "p-" + st.cls : "p-free"}`}>{st.label}</span>
                        </div>
                        <ul className="occ">
                          {os.map((o, i) => (
                            <li key={i} className={o.resident ? "res" : ""}>
                              <span>{o.name}</span>
                              <span className="od">{o.resident ? "lives here" : o.who ? span(o.who) : ""}</span>
                              {o.who && !o.resident && <button className="x no-print" title={`Take ${o.name} out of this room`} aria-label={`Take ${o.name} out of ${r.title}`} onClick={() => void unassign(o.who!, r)}>×</button>}
                            </li>
                          ))}
                        </ul>
                        {r.comment && (r.blocked || st.cls === "attn") && <div className="rc">{r.comment.slice(0, 140)}</div>}
                        <div className="ra no-print">
                          {pickedP && can && <button className="btn sm" onClick={() => void assign(pickedP, r)}>Put {pickedP.name.split(" ")[0]} here</button>}
                          {pickedP && !can && !r.blocked && <span className="hint">no free bed on all {pickedP.name.split(" ")[0]}’s nights</span>}
                          <button className="link sm" onClick={() => void toggleBlocked(r)}>{r.blocked ? "Make available" : "Mark not available"}</button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </section>
      </div>
      <p className="foot">Nights count from arrival to the morning of departure. People without dates count for the whole class. Residents count as using their bed every night.</p>
    </div>
  )
}
