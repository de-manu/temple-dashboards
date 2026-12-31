import { NotionDataSource } from "@notionhq/custom-blocks/data-sources"
import { createPage, type NotionPage } from "@notionhq/custom-blocks/pages"
import { openPage } from "@notionhq/custom-blocks/navigation"
import { useQuerySubscription } from "@notionhq/custom-blocks/react"
import { useEffect, useMemo, useRef, useState } from "react"
import { useEventPicker } from "../../shared/events"
import { KitchenNav } from "../../shared/kitchennav"
import { dash, date, dayNum, multi, num, pageId, rawId, relIds, sel, store, text, todayIso } from "../../shared/read"
import { BoardHeader, FullscreenButton } from "../../shared/ui"

/* Shopping list (kitchen tablet or computer): one row per thing to buy (TOC- Shopping list).
   Rows come from the menu plan ("Fill from the menu") and from anyone in the kitchen ("Add"). */
const shopping = NotionDataSource.fromKey("shopping")
const ingredients = NotionDataSource.fromKey("ingredients")
const days = NotionDataSource.fromKey("days")
const dishes = NotionDataSource.fromKey("dishes")
const recipe = NotionDataSource.fromKey("recipe")

type Line = { page: NotionPage; id: string; item: string; ing: string; amount: string; need: string; forText: string; by: string; status: string; at: string; from: string; created: string }
type Ing = { page: NotionPage; id: string; name: string; cat: string; must: string[]; where: string[] }
const STORES = ["Any store", "Health food store", "Online"]
const iso = (n: number) => new Date(n * 86400000).toISOString().slice(0, 10)
const short = (s: string) => s ? new Date(s + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) : ""
const rt = (v: string) => ({ type: "rich_text", richText: v ? [{ plainText: v }] : [] })
const st = (v: string) => ({ type: "select", select: v ? { name: v } : null })
const dt = (v: string) => ({ type: "date", date: v ? { start: v } : null })

export function App() {
  const ev = useEventPicker("shopping.event")
  const event = ev.current
  const [msg, setMsg] = useState<{ tone: string; text: string } | null>(null)
  const sq = useMemo(() => event ? shopping.createQuery({ filter: { key: "class", relation: { contains: event.page } } }) : null, [event?.id])
  const iq = useMemo(() => ingredients.createQuery({ sorts: [{ key: "title", direction: "ascending" }] }), [])
  const dq = useMemo(() => days.createQuery({ ...(event ? { filter: { key: "event", relation: { contains: event.page } } } : {}), sorts: [{ key: "date", direction: "ascending" }] }), [event?.id])
  const xq = useMemo(() => dishes.createQuery({}), [])
  const ssnap = useQuerySubscription(sq ?? iq, { limit: 999 })
  const isnap = useQuerySubscription(iq, { limit: 999 })
  const dsnap = useQuerySubscription(dq, { limit: 999 })
  const xsnap = useQuerySubscription(xq, { limit: 999 })
  const rq = useMemo(() => recipe.createQuery({}), [])
  const rsnap = useQuerySubscription(rq, { limit: 999 })
  /* recipe lines: amount of an ingredient for 10 people, per dish */
  const rlines = useMemo(() => rsnap.items.map(({ data }) => ({ dish: relIds(data.getPropertyByKey("dish"))[0] ?? "", ing: relIds(data.getPropertyByKey("ingredient"))[0] ?? "",
    amount: num(data.getPropertyByKey("amount")), unit: sel(data.getPropertyByKey("unit")) })).filter(l => l.dish && l.ing), [rsnap.items])

  const lines: Line[] = useMemo(() => !sq ? [] : ssnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return { page, id: pageId(page), item: text(g("title")), ing: relIds(g("ingredient"))[0] ?? "", amount: text(g("amount")), need: (date(g("need")) ?? "").slice(0, 10),
      forText: text(g("for")), by: text(g("by")), status: sel(g("status")) || "To buy", at: sel(g("at")), from: sel(g("from")), created: "" }
  }), [ssnap.items, sq])
  const ings: Ing[] = useMemo(() => isnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return { page, id: pageId(page), name: text(g("title")), cat: sel(g("category")), must: multi(g("must")), where: multi(g("where")) }
  }), [isnap.items])
  const ingById = useMemo(() => new Map(ings.map(i => [i.id, i])), [ings])
  const dayList = useMemo(() => dsnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return { page, id: pageId(page), date: (date(g("date")) ?? "").slice(0, 10), ev: relIds(g("event")), banquet: sel(g("dayType")).includes("anquet"), cookFor: { Breakfast: num(g("breakfastFor")), Lunch: num(g("lunchFor")), Supper: num(g("supperFor")) } as Record<string, number | null>, meals: [["Breakfast", relIds(g("breakfast"))], ["Lunch", relIds(g("lunch"))], ["Supper", relIds(g("supper"))]] as [string, string[]][] }
  }).filter(d => event && d.ev.includes(event.id) && d.date), [dsnap.items, event?.id])
  const dishById = useMemo(() => {
    const m = new Map(xsnap.items.map(({ page, data }) => [pageId(page), { page, name: text(data.getPropertyByKey("name")), ings: relIds(data.getPropertyByKey("ingredients")), lines: [] as typeof rlines }]))
    for (const l of rlines) { const x = m.get(l.dish); if (x) { x.lines.push(l); if (!x.ings.includes(l.ing)) x.ings = [...x.ings, l.ing] } }
    return m
  }, [xsnap.items, rlines])

  /* ---------- one change at a time, with undo ---------- */
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const [undo, setUndo] = useState<{ label: string; run: () => Promise<void> }[]>([])
  useEffect(() => setUndo([]), [event?.id])
  const W = async (page: NotionPage, props: unknown) => { const r = await page.updateByKey({ properties: props as never }); if (r.status === "error") throw new Error(r.error.message) }
  const run = async (fn: () => Promise<void>) => {
    if (lock.current) { setMsg({ tone: "wait", text: "Still saving the last change… try again in a moment." }); return }
    lock.current = true; setBusy(true); setMsg(null)
    try { await fn() } catch (e) { setMsg({ tone: "attn", text: `Could not save: ${(e as Error).message}` }) } finally { lock.current = false; setBusy(false) }
  }
  const push = (label: string, back: () => Promise<void>) => setUndo(u => [...u.slice(-19), { label, run: back }])
  const doUndo = () => { const last = undo[undo.length - 1]; if (!last) return
    void run(async () => { await last.run(); setUndo(u => u.filter(x => x !== last)); setMsg({ tone: "done", text: `Undone: ${last.label}` }) }) }

  /* ---------- the view ---------- */
  const today = todayIso(), tn = dayNum(today)
  const [shopAt, setShopAt] = useState(() => store.get("shopping.at") || "Any store")
  const [win, setWin] = useState(() => store.get("shopping.win") || "4")
  const [tab, setTab] = useState<"buy" | "done" | "all">("buy")
  const [by, setBy] = useState<"kind" | "store" | "day">(() => (store.get("shopping.by") as "kind" | "store" | "day") || "kind")
  const [print, setPrint] = useState(false)
  const [other, setOther] = useState<string | null>(null)
  const done = (s: string) => s === "Bought" || s === "Have it"
  /* "next days" count from today, or from the first day of the class when it has not started yet */
  const base = Math.max(tn, dayList[0] ? dayNum(dayList[0].date) : tn)
  const until = win === "all" ? Infinity : base + Number(win) - 1
  /* still to buy: everything due up to the end of the window (late items stay visible); done: only inside the window */
  const inWin = (l: Line) => win === "all" || !l.need || (done(l.status) ? dayNum(l.need) >= base && dayNum(l.need) <= until : dayNum(l.need) <= until)
  const live = useMemo(() => lines.filter(l => l.status !== "Removed"), [lines])
  const shown = live.filter(l => inWin(l) && (tab === "all" || (tab === "buy" ? !done(l.status) : done(l.status))))
  const storeOf = (l: Line) => (ingById.get(l.ing)?.where ?? []).find(w => w !== "Any store") ?? "Any store"
  const groupKey = (l: Line) => by === "kind" ? (l.from === "Menu" ? (ingById.get(l.ing)?.cat || "Other") : "Added by the kitchen") : by === "store" ? storeOf(l) : (l.need ? short(l.need) : "No date")
  const groups = useMemo(() => {
    const m = new Map<string, Line[]>()
    for (const l of [...shown].sort((a, b) => (a.need || "9").localeCompare(b.need || "9") || a.item.localeCompare(b.item))) { const k = groupKey(l); m.set(k, [...(m.get(k) ?? []), l]) }
    return [...m.entries()]
  }, [shown, by, ingById])
  const inWinAll = live.filter(inWin), nDone = inWinAll.filter(l => done(l.status)).length
  const printGroups = useMemo(() => {
    const m = new Map<string, Line[]>()
    for (const l of inWinAll.filter(l => !done(l.status)).sort((a, b) => a.item.localeCompare(b.item))) { const k = groupKey(l); m.set(k, [...(m.get(k) ?? []), l]) }
    return [...m.entries()]
  }, [inWinAll, by, ingById])
  /* planned dishes in these days with no ingredients linked: the list cannot be complete for them */
  const unlinked = useMemo(() => {
    const out: { id: string; label: string }[] = []
    for (const d of dayList) {
      if (dayNum(d.date) < base || dayNum(d.date) > until) continue
      for (const [meal, ids] of d.meals) {
        if (meal === "Supper" && d.banquet) continue
        for (const id of ids) { const x = dishById.get(id); if (x && !x.ings.length) out.push({ id, label: `${x.name} (${short(d.date)})` }) }
      }
    }
    return out
  }, [dayList, dishById, base, until])
  const storeList = useMemo(() => [...new Set([...STORES, ...ings.flatMap(i => i.where), ...lines.map(l => l.at)].filter(x => x && x !== "Pre-order"))], [ings, lines])
  const preorders = live.filter(l => l.status === "To buy" && (ingById.get(l.ing)?.where ?? []).includes("Pre-order"))

  /* ---------- actions ---------- */
  const setStatus = (l: Line, s: string) => run(async () => {
    const old = { status: st(l.status), at: st(l.at) }
    await W(l.page, { status: st(s), at: st(s === "Bought" && shopAt !== "Any store" ? shopAt : "") })
    push(`${l.item}: ${s.toLowerCase()}`, async () => { await W(l.page, old) })
  })
  const markOrdered = () => run(async () => {
    for (const l of preorders) await W(l.page, { status: st("Ordered") })
    const list = [...preorders]
    push("mark pre-orders as ordered", async () => { for (const l of list) await W(l.page, { status: st("To buy") }) })
    setMsg({ tone: "done", text: `${list.length} pre-order${list.length === 1 ? "" : "s"} marked as ordered.` })
  })
  const setAmount = (l: Line, v: string) => { if (v === l.amount) return; void run(async () => { const old = l.amount; await W(l.page, { amount: rt(v) }); push(`${l.item} amount`, async () => { await W(l.page, { amount: rt(old) }) }) }) }

  /* add by hand */
  const [who, setWho] = useState(() => store.get("shopping.who") || "")
  const [what, setWhat] = useState(""), [amt, setAmt] = useState(""), [need, setNeed] = useState(""), [extra, setExtra] = useState(false)
  const [chosen, setChosen] = useState<Ing | null>(null), [taOpen, setTaOpen] = useState(false)
  const amtRef = useRef<HTMLInputElement | null>(null)
  const ingMatch = useMemo(() => { const s = what.trim().toLowerCase(); return s.length < 2 ? [] : ings.filter(i => i.name.toLowerCase().includes(s)).slice(0, 6) }, [what, ings])
  const choose = (i: Ing) => { setChosen(i); setWhat(i.name); setTaOpen(false); window.setTimeout(() => amtRef.current?.focus(), 0) }
  const pickIng = () => chosen && chosen.name === what ? chosen : ings.find(i => i.name.toLowerCase() === what.trim().toLowerCase())
  const addLine = (ing?: Ing) => run(async () => {
    if (!event) return
    const name = ing?.name ?? what.trim(); if (!name) return
    if (!who.trim()) { setMsg({ tone: "wait", text: "Please write your name first, so the shopper knows who to ask." }); return }
    const props: Record<string, unknown> = { title: { type: "title", title: [{ plainText: name }] }, amount: rt(amt.trim()), by: rt(who.trim()), need: dt(extra ? today : (need || iso(tn + 1))),
      status: st(extra ? "Bought" : "To buy"), from: st(extra ? "Extra" : "Kitchen request"), class: { type: "relation", relation: [{ id: rawId(event.page) || dash(event.id) }] } }
    if (extra && shopAt !== "Any store") props.at = st(shopAt)
    if (ing) props.ingredient = { type: "relation", relation: [{ id: dash(ing.id) }] }
    const r = await createPage({ parent: shopping, properties: props as never })
    if (r.status === "error") throw new Error(r.error.message)
    const pg = r.page
    push(`add ${name}`, async () => { await W(pg, { status: st("Removed") }) })
    setWhat(""); setAmt(""); setChosen(null); store.set("shopping.who", who.trim())
    setMsg({ tone: "done", text: extra ? `${name} added as bought${shopAt !== "Any store" ? ` at ${shopAt}` : ""}.` : `${name} is on the list for ${short(need || iso(tn + 1))}.` })
  })

  /* fill from the menu: every ingredient of every dish planned in the window, once per day.
     Pre-order ingredients are taken from all days, so their deadline shows in time.
     Rows already there get their "For" brought up to date; menu rows nothing needs any more are set to Removed. */
  const fill = () => run(async () => {
    if (!event) return
    const need = new Map<string, { ing: string; day: typeof dayList[number]; dishes: string[]; amt: Map<string, number>; per10: string[] }>()
    for (const d of dayList) {
      if (dayNum(d.date) < base) continue
      for (const [meal, ids] of d.meals) {
        if (meal === "Supper" && d.banquet) continue
        for (const id of ids) {
          const x = dishById.get(id); if (!x) continue
          for (const ing of x.ings) {
            const k = `${ing}|${d.date}`, e = need.get(k) ?? { ing, day: d, dishes: [] as string[], amt: new Map<string, number>(), per10: [] as string[] }
            e.dishes.push(`${x.name} (${meal.toLowerCase()})`)
            /* amount = recipe line for 10 × the number the cook set for that meal / 10 */
            for (const l of x.lines.filter(l => l.ing === ing && l.amount != null)) {
              const n = d.cookFor[meal]
              if (n) e.amt.set(l.unit, (e.amt.get(l.unit) ?? 0) + l.amount! * n / 10); else e.per10.push(`${l.amount} ${l.unit} per 10`)
            }
            need.set(k, e)
          }
        }
      }
    }
    const want = [...need.entries()].filter(([, e]) => dayNum(e.day.date) <= until || (ingById.get(e.ing)?.where ?? []).includes("Pre-order"))
    const byKey = new Map(live.filter(l => l.ing && l.from === "Menu").map(l => [`${l.ing}|${l.need}`, l]))
    const made: NotionPage[] = [], changed: { l: Line; old: string }[] = [], dropped: Line[] = []
    for (const [k, e] of want) {
      const forText = e.dishes.join(", "), old = byKey.get(k)
      const amount = [...e.amt.entries()].map(([u, v]) => `${v >= 10 ? Math.round(v) : Math.round(v * 10) / 10} ${u}`).join(" + ") || (e.per10.length ? e.per10.join(", ") + " (set the number cooking for)" : "")
      if (old) { if (old.forText !== forText && !done(old.status)) { await W(old.page, { for: rt(forText), ...(!old.amount && amount ? { amount: rt(amount) } : {}) }); changed.push({ l: old, old: old.forText }) } continue }
      if (live.some(l => l.ing === e.ing && l.need === e.day.date)) continue
      const i = ingById.get(e.ing); if (!i) continue
      const r = await createPage({ parent: shopping, properties: {
        title: { type: "title", title: [{ plainText: i.name }] }, ingredient: { type: "relation", relation: [{ id: dash(i.id) }] }, need: dt(e.day.date),
        for: rt(forText), amount: rt(amount), status: st("To buy"), from: st("Menu"), day: { type: "relation", relation: [{ id: rawId(e.day.page) || dash(e.day.id) }] },
        class: { type: "relation", relation: [{ id: rawId(event.page) || dash(event.id) }] } } as never })
      if (r.status === "error") throw new Error(r.error.message)
      made.push(r.page)
    }
    /* menu rows still to buy that no planned dish needs any more (the dish moved or was taken off) */
    for (const l of live) if (l.from === "Menu" && l.status === "To buy" && l.ing && l.need && dayNum(l.need) >= base && !need.has(`${l.ing}|${l.need}`)) { await W(l.page, { status: st("Removed") }); dropped.push(l) }
    if (made.length || changed.length || dropped.length) push("fill from the menu", async () => {
      for (const pg of made) await W(pg, { status: st("Removed") })
      for (const c of changed) await W(c.l.page, { for: rt(c.old) })
      for (const l of dropped) await W(l.page, { status: st("To buy") })
    })
    const parts = [made.length && `${made.length} added`, changed.length && `${changed.length} updated`, dropped.length && `${dropped.length} no longer needed (removed)`].filter(Boolean)
    setMsg({ tone: parts.length ? "done" : "info", text: parts.length ? `From the menu: ${parts.join(", ")}. Fill in the amounts.` : "The list already matches the menu for these days." })
  })

  const errors = [ssnap, isnap, dsnap, xsnap, rsnap].filter(s => s.status === "error").map(s => (s as { error: { message: string } }).error.message)
  const chip = (sel: boolean) => `seg ${sel ? "on" : ""}`
  return (
    <div className={`board shop ${busy ? "busyc" : ""}`}>
      <BoardHeader feedback="Shopping list" eventName={event?.name} title="Shopping list" sub={event?.name ?? ""} actions={<>
        <KitchenNav self="shoppingBoard" onFail={t => setMsg({ tone: "wait", text: t })} />
        {ev.select}
        <button className="btn g no-print" onClick={() => setPrint(p => !p)}>{print ? "Back to the list" : "🖨 Print for the store"}</button>
        <FullscreenButton onFail={() => setMsg({ tone: "wait", text: "Full screen is not allowed inside Notion here." })} />
      </>} />
      {errors.map((e, i) => <div key={i} className="msg attn">Could not load: {e}</div>)}

      {print ? (
        <div className="print">
          <h2>{event?.name} · shopping · {win === "all" ? "all days" : `next ${win} days`}</h2>
          <p className="hint no-print">Take a screenshot or a phone photo of this view, or print it.</p>
          {printGroups.map(([g, ls]) => <section key={g}><h3>{g}</h3><ul>{ls.map(l => <li key={l.id}>☐ <b>{l.item}</b> {l.amount && `· ${l.amount}`} {(ingById.get(l.ing)?.must ?? []).length > 0 && <i>({ingById.get(l.ing)!.must.join(", ").toLowerCase()})</i>} {l.need && <small>· by {short(l.need)}</small>}</li>)}</ul></section>)}
        </div>
      ) : <>
        {preorders.length > 0 && (
          <div className="pre">
            <span><b>Pre-order:</b> {preorders.map(l => l.item).join(", ")} · first needed {short(preorders.map(l => l.need).filter(Boolean).sort()[0] ?? "")}</span>
            <button className="pink" onClick={() => void markOrdered()} disabled={busy}>Mark as ordered</button>
          </div>
        )}

        {unlinked.length > 0 && (
          <div className="msg wait unl"><b>This list is not complete.</b> {unlinked.length} planned dish{unlinked.length === 1 ? " has" : "es have"} no ingredients or amounts yet, so nothing is listed for {unlinked.length === 1 ? "it" : "them"}: {unlinked.slice(0, 12).map((u, i) => <span key={u.id + i}>{i ? ", " : ""}<button className="lnk" onClick={() => { const x = dishById.get(u.id); if (x) void openPage(x.page, { mode: "center_peek" }) }}>{u.label}</button></span>)}{unlinked.length > 12 ? ` and ${unlinked.length - 12} more` : ""}. Add amounts on the Kitchen board (“+ amount for 10 people”), or add what is needed by hand below.</div>
        )}
        <section className="add">
          <div className="addh">Need something? Add it</div>
          <div className="addrow">
            <input value={who} onChange={e => setWho(e.target.value)} placeholder="Your name" aria-label="Your name" className="w1" />
            <div className="w3 typeahead">
              <input value={what} onChange={e => { setWhat(e.target.value); setChosen(null); setTaOpen(true) }} onFocus={() => setTaOpen(true)} onBlur={() => window.setTimeout(() => setTaOpen(false), 150)}
                placeholder="What (yogurt, rye bread, aprons…)" aria-label="What" onKeyDown={e => { if (e.key === "Escape") setTaOpen(false); if (e.key === "Enter") { setTaOpen(false); amtRef.current?.focus() } }} />
              {taOpen && !chosen && ingMatch.length > 0 && <div className="ta">{ingMatch.map(i => <button key={i.id} onMouseDown={e => e.preventDefault()} onClick={() => choose(i)}>{i.name}{i.must.length > 0 && <small>{i.must.join(", ").toLowerCase()}</small>}</button>)}</div>}
            </div>
            <input ref={amtRef} value={amt} onChange={e => setAmt(e.target.value)} placeholder="How much" aria-label="How much" className="w1" onKeyDown={e => { if (e.key === "Enter") void addLine(pickIng()) }} />
            {!extra && <select value={need || iso(tn + 1)} onChange={e => setNeed(e.target.value)} aria-label="Needed by" className="w1">
              {[0, 1, 2, 3, 4, 5, 6].map(i => <option key={i} value={iso(tn + i)}>{i === 0 ? "Needed today" : i === 1 ? "Needed tomorrow" : `Needed ${short(iso(tn + i))}`}</option>)}
              {dayList.filter(d => dayNum(d.date) > tn + 6).map(d => <option key={d.id} value={d.date}>{`Needed ${short(d.date)}`}</option>)}
            </select>}
            <label className="ex"><input type="checkbox" checked={extra} onChange={e => setExtra(e.target.checked)} /> Already bought (extra)</label>
            <button className="btn big" onClick={() => void addLine(pickIng())} disabled={busy || !what.trim()}>Add</button>
          </div>
        </section>

        <div className="ctl">
          <div className="segs">{(["buy", "done", "all"] as const).map(t => <button key={t} className={chip(tab === t)} onClick={() => setTab(t)}>{t === "buy" ? "To buy" : t === "done" ? "Done" : "All"}</button>)}</div>
          <div className="segs">{(["2", "4", "all"]).map(w => <button key={w} className={chip(win === w)} onClick={() => { setWin(w); store.set("shopping.win", w) }}>{w === "all" ? "All days" : `Next ${w} days`}</button>)}</div>
          <div className="segs">{(["kind", "store", "day"] as const).map(b => <button key={b} className={chip(by === b)} onClick={() => { setBy(b); store.set("shopping.by", b) }}>By {b}</button>)}</div>
          <label className="at">Shopping at <select value={shopAt} onChange={e => { let v = e.target.value
            if (v === "__other") { setOther(""); return }
            setOther(null); setShopAt(v); store.set("shopping.at", v) }}>{[...new Set([...storeList, shopAt])].map(s => <option key={s} value={s}>{s}</option>)}<option value="__other">Other store…</option></select>
            {other !== null && <><input autoFocus className="oth" value={other} onChange={e => setOther(e.target.value)} placeholder="Store name" aria-label="Store name"
              onKeyDown={e => { if (e.key === "Enter" && other.trim()) { setShopAt(other.trim()); store.set("shopping.at", other.trim()); setOther(null) } if (e.key === "Escape") setOther(null) }} />
              <button className="btn g" disabled={!other.trim()} onClick={() => { setShopAt(other.trim()); store.set("shopping.at", other.trim()); setOther(null) }}>OK</button></>}
          </label>
          <div className="prog"><i style={{ width: `${inWinAll.length ? (100 * nDone / inWinAll.length) : 0}%` }} /></div>
          <b className="pn">{nDone} of {inWinAll.length} done</b>
          <button className="btn" onClick={() => void fill()} disabled={busy || !dayList.length} title="Adds every ingredient of the dishes planned in these days that is not on the list yet">Fill from the menu</button>
          <button className="btn g" disabled={!undo.length || busy} onClick={doUndo} title={undo.length ? `Undo: ${undo[undo.length - 1].label}` : "Nothing to undo"}>↶ Undo</button>
        </div>
        {msg && <div className={`msg ${msg.tone}`} role="status">{msg.text}</div>}

        {groups.length === 0 && ssnap.status === "success" && <div className="empty">{tab === "buy" ? "Nothing left to buy in these days." : "Nothing here."}</div>}
        {groups.map(([g, ls]) => (
          <section key={g} className="grp">
            <div className={`gh g-${g.replace(/[^a-z]/gi, "").toLowerCase()}`}><span>{g}</span><span>{ls.length}</span></div>
            <div className="rows">
              {ls.map(l => {
                const i = ingById.get(l.ing), d = done(l.status)
                return (
                  <div key={l.id} className={`row ${d ? "d" : ""} ${l.from !== "Menu" ? "req" : ""}`}>
                    <button className={`tick ${d ? "on" : ""}`} onClick={() => void setStatus(l, d ? "To buy" : "Bought")} disabled={busy} aria-pressed={d} aria-label={`Bought ${l.item}`}>{d ? "✓" : ""}</button>
                    <div className="mid">
                      <div className="nm">{l.item}</div>
                      <div className="meta">
                        <span>{l.from === "Menu" ? `For ${l.forText}` : `${l.by || "someone"}${l.from === "Extra" ? " · extra" : ""}`}{l.need ? ` · by ${short(l.need)}` : ""}</span>
                        {(i?.must ?? []).map(m => <span key={m} className="must">{m}</span>)}
                        {(i?.where ?? []).filter(w => w !== "Any store").map(w => <span key={w} className="where">{w}</span>)}
                        {l.status === "Ordered" && <span className="ord">Ordered</span>}
                        {l.status === "Bought" && l.at && l.at !== "Any store" && <span className="got">Bought at {l.at}</span>}
                        {l.status === "Have it" && <span className="have">Have it</span>}
                        {i && <button className="lnk" onClick={() => void openPage(i.page, { mode: "center_peek" })}>Where to buy</button>}
                      </div>
                    </div>
                    <AmountBox value={l.amount} onCommit={v => setAmount(l, v)} label={l.item} />
                    {!d && <button className="have-b" onClick={() => void setStatus(l, "Have it")} disabled={busy} title="We already have it: no need to buy">Have it</button>}
                    {l.from !== "Menu" && <button className="rm" onClick={() => void setStatus(l, "Removed")} disabled={busy} aria-label={`Remove ${l.item}`} title="Take off the list (Undo brings it back)">×</button>}
                  </div>
                )
              })}
            </div>
          </section>
        ))}
      </>}
    </div>
  )
}

/* amount: typed freely, saved when you leave the box or press Enter */
function AmountBox(props: { value: string; label: string; onCommit: (v: string) => void }) {
  const [v, setV] = useState(props.value)
  useEffect(() => setV(props.value), [props.value])
  return <input className="amt" value={v} placeholder="amount" aria-label={`Amount of ${props.label}`} onChange={e => setV(e.target.value)}
    onBlur={() => props.onCommit(v.trim())} onKeyDown={e => { if (e.key === "Enter") (e.target as HTMLInputElement).blur() }} />
}
