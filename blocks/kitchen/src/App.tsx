import { NotionDataSource } from "@notionhq/custom-blocks/data-sources"
import { createPage, NotionPage } from "@notionhq/custom-blocks/pages"
import { openPage } from "@notionhq/custom-blocks/navigation"
import { useQuerySubscription } from "@notionhq/custom-blocks/react"
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react"
import { useEventPicker } from "../../shared/events"
import { KitchenNav } from "../../shared/kitchennav"
import { away, chk, dash, date, dayNum, gone, rt, multi, num, pageId, relIds, sel, store, text, todayIso } from "../../shared/read"
import type { P } from "../../shared/read"
import { TrayLine, type TrayLog } from "./trays"
import { BoardHeader, FullscreenButton, printedStamp } from "../../shared/ui"

/* Kitchen board (kitchen lead and cooks): one class's days, meals, dishes, amounts and leftovers.
   Built phone-first: cooks look at tomorrow's meals on their phones. */
const participation = NotionDataSource.fromKey("participation")
const days = NotionDataSource.fromKey("days")
const dishes = NotionDataSource.fromKey("dishes")
const ingredients = NotionDataSource.fromKey("ingredients")
const log = NotionDataSource.fromKey("log")
const inbox = NotionDataSource.fromKey("inbox")
const leftovers = NotionDataSource.fromKey("leftovers")
const recipe = NotionDataSource.fromKey("recipe")

type MealKey = "breakfast" | "lunch" | "supper"
type MealName = "Breakfast" | "Lunch" | "Supper"
type Day = {
  page: NotionPage; id: string; title: string; date: string; event: string[]
  lunch: string[]; breakfast: string[]; supper: string[]
  cook: string[]; breakfastCook: string[]; supperCook: string[]; subcooks: string[]; salad: string[]; dessert: string[]
  breakfastNote: string; supperNote: string; status: string; comments: string
  type: string; banquetPlan: string; brunchPlan: string
  target: Record<MealKey, number | null>
  served: Record<MealKey, number | null>
}
type Dish = { page: NotionPage; id: string; name: string; course: string; dietary: string[]; checked: boolean; steps: string; ingredientIds: string[]; archived: boolean; perTray: number | null }
type Lo = { page: NotionPage; id: string; label: string; dishId: string; dayId: string; meal: string; container: string; count: number; storage: string; status: string; serveAt: string }
type RLine = { page: NotionPage; id: string; dishId: string; ingId: string; amount: number | null; unit: string; note: string }
const CONTAINERS = ["Pot", "Half pan", "Full pan", "Bowl"]
const STORAGE = ["Walk-in 1", "Walk-in 2", "Walk-in 3", "Fridge 4", "Fridge 5", "Fridge 6", "Fridge 7", "Freezer 1", "Freezer 2", "Freezer 3"]
const code = (s: string) => s.startsWith("Walk-in") ? `W${s.slice(-1)}` : s.startsWith("Fridge") ? `F${s.slice(-1)}` : s.startsWith("Freezer") ? `Z${s.slice(-1)}` : s.slice(0, 2).toUpperCase()
type Log = { page: NotionPage; dayId: string; dishId: string; ingId: string; meal: string; cooked: number | null; unit: string; people: number | null; left: number | null }
/* here = everyone in the temple or hotel that day (staff, servers, students); signed = took that meal on the form */
type Count = { here: number; signed: number; target: number | null; cookFor: number; unset: number; elsewhere: number }

type KCtx = {
  dishById: Map<string, Dish>; dishList: Dish[]; ingName: Map<string, { name: string; unit: string }>
  open: (p: NotionPage) => void
  setDishes: (d: Day, k: MealKey, ids: string[]) => Promise<void>
  setPeople: (d: Day, k: string, ids: string[]) => Promise<void>
  setProp: (d: Day, props: Record<string, unknown>, label: string) => Promise<void>
  perPerson: (dishId: string, ingId: string) => { rate: number; unit: string } | null
  newDish: (name: string, course: string) => Promise<Awaited<ReturnType<typeof createPage>> | null>
  setMsg: (m: { tone: string; text: string } | null) => void
  count: (d: Day, meal: MealKey) => Count
  names: (ids: string[]) => string
  chooser: { name: string; person: string }[]
  dayItems: ReadonlyArray<{ data: { getPropertyByKey(k: string): P } }>
  los: Lo[]; lines: RLine[]; dayList: Day[]; eventPage: NotionPage | null
  ingList: { id: string; name: string }[]
  logs: TrayLog[]
}
const Ctx = createContext<KCtx>({} as KCtx)
type View = "day" | "week" | "recipes"
const DAY_TYPES = ["Normal", "Servers only", "Brunch", "Banquet", "Brunch and banquet"]
const COURSES = ["Appetizer", "Soup", "Salad", "Bread", "Main", "Side", "Dessert", "Drinks", "Breakfast hot", "Breakfast continental", "Brunch sweet", "Supper", "Banquet"]
/* order of courses on a banquet or brunch card */
const BANQUET_ORDER = ["Appetizer", "Soup", "Salad", "Bread", "Main", "Banquet", "Side", "Dessert", "Drinks"]
const BRUNCH_ORDER = ["Breakfast hot", "Main", "Side", "Bread", "Breakfast continental", "Brunch sweet", "Dessert", "Drinks"]
const MEAL_NAME: Record<MealKey, MealName> = { breakfast: "Breakfast", lunch: "Lunch", supper: "Supper" }
const isBanquet = (d: Day) => d.type.includes("anquet")
const isBrunch = (d: Day) => d.type.startsWith("Brunch")
const raw = (p: NotionPage) => (p.target.type === "data_source_descendant" ? p.target.pageId : "")
const longDate = (iso: string) => new Date(iso + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })
const shortDate = (iso: string) => new Date(iso + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })
const subtitle = (d: Day) => d.title.includes("·") ? d.title.split(" · ").slice(1).join(" · ") : ""

export function App() {
  const ev = useEventPicker("kitchen.event")
  const event = ev.current
  const [view, setView] = useState<View>("day")
  const [msg, setMsg] = useState<{ tone: string; text: string } | null>(null)

  const dq = useMemo(() => days.createQuery({ ...(event ? { filter: { key: "event", relation: { contains: event.page } } } : {}), sorts: [{ key: "date", direction: "ascending" }] }), [event?.id])
  const pq = useMemo(() => event ? participation.createQuery({ filter: { key: "event", relation: { contains: event.page } } }) : null, [event?.id])
  const xq = useMemo(() => dishes.createQuery({ sorts: [{ key: "name", direction: "ascending" }] }), [])
  const iq = useMemo(() => ingredients.createQuery({}), [])
  const lq = useMemo(() => log.createQuery({}), [])
  const dsnap = useQuerySubscription(dq, { limit: 999 })
  const psnap = useQuerySubscription(pq ?? dq, { limit: 999 })
  const xsnap = useQuerySubscription(xq, { limit: 999 })
  const isnap = useQuerySubscription(iq, { limit: 999 })
  const lsnap = useQuerySubscription(lq, { limit: 999 })
  const loq = useMemo(() => event ? leftovers.createQuery({ filter: { key: "class", relation: { contains: event.page } } }) : null, [event?.id])
  const rq = useMemo(() => recipe.createQuery({}), [])
  const losnap = useQuerySubscription(loq ?? rq, { limit: 999 })
  const rsnap = useQuerySubscription(rq, { limit: 999 })
  const los: Lo[] = useMemo(() => !loq ? [] : losnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return { page, id: pageId(page), label: text(g("title")), dishId: relIds(g("dish"))[0] ?? "", dayId: relIds(g("day"))[0] ?? "", meal: sel(g("meal")), container: sel(g("container")),
      count: num(g("count")) ?? 1, storage: sel(g("storage")), status: sel(g("status")) || "In storage", serveAt: (date(g("serveAt")) ?? "").slice(0, 10) }
  }), [losnap.items, loq])
  const lines: RLine[] = useMemo(() => rsnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return { page, id: pageId(page), dishId: relIds(g("dish"))[0] ?? "", ingId: relIds(g("ingredient"))[0] ?? "", amount: num(g("amount")), unit: sel(g("unit")), note: text(g("note")) }
  }), [rsnap.items])

  /* ---------- data ---------- */
  const dayList: Day[] = useMemo(() => dsnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return {
      page, id: pageId(page), title: text(g("title")), date: (date(g("date")) ?? "").slice(0, 10), event: relIds(g("event")),
      lunch: relIds(g("lunch")), breakfast: relIds(g("breakfast")), supper: relIds(g("supper")),
      cook: relIds(g("cook")), breakfastCook: relIds(g("breakfastCook")), supperCook: relIds(g("supperCook")),
      subcooks: relIds(g("subcooks")), salad: relIds(g("salad")), dessert: relIds(g("dessert")),
      breakfastNote: text(g("breakfastNote")), supperNote: text(g("supperNote")), status: sel(g("status")) || "Not planned", comments: text(g("comments")),
      type: sel(g("dayType")) || "Normal", banquetPlan: text(g("banquetPlan")), brunchPlan: text(g("brunchPlan")),
      target: { breakfast: num(g("breakfastFor")), lunch: num(g("lunchFor")), supper: num(g("supperFor")) },
      served: { breakfast: num(g("breakfastServed")), lunch: num(g("lunchServed")), supper: num(g("supperServed")) },
    }
  }).filter(d => event && d.event.includes(event.id) && d.date), [dsnap.items, event?.id])

  const people = useMemo(() => !pq ? [] : psnap.items.map(({ data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return { name: text(g("name")), person: relIds(g("person"))[0] ?? "", status: sel(g("status")), arrival: date(g("arrival")), departure: date(g("departure")), meals: multi(g("meals")), lodging: sel(g("lodging")), waitlist: chk(g("waitlist")) }
  }).filter(p => !gone(p.status)), [psnap.items, pq])
  /* Everyone still coming (names for cooks), and the ones the kitchen counts: not cancelled, not on the waiting list */
  const counted = useMemo(() => people.filter(p => !away(p.status, p.waitlist)), [people])
  const nameOf = useMemo(() => new Map(people.filter(p => p.person).map(p => [p.person, p.name])), [people])
  const names = (ids: string[]) => ids.map(id => nameOf.get(id) ?? "someone").join(", ")

  const dishList: Dish[] = useMemo(() => xsnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return { page, id: pageId(page), name: text(g("name")), course: sel(g("course")), dietary: multi(g("dietary")), checked: chk(g("checked")), steps: sel(g("steps")), ingredientIds: relIds(g("ingredients")), archived: chk(g("archived")), perTray: num(g("perTray")) }
  }), [xsnap.items])
  const dishById = useMemo(() => new Map(dishList.map(d => [d.id, d])), [dishList])
  const ingName = useMemo(() => new Map(isnap.items.map(({ page, data }) => [pageId(page), { name: text(data.getPropertyByKey("title")), unit: sel(data.getPropertyByKey("unit")) }])), [isnap.items])
  const logs: Log[] = useMemo(() => lsnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return { page, dayId: relIds(g("day"))[0] ?? "", dishId: relIds(g("dish"))[0] ?? "", ingId: relIds(g("ingredient"))[0] ?? "", meal: sel(g("meal")), cooked: num(g("cooked")), unit: sel(g("unit")), people: num(g("people")), left: num(g("left")) }
  }), [lsnap.items])

  /* three numbers per meal: in the temple that day, signed up for the meal, and what the cook planned for.
     Many students eat without signing up, so if the cook has not set a number we plan for everyone here. */
  const count = (d: Day, meal: MealKey): Count => {
    const n = dayNum(d.date)
    /* here from the arrival day; on the departure day people still count for breakfast, not for lunch or supper */
    /* before the class (servers only), people with no arrival date yet are not counted: most are class guests arriving later */
    const servers = d.type === "Servers only"
    const present = counted.filter(p => (p.arrival ? dayNum(p.arrival) <= n : !servers) && (!p.departure || (meal === "breakfast" ? dayNum(p.departure) >= n : dayNum(p.departure) > n)))
    /* "in the temple and hotel": Temple and Hotel, plus lodging not filled in yet (shown separately so it can be checked).
       People staying in a local home or an Airbnb are not counted here; if they signed up for the meal they are in "signed up". */
    const stay = present.filter(p => p.lodging === "Temple" || p.lodging === "Hotel")
    const unset = present.filter(p => !p.lodging).length
    const here = stay.length + unset
    const signed = present.filter(p => p.meals.some(m => m.startsWith(MEAL_NAME[meal]))).length
    const target = d.target[meal]
    return { here, signed, target, cookFor: target ?? here, unset, elsewhere: present.length - stay.length - unset }
  }
  /* amount per person learned from the cooking log, per dish + ingredient */
  const perPerson = (dishId: string, ingId: string) => {
    const rows = logs.filter(l => l.dishId === dishId && l.ingId === ingId && l.cooked != null && l.people)
    if (!rows.length) return null
    const eaten = rows.reduce((s, l) => s + ((l.cooked ?? 0) - (l.left ?? 0)), 0), ppl = rows.reduce((s, l) => s + (l.people ?? 0), 0)
    return { rate: eaten / ppl, unit: rows[rows.length - 1].unit }
  }

  /* ---------- choosing a day ---------- */
  const today = todayIso()
  const [dayId, setDayId] = useState<string | null>(() => store.get("kitchen.day"))
  const cur = dayList.find(d => d.id === dayId) ?? dayList.find(d => d.date >= today) ?? dayList[0] ?? null
  const curIdx = cur ? dayList.indexOf(cur) : -1
  const pickDay = (id: string) => { setDayId(id); store.set("kitchen.day", id) }
  /* centre the chosen day in the day strip by scrolling only the strip. (scrollIntoView also scrolled the whole
     page sideways inside Notion, so the board opened shifted with a third of it off screen.) */
  useEffect(() => {
    const chip = document.querySelector<HTMLElement>(".dchip.on"), strip = chip?.parentElement
    if (chip && strip) strip.scrollLeft = Math.max(0, chip.offsetLeft - strip.offsetLeft - (strip.clientWidth - chip.clientWidth) / 2)
  }, [cur?.id, view])

  /* ---------- writing ---------- */
  async function setProp(d: Day, props: Record<string, unknown>, label: string) {
    setMsg(null)
    const r = await d.page.updateByKey({ properties: props as never })
    if (r.status === "error") setMsg({ tone: "attn", text: `Could not save ${label}: ${r.error.message}` })
  }
  const setPeople = (d: Day, key: string, ids: string[]) => setProp(d, { [key]: { type: "relation", relation: ids.map(id => ({ id: dash(id) })) } }, "people")
  const setDishes = (d: Day, key: MealKey, ids: string[]) => setProp(d, { [key]: { type: "relation", relation: ids.map(id => ({ id: dash(id) })) } }, "dishes")
  async function newDish(name: string, course: string) {
    const r = await createPage({ parent: dishes, properties: { name: { type: "title", title: [{ plainText: name }] }, course: { type: "select", select: { name: course } } } as never })
    if (r.status === "error") { setMsg({ tone: "attn", text: `Could not add the dish: ${r.error.message}` }); return null }
    return r
  }
  async function addMenu() {
    if (!event) return
    const props = {
      title: { type: "title", title: [{ plainText: `Menu for ${event.name} · ${new Date().toLocaleDateString("en-US", { month: "short", day: "numeric" })}` }] },
      class: { type: "relation", relation: [{ id: raw(event.page) || event.id }] },
      status: { type: "select", select: { name: "New" } },
    }
    const r = await createPage({ parent: inbox, properties: props as never })
    if (r.status === "error") { setMsg({ tone: "attn", text: `Could not start a new menu: ${r.error.message}` }); return }
    setMsg({ tone: "done", text: "A new menu entry is open. Drop the cook's file or photo into Files, or paste the text. The kitchen agent takes it from there." })
    void openPage(r.page, { mode: "side_peek" })
  }
  const open = (p: NotionPage) => void openPage(p, { mode: "side_peek" })

  const [stamp, setStamp] = useState(printedStamp())
  const [printPlan, setPrintPlan] = useState(false)
  const doPdf = () => { setStamp(printedStamp()); setPrintPlan(v => !v); setView("week") }

  const chooser = people.filter(p => p.person).sort((a, b) => a.name.localeCompare(b.name))
  const ingList = useMemo(() => [...ingName.entries()].map(([id, v]) => ({ id, name: v.name })).sort((a, b) => a.name.localeCompare(b.name)), [ingName])
  const K: KCtx = { dishById, dishList, ingName, open, setDishes, setPeople, setProp, perPerson, newDish, setMsg, count, names, chooser, dayItems: dsnap.items,
    los, lines, dayList, eventPage: event?.page ?? null, ingList, logs }
  const dishNames = (ids: string[]) => ids.map(id => dishById.get(id)?.name ?? "?").join(", ")

  return (
    <Ctx.Provider value={K}>
    <div className={`board kitchen ${printPlan ? "showplan" : ""}`}>
      <BoardHeader feedback="Kitchen" eventName={event?.name} title="Kitchen" sub={event ? `${event.name}` : ""} actions={<>
        <KitchenNav self="kitchenBoard" onFail={t => setMsg({ tone: "wait", text: t })} />
        {ev.select}
        <button className="btn no-print" onClick={() => void addMenu()}>+ Add menu</button>
        <FullscreenButton onFail={() => setMsg({ tone: "wait", text: "Full screen is not allowed inside Notion here." })} />
        <button className="btn g no-print" onClick={doPdf}>{printPlan ? "Back" : "🖨 Print view"}</button>
      </>} />
      <div className="print-only">{event?.name} · {view === "day" && cur ? `menu for ${shortDate(cur.date)}` : view === "week" ? "menu plan" : "recipes"} · printed {stamp}</div>
      <div className="tabs no-print" role="tablist">
        {(["day", "week", "recipes"] as View[]).map(v => <button key={v} role="tab" aria-selected={view === v} className={view === v ? "on" : ""} onClick={() => setView(v)}>{v === "day" ? "Day" : v === "week" ? "Week plan" : "Recipes"}</button>)}
      </div>
      {msg && <div className={`msg ${msg.tone}`} role="status">{msg.text}</div>}
      {[dsnap, xsnap, ...(pq ? [psnap] : []), isnap, lsnap, ...(loq ? [losnap] : []), rsnap].map((s, i) => s.status === "error" ? <div key={i} className="msg attn">Could not load: {s.error.message}</div> : null)}
      {event && !dayList.length && dsnap.status !== "loading" && <div className="msg wait">No days are set up for this class yet in TOC- Event Days.</div>}

      {view === "day" && cur && (
        <>
          <div className="days no-print">
            {dayList.map(d => <button key={d.id} className={`dchip ${d.id === cur.id ? "on" : ""} st-${d.status.replace(/\s+/g, "-").toLowerCase()} ${isBanquet(d) ? "bq" : ""}`} onClick={() => pickDay(d.id)}>
              <b>{shortDate(d.date).split(",")[0]}</b><small>{shortDate(d.date).split(", ")[1]}</small>{isBanquet(d) && <i>banquet</i>}{!isBanquet(d) && isBrunch(d) && <i>brunch</i>}
            </button>)}
          </div>
          <div className="dayh">
            <button className="nav no-print" disabled={curIdx <= 0} onClick={() => pickDay(dayList[curIdx - 1].id)} aria-label="Previous day">‹</button>
            <div className="dtitle">
              <h2>{longDate(cur.date)}</h2>
              {subtitle(cur) && <small>{subtitle(cur)}</small>}
            </div>
            <button className="nav no-print" disabled={curIdx >= dayList.length - 1} onClick={() => pickDay(dayList[curIdx + 1].id)} aria-label="Next day">›</button>
          </div>
          <div className="dayctl no-print">
            <label>Day <select value={cur.type} onChange={e => void setProp(cur, { dayType: { type: "select", select: { name: e.target.value } } }, "day type")} aria-label="Day type">
              {DAY_TYPES.map(s => <option key={s}>{s}</option>)}
            </select></label>
            <label>Menu <select value={cur.status} onChange={e => void setProp(cur, { status: { type: "select", select: { name: e.target.value } } }, "menu status")} aria-label="Menu status">
              {["Not planned", "Draft from agent", "Planned", "Cooked"].map(s => <option key={s}>{s}</option>)}
            </select></label>
          </div>
          {(isBanquet(cur) || isBrunch(cur)) && <div className="special"><b>{cur.type}</b> {isBrunch(cur) ? "· brunch replaces breakfast: bigger table, several hot dishes" : ""}{isBanquet(cur) ? " · banquet: many more dishes than a normal lunch" : ""}</div>}

          <InStorage />
          {isBrunch(cur) && <MealCard d={cur} meal="breakfast" big />}
          <MealCard d={cur} meal="lunch" big />
          <div className="small2">
            {!isBrunch(cur) && <MealCard d={cur} meal="breakfast" />}
            {!isBanquet(cur) && <MealCard d={cur} meal="supper" />}
          </div>
        </>
      )}

      {view === "week" && (
        <>
          <div className="week no-print">
            {dayList.map(d => {
              const c = count(d, "lunch")
              return (
                <button key={d.id} className={`wday st-${d.status.replace(/\s+/g, "-").toLowerCase()} ${isBanquet(d) ? "bq" : ""}`} onClick={() => { pickDay(d.id); setView("day") }}>
                  <b>{shortDate(d.date)}</b>
                  {d.type !== "Normal" && <span className={`pill ${isBanquet(d) ? "p-bq" : isBrunch(d) ? "p-done" : "p-info"}`}>{d.type.toLowerCase()}</span>}
                  <span className="wl">cooking for {c.cookFor}{c.target == null ? " (all here)" : ""}</span>
                  <span className={`pill ${d.cook.length ? "p-done" : "p-wait"}`}>{d.cook.length ? names(d.cook) : "no cook"}</span>
                  <span className="wd">{d.lunch.length ? dishNames(d.lunch) : <i>no {isBanquet(d) ? "banquet" : "lunch"} dishes yet</i>}</span>
                  <span className="pill p-info">{d.status}</span>
                </button>
              )
            })}
          </div>
          {/* the same plan as a table: for the PDF and the kitchen wall */}
          <table className="plan">
            <thead><tr><th>Day</th><th>Here</th><th>{"Breakfast / brunch"}</th><th>Lunch / banquet</th><th>Supper</th></tr></thead>
            <tbody>
              {dayList.map(d => {
                const b = count(d, "breakfast"), l = count(d, "lunch"), s = count(d, "supper")
                return (
                  <tr key={d.id} className={isBanquet(d) ? "bq" : ""}>
                    <td><b>{shortDate(d.date)}</b>{d.type !== "Normal" && <div className="tt">{d.type}</div>}</td>
                    <td>{l.here}</td>
                    <td><div className="tt">{isBrunch(d) ? "Brunch" : "Breakfast"} · for {b.cookFor}{d.breakfastCook.length ? ` · ${names(d.breakfastCook)}` : ""}</div>{dishNames(d.breakfast) || d.breakfastNote || "–"}</td>
                    <td><div className="tt">for {l.cookFor}{d.cook.length ? ` · ${names(d.cook)}` : ""}</div>{dishNames(d.lunch) || "–"}</td>
                    {isBanquet(d) ? <td>– (banquet, no supper)</td> : <td><div className="tt">for {s.cookFor}{d.supperCook.length ? ` · ${names(d.supperCook)}` : ""}</div>{dishNames(d.supper) || d.supperNote || "–"}</td>}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </>
      )}

      {view === "recipes" && <Recipes />}
    </div>
    </Ctx.Provider>
  )
}

/* One meal: numbers, crew, plan text (banquet / brunch), dishes, amounts */
function MealCard({ d, meal, big }: { d: Day; meal: MealKey; big?: boolean }) {
  const { count, open, setProp } = useContext(Ctx)
  const c = count(d, meal)
  const banquet = meal === "lunch" && isBanquet(d), brunch = meal === "breakfast" && isBrunch(d)
  const title = banquet ? "Banquet · main meal" : brunch ? "Brunch" : meal === "lunch" ? "Lunch · main meal" : MEAL_NAME[meal]
  const cookKey = meal === "lunch" ? "cook" : meal === "breakfast" ? "breakfastCook" : "supperCook"
  const cookIds = meal === "lunch" ? d.cook : meal === "breakfast" ? d.breakfastCook : d.supperCook
  const planKey = banquet ? "banquetPlan" : brunch ? "brunchPlan" : null
  const note = meal === "breakfast" && !brunch ? d.breakfastNote : meal === "supper" ? d.supperNote : ""
  return (
    <section className={`meal ${big ? "big" : ""} ${banquet ? "banquet" : ""} ${brunch ? "brunch" : ""}`}>
      <div className="mh"><b>{title}</b></div>
      <Numbers d={d} meal={meal} c={c} />
      <div className="crew">
        <PersonPick d={d} k={cookKey} ids={cookIds} label="Cook" />
        {meal === "lunch" && <>
          <PersonPick d={d} k="subcooks" ids={d.subcooks} label="Sub-cooks" multiple />
          <PersonPick d={d} k="salad" ids={d.salad} label="Salad" multiple />
          <PersonPick d={d} k="dessert" ids={d.dessert} label="Dessert" multiple />
        </>}
      </div>
      {planKey && <PlanText value={planKey === "banquetPlan" ? d.banquetPlan : d.brunchPlan}
        label={banquet ? "Banquet plan: time, courses, table setting, who serves" : "Brunch plan: time, hot dishes, continental table"}
        onSave={v => setProp(d, { [planKey]: { type: "rich_text", richText: v ? rt(v) : [] } }, "plan")} />}
      {note && <p className="note">{note}</p>}
      <DishList d={d} meal={meal} ids={d[meal]} cookFor={c.cookFor} grouped={banquet ? BANQUET_ORDER : brunch ? BRUNCH_ORDER : null} compact={!big} />
      <div className="ma no-print">
        {meal === "lunch" && <button className="btn g" onClick={() => open(d.page)}>Add photo / notes</button>}
        <AfterMeal d={d} meal={meal} cookFor={c.cookFor} />
      </div>
    </section>
  )
}

function Numbers({ d, meal, c }: { d: Day; meal: MealKey; c: Count }) {
  const { setProp } = useContext(Ctx)
  const [v, setV] = useState(c.target == null ? "" : String(c.target))
  useEffect(() => setV(c.target == null ? "" : String(c.target)), [c.target, d.id])
  const save = (raw = v) => {
    const n = raw.trim() === "" ? null : Math.round(Number(raw))
    if (n !== null && (!Number.isFinite(n) || n < 0)) return
    if (n === c.target) return
    void setProp(d, { [`${meal}For`]: { type: "number", number: n } }, "the number")
  }
  /* − / + change the number by 5 and save a moment after the last tap */
  const timer = useRef<number | null>(null)
  const pending = useRef<(() => void) | null>(null)
  const step = (by: number) => {
    const base = v.trim() === "" ? c.here : Number(v)
    const next = String(Math.max(0, base + by))
    setV(next)
    if (timer.current) window.clearTimeout(timer.current)
    pending.current = () => save(next)
    timer.current = window.setTimeout(() => { timer.current = null; pending.current = null; save(next) }, 900)
  }
  /* switching day or meal (or leaving) saves a waiting change at once instead of dropping it */
  useEffect(() => () => { if (timer.current) { window.clearTimeout(timer.current); timer.current = null; pending.current?.(); pending.current = null } }, [d.id, meal])
  return (
    <div className="nums">
      <div className="n"><b>{c.here}</b><span>in the temple and hotel{c.unset ? <small className="nwarn"> incl. {c.unset} with lodging not set</small> : null}{c.elsewhere ? <small> · {c.elsewhere} staying elsewhere not counted</small> : null}</span></div>
      <div className="n"><b>{c.signed}</b><span>signed up for {MEAL_NAME[meal].toLowerCase()}</span></div>
      <div className={`n tgt ${c.target == null ? "empty" : ""}`}>
        <span className="stp no-print">
          <button type="button" aria-label="5 fewer" onClick={e => { e.preventDefault(); step(-5) }}>−5</button>
          <input inputMode="numeric" value={v} placeholder={String(c.here)} onChange={e => setV(e.target.value.replace(/[^0-9]/g, ""))} onBlur={() => save()} onKeyDown={e => { if (e.key === "Enter") (e.target as HTMLInputElement).blur() }} aria-label={`Cooking for, ${MEAL_NAME[meal]}`} />
          <button type="button" aria-label="5 more" onClick={e => { e.preventDefault(); step(5) }}>+5</button>
        </span>
        <b className="print-only">{c.cookFor}</b>
        <span>{c.target == null ? `cooking for (not set: using ${c.here})` : "cooking for (set by cook)"}</span>
      </div>
    </div>
  )
}

function PlanText({ value, label, onSave }: { value: string; label: string; onSave: (v: string) => Promise<void> }) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  return (
    <label className="plantext">
      <span>{label}</span>
      <textarea className="no-print" rows={3} value={v} onChange={e => setV(e.target.value)} onBlur={() => { if (v !== value) void onSave(v.trim()) }} />
      <div className="print-block">{value || "–"}</div>
    </label>
  )
}

function PersonPick({ d, k, ids, label, multiple }: { d: Day; k: string; ids: string[]; label: string; multiple?: boolean }) {
  const { names, chooser, setPeople } = useContext(Ctx)
  return (
    <div className="pp"><span>{label}</span>
      <span className="ppv">{!ids.length ? <i>not set</i> : multiple
        ? ids.map(id => <span key={id} className="chip">{names([id])}<button className="no-print" aria-label={`Remove ${names([id])}`} onClick={() => void setPeople(d, k, ids.filter(x => x !== id))}>×</button></span>)
        : names(ids)}</span>
      <select className="no-print" value="" onChange={e => { const v = e.target.value; if (!v) return; void setPeople(d, k, v === "__clear" ? [] : multiple ? [...new Set([...ids, v])] : [v]) }} aria-label={label}>
        <option value="">{multiple ? "+ add" : "change"}</option>
        {ids.length > 0 && <option value="__clear">clear</option>}
        {chooser.map(p => <option key={p.person} value={p.person}>{p.name}</option>)}
      </select>
    </div>
  )
}

function DishList({ d, meal, ids, cookFor, grouped, compact }: { d: Day; meal: MealKey; ids: string[]; cookFor: number; grouped: string[] | null; compact?: boolean }) {
  const { dishById, dishList, ingName, open, setDishes, perPerson, newDish, lines, logs, setMsg } = useContext(Ctx)
  const [pick, setPick] = useState("")
  const [nn, setNn] = useState("")
  const [course, setCourse] = useState(meal === "lunch" ? "Main" : meal === "breakfast" ? "Breakfast hot" : "Supper")
  const list = ids.map(id => dishById.get(id)).filter((x): x is Dish => !!x)
  const groups: [string, Dish[]][] = grouped
    ? [...grouped, ""].map(g => [g, list.filter(x => g ? x.course === g : !grouped.includes(x.course))] as [string, Dish[]]).filter(([, l]) => l.length)
    : [["", list]]
  const row = (x: Dish) => (
    <div key={x.id} className="dish">
      <div className="dt">
        <button className="dn" onClick={() => open(x.page)}>{x.name}</button>
        {!grouped && x.course && <span className="pill p-free">{x.course.toLowerCase()}</span>}
        {x.dietary.map(t => <span key={t} className="pill p-info">{t.toLowerCase()}</span>)}
        {x.checked ? <span className="pill p-done" title="Allergy labels checked: shown on the dining screen">labels ✓</span>
          : <button className="pill p-wait no-print lbl" title="The dining screen shows “Ask the kitchen” until the labels are checked. Set the Dietary labels on the dish page, then tap here." onClick={() => void x.page.updateByKey({ properties: { checked: { type: "checkbox", checkbox: true } } as never })}>labels not checked · tap when checked</button>}
        {x.steps === "From the cook" || x.steps === "Checked by kitchen" ? <span className="pill p-done">steps ✓</span>
          : x.steps ? <span className="pill p-wait">AI steps, check</span> : !compact ? <span className="pill p-attn">no steps yet</span> : null}
        <button className="x no-print" title="Take off this meal" aria-label={`Take ${x.name} off`} onClick={() => void setDishes(d, meal, ids.filter(i => i !== x.id))}>×</button>
      </div>
      {!compact && <TrayLine dish={x} dayPage={d.page} dayId={d.id} dayDate={d.date} mealName={MEAL_NAME[meal]} cookFor={cookFor} served={d.served[meal]} logs={logs}
        onMsg={(tone, text) => setMsg({ tone, text })} />}
      {!compact && (
        <ul className="amts">
          {lines.filter(l => l.dishId === x.id).map(l => (
            <li key={l.id}><span>{ingName.get(l.ingId)?.name ?? "?"}</span>{l.amount != null ? <b>{fmtAmt(l.amount * cookFor / 10)} {l.unit}</b> : <small>amount missing</small>}<small className="per10">({l.amount ?? "?"} {l.unit} per 10)</small></li>
          ))}
          {x.ingredientIds.filter(iid => !lines.some(l => l.dishId === x.id && l.ingId === iid)).map(iid => {
            const r = perPerson(x.id, iid), ing = ingName.get(iid)
            return <li key={iid}><span>{ing?.name ?? "?"}</span>{r ? <b>about {fmtAmt(r.rate * cookFor)} {r.unit}</b> : <small>no amount yet</small>}</li>
          })}
          <AddLine dishId={x.id} dishPage={x.page} />
        </ul>
      )}
    </div>
  )
  return (
    <div className="dl">
      {!list.length && <p className="hint">No dishes yet.{grouped ? " Banquets and brunches usually have several dishes per course." : ""}</p>}
      {groups.map(([g, l]) => grouped ? <div key={g || "other"} className="course"><h5>{g || "Other"}</h5>{l.map(row)}</div> : l.map(row))}
      <div className="addd no-print">
        <select value={pick} onChange={e => setPick(e.target.value)} aria-label="Add a dish">
          <option value="">Add a dish from the book…</option>
          {dishList.filter(x => !x.archived && !ids.includes(x.id)).map(x => <option key={x.id} value={x.id}>{x.name}{x.course ? ` · ${x.course}` : ""}</option>)}
        </select>
        <button className="btn g" disabled={!pick} onClick={() => { void setDishes(d, meal, [...ids, pick]); setPick("") }}>Add</button>
        {!compact && <div className="newd">
          <input placeholder="or type a new dish" value={nn} onChange={e => setNn(e.target.value)} aria-label="New dish name" />
          <select value={course} onChange={e => setCourse(e.target.value)} aria-label="Course">{COURSES.map(c => <option key={c}>{c}</option>)}</select>
          <button className="btn g" disabled={!nn.trim()} onClick={async () => {
            const r = await newDish(nn.trim(), course)
            if (r && r.status === "success") await setDishes(d, meal, [...ids, raw(r.page)])
            setNn("")
          }}>New dish</button>
        </div>}
      </div>
    </div>
  )
}

/* After the meal: plates served, and leftovers as containers in a fridge (one Leftovers row per container type) */
function AfterMeal({ d, meal, cookFor }: { d: Day; meal: MealKey; cookFor: number }) {
  const { dishById, setMsg, setProp, los, dayList, eventPage, logs } = useContext(Ctx)
  const [openF, setOpenF] = useState(false)
  const key = `${meal}Served` as const
  const [plates, setPlates] = useState<string>(() => d.served[meal] == null ? "" : String(d.served[meal]))
  useEffect(() => setPlates(d.served[meal] == null ? "" : String(d.served[meal])), [d.served[meal], d.id])
  const [dish, setDish] = useState("")
  const [cont, setCont] = useState("Half pan")
  const [cnt, setCnt] = useState(1)
  const [where, setWhere] = useState(() => store.get("kitchen.storage") || "Walk-in 1")
  const [busy, setBusy] = useState(false)
  /* the fridge each dish went into last time is remembered */
  useEffect(() => { const last = [...los].reverse().find(l => l.dishId === dish && l.storage); if (last) setWhere(last.storage) }, [dish])
  /* leftovers are meant for the next supper (not a banquet day) */
  const serveAt = (() => {
    const i = dayList.findIndex(x => x.id === d.id)
    if (meal !== "supper" && !isBanquet(d)) return d.date
    return dayList.slice(i + 1).find(x => !isBanquet(x))?.date ?? ""
  })()
  if (!openF) return <button className="btn g" onClick={() => setOpenF(true)}>After the meal: plates and leftovers</button>
  const savePlates = (v: string) => {
    const n = v === "" ? null : Math.max(0, Math.round(Number(v))); setPlates(n == null ? "" : String(n))
    if (n === d.served[meal]) return
    void setProp(d, { [key]: { type: "number", number: n } }, "plates served")
    /* the tray rows of this meal keep the plates served, so each dish learns its real plates per tray */
    for (const l of logs.filter(l => l.unit === "trays" && !l.ingId && l.dayId === d.id && l.meal === MEAL_NAME[meal])) void l.page.updateByKey({ properties: { people: { type: "number", number: n } } as never })
  }
  const nextNo = los.length + 1
  async function store1() {
    const x = dishById.get(dish); if (!x || !eventPage) return
    setBusy(true)
    const label = `${code(where)}-${nextNo}`
    const r = await createPage({ parent: leftovers, properties: {
      title: { type: "title", title: [{ plainText: `${label} · ${x.name}` }] }, dish: { type: "relation", relation: [{ id: dash(x.id) }] },
      day: { type: "relation", relation: [{ id: raw(d.page) || dash(d.id) }] }, meal: { type: "select", select: { name: MEAL_NAME[meal] } },
      container: { type: "select", select: { name: cont } }, count: { type: "number", number: cnt }, storage: { type: "select", select: { name: where } },
      status: { type: "select", select: { name: "In storage" } }, serveAt: { type: "date", date: serveAt ? { start: serveAt } : null },
      class: { type: "relation", relation: [{ id: raw(eventPage) || "" }] } } as never })
    setBusy(false)
    if (r.status === "error") { setMsg({ tone: "attn", text: `Could not save the leftover: ${r.error.message}` }); return }
    store.set("kitchen.storage", where)
    setMsg({ tone: "done", text: `Label ${label}: ${cnt} × ${cont.toLowerCase()} of ${x.name} in ${where}${serveAt ? `, for supper ${shortDate(serveAt)}` : ""}. Write ${label} on the tape.` })
    setDish(""); setCnt(1)
  }
  const step = (n: number) => savePlates(String(Math.max(0, (plates === "" ? cookFor : Number(plates)) + n)))
  return (
    <div className="after">
      <div className="plates">
        <b>Plates served</b>
        <button onClick={() => step(-5)}>−5</button><button onClick={() => step(-1)}>−1</button>
        <input inputMode="numeric" value={plates} placeholder={`cooked for ${cookFor}`} onChange={e => setPlates(e.target.value.replace(/[^0-9]/g, ""))} onBlur={() => savePlates(plates)} aria-label="Plates served" />
        <button onClick={() => step(1)}>+1</button><button onClick={() => step(5)}>+5</button>
      </div>
      <div className="lo2">
        <b>Leftovers</b>
        <select value={dish} onChange={e => setDish(e.target.value)} aria-label="Dish">
          <option value="">Which dish?</option>
          {d[meal].map(id => <option key={id} value={id}>{dishById.get(id)?.name}</option>)}
        </select>
        <span className="pills">{CONTAINERS.map(c => <button key={c} className={cont === c ? "on" : ""} onClick={() => setCont(c)}>{c}</button>)}</span>
        <span className="cnt"><button onClick={() => setCnt(n => Math.max(1, n - 1))}>−</button><b>{cnt}</b><button onClick={() => setCnt(n => n + 1)}>+</button></span>
        <select value={where} onChange={e => setWhere(e.target.value)} aria-label="Where it is stored">{STORAGE.map(s2 => <option key={s2}>{s2}</option>)}</select>
        <button className="btn" disabled={!dish || busy} onClick={() => void store1()}>{busy ? "Saving…" : `Store as ${code(where)}-${nextNo}`}</button>
      </div>
      <p className="hint">Main dishes and main vegetables (trays) and the soup (pot). Serve at: {serveAt ? `supper ${shortDate(serveAt)}` : "not set"}.</p>
      <button className="link" onClick={() => setOpenF(false)}>Close</button>
    </div>
  )
}

/* What is in the walk-ins and fridges now, with one tap when it is used up */
function InStorage() {
  const { los, dishById, setMsg } = useContext(Ctx)
  const live = los.filter(l => l.status === "In storage").sort((a, b) => (a.serveAt || "9").localeCompare(b.serveAt || "9"))
  if (!live.length) return null
  const set = async (l: Lo, st: string) => {
    const r = await l.page.updateByKey({ properties: { status: { type: "select", select: { name: st } } } as never })
    if (r.status === "error") { setMsg({ tone: "attn", text: `Could not save: ${r.error.message}` }); return }
    setMsg({ tone: "done", text: `${l.label.split(" · ")[0]} marked ${st.toLowerCase()}.` })
  }
  return (
    <section className="storage">
      <div className="sh">In storage now · {live.length}</div>
      <div className="srows">{live.map(l => (
        <div key={l.id} className="srow">
          <b className="lab">{l.label.split(" · ")[0]}</b>
          <span className="sn">{dishById.get(l.dishId)?.name ?? l.label}</span>
          <span className="sd">{l.count} × {l.container.toLowerCase()} · {l.storage}{l.serveAt ? ` · for ${shortDate(l.serveAt)}` : ""}</span>
          <button className="used no-print" onClick={() => void set(l, "Used up")}>✓ Used up</button>
          <button className="link no-print" onClick={() => void set(l, "Discarded")}>Discard</button>
        </div>
      ))}</div>
    </section>
  )
}

/* add one recipe line (amount for 10 people) to a dish */
function AddLine({ dishId, dishPage }: { dishId: string; dishPage: NotionPage }) {
  const { ingList, ingName, setMsg, dishById } = useContext(Ctx)
  const [on, setOn] = useState(false), [ing, setIng] = useState(""), [amt, setAmt] = useState(""), [unit, setUnit] = useState("lb")
  if (!on) return <li className="no-print"><button className="link" onClick={() => setOn(true)}>+ amount for 10 people</button></li>
  const save = async () => {
    if (!ing || !amt) return
    const r = await createPage({ parent: recipe, properties: {
      title: { type: "title", title: [{ plainText: `${dishById.get(dishId)?.name ?? ""} · ${ingName.get(ing)?.name ?? ""}` }] },
      dish: { type: "relation", relation: [{ id: raw(dishPage) || dash(dishId) }] }, ingredient: { type: "relation", relation: [{ id: dash(ing) }] },
      amount: { type: "number", number: Number(amt) }, unit: { type: "select", select: { name: unit } } } as never })
    if (r.status === "error") { setMsg({ tone: "attn", text: `Could not save the amount: ${r.error.message}` }); return }
    setIng(""); setAmt("")
  }
  return (
    <li className="addline no-print">
      <select value={ing} onChange={e => setIng(e.target.value)} aria-label="Ingredient"><option value="">Ingredient…</option>{ingList.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}</select>
      <input inputMode="decimal" value={amt} onChange={e => setAmt(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="for 10" aria-label="Amount for 10 people" />
      <select value={unit} onChange={e => setUnit(e.target.value)} aria-label="Unit">{["lb", "oz", "kg", "g", "cups", "tbsp", "tsp", "l", "pieces", "cans", "bunches", "packs"].map(u => <option key={u}>{u}</option>)}</select>
      <button className="btn g" disabled={!ing || !amt} onClick={() => void save()}>Save</button>
      <button className="link" onClick={() => setOn(false)}>Done</button>
    </li>
  )
}

function Recipes() {
  const { dishList, open, dayItems } = useContext(Ctx)
  const [q, setQ] = useState("")
  const [course, setCourse] = useState("")
  const list = dishList.filter(x => !x.archived && (!course || x.course === course) && (!q || x.name.toLowerCase().includes(q.toLowerCase())))
  const times = (id: string) => dayItems.filter(({ data }) => ["lunch", "breakfast", "supper"].some(k => relIds(data.getPropertyByKey(k)).includes(id))).length
  return (
    <div>
      <div className="filters no-print">
        <input placeholder="Search dishes" value={q} onChange={e => setQ(e.target.value)} aria-label="Search dishes" />
        <select value={course} onChange={e => setCourse(e.target.value)} aria-label="Course"><option value="">All courses</option>{COURSES.map(c => <option key={c}>{c}</option>)}</select>
        <span className="hint">{list.length} dishes</span>
      </div>
      <div className="recipes">
        {list.map(x => (
          <button key={x.id} className="rcard" onClick={() => open(x.page)}>
            <b>{x.name}</b>
            <span className="rm">{x.course || "no course"} · cooked {times(x.id)}× · {x.ingredientIds.length} ingredients</span>
            <span>{x.steps === "From the cook" || x.steps === "Checked by kitchen" ? <span className="pill p-done">steps ✓</span> : x.steps ? <span className="pill p-wait">AI steps, check</span> : <span className="pill p-attn">no steps</span>}
              {x.dietary.map(t => <span key={t} className="pill p-info">{t.toLowerCase()}</span>)}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

const fmtAmt = (n: number) => n >= 10 ? String(Math.round(n)) : n >= 1 ? n.toFixed(1) : n.toFixed(2)
