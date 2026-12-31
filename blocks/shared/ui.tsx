import { FeedbackButton } from "./feedback"
import type { ReactNode } from "react"

export function ColourKey() {
  return (
    <span className="key">
      <b>Colours:</b>
      <span><i style={{ background: "#f9c6df" }} />needs attention</span>
      <span><i style={{ background: "#ffd9a8" }} />waiting / check</span>
      <span><i style={{ background: "#bfeccf" }} />done / ready</span>
      <span><i style={{ background: "#cfe2ff" }} />information</span>
      <span><i style={{ background: "#ddd8e6" }} />cancelled / away</span>
      <span><i style={{ background: "#5b2bc4" }} />selected</span>
    </span>
  )
}

export function printedStamp() {
  const d = new Date()
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) + ", " +
    d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
}

/** Makes a PDF of the board (as it looks now, without buttons) and downloads it.
 *  Kept under the old name so every board's "PDF" button uses it. */
export function tryPrint(onFail: () => void) {
  void savePdf().catch(() => onFail())
}

export async function savePdf() {
  const root = document.querySelector(".board") as HTMLElement | null
  if (!root) throw new Error("no board")
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import("html2canvas-pro"), import("jspdf")])
  document.body.classList.add("pdf-mode")
  await new Promise(r => setTimeout(r, 60))
  try {
    const canvas = await html2canvas(root, { scale: 2, backgroundColor: "#ffffff", windowWidth: Math.max(1100, root.scrollWidth) })
    const pdf = new jsPDF({ orientation: canvas.width > canvas.height * 0.9 ? "landscape" : "portrait", unit: "pt", format: "letter" })
    const pw = pdf.internal.pageSize.getWidth(), ph = pdf.internal.pageSize.getHeight(), m = 24
    const w = pw - 2 * m, pxPerPt = canvas.width / w, sliceH = Math.floor((ph - 2 * m) * pxPerPt)
    for (let y = 0, page = 0; y < canvas.height; y += sliceH, page++) {
      const part = document.createElement("canvas")
      part.width = canvas.width; part.height = Math.min(sliceH, canvas.height - y)
      part.getContext("2d")!.drawImage(canvas, 0, -y)
      if (page) pdf.addPage()
      pdf.addImage(part.toDataURL("image/jpeg", 0.92), "JPEG", m, m, w, part.height / pxPerPt)
    }
    const head = (document.querySelector(".print-only")?.textContent ?? document.title).split("·").slice(0, 2).join(" ").trim()
    const name = `${head.replace(/[^A-Za-z0-9 _.-]/g, "").replace(/\s+/g, " ").trim() || "board"}.pdf`
    // Phones and tablets: open the share menu (print, mail, WhatsApp, save to files...).
    // Where sharing is not allowed (most computers, or inside some Notion apps) the PDF downloads instead.
    const file = new File([pdf.output("blob")], name, { type: "application/pdf" })
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean }
    if (nav.share && nav.canShare?.({ files: [file] })) {
      try { await nav.share({ files: [file], title: head }); return }
      catch (e) { if ((e as Error).name === "AbortError") return }
    }
    pdf.save(name)
  } finally {
    document.body.classList.remove("pdf-mode")
  }
}

/** Full screen, where the browser and Notion allow it. */
export function FullscreenButton(props: { onFail: () => void }) {
  const toggle = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch { props.onFail() }
  }
  if (!document.fullscreenEnabled) return null
  return <button className="btn g no-print" onClick={() => void toggle()} title="Full screen">⤢ Full screen</button>
}

export function BoardHeader(props: { title: string; sub?: string; account?: string; actions?: ReactNode; children?: ReactNode; feedback?: string; eventName?: string }) {
  return (
    <header className="tb-head">
      <h1 className="tb-title">{props.title}</h1>
      {props.sub && <span className="tb-sub">{props.sub}</span>}
      <div style={{ flex: 1 }} />
      {props.children}
      {props.account && <span className="tb-chip" title="Signed in as">{props.account}</span>}
      {props.actions}
      {props.feedback && <FeedbackButton board={props.feedback} eventName={props.eventName} />}
    </header>
  )
}
