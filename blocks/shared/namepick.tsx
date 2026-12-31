import { useEffect, useMemo, useRef, useState } from "react"

/* A small search box for picking one person: type a few letters, tap a name.
   Used for the morning meeting leader on the Job board and on the dining room screen. */
export type PickPerson = { id: string; name: string; sub?: string }

export function NamePick({ title, people, current, onPick, onClear, onClose, busy }: {
  title: string; people: PickPerson[]; current?: string | null; busy?: boolean
  onPick: (id: string) => void; onClear?: () => void; onClose: () => void
}) {
  const [q, setQ] = useState("")
  const box = useRef<HTMLInputElement | null>(null)
  useEffect(() => { box.current?.focus() }, [])
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k) }, [onClose])
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const list = useMemo(() => people.filter(p => words.every(w => p.name.toLowerCase().includes(w))).sort((a, b) => a.name.localeCompare(b.name)), [people, q])
  return (
    <div role="dialog" aria-label={title} onClick={onClose}
      style={{ position: "fixed", inset: 0, background: "rgba(42,27,94,.18)", display: "flex", alignItems: "flex-start", justifyContent: "center", paddingTop: "10vh", zIndex: 50 }}>
      <div onClick={e => e.stopPropagation()}
        style={{ width: "min(420px, 92vw)", maxHeight: "72vh", background: "#fff", borderRadius: 16, border: "1.5px solid #cfe0ff", boxShadow: "0 12px 40px rgba(29,79,184,.18)", display: "flex", flexDirection: "column", overflow: "hidden" }}>
        <div style={{ padding: "12px 14px 8px", display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <b style={{ flex: 1, fontSize: 15, color: "#1d4fb8" }}>{title}</b>
            <button onClick={onClose} aria-label="Close" style={{ border: "none", background: "#eef4ff", color: "#1d4fb8", borderRadius: 8, padding: "4px 10px", fontSize: 13, cursor: "pointer" }}>Close</button>
          </div>
          {current && <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, background: "#f5f9ff", borderRadius: 10, padding: "6px 9px" }}>
            <span style={{ flex: 1 }}>Now: <b>{current}</b></span>
            {onClear && <button disabled={busy} onClick={onClear} style={{ border: "1.5px solid #b9cdf5", background: "#fff", color: "#1d4fb8", borderRadius: 8, padding: "3px 10px", fontSize: 12.5, cursor: "pointer" }}>Remove</button>}
          </div>}
          <input ref={box} value={q} onChange={e => setQ(e.target.value)} placeholder="Type a name…" aria-label="Search names"
            onKeyDown={e => { if (e.key === "Enter" && list.length === 1) onPick(list[0].id) }}
            style={{ fontSize: 17, padding: "10px 12px", borderRadius: 10, border: "2px solid #b9cdf5", outline: "none" }} />
        </div>
        <div style={{ overflowY: "auto", padding: "0 8px 10px", display: "flex", flexDirection: "column", gap: 3 }}>
          {list.length === 0 && <p style={{ margin: "8px 6px", fontSize: 13.5, color: "#5d6b8a" }}>{people.length ? "No name matches. Only people serving in the house that day are listed." : "Nobody serving is in the house that day."}</p>}
          {list.map(p => (
            <button key={p.id} disabled={busy} onClick={() => onPick(p.id)}
              style={{ display: "flex", alignItems: "baseline", gap: 8, textAlign: "left", border: "none", background: "#f7faff", borderRadius: 10, padding: "9px 11px", fontSize: 15.5, cursor: "pointer", color: "#1b2a52" }}>
              <span style={{ flex: 1, fontWeight: 600 }}>{p.name}</span>{p.sub && <span style={{ fontSize: 12, color: "#5d6b8a" }}>{p.sub}</span>}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
