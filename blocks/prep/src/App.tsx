import { NotionDataSource } from "@notionhq/custom-blocks/data-sources"
import { useQuerySubscription } from "@notionhq/custom-blocks/react"
import { useLayoutEffect, useMemo, useRef, useState } from "react"
import { useEventPicker } from "../../shared/events"
import { away, chk, date, dayNum, fmtDate, multi, num, pageId, relIds, sel, text, todayIso } from "../../shared/read"
import { BoardHeader, FullscreenButton, ColourKey, printedStamp, tryPrint } from "../../shared/ui"

/* Class Prep Timeline: the 12-week run-up to one class, as a waterfall.
   Read-only. Every class with dates gets a timeline at once: the weeks are counted back from the
   first class day (week 1 starts 12 weeks before it, week 13 is the class itself and the week after).
   Progress is read from the real data: sign-ups, rooms, crews, the menu plan and the letter plan. */
const participation = NotionDataSource.fromKey("participation")
const seats = NotionDataSource.fromKey("seats")
const areas = NotionDataSource.fromKey("areas")
const days = NotionDataSource.fromKey("days")
const plan = NotionDataSource.fromKey("plan")
const comms = NotionDataSource.fromKey("comms")

type Tone = "done" | "wait" | "attn" | "info" | "off"
type Step = {
  id: string; group: string; name: string; from: number; to: number; board: string
  tone: Tone; state: string; detail: string; pct?: number
}

const iso = (n: number) => new Date(n * 86400000).toISOString().slice(0, 10)
const GROUPS = ["Sign-ups", "Letters", "Rooms", "Crews", "Kitchen", "Class"]
const DONE_PLAN = ["Sent", "Done", "Complete", "Completed"]
/* Which step waits on which (the waterfall). There is no dependency field in the data yet, so these follow the plan:
   the letters go out in order, each one only after the one before; confirmations need sign-ups; the arrival letter
   names each server's crew and lead; shopping needs the menu; the printed lists need rooms, crews and shopping. */
const DEPS: [string, string][] = [
  ["open", "missing"], ["open", "l-Confirmation"],
  ["l-Invitation / outreach", "l-Confirmation"], ["l-Confirmation", "l-Welcome letter"],
  ["l-Welcome letter", "l-Room confirmation / waitlist"], ["l-Room confirmation / waitlist", "l-Guest thank-you + feedback"],
  ["crews", "l-Room confirmation / waitlist"],
  ["menu", "shop"], ["rooms", "print"], ["crews", "print"], ["shop", "print"], ["print", "class"],
]

export function App() {
  const ev = useEventPicker("prep.event")
  const event = ev.current
  const aq = useMemo(() => areas.createQuery({}), [])
  const plq = useMemo(() => plan.createQuery({}), [])
  const pq = useMemo(() => event ? participation.createQuery({ filter: { key: "event", relation: { contains: event.page } } }) : null, [event?.id])
  const sq = useMemo(() => event ? seats.createQuery({ filter: { key: "event", relation: { contains: event.page } } }) : null, [event?.id])
  const dq = useMemo(() => event ? days.createQuery({ filter: { key: "event", relation: { contains: event.page } } }) : null, [event?.id])
  const cq = useMemo(() => event ? comms.createQuery({ filter: { key: "event", relation: { contains: event.page } } }) : null, [event?.id])
  const psnap = useQuerySubscription(pq ?? aq, { limit: 999 })
  const ssnap = useQuerySubscription(sq ?? aq, { limit: 999 })
  const dsnap = useQuerySubscription(dq ?? aq, { limit: 999 })
  const csnap = useQuerySubscription(cq ?? aq, { limit: 999 })
  const asnap = useQuerySubscription(aq, { limit: 999 })
  const plsnap = useQuerySubscription(plq, { limit: 999 })

  const people = useMemo(() => !pq ? [] : psnap.items.map(({ data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return {
      status: sel(g("status")) || "Pending", type: sel(g("regType")), lodging: sel(g("lodging")),
      arrival: date(g("arrival")), departure: date(g("departure")), meals: multi(g("meals")),
      room: relIds(g("room")).length > 0, waitlist: chk(g("waitlist")),
    }
  }).filter(p => !away(p.status, p.waitlist)), [psnap.items, pq])

  const areaList = useMemo(() => asnap.items.map(({ page, data }) => ({
    id: pageId(page), active: chk(data.getPropertyByKey("active")), need: num(data.getPropertyByKey("need")) ?? 2,
  })).filter(a => a.active), [asnap.items])
  const seatList = useMemo(() => !sq ? [] : ssnap.items.map(({ data }) => ({
    area: relIds(data.getPropertyByKey("area"))[0], state: sel(data.getPropertyByKey("state")), role: sel(data.getPropertyByKey("role")),
  })).filter(s => s.state !== "Declined" && s.state !== "Swapped"), [ssnap.items, sq])
  const dayList = useMemo(() => !dq ? [] : dsnap.items.map(({ data }) => ({
    date: date(data.getPropertyByKey("date")),
    meals: ["breakfast", "lunch", "supper"].filter(k => relIds(data.getPropertyByKey(k)).length > 0).length,
  })), [dsnap.items, dq])
  const planRows = useMemo(() => plsnap.items.map(({ page, data }) => ({
    id: pageId(page), name: text(data.getPropertyByKey("title")), events: relIds(data.getPropertyByKey("event")),
    week: num(data.getPropertyByKey("week")), type: sel(data.getPropertyByKey("letterType")), status: sel(data.getPropertyByKey("status")),
  })), [plsnap.items])
  const commRows = useMemo(() => !cq ? [] : csnap.items.map(({ data }) => ({
    step: relIds(data.getPropertyByKey("step"))[0], type: sel(data.getPropertyByKey("letterType")), status: sel(data.getPropertyByKey("status")),
  })), [csnap.items, cq])

  const start = event?.start ? dayNum(event.start) : null
  const end = event?.end ? dayNum(event.end) : start
  const today = dayNum(todayIso())
  /* week w (1..13) runs from weekStart(w) for 7 days; week 13 begins on the first class day */
  const weekStart = (w: number) => (start ?? 0) - (13 - w) * 7
  const nowWeek = start == null ? null : Math.floor((today - weekStart(1)) / 7) + 1

  const steps: Step[] = useMemo(() => {
    if (start == null) return []
    const out: Step[] = []
    const timed = (from: number, to: number, doneNow: boolean, partial: boolean): Tone => {
      if (doneNow) return "done"
      if (nowWeek == null) return "info"
      if (nowWeek > to) return "attn"
      /* in its weeks: amber, or pink when it is the last week and nothing has started */
      if (nowWeek >= from) return !partial && nowWeek === to && to > from ? "attn" : "wait"
      return "info"
    }
    const stateOf = (tone: Tone, from: number, to: number) =>
      tone === "done" ? "Done" : tone === "attn" ? (nowWeek != null && nowWeek > to ? `Late (due by week ${to})` : "Due this week, not started") : tone === "wait" ? "Due now" : nowWeek != null && nowWeek < from ? `Starts week ${from}` : "Planned"

    /* Sign-ups */
    const n = people.length
    const tSign = n > 0 ? "done" : timed(1, 2, false, false)
    out.push({ id: "open", group: "Sign-ups", name: "Class set up and sign-ups open", from: 1, to: 1, board: "Sign-ups board",
      tone: tSign, state: n > 0 ? "Done" : stateOf(tSign, 1, 2), detail: n > 0 ? `${n} signed up so far` : "No sign-ups yet. Open the class on the registration form." })
    const missing = people.filter(p => !p.arrival || !p.departure || !p.meals.length).length
    const tMiss = n > 0 && missing === 0 && (nowWeek ?? 0) >= 11 ? "done" : timed(2, 11, false, missing > 0)
    out.push({ id: "missing", group: "Sign-ups", name: "Collect missing dates and meals", from: 2, to: 11, board: "Sign-ups board",
      tone: n > 0 && missing === 0 ? "done" : tMiss, state: n > 0 && missing === 0 ? "Done" : stateOf(tMiss, 2, 11),
      detail: n ? `${missing} of ${n} still missing dates or meals` : "Starts once people sign up", pct: n ? Math.round(((n - missing) / n) * 100) : 0 })

    /* Letters: the class's Communication Plan rows, or the standard plan if none exist yet */
    const standard: [string, string, number, number][] = [
      ["Invitation to past students", "Invitation / outreach", 1, 1],
      ["Confirmation: we have a place for you", "Confirmation", 2, 4],
      ["Welcome letter", "Welcome letter", 8, 8],
      ["Arrival and pre-event info, incl. waiting list", "Room confirmation / waitlist", 11, 11],
      ["Thank-you and feedback", "Guest thank-you + feedback", 13, 13],
    ]
    const mine = planRows.filter(r => event && r.events.includes(event.id))
    for (const [name, type, from, to] of standard) {
      const row = mine.find(r => r.type === type) ?? mine.find(r => r.name.toLowerCase().startsWith(name.slice(0, 12).toLowerCase()))
      const letters = commRows.filter(c => (row && c.step === row.id) || c.type === type)
      const sent = letters.filter(c => c.status === "Sent" || c.status === "Replied").length
      const waiting = letters.filter(c => c.status === "Needs approval").length
      const done = (row && DONE_PLAN.includes(row.status)) || (letters.length > 0 && sent === letters.length)
      const w = row?.week ?? from
      const tone = timed(w, Math.max(w, to), !!done, letters.length > 0)
      out.push({ id: "l-" + type, group: "Letters", name, from: w, to: Math.max(w, to), board: "Letter Plan", tone,
        state: done ? "Done" : stateOf(tone, w, Math.max(w, to)),
        detail: letters.length ? `${sent} sent, ${waiting} waiting for approval, ${letters.length} prepared` : row ? `Plan: ${row.status || "to schedule"}` : "Not in this class's letter plan yet" })
    }

    /* Rooms */
    const temple = people.filter(p => p.lodging === "Temple" || p.room)
    const placed = temple.filter(p => p.room).length
    const roomsDone = temple.length > 0 && placed === temple.length
    const tRoom = timed(3, 8, roomsDone, placed > 0)
    out.push({ id: "rooms", group: "Rooms", name: "Decide who stays and assign rooms", from: 3, to: 8, board: "Room Assignment Board v2",
      tone: tRoom, state: roomsDone ? "Done" : stateOf(tRoom, 3, 8), detail: temple.length ? `${placed} of ${temple.length} staying at the Temple have a room` : "Nobody has asked to stay yet",
      pct: temple.length ? Math.round((placed / temple.length) * 100) : 0 })

    /* Crews */
    const covered = areaList.filter(a => seatList.filter(s => s.area === a.id).length >= a.need).length
    const led = areaList.filter(a => seatList.some(s => s.area === a.id && s.role === "Lead")).length
    const confirmed = seatList.filter(s => s.state === "Confirmed").length
    const crewsDone = areaList.length > 0 && covered === areaList.length && led === areaList.length
    const tCrew = timed(6, 10, crewsDone, seatList.length > 0)
    out.push({ id: "crews", group: "Crews", name: "Assign crews and leads", from: 6, to: 10, board: "Job Assignment Board v2",
      tone: tCrew, state: crewsDone ? "Done" : stateOf(tCrew, 6, 10),
      detail: `${covered} of ${areaList.length} crews full, ${led} with a lead, ${confirmed} of ${seatList.length} places confirmed`,
      pct: areaList.length ? Math.round((covered / areaList.length) * 100) : 0 })

    /* Kitchen */
    const classDays = dayList.filter(d => d.date && dayNum(d.date) >= start && dayNum(d.date) <= (end ?? start))
    const wantDays = (end ?? start) - start + 1
    const planned = classDays.filter(d => d.meals === 3).length
    const menuDone = planned >= wantDays && wantDays > 0
    const tMenu = timed(8, 11, menuDone, planned > 0)
    out.push({ id: "menu", group: "Kitchen", name: "Plan the menu for every class day", from: 8, to: 11, board: "Menu planner",
      tone: tMenu, state: menuDone ? "Done" : stateOf(tMenu, 8, 11), detail: `${planned} of ${wantDays} days have all three meals planned`,
      pct: wantDays ? Math.round((planned / wantDays) * 100) : 0 })
    const tShop = timed(11, 12, false, false)
    out.push({ id: "shop", group: "Kitchen", name: "Shopping list and pre-orders", from: 11, to: 12, board: "Shopping list",
      tone: tShop, state: stateOf(tShop, 11, 12), detail: "Fill the list from the menu, order what needs ordering" })

    /* Class */
    const tPrint = timed(12, 12, false, false)
    out.push({ id: "print", group: "Class", name: "Print lists, check the Crew Board and Lobby Desk", from: 12, to: 12, board: "Printable lists",
      tone: tPrint, state: stateOf(tPrint, 12, 12), detail: "Room list, arrivals by date, crews per day" })
    const inClass = today >= start && today <= (end ?? start)
    const after = today > (end ?? start)
    out.push({ id: "class", group: "Class", name: "The class", from: 13, to: 13, board: "Lobby Desk",
      tone: after ? "done" : inClass ? "wait" : "info", state: after ? "Done" : inClass ? "Running now" : `Starts ${fmtDate(iso(start))}`,
      detail: `${fmtDate(iso(start))} to ${fmtDate(iso(end ?? start))}` })
    return out
  }, [start, end, nowWeek, today, people, planRows, commRows, areaList, seatList, dayList, event?.id])

  const late = steps.filter(s => s.tone === "attn")
  const dueNow = steps.filter(s => s.tone === "wait")
  const doneN = steps.filter(s => s.tone === "done").length
  const [stamp, setStamp] = useState(printedStamp())
  const [msg, setMsg] = useState<string | null>(null)
  const doPrint = () => { setStamp(printedStamp()); setTimeout(() => tryPrint(() => setMsg("Could not make the PDF here. Try again, or use Notion's page menu › Export.")), 50) }
  const weeks = Array.from({ length: 13 }, (_, i) => i + 1)

  /* lines between steps: from the end of a step's bar to the start of the step that waits on it */
  const wfRef = useRef<HTMLDivElement | null>(null)
  const [lines, setLines] = useState<{ d: string; done: boolean; key: string; title: string }[]>([])
  const [box, setBox] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const wf = wfRef.current
    if (!wf) return
    const draw = () => {
      const base = wf.getBoundingClientRect()
      const at = (id: string, edge: "l" | "r") => {
        const el = wf.querySelector<HTMLElement>(`[data-${edge === "l" ? "first" : "last"}="${CSS.escape(id)}"]`)
        if (!el) return null
        const r = el.getBoundingClientRect()
        return { x: (edge === "l" ? r.left : r.right) - base.left + wf.scrollLeft, y: r.top + r.height / 2 - base.top + wf.scrollTop }
      }
      const out: { d: string; done: boolean; key: string; title: string }[] = []
      for (const [a, b] of DEPS) {
        const sa = steps.find(x => x.id === a), sb = steps.find(x => x.id === b)
        const p = at(a, "r"), q = at(b, "l")
        if (!sa || !sb || !p || !q) continue
        /* out to the right, down (or up) to the next row, then into the next bar; stays tidy when the next step starts earlier */
        const mid = Math.max(p.x + 8, Math.min(q.x - 8, p.x + 14))
        const d = q.x - 8 >= p.x + 8
          ? `M${p.x},${p.y} H${mid} V${q.y} H${q.x - 2}`
          : `M${p.x},${p.y} h8 V${(p.y + q.y) / 2} H${q.x - 10} V${q.y} H${q.x - 2}`
        out.push({ d, done: sa.tone === "done", key: a + ">" + b, title: `${sb.name} waits on ${sa.name}` })
      }
      setLines(out); setBox({ w: wf.scrollWidth, h: wf.scrollHeight })
    }
    draw()
    const ro = new ResizeObserver(draw); ro.observe(wf)
    return () => ro.disconnect()
  }, [steps])

  return (
    <div className="board">
      <BoardHeader feedback="Prep timeline" eventName={event?.name} title="Class Prep Timeline"
        sub={event ? `${event.name}${event.start ? ` · class starts ${fmtDate(event.start)}` : ""}${nowWeek != null ? ` · ${nowWeek < 1 ? `prep starts ${fmtDate(iso(weekStart(1)))}` : nowWeek > 13 ? "class is over" : `now in week ${nowWeek} of 13`}` : ""}` : ""}
        actions={<>{ev.select}<FullscreenButton onFail={() => setMsg("Full screen is not allowed inside Notion here. Use Notion's full-width page instead.")} /><button className="btn g no-print" onClick={doPrint}>Share PDF</button></>} />
      <div className="print-only">{event?.name} · prep timeline · printed {stamp}</div>
      {msg && <div className="msg wait">{msg}</div>}
      {event && start == null && <div className="msg wait">This class has no dates yet. Add its dates in Temple Events and the timeline appears.</div>}

      {start != null && <>
        <div className="kpis">
          <div className="kpi done"><b>{doneN}</b><span>steps done</span></div>
          <div className="kpi wait"><b>{dueNow.length}</b><span>due now</span></div>
          <div className={`kpi ${late.length ? "attn" : ""}`}><b>{late.length}</b><span>late</span></div>
          <div className="kpi info"><b>{people.length}</b><span>signed up</span></div>
        </div>
        <div className="no-print" style={{ margin: "6px 0" }}><ColourKey /></div>

        <section className="panel">
          <div className="wf" ref={wfRef} style={{ position: "relative", gridTemplateColumns: `minmax(170px,1.4fr) repeat(13, minmax(34px,1fr))` }}>
            <div className="wf-h" />
            {weeks.map(w => (
              <div key={w} className={`wf-h ${nowWeek === w ? "now" : ""} ${w === 13 ? "cls" : ""}`}>
                <b>{w === 13 ? "Class" : `Wk ${w}`}</b><small>{fmtDate(iso(weekStart(w)))}</small>
              </div>
            ))}
            {GROUPS.map(gname => {
              const rows = steps.filter(s => s.group === gname)
              if (!rows.length) return null
              return [
                <div key={gname} className="wf-g" style={{ gridColumn: "1 / -1" }}>{gname}</div>,
                ...rows.flatMap(s => [
                  <div key={s.id + "n"} className="wf-n" title={s.detail}>{s.name}</div>,
                  ...weeks.map(w => {
                    const inside = w >= s.from && w <= s.to
                    return (
                      <div key={s.id + w} className={`wf-c ${nowWeek === w ? "now" : ""}`}>
                        {inside && <span className={`bar ${s.tone} ${w === s.from ? "l" : ""} ${w === s.to ? "r" : ""}`} title={`${s.name}: ${s.state}. ${s.detail}`}
                          {...(w === s.from ? { "data-first": s.id } : {})} {...(w === s.to ? { "data-last": s.id } : {})} />}
                      </div>
                    )
                  }),
                ]),
              ]
            })}
            <svg className="wf-lines no-print-hide" width={box.w} height={box.h} aria-hidden="true">
              <defs><marker id="wf-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#6f8fd8" /></marker>
                <marker id="wf-arrow-done" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#5cb98a" /></marker></defs>
              {lines.map(l => <path key={l.key} d={l.d} className={l.done ? "ln done" : "ln"} markerEnd={`url(#${l.done ? "wf-arrow-done" : "wf-arrow"})`}><title>{l.title}</title></path>)}
            </svg>
          </div>
          <p className="hint">Lines show which step waits on which: a step can't finish before the one its line comes from. Green lines come from steps already done. Each bar is one step, placed in the weeks it belongs to. Week 1 starts 12 weeks before the first class day. The shaded column is this week.</p>
        </section>

        <section className="panel">
          <h3>Steps and where they stand</h3>
          <table className="steps"><thead><tr><th>Step</th><th>Weeks</th><th>Where it stands</th><th>Details</th><th>Board</th></tr></thead>
            <tbody>{steps.map(s => (
              <tr key={s.id}>
                <td>{s.name}</td>
                <td>{s.from === s.to ? (s.from === 13 ? "Class" : `Wk ${s.from}`) : `Wk ${s.from} to ${s.to === 13 ? "class" : s.to}`}<br /><small>{fmtDate(iso(weekStart(s.from)))} to {fmtDate(iso(weekStart(s.to) + 6))}</small></td>
                <td><span className={`pill p-${s.tone}`}>{s.state}</span></td>
                <td>{s.detail}{s.pct != null && s.tone !== "done" && s.pct > 0 && <span className="mini"><i style={{ width: `${s.pct}%` }} /></span>}</td>
                <td>{s.board}</td>
              </tr>
            ))}</tbody></table>
          <p className="hint">Read-only. Progress comes from the sign-ups, rooms, crews, menu plan and letter plan of this class. Nothing here changes data.</p>
        </section>
      </>}
    </div>
  )
}
