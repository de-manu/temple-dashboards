import { NotionDataSource } from "@notionhq/custom-blocks/data-sources"
import { createPage, type NotionPage } from "@notionhq/custom-blocks/pages"
import { useQuerySubscription } from "@notionhq/custom-blocks/react"
import { useMemo, useState } from "react"
import type { EventInfo } from "../../shared/events"
import { NamePick } from "../../shared/namepick"
import { away, chk, date, pageId, rawId, relIds, sel, text } from "../../shared/read"

/* Morning meeting (decree) leader, for everyone who looks at the dining room screen each day.
   Today's leader, then only the class days still open: tap one, pick a name, and that day leaves the list
   until it comes round, when the name shows as today's leader. A closed fold-out lists every day with its name.
   Same records as the Job board: a seat on the "Morning Meeting" crew, Role Lead, Days = the date. */
const seats = NotionDataSource.fromKey("seats")
const areas = NotionDataSource.fromKey("areas")
const MEETING = "morning meeting"
const ISO = /^\d{4}-\d{2}-\d{2}$/
const addDays = (iso: string, n: number) => new Date(Date.parse(iso + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10)
const short = (iso: string) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })
const st = (name: string) => ({ type: "select", select: { name } })

type Row = { page: NotionPage; id: string; name: string; status: string; type: string; vol: boolean; a: string | null; d: string | null; gone: boolean }
type Seat = { page: NotionPage; id: string; person: string; area: string; state: string; days: string }

export function MeetingLeaders({ event, today, people }: { event: EventInfo; today: string; people: { page: NotionPage; data: { getPropertyByKey: (k: string) => unknown } }[] }) {
  const sq = useMemo(() => seats.createQuery({ filter: { key: "event", relation: { contains: event.page } } }), [event.id])
  const aq = useMemo(() => areas.createQuery({}), [])
  const ssnap = useQuerySubscription(sq, { limit: 999 })
  const asnap = useQuerySubscription(aq, { limit: 999 })
  const [pick, setPick] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; undo?: () => Promise<void> } | null>(null)

  const area = useMemo(() => asnap.items.map(({ page, data }) => ({ page, id: pageId(page), name: text(data.getPropertyByKey("name")), active: chk(data.getPropertyByKey("active")) }))
    .find(a => a.active && a.name.toLowerCase().includes(MEETING)) ?? null, [asnap.items])

  const rows: Row[] = useMemo(() => people.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k) as never
    const status = sel(g("status")) || "Pending"
    return { page, id: pageId(page), name: text(g("name")) || "(no name)", status, type: sel(g("regType")), vol: chk(g("volunteering")),
      a: (date(g("arrival")) ?? "").slice(0, 10) || null, d: (date(g("departure")) ?? "").slice(0, 10) || null,
      gone: away(status, chk(g("waitlist"))), _ev: relIds(g("event")) } as Row & { _ev: string[] }
  }).filter(r => (r as Row & { _ev: string[] })._ev.includes(event.id) && !r.gone), [people, event.id])
  const R = useMemo(() => new Map(rows.map(r => [r.id, r])), [rows])
  /* who can lead: service program, staff, residents and guests who ticked Volunteering (as on the Job board) */
  const serves = (r: Row) => r.type === "Service Program" || r.type === "Staff" || /resident|permanent/i.test(r.type) || r.vol
  const inHouse = (r: Row, iso: string) => (!r.a || r.a <= iso) && (!r.d || iso < r.d || (iso === r.d && r.d === r.a))

  const all: Seat[] = useMemo(() => ssnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return { page, id: pageId(page), person: relIds(g("person"))[0] ?? "", area: relIds(g("area"))[0] ?? "", state: sel(g("state")) || "Preset", days: text(g("days")).trim() }
  }), [ssnap.items])
  const live = (s: Seat) => s.state !== "Declined" && s.state !== "Swapped"
  const meet = area ? all.filter(s => s.area === area.id && ISO.test(s.days)) : []
  const leaderOf = (iso: string) => meet.find(s => live(s) && s.days === iso && R.has(s.person)) ?? null

  const start = (event.start ?? today).slice(0, 10), end = (event.end ?? event.start ?? today).slice(0, 10)
  const classDays: string[] = []
  for (let iso = start; iso <= end && classDays.length < 40; iso = addDays(iso, 1)) classDays.push(iso)
  if (!area || !classDays.length || today > end) return null
  const todays = leaderOf(today)
  const inClass = classDays.includes(today)
  const open = classDays.filter(d => d >= today && !leaderOf(d))

  const W = async (page: NotionPage, props: unknown) => { const r = await page.updateByKey({ properties: props as never }); if (r.status === "error") throw new Error(r.error.message) }
  const go = async (fn: () => Promise<void>) => { setBusy(true); try { await fn() } catch (e) { setMsg({ text: `Not saved: ${(e as Error).message}` }) } finally { setBusy(false) } }

  const setLeader = (iso: string, pid: string) => go(async () => {
    const p = R.get(pid); if (!p) return
    const old = meet.filter(s => live(s) && s.days === iso)
    for (const s of old) await W(s.page, { state: st("Declined") })
    /* a declined row for the same person and day is reused, so nothing piles up */
    const reuse = meet.find(s => !live(s) && s.person === pid && s.days === iso)
    let made: NotionPage
    if (reuse) { await W(reuse.page, { state: st("Confirmed"), role: st("Lead") }); made = reuse.page }
    else {
      const r = await createPage({ parent: seats, properties: {
        title: { type: "title", title: [{ plainText: `${p.name} — ${area.name}` }] },
        event: { type: "relation", relation: [{ id: rawId(event.page) }] },
        person: { type: "relation", relation: [{ id: rawId(p.page) }] },
        area: { type: "relation", relation: [{ id: rawId(area.page) }] },
        role: st("Lead"), state: st("Confirmed"), phase: st("During"),
        days: { type: "rich_text", richText: [{ plainText: iso }] },
        notes: { type: "rich_text", richText: [{ plainText: "Morning meeting leader (signed up on the dining room screen)" }] },
      } as never })
      if (r.status === "error") throw new Error(r.error.message)
      made = r.page
    }
    setPick(null)
    setMsg({ text: `${p.name} leads the morning meeting on ${short(iso)}.`, undo: async () => { await W(made, { state: st("Declined") }); for (const s of old) await W(s.page, { state: st("Confirmed") }) } })
  })
  const clear = (iso: string) => go(async () => {
    const old = meet.filter(s => live(s) && s.days === iso)
    for (const s of old) await W(s.page, { state: st("Declined") })
    setPick(null)
    setMsg({ text: `${short(iso)} is open again.`, undo: async () => { for (const s of old) await W(s.page, { state: st("Confirmed") }) } })
  })

  const pickCur = pick ? leaderOf(pick) : null
  return (
    <section className="meet">
      <div className="mtop">
        <h3>Morning meeting leader</h3>
        {inClass && <div className="mtoday">{todays ? <><span>Today</span><b>{R.get(todays.person)?.name}</b></> : <><span>Today</span><button className="mopen big" onClick={() => setPick(today)}>No leader yet · tap to sign up</button></>}</div>}
      </div>
      {open.filter(d => d !== today || !inClass).length > 0 ? (
        <div className="mdays">
          <span className="mlabel">Open days, tap to sign up:</span>
          {open.filter(d => d !== today || !inClass).map(d => <button key={d} className="mopen" disabled={busy} onClick={() => setPick(d)}>{short(d)} +</button>)}
        </div>
      ) : <p className="mall">Every day to come has a leader.</p>}
      <details className="mlist">
        <summary>All days and names</summary>
        <div className="mgrid">{classDays.map(d => {
          const s = leaderOf(d)
          return <button key={d} className={"mrow" + (d === today ? " t" : "") + (d < today ? " past" : "")} disabled={busy || d < today} onClick={() => setPick(d)}>
            <span>{short(d)}</span><b>{s ? R.get(s.person)?.name : "open"}</b></button>
        })}</div>
      </details>
      {msg && <div className="mmsg" role="status">{msg.text}{msg.undo && <button disabled={busy} onClick={() => { const u = msg.undo!; void go(async () => { await u(); setMsg({ text: "Undone." }) }) }}>Undo</button>}<button className="x" onClick={() => setMsg(null)} aria-label="Dismiss">×</button></div>}
      {[ssnap, asnap].map((x, i) => x.status === "error" ? <div key={i} className="msg">Could not load the morning meeting: {x.error.message}</div> : null)}
      {pick && <NamePick title={`Morning meeting leader · ${short(pick)}`} busy={busy}
        people={rows.filter(r => serves(r) && inHouse(r, pick)).map(r => ({ id: r.id, name: r.name }))}
        current={pickCur ? R.get(pickCur.person)?.name ?? null : null}
        onPick={id => void setLeader(pick, id)} onClear={pickCur ? () => void clear(pick) : undefined} onClose={() => setPick(null)} />}
    </section>
  )
}
