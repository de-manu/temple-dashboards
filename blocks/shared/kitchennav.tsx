import { NotionPage } from "@notionhq/custom-blocks/pages"
import { openPage } from "@notionhq/custom-blocks/navigation"

/* One-tap links between the kitchen boards. Each board declares the other three pages under these keys. */
const BOARDS: [string, string][] = [["kitchenBoard", "🍲 Kitchen"], ["plannerBoard", "🗓️ Planner"], ["shoppingBoard", "🛒 Shopping"], ["diningBoard", "🍽️ Dining screen"]]
export function KitchenNav(props: { self: string; onFail?: (m: string) => void }) {
  return (
    <span className="knav no-print">
      {BOARDS.filter(([k]) => k !== props.self).map(([k, label]) => (
        <button key={k} className="btn g" onClick={() => void openPage(NotionPage.fromKey(k), { mode: "center_peek" }).then(r => { if (r.status === "error") props.onFail?.(`Could not open the board: ${r.error.message}`) })}>{label}</button>
      ))}
    </span>
  )
}
