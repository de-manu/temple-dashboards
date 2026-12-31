import { NotionDataSource } from "@notionhq/custom-blocks/data-sources"
import { createPage, type NotionPage } from "@notionhq/custom-blocks/pages"
import { openPage } from "@notionhq/custom-blocks/navigation"
import { useQuerySubscription } from "@notionhq/custom-blocks/react"
import { useEffect, useMemo, useRef, useState, type DragEvent as RDragEvent } from "react"
import { useEventPicker } from "../../shared/events"
import { KitchenNav } from "../../shared/kitchennav"
import { chk, dash, date, gone, multi, pageId, relIds, sel, store, text, todayIso } from "../../shared/read"
import { BoardHeader, FullscreenButton } from "../../shared/ui"
import { COURSE, LEGEND, courseOrder } from "../../shared/courses"

/* Menu planner (computer): every day of a class, breakfast / lunch / supper, dishes moved, copied, added and removed.
   Writes the BREAKFAST, MAIN MEAL and SUPPER relations and the three cooks on TOC- Event Days. */
const days = NotionDataSource.fromKey("days")
const dishes = NotionDataSource.fromKey("dishes")
const participation = NotionDataSource.fromKey("participation")
const seats = NotionDataSource.fromKey("seats")
const areas = NotionDataSource.fromKey("areas")

type K = "breakfast" | "lunch" | "supper"
const KEYS: K[] = ["breakfast", "lunch", "supper"]
const COOK: Record<K, string> = { breakfast: "breakfastCook", lunch: "cook", supper: "supperCook" }
type Day = { page: NotionPage; id: string; title: string; date: string; event: string[]; type: string; status: string; meals: Record<K, string[]>; cooks: Record<K, string[]> }
type Dish = { page: NotionPage; id: string; name: string; course: string; dietary: string[]; checked: boolean; archived: boolean }
type Pick = { k: K; day: string; dish: string }

const isBanquet = (d: Day) => d.type.includes("anquet")
const isBrunch = (d: Day) => d.type.startsWith("Brunch")
const label = (d: Day, k: K) => k === "breakfast" ? (isBrunch(d) ? "Brunch" : "Breakfast") : k === "lunch" ? (isBanquet(d) ? "Banquet" : "Lunch") : "Supper"
const short = (iso: string) => new Date(iso + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })
const rel = (ids: string[]) => ({ type: "relation", relation: ids.map(id => ({ id: dash(id) })) })
const DEFAULT_COURSE: Record<K, string> = { breakfast: "Breakfast hot", lunch: "Main", supper: "Supper" }

export function App() {
  const ev = useEventPicker("planner.event")
  const event = ev.current
  const [msg, setMsg] = useState<{ tone: string; text: string } | null>(null)
  const dq = useMemo(() => days.createQuery({ ...(event ? { filter: { key: "event", relation: { contains: event.page } } } : {}), sorts: [{ key: "date", direction: "ascending" }] }), [event?.id])
  const xq = useMemo(() => dishes.createQuery({ sorts: [{ key: "name", direction: "ascending" }] }), [])
  const pq = useMemo(() => event ? participation.createQuery({ filter: { key: "event", relation: { contains: event.page } } }) : null, [event?.id])
  const dsnap = useQuerySubscription(dq, { limit: 999 })
  const xsnap = useQuerySubscription(xq, { limit: 999 })
  const psnap = useQuerySubscription(pq ?? dq, { limit: 999 })
  const sq = useMemo(() => event ? seats.createQuery({ filter: { key: "event", relation: { contains: event.page } } }) : null, [event?.id])
  const aq = useMemo(() => areas.createQuery({}), [])
  const ssnap = useQuerySubscription(sq ?? aq, { limit: 999 })
  const asnap = useQuerySubscription(aq, { limit: 200 })
  /* the kitchen team: anyone with a seat on a cooking crew for this class, plus the cooking crew's usual people and leads */
  const kitchen = useMemo(() => {
    const cook = asnap.items.filter(({ data }) => /cooking|kitchen.*chef/i.test(text(data.getPropertyByKey("name"))))
    const ids = new Set(cook.map(({ page }) => pageId(page)))
    const team = new Set<string>()
    for (const { data } of cook) for (const k of ["usual", "leads"]) relIds(data.getPropertyByKey(k)).forEach(x => team.add(x))
    if (sq) for (const { data } of ssnap.items) {
      const stt = sel(data.getPropertyByKey("state"))
      if (stt === "Declined" || stt === "Swapped") continue
      if (relIds(data.getPropertyByKey("area")).some(a => ids.has(a))) relIds(data.getPropertyByKey("person")).forEach(x => team.add(x))
    }
    return team
  }, [asnap.items, ssnap.items, sq])

  const dayList: Day[] = useMemo(() => dsnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return { page, id: pageId(page), title: text(g("title")), date: (date(g("date")) ?? "").slice(0, 10), type: sel(g("dayType")) || "Normal", status: sel(g("status")) || "Not planned",
      meals: { breakfast: relIds(g("breakfast")), lunch: relIds(g("lunch")), supper: relIds(g("supper")) },
      cooks: { breakfast: relIds(g("breakfastCook")), lunch: relIds(g("cook")), supper: relIds(g("supperCook")) }, event: relIds(g("event")) }
  }).filter(d => event && d.event.includes(event.id) && d.date), [dsnap.items, event?.id])
  const dishList: Dish[] = useMemo(() => xsnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return { page, id: pageId(page), name: text(g("name")), course: sel(g("course")), dietary: multi(g("dietary")), checked: chk(g("checked")), archived: chk(g("archived")) }
  }), [xsnap.items])
  const dishById = useMemo(() => new Map(dishList.map(d => [d.id, d])), [dishList])
  const people = useMemo(() => !pq ? [] : psnap.items.map(({ data }) => ({ name: text(data.getPropertyByKey("name")), person: relIds(data.getPropertyByKey("person"))[0] ?? "", status: sel(data.getPropertyByKey("status")) }))
    .filter(p => p.person && !gone(p.status)).sort((a, b) => a.name.localeCompare(b.name)), [psnap.items, pq])
  const nameOf = useMemo(() => new Map(people.map(p => [p.person, p.name])), [people])
  const cooks = useMemo(() => people.filter(p => kitchen.has(p.person)), [people, kitchen])

  /* ---------- writing: one change at a time, every change can be undone ---------- */
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const [undo, setUndo] = useState<{ label: string; run: () => Promise<void> }[]>([])
  useEffect(() => { setUndo([]); setPick(null); setAdding(null) }, [event?.id])
  const W = async (page: NotionPage, props: unknown) => { const r = await page.updateByKey({ properties: props as never }); if (r.status === "error") throw new Error(r.error.message) }
  const run = async (fn: () => Promise<void>) => {
    if (lock.current) { setMsg({ tone: "wait", text: "Still saving the last change… try again in a moment." }); return }
    lock.current = true; setBusy(true); setMsg(null)
    try { await fn() } catch (e) { setMsg({ tone: "attn", text: `Could not save: ${(e as Error).message}` }) }
    finally { lock.current = false; setBusy(false) }
  }
  const doUndo = () => { const last = undo[undo.length - 1]; if (!last) return
    void run(async () => { await last.run(); setUndo(u => u.filter(x => x !== last)); setMsg({ tone: "done", text: `Undone: ${last.label}` }) }) }
  const push = (label: string, back: () => Promise<void>) => setUndo(u => [...u.slice(-19), { label, run: back }])

  /* set the dish lists of one or two cells; old lists are kept for Undo */
  const setCells = async (cells: { d: Day; k: K; ids: string[] }[], what: string) => {
    const byPage = new Map<string, { d: Day; props: Record<string, unknown>; old: Record<string, unknown> }>()
    for (const c of cells) {
      const e = byPage.get(c.d.id) ?? { d: c.d, props: {}, old: {} }
      e.props[c.k] = rel(c.ids); e.old[c.k] = rel(c.d.meals[c.k]); byPage.set(c.d.id, e)
    }
    for (const e of byPage.values()) {
      if (e.d.status === "Not planned" && cells.some(c => c.d.id === e.d.id && c.ids.length > c.d.meals[c.k].length)) e.props.status = { type: "select", select: { name: "Planned" } }
      await W(e.d.page, e.props)
    }
    push(what, async () => { for (const e of byPage.values()) await W(e.d.page, { ...e.old, ...(e.props.status ? { status: { type: "select", select: { name: "Not planned" } } } : {}) }) })
  }
  const dayById = useMemo(() => new Map(dayList.map(d => [d.id, d])), [dayList])
  const nameD = (id: string) => dishById.get(id)?.name ?? "a dish"

  const place = (p: Pick, toDay: Day, toK: K, copy: boolean) => run(async () => {
    const from = dayById.get(p.day); if (!from) return
    if (toK === "supper" && isBanquet(toDay)) { setMsg({ tone: "wait", text: `${short(toDay.date)} is a banquet day: there is no supper.` }); return }
    if (from.id === toDay.id && p.k === toK) return
    if (toDay.meals[toK].includes(p.dish)) { setMsg({ tone: "wait", text: `${nameD(p.dish)} is already on ${label(toDay, toK)} ${short(toDay.date)}.` }); return }
    const cells = [{ d: toDay, k: toK, ids: [...toDay.meals[toK], p.dish] }]
    if (!copy) {
      const src = { d: from, k: p.k, ids: from.meals[p.k].filter(x => x !== p.dish) }
      cells.push(src) /* add to the new meal first, then take off the old one: a failed save never loses the dish */
    }
    await setCells(cells, `${copy ? "copy" : "move"} ${nameD(p.dish)}`)
    setMsg({ tone: "done", text: `${copy ? "Copied" : "Moved"} ${nameD(p.dish)} to ${label(toDay, toK)} ${short(toDay.date)}.` })
    setPick(null)
  })
  const remove = (d: Day, k: K, id: string) => run(async () => {
    await setCells([{ d, k, ids: d.meals[k].filter(x => x !== id) }], `remove ${nameD(id)}`)
    setMsg({ tone: "done", text: `Removed ${nameD(id)} from ${label(d, k)} ${short(d.date)}. The dish stays in the recipe book.` })
  })
  const add = (d: Day, k: K, id: string) => run(async () => {
    if (d.meals[k].includes(id)) return
    await setCells([{ d, k, ids: [...d.meals[k], id] }], `add ${nameD(id)}`)
    setAdding(null)
  })
  const addNew = (d: Day, k: K, name: string) => run(async () => {
    const r = await createPage({ parent: dishes, properties: { name: { type: "title", title: [{ plainText: name }] }, course: { type: "select", select: { name: DEFAULT_COURSE[k] } } } as never })
    if (r.status === "error") throw new Error(r.error.message)
    const id = pageId(r.page)
    await setCells([{ d, k, ids: [...d.meals[k], id] }], `add ${name}`)
    setAdding(null)
    setMsg({ tone: "done", text: `New dish “${name}” added to the recipe book as ${DEFAULT_COURSE[k]}. Open it to set the course, ingredients and labels.` })
  })
  const setCook = (d: Day, k: K, person: string) => run(async () => {
    const old = d.cooks[k]
    await W(d.page, { [COOK[k]]: rel(person ? [person] : []) })
    push(`change the ${label(d, k).toLowerCase()} cook`, async () => { await W(d.page, { [COOK[k]]: rel(old) }) })
  })
  const STATUS = ["Not planned", "Planned", "Cooked"]
  const nextStatus = (d: Day) => run(async () => {
    const old = d.status, i = STATUS.indexOf(old), nx = i < 0 ? "Planned" : STATUS[(i + 1) % STATUS.length]
    await W(d.page, { status: { type: "select", select: { name: nx } } })
    push(`mark ${short(d.date)} ${nx.toLowerCase()}`, async () => { await W(d.page, { status: { type: "select", select: { name: old } } }) })
  })

  /* ---------- moving: drag on a computer (hold Alt / Option to copy), tap on a tablet ---------- */
  const [pick, setPick] = useState<Pick | null>(null)
  const [copyMode, setCopyMode] = useState(() => store.get("planner.copy") === "1")
  const [over, setOver] = useState<string | null>(null)
  const drag = useRef<Pick | null>(null)
  const [adding, setAdding] = useState<{ k: K; day: string } | null>(null)
  const [q, setQ] = useState("")
  const [printView, setPrintView] = useState(false)

  const today = todayIso()
  const sorted = (ids: string[]) => [...ids].sort((a, b) => courseOrder(dishById.get(a)?.course ?? "") - courseOrder(dishById.get(b)?.course ?? ""))
  const errors = [dsnap, xsnap, ...(pq ? [psnap] : []), asnap].filter(s => s.status === "error").map(s => (s as { error: { message: string } }).error.message)

  const matches = useMemo(() => {
    const s = q.trim().toLowerCase(); if (!s) return []
    return dishList.filter(d => !d.archived && d.name.toLowerCase().includes(s)).slice(0, 8)
  }, [q, dishList])

  const cell = (d: Day, k: K) => {
    const noMeal = k === "supper" && isBanquet(d)
    const key = `${d.id}|${k}`
    const canDrop = !noMeal && !!pick && !(pick.day === d.id && pick.k === k)
    const drop = (e: RDragEvent) => { e.preventDefault(); setOver(null); const p = drag.current; drag.current = null; if (p) void place(p, d, k, e.altKey || copyMode) }
    return (
      <div key={key} className={`cell m-${k} ${over === key ? "over" : ""} ${noMeal ? "none" : ""} ${d.date === today ? "today" : ""}`}
        onDragOver={e => { if (noMeal || !drag.current) return; e.preventDefault(); if (over !== key) setOver(key) }}
        onDragLeave={e => { if (e.currentTarget.contains(e.relatedTarget as Node | null)) return; if (over === key) setOver(null) }}
        onDrop={drop}>
        {k !== "lunch" && !noMeal && (
          <select className="cook" value={d.cooks[k][0] ?? ""} disabled={busy} onChange={e => void setCook(d, k, e.target.value)} aria-label={`${label(d, k)} cook ${short(d.date)}`}>
            <option value="">{k === "breakfast" ? "Breakfast cook…" : "Supper person…"}</option>
            {d.cooks[k][0] && !cooks.some(p => p.person === d.cooks[k][0]) && <option value={d.cooks[k][0]}>{nameOf.get(d.cooks[k][0]) ?? "(someone)"}</option>}
            {cooks.map(p => <option key={p.person} value={p.person}>{p.name}</option>)}
          </select>
        )}
        {noMeal ? <span className="nosup">No supper (banquet)</span> : sorted(d.meals[k]).map(id => {
          const x = dishById.get(id), c = COURSE[x?.course ?? ""], on = pick?.dish === id && pick.day === d.id && pick.k === k
          const style = k === "lunch" && c && !on ? { background: c[0], color: c[1], borderColor: c[0] } : undefined
          return (
            <div key={id} className={`dish ${on ? "on" : ""}`} style={style} draggable={!busy}
              onDragStart={e => { drag.current = { k, day: d.id, dish: id }; try { e.dataTransfer.setData("text/plain", id); e.dataTransfer.effectAllowed = "copyMove" } catch { /* ignore */ } }}
              onDragEnd={() => { drag.current = null; setOver(null) }}>
              <button className="dn" onDoubleClick={() => x && void openPage(x.page, { mode: "center_peek" })} onClick={() => setPick(on ? null : { k, day: d.id, dish: id })} title="Tap, then tap “Here” in another meal">
                {x?.name ?? "(dish)"}{x && !x.checked && <i className="unchk" title="Labels not checked yet">•</i>}
              </button>
              <button className="dx" onClick={() => void remove(d, k, id)} disabled={busy} aria-label={`Remove ${x?.name}`}>×</button>
            </div>
          )
        })}
        {canDrop && <button className="here" onClick={() => pick && void place(pick, d, k, copyMode)}>{copyMode ? "Copy here" : "Move here"}</button>}
        {!noMeal && (adding?.day === d.id && adding.k === k ? (
          <div className="addbox">
            <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Dish name…" aria-label="Find a dish"
              onKeyDown={e => { if (e.key === "Escape") setAdding(null); if (e.key === "Enter") { const exact = matches.find(m => m.name.toLowerCase() === q.trim().toLowerCase()); if (exact) void add(d, k, exact.id); else if (q.trim()) void addNew(d, k, q.trim()) } }} />
            {matches.map(m => <button key={m.id} className="opt" onClick={() => void add(d, k, m.id)}>{m.name}<small>{m.course}</small></button>)}
            {q.trim() && !matches.some(m => m.name.toLowerCase() === q.trim().toLowerCase()) && <button className="opt new" onClick={() => void addNew(d, k, q.trim())}>+ New dish “{q.trim()}”</button>}
            <button className="opt cancel" onClick={() => setAdding(null)}>Cancel</button>
          </div>
        ) : <button className="plus no-print" onClick={() => { setAdding({ k, day: d.id }); setQ("") }} disabled={busy}>+ dish</button>)}
      </div>
    )
  }

  const cols = `120px repeat(${dayList.length}, minmax(150px, 1fr))`
  return (
    <div className={`board planner ${busy ? "busyc" : ""}`}>
      <BoardHeader feedback="Menu planner" eventName={event?.name} title="Menu planner" sub={event ? `${event.name} · ${dayList.length} days` : ""} actions={<>
        <KitchenNav self="plannerBoard" onFail={t => setMsg({ tone: "wait", text: t })} />
        {ev.select}
        <button className="btn g no-print" onClick={() => setPrintView(v => !v)}>{printView ? "Back to planning" : "🖨 Print view"}</button>
        <FullscreenButton onFail={() => setMsg({ tone: "wait", text: "Full screen is not allowed inside Notion here." })} />
      </>} />
      {errors.map((e, i) => <div key={i} className="msg attn">Could not load: {e}</div>)}
      {event && !dayList.length && dsnap.status === "success" && <div className="msg wait">No days are set up for this class yet in TOC- Event Days.</div>}

      {!printView && (
        <div className="bar no-print">
          <span className="legend"><b>Lunch colours:</b>{LEGEND.map(([c, l]) => <span key={c} style={{ background: COURSE[c][0], color: COURSE[c][1] }}>{l}</span>)}<span className="unk"><i className="unchk">•</i> labels not checked</span></span>
          <label className="copyt"><input type="checkbox" checked={copyMode} onChange={e => { setCopyMode(e.target.checked); store.set("planner.copy", e.target.checked ? "1" : "0") }} /> Copy instead of move</label>
          <button className="btn g" disabled={!undo.length || busy} onClick={doUndo} title={undo.length ? `Undo: ${undo[undo.length - 1].label}` : "Nothing to undo"}>↶ Undo</button>
        </div>
      )}
      {msg && <div className={`msg ${msg.tone}`} role="status">{msg.text}</div>}
      {!printView && event && asnap.status === "success" && cooks.length === 0 && <div className="msg wait">No kitchen team found for this class yet: put the cooks on the Kitchen – Cooking crew (Job board), or as usual people of that crew, and they appear in the cook lists.</div>}
      {pick && !printView && <div className="msg info">{dishById.get(pick.dish) && <button className="btn g" style={{ float: "right" }} onClick={() => void openPage(dishById.get(pick.dish)!.page, { mode: "center_peek" })}>Open recipe</button>}Moving <b>{nameD(pick.dish)}</b>: tap “{copyMode ? "Copy" : "Move"} here” in another meal, or drop it there. Tap the dish again to cancel. On a computer, hold Alt / Option while dropping to copy.</div>}

      {printView ? (
        <div className="print">
          <h2>{event?.name} · menu plan</h2>
          <p className="hint no-print">Black on white for printing: take a screenshot or a phone photo of this view.</p>
          {[0, 1, 2].map(ch => dayList.slice(ch * 9, ch * 9 + 9)).filter(c => c.length).map((chunk, ci) => <table key={ci}>
            <thead><tr><th />{chunk.map(d => <th key={d.id}>{short(d.date)}<small>{d.cooks.lunch[0] ? `Main: ${nameOf.get(d.cooks.lunch[0]) ?? "—"}` : ""}</small></th>)}</tr></thead>
            <tbody>{KEYS.map(k => <tr key={k}><th>{k === "breakfast" ? "Breakfast" : k === "lunch" ? "Lunch" : "Supper"}</th>{chunk.map(d => <td key={d.id}>{k === "supper" && isBanquet(d) ? "—" : sorted(d.meals[k]).map(id => nameD(id)).join(" · ") || ""}</td>)}</tr>)}</tbody>
          </table>)}
        </div>
      ) : (
        <div className="gridwrap">
          <div className="grid" style={{ gridTemplateColumns: cols }}>
            <div className="corner">Meal</div>
            {dayList.map(d => (
              <div key={d.id} className={`dh ${isBanquet(d) ? "bq" : ""} ${d.type === "Servers only" ? "srv" : ""} ${d.date === today ? "today" : ""}`}>
                <b>{short(d.date)}</b>
                <small>{d.type === "Normal" ? " " : d.type === "Servers only" ? "servers only" : d.type.toLowerCase()}</small>
                <select className="cook main" value={d.cooks.lunch[0] ?? ""} disabled={busy} onChange={e => void setCook(d, "lunch", e.target.value)} aria-label={`Main meal cook ${short(d.date)}`}>
                  <option value="">Main meal cook…</option>
                  {d.cooks.lunch[0] && !cooks.some(p => p.person === d.cooks.lunch[0]) && <option value={d.cooks.lunch[0]}>{nameOf.get(d.cooks.lunch[0]) ?? "(someone)"}</option>}
                  {cooks.map(p => <option key={p.person} value={p.person}>{p.name}</option>)}
                </select>
                <button className={`st st-${d.status.replace(/\s+/g, "-").toLowerCase()}`} onClick={() => void nextStatus(d)} disabled={busy} title="Tap to change: Not planned → Planned → Cooked">{d.status}</button>
              </div>
            ))}
            {KEYS.map(k => [
              <div key={`l-${k}`} className={`rl m-${k}`}>{k === "breakfast" ? "Breakfast" : k === "lunch" ? "Lunch" : "Supper"}</div>,
              ...dayList.map(d => cell(d, k)),
            ])}
          </div>
        </div>
      )}
      {!printView && <p className="foot no-print">Double-click a dish (or tap it, then “Open recipe”) to see its recipe page. Dishes live in TOC- Meals; removing one from a meal never deletes it.</p>}
    </div>
  )
}
