import { useEffect, useState } from "react"
import type { CSSProperties } from "react"

/* A date input that saves only when the person leaves the field or presses Enter.
   Typing a year digit by digit no longer saves half-typed dates, and the field keeps focus.
   A time of day already stored (e.g. "T15:00:00-06:00") is kept when the date changes. */
export function DateField(props: { label: string; iso: string | null; onCommit: (iso: string | null) => void; style?: CSSProperties; inputStyle?: CSSProperties }) {
  const day = props.iso?.slice(0, 10) ?? ""
  const [v, setV] = useState(day)
  useEffect(() => { setV(day) }, [day])
  const commit = () => {
    if (v === day) return
    if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return
    const time = props.iso && props.iso.length > 10 ? props.iso.slice(10) : ""
    props.onCommit(v ? v + time : null)
  }
  return (
    <label style={props.style}>{props.label}
      <input type="date" value={v} onChange={e => setV(e.target.value)} onBlur={commit}
        onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); commit() } }} style={props.inputStyle} />
    </label>
  )
}
