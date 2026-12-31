import { openPage } from "@notionhq/custom-blocks/navigation"
import { NotionDataSource } from "@notionhq/custom-blocks/data-sources"
import { createPage, NotionPage } from "@notionhq/custom-blocks/pages"
import { useQuerySubscription } from "@notionhq/custom-blocks/react"
import { useLayoutEffect, useMemo, useRef, useState } from "react"
import { useEventPicker } from "../../shared/events"
import { chk, date, dayNum, fmtDate, gone, multi, num, pageId, relIds, sel, text } from "../../shared/read"
import { rememberTile, zoomIn, zoomOut } from "../../shared/zoom"
import { BoardHeader, FullscreenButton, ColourKey, printedStamp, tryPrint } from "../../shared/ui"

/* Job Assignment Board (service176).
   One tile per service area; click a tile to zoom in on the team, add or remove people,
   mark the lead and open the SOP. A place on a team is a row in Service Seats. */
const participation = NotionDataSource.fromKey("participation")
const seats = NotionDataSource.fromKey("seats")
const sops = NotionDataSource.fromKey("sops")
const areas = NotionDataSource.fromKey("areas")

type Person = {
  page: NotionPage; id: string; name: string; type: string; volunteer: boolean
  arrival: string | null; departure: string | null; comments: string
}
type Seat = {
  page: NotionPage; id: string; personId: string; areaId: string
  role: string; state: string; days: string; notes: string
}
type Area = {
  page: NotionPage; id: string; name: string; location: string; when: string[]
  need: number; min: number | null; max: number | null; minutes: number | null
  covers: string; leadNote: string; sopIds: string[]; core: boolean
}

const TYPE_LABEL: Record<string, string> = { "Service Program": "Service", "Guest": "Guest", "Staff": "Staff", "Resident": "Resident", "Permanent Guest": "Perm. guest" }
const live = (s: Seat) => s.state !== "Declined" && s.state !== "Swapped"
const rawId = (p: NotionPage) => (p.target.type === "data_source_descendant" ? p.target.pageId : "")

export function App() {
  const ev = useEventPicker("jobs.event")
  const event = ev.current

  const pq = useMemo(() => event ? participation.createQuery({ filter: { key: "event", relation: { contains: event.page } }, sorts: [{ key: "name", direction: "ascending" }] }) : null, [event?.id])
  const sq = useMemo(() => event ? seats.createQuery({ filter: { key: "event", relation: { contains: event.page } } }) : null, [event?.id])
  const aq = useMemo(() => areas.createQuery({ sorts: [{ key: "name", direction: "ascending" }] }), [])
  const psnap = useQuerySubscription(pq ?? aq, { limit: 999 })
  const ssnap = useQuerySubscription(sq ?? aq, { limit: 999 })
  const asnap = useQuerySubscription(aq, { limit: 999 })

  const people: Person[] = useMemo(() => !pq ? [] : psnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return {
      page, id: pageId(page), name: text(g("name")) || "(no name)", type: sel(g("regType")), volunteer: chk(g("volunteering")),
      arrival: date(g("arrival")), departure: date(g("departure")), comments: text(g("comments")), status: sel(g("status")),
    }
  }).filter(p => !gone((p as Person & { status: string }).status)), [psnap.items, pq])
  const seatList: Seat[] = useMemo(() => !sq ? [] : ssnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return {
      page, id: pageId(page), personId: relIds(g("person"))[0] ?? "", areaId: relIds(g("area"))[0] ?? "",
      role: sel(g("role")) || "Helper", state: sel(g("state")) || "Preset", days: text(g("days")), notes: text(g("notes")),
    }
  }), [ssnap.items, sq])
  const areaList: Area[] = useMemo(() => asnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return {
      page, id: pageId(page), name: text(g("name")), location: sel(g("location")), when: multi(g("when")),
      need: num(g("need")) ?? 2, min: num(g("min")), max: num(g("max")), minutes: num(g("minutes")),
      covers: text(g("covers")), leadNote: text(g("leadNote")), sopIds: relIds(g("sop")), core: chk(g("core")),
      active: chk(g("active")),
    }
  }).filter(a => (a as Area & { active: boolean }).active && a.name), [asnap.items])

  const oq = useMemo(() => sops.createQuery({}), [])
  const osnap = useQuerySubscription(oq, { limit: 999 })
  const sopById = useMemo(() => new Map(osnap.items.map(({ page, data }) => [pageId(page), { page, title: text(data.getPropertyByKey("title")) }])), [osnap.items])
  const personById = useMemo(() => new Map(people.map(p => [p.id, p])), [people])
  const seatsOf = (a: Area) => seatList.filter(s => s.areaId === a.id && live(s) && personById.has(s.personId))
  const jobsOf = (p: Person) => seatList.filter(s => s.personId === p.id && live(s))

  /* Green only when the places are confirmed. Suggested (Preset) places count as "waiting", so this board
     and the Crew Board (which shows confirmed places only) never disagree. */
  const confirmedOf = (a: Area) => seatsOf(a).filter(s => s.state !== "Preset")
  const tone = (a: Area) => {
    const all = seatsOf(a).length, n = confirmedOf(a).length
    if (all === 0 || (a.min != null && all < a.min)) return "attn"
    if (n < a.need || seatsOf(a).some(s => s.state === "Preset")) return "wait"
    if (a.max != null && n > a.max) return "info"
    return "done"
  }
  const hasLead = (a: Area) => seatsOf(a).some(s => s.role === "Lead")

  /* ---------- state ---------- */
  const [open, setOpen] = useState<{ id: string; origin: string } | null>(null)
  const [msg, setMsg] = useState<{ tone: string; text: string } | null>(null)
  /* Undo: the last change can be taken back for 10 seconds. */
  const [undo, setUndo] = useState<{ text: string; run: () => Promise<unknown> } | null>(null)
  const undoTimer = useRef<number | null>(null)
  const offerUndo = (text: string, run: () => Promise<unknown>) => {
    setUndo({ text, run })
    if (undoTimer.current) window.clearTimeout(undoTimer.current)
    undoTimer.current = window.setTimeout(() => setUndo(null), 10_000)
  }
  const doUndo = async () => { const u = undo; setUndo(null); if (!u) return; await u.run(); setMsg({ tone: "info", text: "Undone." }) }
  /* Quick placing: tap a person without a job, then tap a team. */
  const [placing, setPlacing] = useState<Person | null>(null)
  const stateTo = (page: NotionPage, name: string) => page.updateByKey({ properties: { state: { type: "select", select: { name } } } as never })
  const [pick, setPick] = useState("")
  const [days, setDays] = useState("")
  const [freeOnly, setFreeOnly] = useState(true)
  const openArea = areaList.find(a => a.id === open?.id) ?? null
  const panelRef = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => { if (open?.id) zoomIn(panelRef.current) }, [open?.id])
  const closePanel = () => zoomOut(panelRef.current, () => setOpen(null))

  const unassigned = people.filter(p => !jobsOf(p).length && (p.type === "Service Program" || p.volunteer))
  const filled = areaList.reduce((s, a) => s + Math.min(seatsOf(a).length, a.need), 0)
  const needed = areaList.reduce((s, a) => s + a.need, 0)

  /* ---------- writing ---------- */
  async function addSeat(a: Area, p: Person, role: "Lead" | "Helper") {
    if (!event) return
    setMsg(null)
    /* Someone taken off earlier? Bring their old row back instead of making a second one. */
    const old = seatList.find(s => s.personId === p.id && s.areaId === a.id && !live(s))
    if (old) {
      const upd: Record<string, unknown> = { state: { type: "select", select: { name: "Confirmed" } }, role: { type: "select", select: { name: role } } }
      if (days.trim()) upd.days = { type: "rich_text", richText: [{ plainText: days.trim() }] }
      const r = await old.page.updateByKey({ properties: upd as never })
      if (r.status === "error") setMsg({ tone: "attn", text: `Could not add ${p.name}: ${r.error.message}` })
      else { setMsg({ tone: "done", text: `${p.name} is back on ${a.name}${role === "Lead" ? " as lead" : ""}.` }); setPick(""); setDays(""); const prev = old.state; offerUndo(`${p.name} added to ${a.name}`, () => stateTo(old.page, prev)) }
      return
    }
    const props: Record<string, unknown> = {
      title: { type: "title", title: [{ plainText: `${p.name} — ${a.name}` }] },
      event: { type: "relation", relation: [{ id: event.page.target.type === "data_source_descendant" ? event.page.target.pageId : event.id }] },
      person: { type: "relation", relation: [{ id: rawId(p.page) }] },
      area: { type: "relation", relation: [{ id: rawId(a.page) }] },
      role: { type: "select", select: { name: role } },
      state: { type: "select", select: { name: "Confirmed" } },
      phase: { type: "select", select: { name: "During" } },
    }
    if (days.trim()) props.days = { type: "rich_text", richText: [{ plainText: days.trim() }] }
    const res = await createPage({ parent: seats, properties: props as never })
    if (res.status === "error") setMsg({ tone: "attn", text: `Could not add ${p.name}: ${res.error.message}` })
    else { setMsg({ tone: "done", text: `${p.name} added to ${a.name}${role === "Lead" ? " as lead" : ""}.` }); setPick(""); setDays(""); offerUndo(`${p.name} added to ${a.name}`, () => stateTo(res.page, "Declined")) }
  }
  async function setSeat(s: Seat, props: Record<string, unknown>, label: string) {
    setMsg(null)
    const res = await s.page.updateByKey({ properties: props as never })
    if (res.status === "error") setMsg({ tone: "attn", text: `Could not ${label}: ${res.error.message}` })
  }
  // Taking someone off a team keeps the seat row (State = Declined) so nothing is deleted.
  const nameOf = (s: Seat) => personById.get(s.personId)?.name ?? "This person"
  const takeOff = async (s: Seat) => { const prev = s.state; await setSeat(s, { state: { type: "select", select: { name: "Declined" } } }, "take this person off"); offerUndo(`${nameOf(s)} taken off`, () => stateTo(s.page, prev)) }
  const makeLead = async (s: Seat, lead: boolean) => { const prev = s.role || "Helper"; await setSeat(s, { role: { type: "select", select: { name: lead ? "Lead" : "Helper" } } }, "change the lead"); offerUndo(lead ? `${nameOf(s)} is now lead` : `${nameOf(s)} is no longer lead`, () => s.page.updateByKey({ properties: { role: { type: "select", select: { name: prev } } } as never })) }
  const confirm = (s: Seat) => setSeat(s, { state: { type: "select", select: { name: "Confirmed" } } }, "confirm")
  /* one at a time, so a failure is counted and shown instead of hidden behind the last result */
  async function confirmAll(a: Area) {
    const list = seatsOf(a).filter(x => x.state === "Preset")
    let ok = 0; const bad: string[] = []
    for (const s of list) {
      const r = await s.page.updateByKey({ properties: { state: { type: "select", select: { name: "Confirmed" } } } as never })
      if (r.status === "error") bad.push(nameOf(s)); else ok++
    }
    setMsg(bad.length ? { tone: "attn", text: `${ok} confirmed. Could not confirm: ${bad.join(", ")}. Try again.` } : { tone: "done", text: `${ok} confirmed on ${a.name}.` })
  }

  const [stamp, setStamp] = useState(printedStamp())
  const doPrint = () => { setStamp(printedStamp()); setTimeout(() => tryPrint(() => setMsg({ tone: "wait", text: "Could not make the PDF here. Try again, or use Notion's page menu › Export." })), 50) }

  /* day-by-day cover for the open team */
  /* From the first team member's arrival (servers come a week early) to the last class day. */
  const evDays = useMemo(() => {
    if (!event?.start || !event.end) return [] as string[]
    let from = dayNum(event.start)
    if (openArea) for (const s of seatsOf(openArea)) { const p = personById.get(s.personId); if (p?.arrival) from = Math.min(from, dayNum(p.arrival)) }
    const out: string[] = []
    for (let n = from; n <= dayNum(event.end); n++) out.push(new Date(n * 86400000).toISOString().slice(0, 10))
    return out
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event?.start, event?.end, openArea?.id, seatList, personById])
  const here = (p: Person, d: string) => (!p.arrival || p.arrival.slice(0, 10) <= d) && (!p.departure || p.departure.slice(0, 10) > d)

  const span = (p: Person) => p.arrival || p.departure ? `${fmtDate(p.arrival) || "?"} – ${fmtDate(p.departure) || "?"}` : "dates to come"
  const loading = asnap.status === "loading"

  return (
    <div className="board">
      <BoardHeader feedback="Job board" eventName={event?.name} title="Job Assignment Board" sub={event ? `${fmtDate(event.start)} – ${fmtDate(event.end)}` : ""}
        actions={<>{ev.select}<FullscreenButton onFail={() => setMsg({ tone: "wait", text: "Full screen is not allowed inside Notion here. Use Notion's full-width page instead." })} /><button className="btn g no-print" onClick={doPrint}>{openArea ? "Share this team" : "Share PDF"}</button></>} />
      <div className="print-only">{event?.name} · {openArea ? openArea.name : "service teams"} · printed {stamp}</div>

      <div className="kpis no-print">
        <div className={`kpi ${filled < needed ? "wait" : "done"}`}><b>{filled}/{needed}</b><span>places filled</span></div>
        <div className={`kpi ${areaList.filter(a => tone(a) === "attn").length ? "attn" : ""}`}><b>{areaList.filter(a => tone(a) === "attn").length}</b><span>teams below minimum</span></div>
        <div className={`kpi ${areaList.filter(a => !hasLead(a)).length ? "wait" : ""}`}><b>{areaList.filter(a => !hasLead(a)).length}</b><span>teams without a lead</span></div>
        <div className={`kpi ${unassigned.length ? "wait" : "done"}`}><b>{unassigned.length}</b><span>servers & volunteers without a job</span></div>
      </div>
      <div className="no-print" style={{ margin: "6px 0" }}><ColourKey /> <span className="key"><span><i style={{ background: "#c9a227" }} />lead</span></span></div>
      {[psnap, ssnap, asnap].map((s, i) => s.status === "error" ? <div key={i} className="msg attn" role="alert">Could not load data: {s.error.message}</div> : null)}
      {msg && <div className={`msg ${msg.tone}`} role="status">{msg.text}</div>}
      {loading && <div className="empty">Loading service areas…</div>}

      {/* ---------- zoomed-in team ---------- */}
      {openArea && (
        <div className="zw">
          <div ref={panelRef} className="zm" role="dialog" aria-label={openArea.name}>
            <div className="zh">
              <div>
                <h2>{openArea.name}</h2>
                <span className="hint">{openArea.location}{openArea.when.length ? " · " + openArea.when.join(", ") : ""}{openArea.minutes ? ` · about ${openArea.minutes} min a day` : ""}</span>
              </div>
              <span className={`pill p-${tone(openArea)}`}>{seatsOf(openArea).length} of {openArea.need}{openArea.min != null ? ` (min ${openArea.min})` : ""}</span>
              {seatsOf(openArea).some(s => s.state === "Preset") && <button className="btn no-print" onClick={() => void confirmAll(openArea)}>Confirm all suggested</button>}
              <button className="btn g no-print" onClick={closePanel}>‹ All teams</button>
            </div>

            <div className="zgrid">
              <div>
                <h4>Team</h4>
                <ul className="team">
                  {seatsOf(openArea).sort((a, b) => (a.role === "Lead" ? -1 : 0) - (b.role === "Lead" ? -1 : 0)).map(s => {
                    const p = personById.get(s.personId)!
                    return (
                      <li key={s.id} data-pop className={s.role === "Lead" ? "lead" : ""}>
                        <span className="mn">{p.name}{s.role === "Lead" && <span className="pill p-lead">lead</span>}{s.state === "Preset" && <span className="pill p-wait">suggested</span>}</span>
                        {s.notes && s.state === "Preset" && <span className="md">{s.notes.replace("Suggested from history (People: usual service areas / usually leads).", "From history.")}</span>}
                        <span className="md">{s.days || "whole class"} · here {span(p)}</span>
                        <span className="ma no-print">
                          {s.state === "Preset" && <button className="link" onClick={() => void confirm(s)}>Confirm</button>}
                          <button className="link" onClick={() => void makeLead(s, s.role !== "Lead")}>{s.role === "Lead" ? "Not lead" : "Make lead"}</button>
                          <button className="link danger" onClick={() => void takeOff(s)}>Take off</button>
                        </span>
                      </li>
                    )
                  })}
                  {Array.from({ length: Math.max(0, openArea.need - seatsOf(openArea).length) }).map((_, i) => <li key={"o" + i} data-pop className="open">Open place</li>)}
                </ul>

                <div className="addrow no-print">
                  <select value={pick} onChange={e => setPick(e.target.value)} aria-label="Person to add">
                    <option value="">Add someone…</option>
                    {people.filter(p => !seatsOf(openArea).some(s => s.personId === p.id))
                      .filter(p => !freeOnly || !jobsOf(p).length)
                      .sort((a, b) => (a.type === "Service Program" ? 0 : 1) - (b.type === "Service Program" ? 0 : 1) || a.name.localeCompare(b.name))
                      .map(p => <option key={p.id} value={p.id}>{p.name} · {TYPE_LABEL[p.type] ?? (p.type || "no type")}{jobsOf(p).length ? ` · ${jobsOf(p).length} job` : ""}</option>)}
                  </select>
                  <input placeholder="Days (empty = whole class)" value={days} onChange={e => setDays(e.target.value)} aria-label="Days" />
                  <button className="btn" disabled={!pick} onClick={() => { const p = personById.get(pick); if (p) void addSeat(openArea, p, "Helper") }}>Add</button>
                  <button className="btn g" disabled={!pick} onClick={() => { const p = personById.get(pick); if (p) void addSeat(openArea, p, "Lead") }}>Add as lead</button>
                  <label className="inl"><input type="checkbox" checked={freeOnly} onChange={e => setFreeOnly(e.target.checked)} /> only people without a job</label>
                </div>
              </div>

              <div>
                <h4>How it works</h4>
                {openArea.sopIds.length
                  ? openArea.sopIds.map(id => { const o = sopById.get(id); return o
                      ? <button key={id} className="sop" onClick={() => void openPage(o.page, { mode: "center_peek" })}>{o.title || "SOP / job description"} ↗</button>
                      : <span key={id} className="hint">SOP not readable from here.</span> })
                  : <div className="msg wait">No SOP linked yet. Link one in Service Areas → “SOP / job description”.</div>}
                {openArea.covers && <><h4>What this team covers</h4><p className="about">{openArea.covers}</p></>}
                {openArea.leadNote && <><h4>Note for the lead</h4><p className="about">{openArea.leadNote}</p></>}
              </div>
            </div>

            {evDays.length > 0 && (
              <div className="cover">
                <h4>People on the team who are here, day by day</h4>
                <div className="bars">
                  {evDays.map(d => {
                    const n = seatsOf(openArea).filter(s => here(personById.get(s.personId)!, d)).length
                    const t = n === 0 || (openArea.min != null && n < openArea.min) ? "attn" : n < openArea.need ? "wait" : "done"
                    return (
                      <div key={d} className="bar" title={`${fmtDate(d)}: ${n} of ${openArea.need}`}>
                        <span className={`fill ${t}`} style={{ height: `${Math.min(100, (n / Math.max(1, openArea.need)) * 100)}%` }} />
                        <b>{n}</b><small>{fmtDate(d).replace(" ", " ")}</small>
                      </div>
                    )
                  })}
                </div>
                <p className="hint">Counts each team member from their arrival day up to the day before they leave. Days written on a seat are not counted separately yet.</p>
              </div>
            )}
          </div>
        </div>
      )}
      {!openArea && <section className="unas no-print">
        <h3>Servers and volunteers without a job ({unassigned.length}){unassigned.length > 0 && <span className="hint"> · tap a name, then tap a team</span>}</h3>
        <div className="chips">
          {unassigned.map(p => <button key={p.id} type="button" className={`chip ${placing?.id === p.id ? "on" : ""}`} aria-pressed={placing?.id === p.id} title={p.comments} onClick={() => setPlacing(placing?.id === p.id ? null : p)}>{p.name}<small>{TYPE_LABEL[p.type] ?? (p.type || "no type")}{p.volunteer && p.type !== "Service Program" ? " · volunteers" : ""} · {span(p)}</small></button>)}
          {!unassigned.length && <span className="hint">Everyone in the service program and every volunteer has a job.</span>}
        </div>
        {placing && <div className="placing" role="status">Tap a team to add <b>{placing.name}</b> as a helper. <button className="link" onClick={() => setPlacing(null)}>Cancel</button></div>}
      </section>}

      {/* ---------- all teams ---------- */}
      <div className={`tiles ${openArea ? "hide" : ""}`}>
        {areaList.map(a => {
          const list = seatsOf(a), t = tone(a)
          return (
            <button key={a.id} data-tile={a.id} className={`tile ${t} ${placing ? (list.some(x => x.personId === placing.id) ? "dim" : "target") : ""}`}
              disabled={!!placing && list.some(x => x.personId === placing.id)}
              onClick={e => {
                if (placing) { const p = placing; setPlacing(null); void addSeat(a, p, "Helper"); return }
                rememberTile(e.currentTarget, a.id)
                setOpen({ id: a.id, origin: "" }); setPick("")
              }}>
              <span className="tn">{a.name}</span>
              <span className="tl">{a.location}</span>
              <span className="dots" aria-label={`${list.length} of ${a.need} places filled`}>
                {Array.from({ length: Math.max(a.need, list.length) }).map((_, i) => {
                  const s = list[i]
                  return <i key={i} className={!s ? "e" : s.role === "Lead" ? "l" : s.state === "Preset" ? "p" : "f"} />
                })}
              </span>
              <span className="tc">{confirmedOf(a).length}/{a.need} confirmed{list.some(s => s.state === "Preset") ? ` · ${list.filter(s => s.state === "Preset").length} suggested` : ""}{!hasLead(a) && list.length > 0 ? " · no lead" : ""}</span>
            </button>
          )
        })}
      </div>


      {undo && <div className="toast no-print" role="status">{undo.text}. <button onClick={() => void doUndo()}>Undo</button></div>}
    </div>
  )
}
