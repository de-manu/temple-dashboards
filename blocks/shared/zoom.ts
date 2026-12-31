/* Game-like zoom: the tapped tile grows into the detail panel with a springy bounce,
   the panel's rows drop in one after another, and closing shrinks it back toward the tile.
   Uses the browser's Web Animations API; nothing to install. */

let tileRect: DOMRect | null = null
let tileKey: string | null = null
const reduced = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches

/* A damped spring sampled into a CSS linear() easing; older browsers get an overshooting cubic-bezier. */
const SPRING = (() => {
  try {
    if (typeof CSS === "undefined" || !CSS.supports("animation-timing-function", "linear(0, 1)")) throw 0
    const pts: string[] = []
    for (let i = 0; i <= 40; i++) {
      const t = i / 40
      const v = 1 - Math.exp(-6.5 * t) * Math.cos(11 * t)
      pts.push(v.toFixed(4))
    }
    return `linear(${pts.join(", ")})`
  } catch { return "cubic-bezier(.34, 1.56, .64, 1)" }
})()

export function rememberTile(el: HTMLElement, key: string) { tileRect = el.getBoundingClientRect(); tileKey = key }

export function zoomIn(panel: HTMLElement | null) {
  if (!panel || !panel.animate) return
  if (reduced()) return
  const end = panel.getBoundingClientRect()
  if (tileRect && end.width && end.height) {
    const dx = tileRect.left + tileRect.width / 2 - (end.left + end.width / 2)
    const dy = tileRect.top + tileRect.height / 2 - (end.top + end.height / 2)
    const sx = Math.max(.08, tileRect.width / end.width), sy = Math.max(.08, tileRect.height / end.height)
    panel.animate([
      { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, opacity: .6, borderRadius: "40px" },
      { transform: "none", opacity: 1, borderRadius: "20px" },
    ], { duration: 620, easing: SPRING })
  } else {
    panel.animate([{ transform: "scale(.85)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 500, easing: SPRING })
  }
  /* rows drop in one by one */
  panel.querySelectorAll<HTMLElement>("[data-pop]").forEach((el, i) => {
    el.animate([{ opacity: 0, transform: "translateY(14px) scale(.96)" }, { opacity: 1, transform: "none" }],
      { duration: 420, delay: 160 + i * 45, easing: SPRING, fill: "backwards" })
  })
}

export function zoomOut(panel: HTMLElement | null, done: () => void) {
  if (!panel || !panel.animate || reduced()) { done(); return }
  const a = panel.animate([{ transform: "none", opacity: 1 }, { transform: "scale(.6)", opacity: 0 }], { duration: 220, easing: "cubic-bezier(.4, 0, 1, 1)" })
  a.onfinish = () => {
    done()
    /* the tile it came from gives a little landing bounce */
    requestAnimationFrame(() => {
      const t = tileKey ? document.querySelector<HTMLElement>(`[data-tile="${tileKey}"]`) : null
      t?.animate([{ transform: "scale(1.08)" }, { transform: "none" }], { duration: 500, easing: SPRING })
    })
  }
}
