import { NotionDataSource } from "@notionhq/custom-blocks/data-sources"
import { createPage, NotionPage } from "@notionhq/custom-blocks/pages"
import { openPage } from "@notionhq/custom-blocks/navigation"
import { useQuerySubscription } from "@notionhq/custom-blocks/react"
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useEventPicker } from "../../shared/events"
import { chk, date, dayNum, fmtDate, gone, num, pageId, relIds, sel, text, todayIso } from "../../shared/read"
import { BoardHeader, FullscreenButton, printedStamp, tryPrint } from "../../shared/ui"
import { rememberTile, zoomIn, zoomOut } from "../../shared/zoom"

/* Letter Plan: the 12-week prep plan for one class.
   Each step (Communication Plan) shows who it goes to, its template and its letters (Communications).
   The board prepares drafts and hands them in for approval. It never sends anything. */
const plan = NotionDataSource.fromKey("plan")
const templates = NotionDataSource.fromKey("templates")
const comms = NotionDataSource.fromKey("comms")
const participation = NotionDataSource.fromKey("participation")

type Step = { page: NotionPage; id: string; name: string; type: string; week: number | null; timing: string; sendDate: string | null; audience: string; templateId: string; status: string; notes: string }
type Tpl = { page: NotionPage; id: string; name: string; subject: string; preview: string; active: boolean }
type Letter = { page: NotionPage; id: string; subject: string; status: string; stepId: string; partId: string; email: string }
type Part = { page: NotionPage; id: string; name: string; status: string; type: string; arrival: string | null; departure: string | null; email: string; personId: string; waitlist: boolean }

const DAY = 86400000
const iso = (n: number) => new Date(n * DAY).toISOString().slice(0, 10)
const raw = (p: NotionPage) => (p.target.type === "data_source_descendant" ? p.target.pageId : "")
const firstEmail = (s: string) => (s.match(/[^\s,;<>]+@[^\s,;<>]+\.[A-Za-z]{2,}/) ?? [""])[0]
const STATUS_TONE: Record<string, string> = { "To schedule": "off", Scheduled: "info", Drafting: "wait", "Waiting for approval": "wait", Sent: "done", Skipped: "off" }
const LETTER_TONE: Record<string, string> = { Draft: "off", "Needs approval": "wait", Approved: "info", Sent: "done", Failed: "attn", Replied: "done" }

export function App() {
  const ev = useEventPicker("letters.event")
  const event = ev.current

  const sq = useMemo(() => event ? plan.createQuery({ filter: { key: "event", relation: { contains: event.page } } }) : null, [event?.id])
  const cq = useMemo(() => event ? comms.createQuery({ filter: { key: "event", relation: { contains: event.page } } }) : null, [event?.id])
  const pq = useMemo(() => event ? participation.createQuery({ filter: { key: "event", relation: { contains: event.page } }, sorts: [{ key: "name", direction: "ascending" }] }) : null, [event?.id])
  const tq = useMemo(() => templates.createQuery({}), [])
  const ssnap = useQuerySubscription(sq ?? tq, { limit: 999 })
  const csnap = useQuerySubscription(cq ?? tq, { limit: 999 })
  const psnap = useQuerySubscription(pq ?? tq, { limit: 999 })
  const tsnap = useQuerySubscription(tq, { limit: 999 })

  const steps: Step[] = useMemo(() => !sq ? [] : ssnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return { page, id: pageId(page), name: text(g("title")), type: sel(g("letterType")), week: num(g("week")), timing: text(g("timing")), sendDate: date(g("sendDate")), audience: sel(g("audience")), templateId: relIds(g("template"))[0] ?? "", status: sel(g("status")) || "To schedule", notes: text(g("notes")) }
  }), [ssnap.items, sq])
  const tplById = useMemo(() => new Map(tsnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    const t: Tpl = { page, id: pageId(page), name: text(g("title")), subject: text(g("subject")), preview: text(g("preview")), active: chk(g("active")) }
    return [t.id, t]
  })), [tsnap.items])
  const letters: Letter[] = useMemo(() => !cq ? [] : csnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return { page, id: pageId(page), subject: text(g("title")), status: sel(g("status")) || "Draft", stepId: relIds(g("step"))[0] ?? "", partId: relIds(g("participation"))[0] ?? "", email: text(g("toEmail")) }
  }), [csnap.items, cq])
  const people: Part[] = useMemo(() => !pq ? [] : psnap.items.map(({ page, data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return { page, id: pageId(page), name: text(g("name")), status: sel(g("status")), type: sel(g("regType")), arrival: date(g("arrival")), departure: date(g("departure")), email: firstEmail(text(g("email"))), personId: relIds(g("person"))[0] ?? "", waitlist: chk(g("waitlist")) }
  }), [psnap.items, pq])

  /* who a step goes to */
  const audienceOf = (s: Step): Part[] | null => {
    const live = people.filter(p => !gone(p.status))
    switch (s.audience) {
      case "Everyone signed up": return live
      case "Guests": return live.filter(p => p.type !== "Service Program" && p.type !== "Staff")
      case "Service Program": return live.filter(p => p.type === "Service Program")
      case "Not yet confirmed": return live.filter(p => p.status === "Pending")
      case "Missing info": return live.filter(p => !p.arrival || !p.departure)
      case "Waiting list": return live.filter(p => p.waitlist || p.status === "Waitlist")
      default: return null /* Past students: chosen on the Outreach and Letters board */
    }
  }
  const lettersOf = (s: Step) => letters.filter(l => l.stepId === s.id)

  /* the 12 weeks: week w starts (13 - w) weeks before the first class day */
  const start = event?.start?.slice(0, 10) ?? null
  const endDay = event?.end?.slice(0, 10) ?? start
  const weekStart = (w: number) => !start ? null : w === 13 && endDay ? iso(dayNum(endDay) + 1) : iso(dayNum(start) - (13 - w) * 7)
  const today = todayIso()
  const nowWeek = start ? Math.floor((dayNum(today) - (dayNum(start) - 84)) / 7) + 1 : null
  const planned = (s: Step) => s.sendDate ?? (s.week ? weekStart(s.week) : null)
  const late = (s: Step) => { const d = planned(s); return !!d && d < today && s.status !== "Sent" && s.status !== "Skipped" && s.week != null }

  /* ---------- open one step, zoomed ---------- */
  const [openId, setOpenId] = useState<string | null>(null)
  const panelRef = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => { if (openId) zoomIn(panelRef.current) }, [openId])
  const openFrom = (el: HTMLElement, id: string) => { rememberTile(el, id); setOpenId(id) }
  const close = () => zoomOut(panelRef.current, () => setOpenId(null))
  const cur = steps.find(s => s.id === openId) ?? null

  /* ---------- writing ---------- */
  const [msg, setMsg] = useState<{ tone: string; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  /* For sending by hand in Brevo: copy the list; if this page may not use the clipboard, show it to select */
  const [copyText, setCopyText] = useState("")
  useEffect(() => setCopyText(""), [openId])
  async function copyList(list: Part[]) {
    const split = (n: string) => { const t = n.trim(); const c = t.indexOf(","); if (c > 0) return [t.slice(c + 1).trim(), t.slice(0, c).trim()]; const w = t.split(/\s+/); return [w[0] ?? "", w.slice(1).join(" ")] }
    const lines = ["EMAIL;FIRSTNAME;LASTNAME", ...list.filter(p => p.email).map(p => { const [f, l] = split(p.name); return `${p.email};${f};${l}` })]
    const out = lines.join("\n")
    try { await navigator.clipboard.writeText(out); setCopyText(""); setMsg({ tone: "done", text: `${lines.length - 1} people copied. Paste them into Brevo.` }) }
    catch { setCopyText(out); setMsg({ tone: "wait", text: "Copying is blocked here. Select the list below and copy it by hand." }) }
  }
  const [progress, setProgress] = useState("")
  async function setStepStatus(s: Step, status: string) {
    const r = await s.page.updateByKey({ properties: { status: { type: "select", select: { name: status } } } as never })
    if (r.status === "error") setMsg({ tone: "attn", text: `Could not change the step: ${r.error.message}` })
  }
  async function prepareDrafts(s: Step) {
    const list = audienceOf(s)
    if (!list || !event) return
    const have = new Set(lettersOf(s).map(l => l.partId))
    const todo = list.filter(p => !have.has(p.id))
    const tpl = tplById.get(s.templateId)
    setBusy(true); setMsg(null)
    let ok = 0, fail = 0
    const one = async (p: Part) => {
      const props: Record<string, unknown> = {
        title: { type: "title", title: [{ plainText: `${tpl?.subject || s.name} · ${p.name}` }] },
        status: { type: "select", select: { name: "Draft" } },
        step: { type: "relation", relation: [{ id: raw(s.page) }] },
        event: { type: "relation", relation: [{ id: raw(event.page) || event.id }] },
        participation: { type: "relation", relation: [{ id: raw(p.page) }] },
      }
      if (s.type) props.letterType = { type: "select", select: { name: s.type } }
      if (tpl) props.template = { type: "relation", relation: [{ id: raw(tpl.page) }] }
      if (p.email) props.toEmail = { type: "email", email: p.email }
      const r = await createPage({ parent: comms, properties: props as never })
      if (r.status === "error") fail++; else ok++
      setProgress(`Preparing ${ok + fail} of ${todo.length}…`)
    }
    for (let i = 0; i < todo.length; i += 4) await Promise.all(todo.slice(i, i + 4).map(one))
    setProgress("")
    if (ok && (s.status === "To schedule" || s.status === "Scheduled")) await setStepStatus(s, "Drafting")
    setBusy(false)
    setMsg({ tone: fail ? "attn" : "done", text: `${ok} drafts prepared${fail ? `, ${fail} could not be saved` : ""}. The letter agent writes each one from the template; check them, then hand them in for approval.` })
  }
  async function handIn(s: Step) {
    setBusy(true)
    const drafts = lettersOf(s).filter(l => l.status === "Draft")
    let bad = 0
    for (let i = 0; i < drafts.length; i += 4) {
      const rs = await Promise.all(drafts.slice(i, i + 4).map(l => l.page.updateByKey({ properties: { status: { type: "select", select: { name: "Needs approval" } } } as never })))
      bad += rs.filter(r => r.status === "error").length
      setProgress(`Handing in ${Math.min(i + 4, drafts.length)} of ${drafts.length}…`)
    }
    setProgress("")
    if (!bad) await setStepStatus(s, "Waiting for approval")
    setBusy(false)
    setMsg(bad
      ? { tone: "attn", text: `${drafts.length - bad} handed in, ${bad} could not be changed. The step stays open; tap Hand in again for the rest.` }
      : { tone: "done", text: `${drafts.length} letters handed in for approval. Nothing is sent until they are approved.` })
  }
  const open = (p: NotionPage) => void openPage(p, { mode: "side_peek" })

  const [stamp, setStamp] = useState(printedStamp())
  const doPdf = () => { setStamp(printedStamp()); setTimeout(() => tryPrint(() => setMsg({ tone: "wait", text: "Could not make the PDF here." })), 50) }

  const rolling = steps.filter(s => s.week == null)
  const weeks = Array.from({ length: 13 }, (_, i) => i + 1)
  const card = (s: Step) => {
    const ls = lettersOf(s), aud = audienceOf(s), tpl = tplById.get(s.templateId)
    const by = (st: string) => ls.filter(l => l.status === st).length
    return (
      <button key={s.id} data-tile={s.id} className={`step ${late(s) ? "late" : ""} st-${STATUS_TONE[s.status] ?? "off"}`} onClick={e => openFrom(e.currentTarget, s.id)}>
        <span className="sn">{s.name}</span>
        <span className="sm">{s.audience || "audience not set"}{aud ? ` · ${aud.length}` : ""}</span>
        <span className="sp">
          <span className={`pill p-${STATUS_TONE[s.status] ?? "off"}`}>{late(s) ? "late · " : ""}{s.status.toLowerCase()}</span>
          {ls.length > 0 && <span className="pill p-info">{by("Sent")}/{ls.length} sent</span>}
          {by("Needs approval") > 0 && <span className="pill p-wait">{by("Needs approval")} to approve</span>}
          {!tpl && <span className="pill p-attn">no template</span>}
        </span>
      </button>
    )
  }

  return (
    <div className="board letters">
      <BoardHeader feedback="Letter plan" eventName={event?.name} title="Letter Plan" sub={event ? `${event.name}${start ? ` · class starts ${fmtDate(start)}` : ""}` : ""} actions={<>{ev.select}<FullscreenButton onFail={() => setMsg({ tone: "wait", text: "Full screen is not allowed inside Notion here." })} /><button className="btn g no-print" onClick={doPdf}>Share PDF</button></>} />
      <div className="print-only">{event?.name} · letter plan · printed {stamp}</div>
      {msg && <div className={`msg ${msg.tone}`} role="status">{msg.text}</div>}
      {[ssnap, csnap].map((s, i) => s.status === "error" ? <div key={i} className="msg attn">Could not load: {s.error.message}</div> : null)}
      {event && !steps.length && ssnap.status !== "loading" && <div className="msg wait">No plan for this class yet. Copy the steps from another class in Communication Plan.</div>}
      <p className="hint no-print">Week 1 is 12 weeks before class; week 12 is the last week. Tap a letter to see who gets it. Nothing is sent from here: letters are prepared, approved, and only then sent.</p>

      {cur && (() => {
        const aud = audienceOf(cur), ls = lettersOf(cur), tpl = tplById.get(cur.templateId)
        const missing = aud ? aud.filter(p => !ls.some(l => l.partId === p.id)) : []
        const noEmail = (aud ?? []).filter(p => !p.email)
        const drafts = ls.filter(l => l.status === "Draft").length
        return (
          <section ref={panelRef} className="panel" role="dialog" aria-label={cur.name}>
            <div className="ph">
              <div><h2>{cur.name}</h2><span className="sub">{cur.type}{cur.week ? ` · week ${cur.week === 13 ? "after class" : cur.week}` : " · rolling"}{planned(cur) ? ` · planned ${fmtDate(planned(cur))}` : ""}</span></div>
              <button className="btn big g no-print" onClick={close}>‹ All letters</button>
            </div>
            <div className="pgrid">
              <div>
                <h4 data-pop>When</h4>
                <p data-pop className="about">{cur.timing || "—"}{cur.sendDate ? ` · send date set: ${fmtDate(cur.sendDate)}` : ""}</p>
                <h4 data-pop>Template</h4>
                {tpl ? <div data-pop className="tpl">
                  <b>{tpl.name}</b>
                  {tpl.subject && <span>Subject: {tpl.subject}</span>}
                  {!tpl.active && <span className="pill p-wait">not marked ready yet</span>}
                  <button className="link no-print" onClick={() => open(tpl.page)}>Open the template ›</button>
                </div> : <p data-pop className="msg wait">No template linked. Link one on the step page.</p>}
                {cur.notes && <><h4 data-pop>Notes</h4><p data-pop className="about">{cur.notes}</p></>}
                <div className="acts no-print" data-pop>
                  {aud && missing.length > 0 && <button className="btn" disabled={busy} onClick={() => void prepareDrafts(cur)}>{busy ? (progress || "Working…") : `Prepare drafts for ${missing.length} ${missing.length === 1 ? "person" : "people"}`}</button>}
                  {drafts > 0 && tpl && !tpl.active && <span className="pill p-wait">Template not ready: mark it Active after checking it, then hand in</span>}
                  {drafts > 0 && <button className="btn" disabled={busy || !tpl || !tpl.active} onClick={() => void handIn(cur)}>{busy && progress ? progress : `Hand in ${drafts} for approval`}</button>}
                  <button className="btn g" onClick={() => open(cur.page)}>Open the step (dates, notes)</button>
                </div>
                {!aud && <p className="msg info" data-pop>Past students are chosen and written to on the Outreach and Letters board.</p>}
              </div>
              <div>
                <h4 data-pop>Goes to {aud ? `${aud.length} ${aud.length === 1 ? "person" : "people"}` : ""}{noEmail.length ? ` · ${noEmail.length} without email (call them)` : ""}</h4>
                {aud && aud.some(p => p.email) && <div className="no-print" data-pop>
                  <button className="btn g" onClick={() => void copyList(aud)}>Copy list for Brevo</button>
                  <span className="hint"> Email, first and last name, one person per line. Paste it into Brevo → Contacts → Import → “Copy-paste”.</span>
                  {copyText && <textarea className="copybox" readOnly rows={6} value={copyText} onFocus={e => e.currentTarget.select()} aria-label="List for Brevo" />}
                </div>}
                <ul className="who">
                  {(aud ?? []).map(p => {
                    const l = ls.find(x => x.partId === p.id)
                    return (
                      <li key={p.id} data-pop>
                        <span className="wn">{p.name}</span>
                        <span className="we">{p.email || <span className="pill p-wait">no email</span>}</span>
                        {l ? <button className={`pill p-${LETTER_TONE[l.status] ?? "off"} lbtn`} onClick={() => open(l.page)}>{l.status.toLowerCase()}</button> : <span className="pill p-off">no letter yet</span>}
                      </li>
                    )
                  })}
                </ul>
              </div>
            </div>
          </section>
        )
      })()}

      <div className={`timeline ${cur ? "hide" : ""}`}>
        {rolling.length > 0 && <div className="wk roll"><div className="wl"><b>Any time</b><small>per person, when needed</small></div><div className="ws">{rolling.map(card)}</div></div>}
        {weeks.map(w => {
          const list = steps.filter(s => s.week === w)
          const ws = weekStart(w)
          const isNow = nowWeek === w, past = nowWeek != null && w < nowWeek
          return (
            <div key={w} className={`wk ${isNow ? "now" : ""} ${past ? "past" : ""} ${list.length ? "" : "empty"}`}>
              <div className="wl"><b>{w === 13 ? "After class" : `Week ${w}`}</b><small>{ws ? (w === 13 ? `from ${fmtDate(event?.end?.slice(0, 10) ?? ws)}` : `${fmtDate(ws)}`) : ""}{isNow ? " · this week" : ""}</small></div>
              <div className="ws">{list.length ? list.map(card) : <span className="nothing">—</span>}</div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
