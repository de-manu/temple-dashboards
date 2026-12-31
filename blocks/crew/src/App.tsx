import { NotionDataSource } from "@notionhq/custom-blocks/data-sources"
import { useQuerySubscription } from "@notionhq/custom-blocks/react"
import { NotionPage } from "@notionhq/custom-blocks/pages"
import { openPage } from "@notionhq/custom-blocks/navigation"
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useEventPicker } from "../../shared/events"
import { chk, date, fmtDate, gone, multi, pageId, relIds, sel, text } from "../../shared/read"
import { rememberTile, zoomIn, zoomOut } from "../../shared/zoom"
import { BoardHeader, FullscreenButton, printedStamp } from "../../shared/ui"

/* Crew Board: read-only, for a tablet in the temple.
   Servers find their name, see their crew, who leads it, when they are needed, and open the SOP.
   Nothing can be changed here; assignments are made on the Job Assignment Board. */
const participation = NotionDataSource.fromKey("participation")
const seats = NotionDataSource.fromKey("seats")
const areas = NotionDataSource.fromKey("areas")
const sops = NotionDataSource.fromKey("sops")
type Sop = { page: NotionPage; id: string; name: string; lang: string; status: string; translations: string[]; subs: string[]; guides: string[] }

type Person = { id: string; name: string; arrival: string | null; departure: string | null; personId: string }
type Seat = { id: string; personId: string; areaId: string; lead: boolean; days: string }
type Area = { id: string; name: string; location: string; when: string[]; covers: string; schedule: string; sopIds: string[] }

const IDLE_MS = 90_000
const SOP_EXTRA_MS = 5 * 60_000
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("")
const initials = (n: string) => n.split(/\s+/).filter(Boolean).map(w => w[0]).slice(0, 2).join("").toUpperCase() || "?"
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()

export function App() {
  const ev = useEventPicker("crew.event")
  const event = ev.current

  const pq = useMemo(() => event ? participation.createQuery({ filter: { key: "event", relation: { contains: event.page } } }) : null, [event?.id])
  const sq = useMemo(() => event ? seats.createQuery({ filter: { key: "event", relation: { contains: event.page } } }) : null, [event?.id])
  const aq = useMemo(() => areas.createQuery({ sorts: [{ key: "name", direction: "ascending" }] }), [])
  const psnap = useQuerySubscription(pq ?? aq, { limit: 999 })
  const ssnap = useQuerySubscription(sq ?? aq, { limit: 999 })
  const asnap = useQuerySubscription(aq, { limit: 999 })
  const oq = useMemo(() => sops.createQuery({}), [])
  const osnap = useQuerySubscription(oq, { limit: 999 })
  const sopById = useMemo(() => new Map(osnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    const o: Sop = { page, id: pageId(page), name: text(g("title")), lang: sel(g("language")), status: sel(g("status")), translations: relIds(g("translations")), subs: relIds(g("subs")), guides: relIds(g("guides")) }
    return [o.id, o]
  })), [osnap.items])
  const spanishOf = (o: Sop) => o.translations.map(id => sopById.get(id)).find(t => t && t.lang === "Español") ?? null
  /* The SOP opens in Notion's own window, outside this board, so taps there don't count as activity.
     Give the reader 5 extra minutes before the board goes back to all crews. */
  const extraTime = useRef<(ms: number) => void>(() => {})
  const showSop = (p: NotionPage) => { extraTime.current(SOP_EXTRA_MS); void openPage(p, { mode: "center_peek" }) }
  const sopButtons = (o: Sop, sub?: boolean) => {
    const es = spanishOf(o)
    if (o.status === "To write") return <p key={o.id} className="hint">{sub ? o.name + ": " : ""}Instructions are being written. Ask your crew lead.</p>
    return (
      <div key={o.id} className={sub ? "sopsub" : "sopmain"}>
        {sub && <span className="sopname">{o.name}</span>}
        <button className={sub ? "sop small" : "sop"} onClick={() => showSop(o.page)}>{sub ? "English" : "Instructions (English)"} ›</button>
        {es && <button className={sub ? "sop small es" : "sop es"} onClick={() => showSop(es.page)}>{sub ? "Español" : "Instrucciones (Español)"} ›</button>}
      </div>
    )
  }

  const people: Person[] = useMemo(() => !pq ? [] : psnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return { id: pageId(page), name: text(g("name")) || "(no name)", arrival: date(g("arrival")), departure: date(g("departure")), status: sel(g("status")), personId: relIds(g("person"))[0] ?? "" }
  }).filter(p => !gone(p.status)), [psnap.items, pq])
  const personById = useMemo(() => new Map(people.map(p => [p.id, p])), [people])

  /* Only confirmed places show here; suggested ones (not yet confirmed by the service lead) stay on the Job Assignment Board. */
  const seatList: Seat[] = useMemo(() => !sq ? [] : ssnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return { id: pageId(page), personId: relIds(g("person"))[0] ?? "", areaId: relIds(g("area"))[0] ?? "", lead: sel(g("role")) === "Lead", days: text(g("days")), state: sel(g("state")) || "Preset" }
  }).filter(s => s.state === "Confirmed" && personById.has(s.personId)), [ssnap.items, sq, personById])

  const areaList: Area[] = useMemo(() => asnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return {
      id: pageId(page), name: text(g("name")), location: sel(g("location")), when: multi(g("when")), covers: text(g("covers")),
      schedule: text(g("schedule")), sopIds: relIds(g("sop")), active: chk(g("active")),
    }
  }).filter(a => a.active && a.name), [asnap.items])

  const crewOf = (a: Area) => seatList.filter(s => s.areaId === a.id)
    .sort((x, y) => Number(y.lead) - Number(x.lead) || (personById.get(x.personId)?.name ?? "").localeCompare(personById.get(y.personId)?.name ?? ""))
  const shown = areaList.filter(a => crewOf(a).length)
  /* Guides: people who did this service before (SOP "Guides") and are here this class. Shown so a newcomer knows whom to ask. */
  const hereByPerson = useMemo(() => new Map(people.filter(p => p.personId).map(p => [p.personId, p])), [people])
  const guidesOf = (a: Area) => {
    const ids = new Set<string>()
    for (const sid of a.sopIds) { const o = sopById.get(sid); if (!o) continue; o.guides.forEach(g => ids.add(g)); o.subs.forEach(x => sopById.get(x)?.guides.forEach(g => ids.add(g))) }
    return [...ids].map(id => hereByPerson.get(id)).filter((p): p is Person => !!p).sort((x, y) => x.name.localeCompare(y.name))
  }

  /* ---------- search with suggestions (any part of first or last name) ---------- */
  const [q, setQ] = useState("")
  const [who, setWho] = useState<string | null>(null)
  const [letter, setLetter] = useState("")
  const [openId, setOpenId] = useState<string | null>(null)
  const assigned = useMemo(() => people.filter(p => seatList.some(s => s.personId === p.id)).sort((a, b) => a.name.localeCompare(b.name)), [people, seatList])
  const sugg = useMemo(() => {
    const t = fold(q.trim())
    if (!t && letter) return assigned.filter(p => fold(p.name).split(/\s+/).some(w => w.startsWith(letter.toLowerCase())))
    if (!t) return []
    return assigned.filter(p => fold(p.name).split(/\s+/).some(w => w.startsWith(t)) || fold(p.name).includes(t)).slice(0, 8)
  }, [q, letter, assigned])
  const lettersUsed = useMemo(() => new Set(assigned.flatMap(p => fold(p.name).split(/\s+/).map(w => w.charAt(0).toUpperCase()))), [assigned])
  const choose = (id: string) => { setWho(id); setQ(personById.get(id)?.name ?? ""); setLetter(""); setOpenId(null) }
  const clear = () => { setWho(null); setQ(""); setLetter(""); setOpenId(null) }
  const whoSeats = who ? seatList.filter(s => s.personId === who) : []
  const whoAreas = new Set(whoSeats.map(s => s.areaId))

  /* kiosk: go back to the overview after a while without a touch */
  const timer = useRef<number | null>(null)
  const last = useRef(Date.now())
  const [left, setLeft] = useState<number | null>(null)
  useEffect(() => {
    const t = window.setInterval(() => {
      const rest = Math.ceil((IDLE_MS - (Date.now() - last.current)) / 1000)
      setLeft(rest <= 15 && rest > 0 ? rest : null)
    }, 1000)
    return () => window.clearInterval(t)
  }, [])
  useEffect(() => {
    const reset = (extra = 0) => {
      last.current = Date.now() + extra; setLeft(null)
      if (timer.current) window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => { setWho(null); setQ(""); setLetter(""); setOpenId(null) }, IDLE_MS + extra)
    }
    extraTime.current = (ms: number) => reset(ms)
    const onTouch = () => { if (Date.now() >= last.current) reset() }
    const evs = ["pointerdown", "keydown", "scroll"]
    evs.forEach(e => window.addEventListener(e, onTouch, { passive: true }))
    reset()
    return () => { evs.forEach(e => window.removeEventListener(e, onTouch)); if (timer.current) window.clearTimeout(timer.current) }
  }, [])

  const openArea = areaList.find(a => a.id === openId) ?? null
  const panelRef = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => { if (openId) zoomIn(panelRef.current) }, [openId])
  const openFrom = (el: HTMLElement, id: string) => { rememberTile(el, id); setOpenId(id) }
  const closePanel = () => zoomOut(panelRef.current, () => setOpenId(null))
  const [stamp, setStamp] = useState(printedStamp())
  const [msg, setMsg] = useState("")
  /* Notion blocks downloads inside boards: open the printable Notion page instead (••• → Export → PDF, or Print) */
  const doPdf = () => { setStamp(printedStamp()); try { void openPage(NotionPage.fromKey("printouts"), { mode: "center_peek" }) } catch { setMsg("The printable page is not linked yet.") } }
  const span = (p: Person) => p.arrival || p.departure ? `${fmtDate(p.arrival) || "?"} – ${fmtDate(p.departure) || "?"}` : ""
  const loading = asnap.status === "loading" || ssnap.status === "loading"

  return (
    <div className="board crew">
      <BoardHeader feedback="Crew board" eventName={event?.name} title="Service crews" sub={event ? event.name : ""} actions={<>{ev.select}<FullscreenButton onFail={() => setMsg("Full screen is not allowed inside Notion here.")} /><button className="btn g no-print" onClick={doPdf}>🖨 Print / PDF</button></>} />
      <div className="print-only">{event?.name} · {openArea ? openArea.name : "service crews"} · printed {stamp}</div>
      {msg && <div className="msg wait">{msg}</div>}
      {([["sign-ups", psnap], ["crew places", ssnap], ["crews", asnap], ["SOPs", osnap]] as const).map(([what, s]) => s.status === "error" ? <div key={what} className="msg attn" role="alert">Could not load {what}: {s.error.message}</div> : null)}

      {left != null && (who || openId) && <div className="countdown no-print" role="status">Going back to all crews in {left} s — tap anywhere to keep reading</div>}
      {/* search */}
      <div className="search no-print">
        <div className="sbox">
          <span aria-hidden>🔎</span>
          <input value={q} onChange={e => { setQ(e.target.value); setWho(null); setLetter("") }} placeholder="Find your name: first or last name" aria-label="Find your name" autoComplete="off" />
          {(q || who) && <button className="clr" onClick={clear} aria-label="Clear">×</button>}
        </div>
        {!who && !q.trim() && lettersUsed.size > 0 && (
          <div className="az" role="group" aria-label="Names starting with">
            <span className="azl" aria-hidden>or tap</span>
            {LETTERS.filter(L => lettersUsed.has(L)).map(L => <button key={L} className={letter === L ? "on" : ""} aria-pressed={letter === L} onClick={() => setLetter(letter === L ? "" : L)}>{L}</button>)}
          </div>
        )}
        {!who && sugg.length > 0 && (
          <ul className={`sugg ${letter && !q.trim() ? "grid" : ""}`} role="listbox">
            {sugg.map(p => <li key={p.id}><button onClick={() => choose(p.id)}><span className="dot">{initials(p.name)}</span>{p.name}</button></li>)}
          </ul>
        )}
        {!who && q.trim() && !sugg.length && <p className="hint">No one by that name has a crew yet. Ask the service lead.</p>}
        {who && (
          <div className="found">
            <b>{personById.get(who)?.name}</b> is on {whoSeats.length === 1 ? "this crew" : `${whoSeats.length} crews`}. Tap to see it:
            <div className="fchips">
              {whoSeats.map(s => { const a = areaList.find(x => x.id === s.areaId); return a ? <button key={s.id} onClick={e => openFrom(e.currentTarget, a.id)}>{a.name}{s.lead ? " · lead" : ""}</button> : null })}
            </div>
          </div>
        )}
      </div>

      {loading && <div className="empty">Loading crews…</div>}
      {!loading && event && !shown.length && <div className="empty">No confirmed crews for this class yet.</div>}

      {/* one crew, zoomed in */}
      {openArea && (
        <section ref={panelRef} className="panel" role="dialog" aria-label={openArea.name}>
          <div className="ph">
            <div><h2>{openArea.name}</h2><span className="sub">{[openArea.location, openArea.when.length ? openArea.when.join(", ") + " class" : ""].filter(Boolean).join(" · ")}</span></div>
            <button className="btn big g no-print" onClick={closePanel}>‹ All crews</button>
          </div>
          <div className="pgrid">
            <div>
              <h4>Who is on this crew</h4>
              <ul className="members">
                {crewOf(openArea).map(s => {
                  const p = personById.get(s.personId)!
                  return (
                    <li key={s.id} data-pop className={`${s.lead ? "lead" : ""} ${s.personId === who ? "me" : ""}`}>
                      <span className="dot">{initials(p.name)}</span>
                      <span className="mname">{p.name}{s.lead && <span className="pill p-lead">lead</span>}</span>
                      <span className="mmeta">{s.days || "whole class"}{span(p) ? ` · here ${span(p)}` : ""}</span>
                    </li>
                  )
                })}
              </ul>
            </div>
            <div>
              <h4 data-pop>Your guide</h4>
              {(() => { const gs = guidesOf(openArea); return gs.length
                ? <ul className="guides" data-pop>{gs.map(p => <li key={p.id}><span className="dot g">{initials(p.name)}</span>{p.name}{span(p) ? <small> · here {span(p)}</small> : null}</li>)}</ul>
                : <p className="hint">No guide is here for this crew yet. Ask your crew lead.</p> })()}
              <h4 data-pop>When to be there</h4>
              {openArea.schedule ? <p className="sched">{openArea.schedule}</p> : <p className="hint">No times set yet. Ask your crew lead.</p>}
              <h4 data-pop>How it works</h4>
              {openArea.sopIds.length
                ? openArea.sopIds.map(id => {
                    const o = sopById.get(id)
                    if (!o) return <a key={id} className="sop" href={`https://app.notion.com/p/${id}`} target="_blank" rel="noreferrer">Open the instructions (SOP) ›</a>
                    const subs = o.subs.map(s => sopById.get(s)).filter((x): x is Sop => !!x && x.lang !== "Español" && x.status !== "Archived")
                    return <div key={id} data-pop>{sopButtons(o)}{subs.length > 0 && <><h4>Jobs in this crew</h4>{subs.map(x => sopButtons(x, true))}</>}</div>
                  })
                : <p className="hint">No instructions linked yet.</p>}
              {openArea.covers && <><h4>What this crew takes care of</h4><p className="about">{openArea.covers}</p></>}
            </div>
          </div>
        </section>
      )}

      {/* all crews */}
      <div className={`tiles ${openArea ? "hide" : ""} ${who ? "searching" : ""}`}>
        {shown.map(a => {
          const crew = crewOf(a), lead = crew.find(s => s.lead)
          return (
            <button key={a.id} data-tile={a.id} className={`tile ${whoAreas.has(a.id) ? "hit" : ""}`} onClick={e => openFrom(e.currentTarget, a.id)}>
              <span className="tn">{a.name}</span>
              <span className="tl">{a.location}</span>
              {a.schedule && <span className="ts">{a.schedule}</span>}
              <span className="dots">
                {crew.map(s => {
                  const p = personById.get(s.personId)!
                  return <i key={s.id} className={`${s.lead ? "l" : ""} ${s.personId === who ? "me" : ""}`} title={p.name}>{initials(p.name)}</i>
                })}
              </span>
              <span className="tc">{crew.length} {crew.length === 1 ? "person" : "people"}{lead ? ` · lead ${personById.get(lead.personId)?.name.split(" ")[0]}` : ""}</span>
              {guidesOf(a).length > 0 && <span className="tg">Guide: {guidesOf(a).map(p => p.name.split(" ")[0]).join(", ")}</span>}
            </button>
          )
        })}
      </div>
    </div>
  )
}
