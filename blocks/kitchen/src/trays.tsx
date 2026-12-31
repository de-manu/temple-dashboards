import { createPage, type NotionPage } from "@notionhq/custom-blocks/pages"
import { NotionDataSource } from "@notionhq/custom-blocks/data-sources"
import { useState } from "react"
import { dash, rawId } from "../../shared/read"

/* Trays for one dish at one meal.
   The cook plans in trays; the dish's "Serves per tray" turns trays into plates, next to the number they cook for.
   After the meal the trays left are noted (with the plates served), and over a few meals that gives each dish's real
   plates per tray, which the cook can take over with one tap. One Cooking log row per dish and meal, Unit = trays. */
const log = NotionDataSource.fromKey("log")
export type TrayLog = { page: NotionPage; dayId: string; dishId: string; ingId: string; meal: string; cooked: number | null; unit: string; people: number | null; left: number | null }

export function TrayLine({ dish, dayPage, dayId, dayDate, mealName, cookFor, served, logs, onMsg }: {
  dish: { page: NotionPage; id: string; name: string; perTray: number | null }
  dayPage: NotionPage; dayId: string; dayDate: string; mealName: string; cookFor: number; served: number | null
  logs: TrayLog[]; onMsg: (tone: string, text: string) => void
}) {
  const mine = logs.filter(l => l.unit === "trays" && !l.ingId && l.dishId === dish.id)
  const row = mine.find(l => l.dayId === dayId && l.meal === mealName) ?? null
  const [busy, setBusy] = useState(false)
  const [per, setPer] = useState("")
  const trays = row?.cooked ?? 0, left = row?.left ?? null

  /* real plates per tray from earlier meals: plates served ÷ trays used (cooked − left) */
  const done = mine.filter(l => l !== row && l.cooked != null && l.people != null && (l.cooked - (l.left ?? 0)) > 0)
  const used = done.reduce((s, l) => s + ((l.cooked ?? 0) - (l.left ?? 0)), 0), plates = done.reduce((s, l) => s + (l.people ?? 0), 0)
  const learned = done.length >= 2 && used > 0 ? Math.round(plates / used) : null

  const write = async (props: Record<string, unknown>, what: string) => {
    setBusy(true)
    if (row) {
      const r = await row.page.updateByKey({ properties: props as never })
      if (r.status === "error") onMsg("attn", `Could not save ${what} for ${dish.name}: ${r.error.message}`)
    } else {
      const r = await createPage({ parent: log, properties: {
        title: { type: "title", title: [{ plainText: `${dish.name} · ${dayDate} ${mealName} · trays` }] },
        day: { type: "relation", relation: [{ id: rawId(dayPage) || dash(dayId) }] }, dish: { type: "relation", relation: [{ id: rawId(dish.page) || dash(dish.id) }] },
        meal: { type: "select", select: { name: mealName } }, unit: { type: "select", select: { name: "trays" } }, ...props,
      } as never })
      if (r.status === "error") onMsg("attn", `Could not save ${what} for ${dish.name}: ${r.error.message}`)
    }
    setBusy(false)
  }
  const setTrays = (n: number) => write({ cooked: { type: "number", number: Math.max(0, n) } }, "the trays")
  const setLeft = (n: number) => write({ left: { type: "number", number: Math.max(0, Math.min(trays, n)) }, people: { type: "number", number: served } }, "trays left")
  const savePer = async (n: number) => {
    if (!Number.isFinite(n) || n <= 0) return
    setBusy(true)
    const r = await dish.page.updateByKey({ properties: { perTray: { type: "number", number: Math.round(n) } } as never })
    setBusy(false)
    if (r.status === "error") onMsg("attn", `Could not save plates per tray for ${dish.name}: ${r.error.message}`)
    else { onMsg("done", `${dish.name}: one tray serves about ${Math.round(n)} plates.`); setPer("") }
  }
  const p = dish.perTray
  const need = p ? Math.ceil(cookFor / p) : null
  const half = (x: number) => (Math.round(x * 2) / 2).toString().replace(".5", "½")
  return (
    <div className="trays no-print">
      <span className="tl">Trays</span>
      <span className="tcnt"><button disabled={busy || trays <= 0} onClick={() => void setTrays(trays - 0.5)} aria-label="Half a tray less">−</button><b>{half(trays)}</b><button disabled={busy} onClick={() => void setTrays(trays + 0.5)} aria-label="Half a tray more">+</button></span>
      {p ? <span className="tinfo">
          {trays > 0 ? <>about <b>{Math.round(trays * p)}</b> plates ({p} a tray) for {cookFor}{Math.round(trays * p) < cookFor ? " · short" : ""}</> : <>{p} plates a tray</>}
          {need != null && need !== trays && <button className="tuse" disabled={busy} onClick={() => void setTrays(need)}>Use {need} for {cookFor}</button>}
        </span>
        : <span className="tinfo">How many plates does one tray serve?
          <input inputMode="numeric" value={per} placeholder="e.g. 20" onChange={e => setPer(e.target.value.replace(/[^0-9]/g, ""))} aria-label={`Plates per tray, ${dish.name}`} />
          <button className="tuse" disabled={busy || !per} onClick={() => void savePer(Number(per))}>Save</button></span>}
      {trays > 0 && <span className="tleft">left after the meal
        <span className="tcnt"><button disabled={busy || !left} onClick={() => void setLeft((left ?? 0) - 0.5)} aria-label="Half a tray less left">−</button><b>{left == null ? "–" : half(left)}</b><button disabled={busy || (left ?? 0) >= trays} onClick={() => void setLeft((left ?? 0) + 0.5)} aria-label="Half a tray more left">+</button></span>
      </span>}
      {learned != null && learned !== p && <span className="tlearn">From {done.length} meals: really about {learned} a tray <button className="tuse" disabled={busy} onClick={() => void savePer(learned)}>Use {learned}</button></span>}
    </div>
  )
}
