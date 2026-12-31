import { NotionDataSource } from "@notionhq/custom-blocks/data-sources"
import { createPage } from "@notionhq/custom-blocks/pages"
import { openPage } from "@notionhq/custom-blocks/navigation"
import { useUserName, useViewer } from "@notionhq/custom-blocks/react"
import { useEffect, useRef, useState } from "react"
import type { CSSProperties } from "react"

/* Feedback button, the same on every dashboard (next to the class picker).
   Saves to the Dashboard feedback database (not TOC- Feedback, which holds guest feedback) with Dashboard = this board and Triage status = New, then opens the new page,
   where people can paste or drag screenshots (boards cannot upload files themselves).
   Needs a "feedback" data source binding and page.insert + page.read on it. */

const feedbackDs = NotionDataSource.fromKey("feedback")
const KINDS = ["Bug / something wrong", "Idea / improvement", "Question", "Thank you"]

export function FeedbackButton(props: { board: string; className?: string; eventName?: string }) {
  const viewer = useViewer()
  const who = useUserName(viewer.status === "success" && viewer.type === "user" ? viewer.user : ("" as never))
  const name = who.status === "success" && who.name ? who.name : ""
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState(KINDS[0])
  const [txt, setTxt] = useState("")
  const [from, setFrom] = useState("")
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState("")
  const [pos, setPos] = useState<{ left: number; top: number; width: number }>({ left: 8, top: 8, width: 340 })
  const btn = useRef<HTMLButtonElement>(null)
  /* The pop-up is placed against the window, not the button, so it stays on screen wherever the button wraps to. */
  function place() {
    const r = btn.current?.getBoundingClientRect()
    const vw = window.innerWidth, vh = window.innerHeight
    const width = Math.min(340, vw - 16)
    if (!r) return setPos({ left: 8, top: 8, width })
    const left = Math.max(8, Math.min(r.right - width, vw - width - 8))
    const below = r.bottom + 6, h = 330
    const top = below + h <= vh || r.top - h - 6 < 8 ? below : r.top - h - 6
    setPos({ left, top, width })
  }

  useEffect(() => {
    if (!open) return
    const f = () => place()
    window.addEventListener("resize", f); window.addEventListener("scroll", f, true)
    return () => { window.removeEventListener("resize", f); window.removeEventListener("scroll", f, true) }
  }, [open])

  async function send() {
    if (!txt.trim()) return
    setBusy(true); setMsg("")
    const by = name || from.trim() || "someone"
    const now = new Date().toISOString()
    const r = await createPage({
      parent: feedbackDs,
      properties: {
        title: { type: "title", title: [{ plainText: `${props.board}: ${txt.trim().slice(0, 60)}${txt.trim().length > 60 ? "…" : ""} (${by})` }] },
        dashboard: { type: "select", select: { name: props.board } },
        kind: { type: "select", select: { name: kind } },
        feedback: { type: "rich_text", richText: [{ plainText: `${txt.trim()}\n\n— ${by}${props.eventName ? ` · ${props.eventName}` : ""} · ${typeof navigator !== "undefined" ? navigator.userAgent.replace(/\(.*?\)/g, "").slice(0, 120) : ""}`.slice(0, 1900) }] },
        status: { type: "select", select: { name: "New" } },
        submitted: { type: "date", date: { start: now } },
      } as never,
    })
    setBusy(false)
    if (r.status === "error") { setMsg(`Could not send: ${r.error.message}`); return }
    setTxt(""); setOpen(false)
    setMsg("Thank you! Add screenshots or a voice note in the boxes at the top of the page that opened.")
    void openPage(r.page, { mode: "center_peek" })
    window.setTimeout(() => setMsg(""), 9000)
  }

  const box: CSSProperties = { position: "fixed", left: pos.left, top: pos.top, zIndex: 70, width: pos.width, maxHeight: "calc(100vh - 16px)", overflow: "auto", boxSizing: "border-box", background: "#fff", border: "1px solid #d6ccf2", borderRadius: 12, boxShadow: "0 12px 32px rgba(42,27,94,.22)", padding: 12, display: "flex", flexDirection: "column", gap: 8, fontSize: 13, color: "#2a1b5e", textAlign: "left" }
  return (
    <span className="no-print" style={{ position: "relative", display: "inline-flex" }}>
      <button ref={btn} className={props.className ?? "btn g"} onClick={() => { if (!open) place(); setOpen(!open) }} aria-expanded={open} title="Report a problem or suggest an improvement for this page">💬 Feedback</button>
      {open && (
        <div style={box} role="dialog" aria-label="Feedback about this page">
          <b style={{ fontSize: 14 }}>Feedback about the {props.board.toLowerCase()}</b>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
            {KINDS.map(k => <button key={k} type="button" onClick={() => setKind(k)} aria-pressed={kind === k}
              style={{ font: "inherit", fontSize: 12, padding: "5px 9px", borderRadius: 999, cursor: "pointer", border: `1px solid ${kind === k ? "#5b2bc4" : "#d6ccf2"}`, background: kind === k ? "#5b2bc4" : "#fff", color: kind === k ? "#fff" : "#2a1b5e" }}>{k}</button>)}
          </div>
          <textarea value={txt} onChange={e => setTxt(e.target.value)} rows={5} autoFocus placeholder="What happened, or what would help? Which part of the page?"
            style={{ font: "inherit", fontSize: 13, padding: 8, border: "1px solid #d6ccf2", borderRadius: 8, resize: "vertical" }} />
          {!name && <input value={from} onChange={e => setFrom(e.target.value)} placeholder="Your name (optional)" style={{ font: "inherit", fontSize: 13, padding: "6px 8px", border: "1px solid #d6ccf2", borderRadius: 8 }} />}
          <div style={{ fontSize: 11.5, color: "#5d4f8a", lineHeight: 1.4 }}>After sending, your feedback opens: add screenshots or a voice note in the two boxes at the top.</div>
          <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
            <button type="button" className="btn g" onClick={() => setOpen(false)}>Cancel</button>
            <button type="button" className="btn" disabled={busy || !txt.trim()} onClick={() => void send()}>{busy ? "Sending…" : "Send"}</button>
          </div>
        </div>
      )}
      {msg && <span role="status" style={{ position: "fixed", left: pos.left, top: pos.top, zIndex: 69, width: Math.min(300, pos.width), background: "#dcf7e8", color: "#12804a", borderRadius: 10, padding: "8px 10px", fontSize: 12.5, boxShadow: "0 8px 20px rgba(0,0,0,.08)" }}>{msg}</span>}
    </span>
  )
}
