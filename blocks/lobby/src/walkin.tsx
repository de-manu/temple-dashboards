import { createPage, type NotionPage } from "@notionhq/custom-blocks/pages"
import { NotionDataSource } from "@notionhq/custom-blocks/data-sources"
import { useQuerySubscription } from "@notionhq/custom-blocks/react"
import { useMemo, useRef, useState } from "react"
import qrcode from "qrcode-generator"
import { date, fmtDate, pageId, relIds, sel, text, todayIso } from "../../shared/read"
import { MEAL_OPTS, mealsProp } from "./meals"

/* Walk-ins: guests who come to the lobby without having signed up.
   They sign in with the walk-in form (QR code below), or the desk adds them by hand.
   Names, phones and emails are read from and written to Notion only, never kept in this code. */
const participation = NotionDataSource.fromKey("participation")
const peopleDs = NotionDataSource.fromKey("people")
const intake = NotionDataSource.fromKey("intake")

/* the public walk-in form; the class is passed along so the answer lands on the right class */
export const WALKIN_FORM = "https://tally.so/r/Z9lDgy"
const BLUE = "#1d4fb8"

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean).sort().join(" ")
const nowIso = () => new Date().toISOString()

type Ev = { page: NotionPage; id: string; name: string }
type Guest = { name: string; phone: string; email: string; until: string; stay?: string; meals?: boolean[] }
const STAYS = ["Hotel", "Airbnb / other", "Local home"]
const blank = (): Guest => ({ name: "", phone: "", email: "", until: "", stay: "Hotel", meals: [false, false, false] })

/* create the person in People, then their sign-up for this class, already arrived */
async function addWalkIn(event: Ev, g: Guest): Promise<{ ok: true; page: NotionPage } | { ok: false; error: string }> {
  const pp: Record<string, unknown> = { name: { type: "title", title: [{ plainText: g.name.trim() }] } }
  if (g.email.trim()) pp.email = { type: "email", email: g.email.trim() }
  if (g.phone.trim()) pp.phone = { type: "phone_number", phoneNumber: g.phone.trim() }
  const pr = await createPage({ parent: peopleDs, properties: pp as never })
  if (pr.status === "error") return { ok: false, error: `could not add to People: ${pr.error.message}` }
  const props: Record<string, unknown> = {
    name: { type: "title", title: [{ plainText: g.name.trim() }] },
    person: { type: "relation", relation: [pr.page] },
    event: { type: "relation", relation: [event.page] },
    status: { type: "select", select: { name: "Confirmed" } },
    regType: { type: "select", select: { name: "Guest" } },
    lodging: { type: "select", select: { name: g.stay || "Airbnb / other" } },
    intake: { type: "select", select: { name: "Walk-in" } },
    arrival: { type: "date", date: { start: todayIso() } },
    arrived: { type: "checkbox", checkbox: true },
    arrivedAt: { type: "date", date: { start: nowIso() } },
  }
  if (g.until) props.departure = { type: "date", date: { start: g.until } }
  if (g.meals) props.meals = mealsProp(g.meals)
  const r = await createPage({ parent: participation, properties: props as never })
  if (r.status === "error") return { ok: false, error: r.error.message }
  return { ok: true, page: r.page }
}

function QrSvg({ url, size }: { url: string; size: number }) {
  const qr = useMemo(() => { const q = qrcode(0, "M"); q.addData(url); q.make(); return q }, [url])
  const n = qr.getModuleCount(), quiet = 2, cells: string[] = []
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) cells.push(`M${c + quiet} ${r + quiet}h1v1h-1z`)
  return (
    <svg width={size} height={size} viewBox={`0 0 ${n + quiet * 2} ${n + quiet * 2}`} shapeRendering="crispEdges" role="img" aria-label="QR code for the walk-in form">
      <rect width="100%" height="100%" fill="#ffffff" />
      <path d={cells.join("")} fill={BLUE} />
    </svg>
  )
}

export function WalkIns({ event, onMsg }: { event: Ev | null; onMsg: (tone: string, text: string) => void }) {
  const iq = useMemo(() => intake.createQuery({}), [])
  const isnap = useQuerySubscription(iq, { limit: 999 })
  const [busy, setBusy] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [g, setG] = useState<Guest>(blank)
  const card = useRef<HTMLDivElement>(null)

  /* walk-in answers for this class that nobody has checked in yet */
  const waiting = useMemo(() => !event ? [] : isnap.items.map(({ page, data }) => {
    const v = (k: string) => data.getPropertyByKey(k)
    return { page, id: pageId(page), name: text(v("name")) || text(v("title")), phone: text(v("phone")), email: text(v("email")),
      until: date(v("departure")) ?? "", type: text(v("subType")), event: sel(v("event")), done: relIds(v("importedTo")).length > 0, status: sel(v("status")) }
  }).filter(w => /walk/i.test(w.type) && !w.done && w.status !== "Imported" && w.status !== "Duplicate" && norm(w.event) === norm(event.name)), [isnap.items, event?.id])

  if (!event) return null
  const url = `${WALKIN_FORM}?class=${encodeURIComponent(event.name)}`

  const checkIn = async (w: (typeof waiting)[number]) => {
    setBusy(w.id)
    const r = await addWalkIn(event, { name: w.name, phone: w.phone, email: w.email, until: w.until })
    if (r.ok) {
      const u = await w.page.updateByKey({ properties: {
        status: { type: "select", select: { name: "Imported" } },
        importedTo: { type: "relation", relation: [r.page] },
        added: { type: "checkbox", checkbox: true },
      } as never })
      onMsg(u.status === "error" ? "wait" : "done", u.status === "error" ? `${w.name} checked in, but the form answer could not be marked done: ${u.error.message}` : `${w.name} checked in as a walk-in guest.`)
    } else onMsg("attn", `Could not check in ${w.name}: ${r.error}`)
    setBusy(null)
  }
  const addByHand = async () => {
    if (!g.name.trim()) { onMsg("wait", "Type the guest's name first."); return }
    setBusy("hand")
    const r = await addWalkIn(event, g)
    setBusy(null)
    if (r.ok) { onMsg("done", `${g.name.trim()} added as a guest (${g.stay}) and checked in.`); setG(blank()); setOpen(false) }
    else onMsg("attn", `Could not add ${g.name.trim()}: ${r.error}`)
  }
  const printQr = async () => {
    const el = card.current
    if (!el) return
    try {
      const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import("html2canvas-pro"), import("jspdf")])
      const canvas = await html2canvas(el, { scale: 3, backgroundColor: "#ffffff" })
      const pdf = new jsPDF({ orientation: "portrait", unit: "pt", format: "letter" })
      const W = pdf.internal.pageSize.getWidth(), w = W - 144, h = w * canvas.height / canvas.width
      pdf.addImage(canvas.toDataURL("image/png"), "PNG", 72, 90, w, h)
      pdf.save(`walk-in-qr-${event.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.pdf`)
    } catch { onMsg("wait", "Could not make the PDF here. Try again, or take a screenshot of the QR code.") }
  }

  return (
    <section className="walkins no-print">
      <div className="wh">
        <h3>Walk-ins and hotel guests {waiting.length > 0 && <span className="pill p-wait">{waiting.length} waiting</span>}</h3>
        <button className="btn" onClick={() => setOpen(o => !o)}>{open ? "Close" : "+ Add guest"}</button>
      </div>
      {isnap.status === "error" && <div className="msg attn">Could not load the walk-in answers: {isnap.error.message}</div>}

      {open && (
        <div className="wadd">
          <label>Name<input value={g.name} onChange={e => setG({ ...g, name: e.target.value })} placeholder="First and last name" /></label>
          <label>Cell phone<input inputMode="tel" value={g.phone} onChange={e => setG({ ...g, phone: e.target.value })} placeholder="+1 …" /></label>
          <label>Email (optional)<input inputMode="email" value={g.email} onChange={e => setG({ ...g, email: e.target.value })} /></label>
          <label>Staying until<input type="date" value={g.until} min={todayIso()} onChange={e => setG({ ...g, until: e.target.value })} /></label>
          <label>Staying at<select value={g.stay} onChange={e => setG({ ...g, stay: e.target.value })}>{STAYS.map(x => <option key={x}>{x}</option>)}</select></label>
          <div className="wmeals"><small>Meals at the Temple</small>{MEAL_OPTS.map(([short], i) => <button key={short} type="button" className={"mchip" + (g.meals?.[i] ? " on" : "")} aria-pressed={!!g.meals?.[i]}
            onClick={() => { const m = [...(g.meals ?? [false, false, false])]; m[i] = !m[i]; setG({ ...g, meals: m }) }}>{g.meals?.[i] ? "✓ " : ""}{short}</button>)}</div>
          <button className="btn" disabled={busy === "hand"} onClick={() => void addByHand()}>{busy === "hand" ? "Adding…" : "Add and check in"}</button>
        </div>
      )}

      {waiting.length > 0 && (
        <div className="wlist">{waiting.map(w => (
          <div key={w.id} className="wcard">
            <b>{w.name || "(no name)"}</b>
            <span>{w.phone ? <a className="link" href={`tel:${w.phone}`}>{w.phone}</a> : "no phone"}{w.until ? ` · until ${fmtDate(w.until)}` : ""}</span>
            <button className="btn" disabled={busy === w.id} onClick={() => void checkIn(w)}>{busy === w.id ? "Checking in…" : "✓ Check in"}</button>
          </div>
        ))}</div>
      )}

      <details className="wqr">
        <summary>QR code: walk-in sign-in for {event.name}</summary>
        <div className="qrcard" ref={card}>
          <QrSvg url={url} size={220} />
          <div className="qrtext">
            <b>Welcome!</b>
            <span>Not signed up yet? Scan to sign in at the lobby.</span>
            <small>{event.name}</small>
          </div>
        </div>
        <div className="qra">
          <button className="btn g" onClick={() => void printQr()}>Save printable QR (PDF)</button>
          <a className="link" href={url} target="_blank" rel="noreferrer">Open the form</a>
        </div>
      </details>
    </section>
  )
}
