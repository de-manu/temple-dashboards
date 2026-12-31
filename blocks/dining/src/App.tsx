import { NotionDataSource } from "@notionhq/custom-blocks/data-sources"
import { useQuerySubscription } from "@notionhq/custom-blocks/react"
import { useEffect, useMemo, useState } from "react"
import { useEventPicker } from "../../shared/events"
import { KitchenNav } from "../../shared/kitchennav"
import { chk, date, multi, num, pageId, relIds, sel, text, away, fmtDate } from "../../shared/read"
import { banquetWord, expect, signedFor, type Eater, type MealType, type Past, type Slot } from "../../shared/mealcount"
import { courseOrder } from "../../shared/courses"
import { FullscreenButton } from "../../shared/ui"
import { MeetingLeaders } from "./meeting"

/* Dining room screen (TV or tablet): the meal now in big, and the next two.
   Below them, for the dining room team: today's meals with Signed up, Expected and Plates served (the one thing to tap).
   Morning: breakfast, lunch, supper. At lunch: lunch, supper, tomorrow's breakfast. At supper: supper, tomorrow's breakfast and lunch. */
const days = NotionDataSource.fromKey("days")
const dishes = NotionDataSource.fromKey("dishes")
const participation = NotionDataSource.fromKey("participation")
const SLOTS: Slot[] = ["breakfast", "lunch", "supper"]
const TYPE_OF = (slot: Slot, dayType: string): MealType =>
  slot === "breakfast" ? (dayType.startsWith("Brunch") ? "Brunch" : "Breakfast") : slot === "lunch" ? (dayType.includes("anquet") ? "Banquet" : "Lunch") : "Supper"

/* Serving times shown on the screen (Chicago time). Breakfast and supper as on the sign-up form; lunch, brunch and banquet still to confirm. */
const TIMES = {
  Breakfast: ["7:45", "8:45"], Brunch: ["10:00", "11:00"], Lunch: ["12:30", "13:30"], Banquet: ["15:00", "17:00"], Supper: ["17:00", "17:45"],
} as Record<string, [string, string]>
const TINT: Record<string, [string, string]> = { Breakfast: ["#fff8ea", "#b45309"], Brunch: ["#f1fcf6", "#12804a"], Lunch: ["#f5f0ff", "#5b2bc4"], Banquet: ["#fff4fa", "#a3195f"], Supper: ["#eef4ff", "#1d4fb8"] }
/* label colours by meaning; anything else gets a clear outlined badge */
const badge = (t: string) => { const x = t.toLowerCase(); return x.includes("vegan") || x.includes("vegetarian") ? "b-g" : x.includes("gluten") ? "b-b" : x.includes("nut") ? "b-p" : x.startsWith("contains") ? "b-y" : "b-o" }

const chicagoNow = () => {
  try {
    const f = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    const p = Object.fromEntries(f.formatToParts(new Date()).map(x => [x.type, x.value]))
    return { day: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) }
  } catch { const d = new Date(); return { day: d.toISOString().slice(0, 10), min: d.getHours() * 60 + d.getMinutes() } }
}
const mins = (t: string) => Number(t.split(":")[0]) * 60 + Number(t.split(":")[1])
const clock = (t: string) => { const m = mins(t), h = Math.floor(m / 60), mm = m % 60; return `${((h + 11) % 12) + 1}:${String(mm).padStart(2, "0")} ${h < 12 ? "am" : "pm"}` }
const long = (iso: string) => new Date(iso + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })

export function App() {
  const ev = useEventPicker("dining.event")
  const event = ev.current
  const dq = useMemo(() => days.createQuery({ ...(event ? { filter: { key: "event", relation: { contains: event.page } } } : {}), sorts: [{ key: "date", direction: "ascending" }] }), [event?.id])
  const xq = useMemo(() => dishes.createQuery({}), [])
  /* every class's days and sign-ups: earlier plate counts teach the estimate (both lists are small) */
  const aq = useMemo(() => days.createQuery({}), [])
  const pq = useMemo(() => participation.createQuery({}), [])
  const asnap = useQuerySubscription(aq, { limit: 999 })
  const psnap = useQuerySubscription(pq, { limit: 999 })
  const dsnap = useQuerySubscription(dq, { limit: 999 })
  const xsnap = useQuerySubscription(xq, { limit: 999 })
  const [now, setNow] = useState(chicagoNow)
  useEffect(() => { const t = window.setInterval(() => setNow(chicagoNow()), 30000); return () => window.clearInterval(t) }, [])

  const dish = useMemo(() => new Map(xsnap.items.map(({ page, data }) => [pageId(page), {
    name: text(data.getPropertyByKey("name")), course: sel(data.getPropertyByKey("course")), dietary: multi(data.getPropertyByKey("dietary")), checked: chk(data.getPropertyByKey("checked")) }])), [xsnap.items])

  /* every meal of the class in order; banquet days have brunch and the banquet, no supper */
  const slots = useMemo(() => dsnap.items.flatMap(({ data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    const day = (date(g("date")) ?? "").slice(0, 10), type = sel(g("dayType")) || "Normal"
    if (!day || !event || !relIds(g("event")).includes(event.id)) return []
    const banquet = type.includes("anquet"), brunch = type.startsWith("Brunch")
    const out = [
      { day, name: brunch ? "Brunch" : "Breakfast", ids: relIds(g("breakfast")), note: text(g("breakfastNote")), n: num(g("breakfastFor")) },
      { day, name: banquet ? "Banquet" : "Lunch", ids: relIds(g("lunch")), note: "", n: num(g("lunchFor")) },
    ]
    if (!banquet) out.push({ day, name: "Supper", ids: relIds(g("supper")), note: text(g("supperNote")), n: num(g("supperFor")) })
    return out
  }).sort((a, b) => a.day.localeCompare(b.day) || mins(TIMES[a.name][0]) - mins(TIMES[b.name][0])), [dsnap.items, event?.id])

  const eaters: Eater[] = useMemo(() => psnap.items.map(({ data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return { events: relIds(g("event")), arrival: date(g("arrival")), departure: date(g("departure")), meals: multi(g("meals")),
      banquets: [...multi(g("chr")), ...multi(g("est")), ...multi(g("thg"))],
      inHouse: sel(g("lodging")) === "Temple" || relIds(g("room")).length > 0, gone: away(sel(g("status")) || "Pending", chk(g("waitlist"))) }
  }).filter(p => !p.gone), [psnap.items])
  const classes = ev.list
  const allDays: DayRow[] = useMemo(() => asnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    const n = (k: string) => num(g(k))
    return { page, id: pageId(page), day: (date(g("date")) ?? "").slice(0, 10), event: relIds(g("event"))[0] ?? "", dayType: sel(g("dayType")) || "Normal",
      served: { breakfast: n("breakfastServed"), lunch: n("lunchServed"), supper: n("supperServed") },
      kept: { breakfast: [n("breakfastIn"), n("breakfastOut")], lunch: [n("lunchIn"), n("lunchOut")], supper: [n("supperIn"), n("supperOut")] } } as DayRow
  }).filter(d => d.day && d.event), [asnap.items])
  const signedAt = (d: DayRow, slot: Slot) => {
    const c = classes.find(e => e.id === d.event)
    const type = TYPE_OF(slot, d.dayType)
    return { type, s: signedFor(eaters, d.event, d.day, type, type === "Banquet" ? banquetWord(d.day, c?.name ?? "", c?.start ?? null) : "") }
  }
  /* earlier real counts: the sign-ups saved with the count, or worked out again if none were saved */
  const history: Past[] = useMemo(() => allDays.flatMap(d => SLOTS.filter(m => d.served[m] != null).map(m => {
    const { type, s } = signedAt(d, m)
    const [i, o] = d.kept[m]
    return { day: d.day, type, served: d.served[m] as number, signed: i != null && o != null ? i + o : s.total }
  })), [allDays, eaters, classes])

  /* the meal now: the first one that has not finished yet */
  const at = slots.findIndex(s => s.day > now.day || (s.day === now.day && mins(TIMES[s.name][1]) > now.min))
  const show = at < 0 ? [] : slots.slice(at, at + 3)

  const card = (s: typeof slots[number], i: number) => {
    const [bg, fg] = TINT[s.name]
    const list = s.ids.map(id => dish.get(id)).filter(Boolean).sort((a, b) => courseOrder(a!.course) - courseOrder(b!.course))
    const isToday = s.day === now.day, serving = isToday && now.min >= mins(TIMES[s.name][0])
    return (
      <section key={`${s.day}${s.name}`} className={`card ${i === 0 ? "now" : ""}`} style={{ background: bg }}>
        <header>
          <h2 style={{ color: fg }}>{s.name}</h2>
          <span className="when">{isToday ? (serving ? "Now" : "Today") : s.day === nextDay(now.day) ? "Tomorrow" : long(s.day)} · {clock(TIMES[s.name][0])} – {clock(TIMES[s.name][1])}</span>
        </header>
        {list.length === 0 ? <p className="tbd">Menu coming soon</p> : (
          <ul>{list.map((d, j) => (
            <li key={j}>
              <span className="dn">{d!.name}</span>
              <span className="bs">
                {!d!.checked ? <span className="b b-ask">Ask the kitchen</span> : d!.dietary.length ? d!.dietary.map(t => <span key={t} className={`b ${badge(t)}`}>{t}</span>) : <span className="b b-g">Labels checked</span>}
              </span>
            </li>
          ))}</ul>
        )}
        {s.note && <p className="note">{s.note}</p>}
        {s.n != null && s.n > 0 && <p className="tables">Set tables for {s.n}</p>}
      </section>
    )
  }

  return (
    <div className="board dining">
      <div className="top">
        <div>
          <h1>{long(now.day)}</h1>
          <span className="sub">{event?.name ?? ""}</span>
        </div>
        <div className="pickwrap"><KitchenNav self="diningBoard" />{ev.select}<FullscreenButton onFail={() => {}} /></div>
      </div>
      {[dsnap, xsnap].map((s, i) => s.status === "error" ? <div key={i} className="msg">Could not load: {s.error.message}</div> : null)}
      {show.length === 0 && dsnap.status === "success" && <p className="tbd big">No more meals planned for this class.</p>}
      <div className={`cards n${show.length}`}>{show.map(card)}</div>
      {event && <MeetingLeaders event={event} today={now.day} people={psnap.items as never} />}
      {event && <PlateStrip event={event.id} today={now.day} days={allDays} history={history} signedAt={signedAt} />}
      {[asnap, psnap].map((x, i) => x.status === "error" ? <div key={"c" + i} className="msg">Could not load the counts: {x.error.message}</div> : null)}
      <p className="legend"><span className="b b-ask">Ask the kitchen</span> allergy labels for this dish are not confirmed yet. All dishes are vegetarian.</p>
    </div>
  )
}
const nextDay = (iso: string) => new Date(Date.parse(iso + "T12:00:00Z") + 86400000).toISOString().slice(0, 10)

type DayRow = { page: import("@notionhq/custom-blocks/pages").NotionPage; id: string; day: string; event: string; dayType: string
  served: Record<Slot, number | null>; kept: Record<Slot, (number | null)[]> }
type SignedAt = (d: DayRow, slot: Slot) => { type: MealType; s: import("../../shared/mealcount").Signed }
const IN_KEY: Record<Slot, [string, string, string]> = { breakfast: ["breakfastServed", "breakfastIn", "breakfastOut"], lunch: ["lunchServed", "lunchIn", "lunchOut"], supper: ["supperServed", "supperIn", "supperOut"] }

/* Today's meals for the dining room team: Signed up · Expected · Plates served (tap, type the number, Save).
   If today has no class day, the latest class day before today is shown, so a late entry is still possible. */
function PlateStrip({ event, today, days: all, history, signedAt }: { event: string; today: string; days: DayRow[]; history: Past[]; signedAt: SignedAt }) {
  const mine = all.filter(d => d.event === event).sort((a, b) => a.day.localeCompare(b.day))
  const day = mine.find(d => d.day === today) ?? [...mine].reverse().find(d => d.day < today) ?? null
  if (!day) return null
  const slots = SLOTS.filter(m => !(m === "supper" && day.dayType.includes("anquet")))
  return (
    <section className="plates">
      <h3>Plates · {day.day === today ? "today" : fmtDate(day.day)}</h3>
      <div className="prow">{slots.map(m => <PlateTile key={m} d={day} slot={m} history={history} signedAt={signedAt} />)}</div>
      <p className="phint">Signed up: took this meal on the form. Expected: sign-ups times the usual show-up rate for this kind of meal, from earlier plate counts. After each meal, adjust the number with − and + to the plates actually used, then press Save.</p>
    </section>
  )
}

function PlateTile({ d, slot, history, signedAt }: { d: DayRow; slot: Slot; history: Past[]; signedAt: SignedAt }) {
  const { type, s } = signedAt(d, slot)
  const e = expect(s.total, type, history, d.day)
  const saved = d.served[slot]
  /* the counter starts on the best guess: the saved count, else Expected, else the sign-ups; staff only nudge it */
  const guess = saved ?? e.value ?? s.total
  const [val, setVal] = useState(String(guess))
  const [state, setState] = useState<"" | "saving" | "saved" | "error">("")
  const [err, setErr] = useState("")
  useEffect(() => { setVal(String(guess)) }, [saved, d.id, guess])
  const nudge = (by: number) => { setVal(v => String(Math.max(0, Math.min(999, (v === "" ? guess : Number(v)) + by)))); setState("") }
  const save = async () => {
    const n = val === "" ? null : Number(val)
    if (n != null && (!Number.isFinite(n) || n > 999)) { setState("error"); setErr("Type a number from 0 to 999."); return }
    setState("saving")
    const [kServed, kIn, kOut] = IN_KEY[slot]
    /* the sign-ups are saved with the count, so a split between in the house and outside can be worked out later */
    const r = await d.page.updateByKey({ properties: {
      [kServed]: { type: "number", number: n },
      [kIn]: { type: "number", number: n == null ? null : s.inHouse },
      [kOut]: { type: "number", number: n == null ? null : s.outside },
    } as never })
    if (r.status === "error") { setState("error"); setErr(`Not saved: ${r.error.message}`); return }
    setState("saved"); setTimeout(() => setState(""), 2500)
  }
  return (
    <div className={`ptile ${saved != null ? "done" : ""}`}>
      <b className="pm">{type}</b>
      <div className="pn"><span>Signed up</span><b>{s.total}</b></div>
      <div className="pn"><span>Expected</span><b>{e.value ?? "–"}</b>
        <small>{e.last ? `last time ${e.last.served} plates (${fmtDate(e.last.day)})` : "no plate counts yet"}{e.rate != null ? ` · usually ${Math.round(e.rate * 100)}% come` : ""}</small></div>
      <div className="pn ps"><span>Plates served</span>
        <div className="pin">
          <button className="nb" onClick={() => nudge(-5)} aria-label="5 fewer">−5</button>
          <button className="nb" onClick={() => nudge(-1)} aria-label="1 fewer">−1</button>
          <input inputMode="numeric" pattern="[0-9]*" value={val} aria-label={`${type} plates served`}
            onChange={x => { setVal(x.target.value.replace(/[^0-9]/g, "").slice(0, 3)); setState("") }} onKeyDown={x => { if (x.key === "Enter") void save() }} />
          <button className="nb" onClick={() => nudge(1)} aria-label="1 more">+1</button>
          <button className="nb" onClick={() => nudge(5)} aria-label="5 more">+5</button>
        </div>
        <button className="btn psave" disabled={state === "saving" || (saved != null && val === String(saved))} onClick={() => void save()}>{state === "saving" ? "Saving…" : saved == null ? `Save ${val || 0} plates` : val === String(saved) ? "Saved" : `Save ${val || 0} plates`}</button>
        <small className={state === "error" ? "perr" : ""}>{state === "saved" ? "Saved" : state === "error" ? err : saved != null ? `${saved} saved` : `filled in from ${e.value != null ? "Expected" : "the sign-ups"}: adjust, then Save`}</small>
      </div>
    </div>
  )
}
