import { NotionDataSource } from "@notionhq/custom-blocks/data-sources"
import { createPage } from "@notionhq/custom-blocks/pages"
import { useQuerySubscription } from "@notionhq/custom-blocks/react"
import { useMemo, useState } from "react"
import { useEventPicker } from "../../shared/events"
import type { EventInfo } from "../../shared/events"
import { fmtDate, gone, pageId, relIds, sel, text, dash, rt } from "../../shared/read"
import { BoardHeader, FullscreenButton, printedStamp, tryPrint } from "../../shared/ui"

/* Outreach & letters (office176).
   Choose who to write to from the last three classes, write one letter with [FIRSTNAME],
   and hand it in for approval. Nothing is sent from here: the letter becomes a Mailings row
   with Status "Needs approval"; Brevo sends only after someone approves it. */
const participation = NotionDataSource.fromKey("participation")
const mailings = NotionDataSource.fromKey("mailings")

type Row = { personId: string; name: string; email: string; phone: string; type: string }
type PoolPerson = Row & { classes: number[]; signedUp: boolean }
const LETTER_TYPES = ["Invitation / outreach", "General announcement", "Missing info reminder", "Room confirmation / waitlist", "Pre-event info", "Thank-you"]
const LANGS = ["English", "Spanish", "Portuguese", "French"]
const isService = (t: string) => t === "Service Program" || t === "Server"
const firstName = (n: string) => { const t = n.trim(); const c = t.indexOf(","); return (c > 0 ? t.slice(c + 1).trim() : t).split(/\s+/)[0] ?? "" }

function useClassRows(ev: EventInfo | null, fallback: ReturnType<typeof mailings.createQuery>) {
  const q = useMemo(() => ev ? participation.createQuery({ filter: { key: "event", relation: { contains: ev.page } } }) : null, [ev?.id])
  const snap = useQuerySubscription(q ?? fallback, { limit: 999 })
  const rows: Row[] = useMemo(() => !q ? [] : snap.items.map(({ data }) => {
    const g = (k: string) => data.getPropertyByKey(k)
    return { personId: relIds(g("person"))[0] ?? "", name: text(g("name")).replace(/\s+—\s+.*$/, ""), email: text(g("email")), phone: text(g("phone")), type: sel(g("regType")), status: sel(g("status")) }
  }).filter(r => r.personId && !gone((r as Row & { status: string }).status)), [snap.items, q])
  return { rows, status: snap.status }
}

export function App() {
  const ev = useEventPicker("outreach.event")
  const event = ev.current
  const mq = useMemo(() => mailings.createQuery({ sorts: [{ key: "subject", direction: "ascending" }] }), [])
  const msnap = useQuerySubscription(mq, { limit: 200 })

  // the three classes before the one chosen
  const prev = useMemo(() => {
    if (!event?.start) return [] as EventInfo[]
    return ev.list.filter(e => e.start && e.start < event.start! && e.id !== event.id).slice(-3).reverse()
  }, [ev.list, event?.id])
  const cur = useClassRows(event, mq)
  const c1 = useClassRows(prev[0] ?? null, mq)
  const c2 = useClassRows(prev[1] ?? null, mq)
  const c3 = useClassRows(prev[2] ?? null, mq)

  const pool: PoolPerson[] = useMemo(() => {
    const m = new Map<string, PoolPerson>()
    ;[c1.rows, c2.rows, c3.rows].forEach((rows, i) => rows.forEach(r => {
      const p = m.get(r.personId) ?? { ...r, classes: [], signedUp: false }
      if (!p.classes.includes(i)) p.classes.push(i)
      if (!p.email && r.email) p.email = r.email
      if (!p.phone && r.phone) p.phone = r.phone
      if (i === 0 || !p.type) p.type = r.type || p.type
      m.set(r.personId, p)
    }))
    const signed = new Set(cur.rows.map(r => r.personId))
    for (const p of m.values()) p.signedUp = signed.has(p.personId)
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name))
  }, [c1.rows, c2.rows, c3.rows, cur.rows])

  /* ---------- filters and selection ---------- */
  const [useClass, setUseClass] = useState([true, true, true])
  const [typeF, setTypeF] = useState<"all" | "service" | "guest">("all")
  const [hideSigned, setHideSigned] = useState(true)
  const [hideNoEmail, setHideNoEmail] = useState(true)
  const [q, setQ] = useState("")
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const shown = pool.filter(p =>
    p.classes.some(i => useClass[i]) &&
    (typeF === "all" || (typeF === "service" ? isService(p.type) : !isService(p.type))) &&
    (!hideSigned || !p.signedUp) && (!hideNoEmail || !!p.email) &&
    (!q || p.name.toLowerCase().includes(q.toLowerCase())))
  const toggle = (id: string) => setPicked(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
  const chosen = pool.filter(p => picked.has(p.personId))

  /* ---------- letter ---------- */
  const [tab, setTab] = useState<"write" | "preview">("write")
  const [subject, setSubject] = useState("")
  const [body, setBody] = useState("Dear [FIRSTNAME],\n\n")
  const [ltype, setLtype] = useState(LETTER_TYPES[0])
  const [lang, setLang] = useState("English")
  const [msg, setMsg] = useState<{ tone: string; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const sample = chosen[0]?.name ?? shown[0]?.name ?? "Mary Smith"

  async function save(status: "Draft" | "Needs approval") {
    if (!event) return
    if (!subject.trim()) { setMsg({ tone: "attn", text: "Please write a subject first." }); return }
    if (status === "Needs approval" && !chosen.length) { setMsg({ tone: "attn", text: "Choose at least one person before handing in the letter." }); return }
    setBusy(true); setMsg(null)
    const audience = chosen.every(p => isService(p.type)) ? "Service people" : chosen.every(p => !isService(p.type)) ? "Guests" : "Both"
    const pools = ["Last class", "2nd last class", "3rd last class"].filter((_, i) => useClass[i])
    const props: Record<string, unknown> = {
      subject: { type: "title", title: [{ plainText: subject.trim() }] },
      body: { type: "rich_text", richText: rt(body) },
      status: { type: "select", select: { name: status } },
      letterType: { type: "select", select: { name: ltype } },
      language: { type: "select", select: { name: lang } },
      audience: { type: "select", select: { name: audience } },
      pool: { type: "multi_select", multiSelect: (pools.length === 3 ? ["All 3 classes"] : pools).map(name => ({ name })) },
      event: { type: "relation", relation: [{ id: event.page.target.type === "data_source_descendant" ? event.page.target.pageId : event.id }] },
      recipients: { type: "relation", relation: chosen.filter(p => p.personId).map(p => ({ id: dash(p.personId) })) },
    }
    const res = await createPage({ parent: mailings, properties: props as never })
    setBusy(false)
    if (res.status === "error") setMsg({ tone: "attn", text: `Could not save the letter: ${res.error.message}` })
    else setMsg({ tone: "done", text: status === "Draft" ? `Draft saved for ${chosen.length} people.` : `Handed in for approval: ${chosen.length} people. Nothing has been sent yet.` })
  }

  const [callList, setCallList] = useState<string | null>(null)
  const copyCalls = () => {
    const t = chosen.map(p => `${p.name}\t${p.phone || "no phone"}\t${p.email || "no email"}`).join("\n")
    try { void navigator.clipboard.writeText(t).then(() => setMsg({ tone: "done", text: `Call list copied (${chosen.length}).` }), () => setCallList(t)) } catch { setCallList(t) }
  }
  const [stamp, setStamp] = useState(printedStamp())
  const doPrint = () => { setStamp(printedStamp()); setTimeout(() => tryPrint(() => setMsg({ tone: "wait", text: "Could not make the PDF here. Try again, or use Notion's page menu › Export." })), 50) }

  const earlier = msnap.items.map(({ page, data }) => ({
    id: pageId(page), subject: text(data.getPropertyByKey("subject")), status: sel(data.getPropertyByKey("status")),
    body: text(data.getPropertyByKey("body")), n: relIds(data.getPropertyByKey("recipients")).length,
    events: relIds(data.getPropertyByKey("event")),
  })).filter(m => m.subject)
  const loadingPool = [c1, c2, c3].some(c => c.status === "loading")
  const labels = prev.map(e => e.name)

  return (
    <div className="board">
      <BoardHeader feedback="Outreach" eventName={event?.name} title="Outreach & Letters" sub={event ? `writing for ${event.name}` : ""}
        actions={<>{ev.select}<FullscreenButton onFail={() => setMsg({ tone: "wait", text: "Full screen is not allowed inside Notion here. Use Notion's full-width page instead." })} /><button className="btn g no-print" onClick={doPrint}>Share PDF</button></>} />
      <div className="print-only">{event?.name} · outreach · {chosen.length} people · printed {stamp}</div>
      {msg && <div className={`msg ${msg.tone}`} role="status">{msg.text}</div>}

      <div className="two">
        <section>
          <h3>1 · Who to write to</h3>
          <div className="filters no-print">
            {labels.map((l, i) => (
              <label key={i} className="inl"><input type="checkbox" checked={useClass[i]} onChange={e => setUseClass(u => u.map((v, j) => j === i ? e.target.checked : v))} /> {l}</label>
            ))}
            <select value={typeF} onChange={e => setTypeF(e.target.value as never)} aria-label="Type">
              <option value="all">Guests and service</option><option value="service">Service only</option><option value="guest">Guests only</option>
            </select>
            <label className="inl"><input type="checkbox" checked={hideSigned} onChange={e => setHideSigned(e.target.checked)} /> hide people already signed up</label>
            <label className="inl"><input type="checkbox" checked={hideNoEmail} onChange={e => setHideNoEmail(e.target.checked)} /> hide people without email</label>
            <input placeholder="Search name" value={q} onChange={e => setQ(e.target.value)} aria-label="Search" />
          </div>
          {!prev.length && <p className="hint">No earlier classes found before this one.</p>}
          <div className="poolbar no-print">
            <span>{shown.length} shown · {pool.length} in the last {prev.length} classes · {pool.filter(p => p.signedUp).length} already signed up</span>
            <button className="link" onClick={() => setPicked(s => new Set([...s, ...shown.map(p => p.personId)]))}>Select all shown</button>
            <button className="link" onClick={() => setPicked(new Set())}>Clear</button>
          </div>
          <div className="pool">
            {loadingPool && <div className="empty">Loading earlier classes…</div>}
            {shown.map(p => (
              <label key={p.personId} className={`prow ${picked.has(p.personId) ? "on" : ""}`}>
                <input type="checkbox" checked={picked.has(p.personId)} onChange={() => toggle(p.personId)} />
                <span className="pn">{picked.has(p.personId) ? "✓ " : ""}{p.name}</span>
                <span className="pt">{isService(p.type) ? <span className="pill p-info">service</span> : <span className="pill p-free">guest</span>}</span>
                <span className="pc">{[0, 1, 2].map(i => <i key={i} className={p.classes.includes(i) ? "y" : ""} title={labels[i]} />)}</span>
                <span className="pe">{p.email || <span className="pill p-wait">no email</span>}</span>
                {p.signedUp && <span className="pill p-done">signed up</span>}
              </label>
            ))}
          </div>
        </section>

        <section>
          <h3>2 · The letter</h3>
          <div className="tabs no-print">
            <button className={tab === "write" ? "on" : ""} onClick={() => setTab("write")}>Write</button>
            <button className={tab === "preview" ? "on" : ""} onClick={() => setTab("preview")}>Preview</button>
          </div>
          <div className="lrow no-print">
            <select value={ltype} onChange={e => setLtype(e.target.value)} aria-label="Letter type">{LETTER_TYPES.map(t => <option key={t}>{t}</option>)}</select>
            <select value={lang} onChange={e => setLang(e.target.value)} aria-label="Language">{LANGS.map(t => <option key={t}>{t}</option>)}</select>
          </div>
          {tab === "write" ? (
            <div className="editor">
              <input className="subj" placeholder="Subject" value={subject} onChange={e => setSubject(e.target.value)} aria-label="Subject" />
              <textarea value={body} onChange={e => setBody(e.target.value)} rows={14} aria-label="Letter text" />
              <p className="hint">[FIRSTNAME] becomes each person’s first name.</p>
            </div>
          ) : (
            <div className="preview">
              <div className="ps">{subject || "(no subject)"}</div>
              <div className="pb">{body.replace(/\[FIRSTNAME\]/g, firstName(sample))}</div>
              <p className="hint">Shown for {sample}.</p>
            </div>
          )}
          <div className="steps">
            <div className={chosen.length ? "ok" : ""}>① {chosen.length} people chosen</div>
            <div className={subject.trim() && body.trim().length > 12 ? "ok" : ""}>② letter written</div>
            <div>③ hand in → an approver says yes → Brevo sends</div>
          </div>
          <div className="lrow no-print">
            <button className="btn g" disabled={busy} onClick={() => void save("Draft")}>Save draft</button>
            <button className="btn" disabled={busy || !chosen.length} onClick={() => void save("Needs approval")}>Hand in for approval</button>
          </div>
          <p className="hint">After you hand it in, the letter waits in Mailings as “Needs approval”. Nobody receives anything until it is approved there.</p>

          {earlier.length > 0 && (
            <div className="no-print">
              <h3>Earlier letters</h3>
              <ul className="earlier">
                {earlier.slice(0, 12).map(m => (
                  <li key={m.id}>
                    <span>{m.subject}</span>
                    <span className={`pill ${m.status === "Sent" ? "p-done" : m.status === "Needs approval" ? "p-wait" : m.status === "Approved" ? "p-info" : "p-free"}`}>{m.status || "Draft"}</span>
                    <span className="hint">{m.n} people{event && m.events.includes(event.id) ? " · this class" : ""}</span>
                    <button className="link" onClick={() => { setSubject(m.subject); setBody(m.body || body); setTab("write") }}>Start from this</button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>

      {chosen.length > 0 && (
        <div className="selbar no-print" role="status">
          <b>{chosen.length} selected</b>
          <span>{chosen.filter(p => !p.email).length ? `${chosen.filter(p => !p.email).length} without email (call them)` : "all have email"}</span>
          <button className="btn g" onClick={copyCalls}>Copy call list</button>
          <button className="btn g" onClick={() => setPicked(new Set())}>Clear</button>
        </div>
      )}
      {callList && <div className="msg wait">Copying is blocked here. Select and copy this text:<textarea readOnly value={callList} rows={6} style={{ width: "100%" }} /></div>}
      <div className="print-only">
        <ol>{chosen.map(p => <li key={p.personId}>{p.name} · {p.email || "no email"} · {p.phone || ""}</li>)}</ol>
        <h3>{subject}</h3><pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit" }}>{body}</pre>
        <p>Dates of earlier classes: {prev.map(e => `${e.name} (${fmtDate(e.start)})`).join(", ")}</p>
      </div>
    </div>
  )
}
