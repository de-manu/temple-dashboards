import { NotionDataSource } from "@notionhq/custom-blocks/data-sources"
import type { NotionPage } from "@notionhq/custom-blocks/pages"
import { useQuerySubscription } from "@notionhq/custom-blocks/react"
import { useMemo, useState } from "react"
import { date, dateEnd, pageId, store, text, todayIso } from "./read"

/* Event picker for boards that declare an "events" data source
   (Temple Events: title + Dates). The board opens on the class that is running
   now or comes next; the choice is remembered per viewer. */
const events = NotionDataSource.fromKey("events")

export type EventInfo = { page: NotionPage; id: string; name: string; start: string | null; end: string | null }

export function useEventPicker(storageKey: string) {
  /* No sorting on Notion's side: the list is short, and sorting here keeps the picker working
     even if Notion refuses a sort on the Dates field. */
  const q = useMemo(() => events.createQuery({}), [])
  const snap = useQuerySubscription(q, { limit: 200 })
  const list: EventInfo[] = useMemo(() => snap.items.map(({ page, data }) => {
    const d = data.getPropertyByKey("dates")
    const start = date(d)
    return { page, id: pageId(page), name: text(data.getPropertyByKey("title")) || "(event)", start, end: dateEnd(d) ?? start }
  }).sort((a, b) => (a.start ?? "9999").localeCompare(b.start ?? "9999")), [snap.items])

  const [chosen, setChosen] = useState<string | null>(() => store.get(storageKey))
  const today = todayIso()
  /* the class running now or coming next */
  const running = useMemo(() => list.find(e => e.end && e.end >= today) ?? list[list.length - 1] ?? null, [list, today])
  const current = useMemo(() => list.find(e => e.id === chosen) ?? running, [list, chosen, running])
  /* This browser remembers the last class picked. A shared laptop left on another class says so. */
  const other = !!current && !!running && current.id !== running.id

  // Recent and upcoming classes first; older ones stay reachable at the bottom.
  const options = useMemo(() => {
    const cut = new Date(Date.now() - 120 * 86400000).toISOString().slice(0, 10)
    const recent = list.filter(e => e.end && e.end >= cut)
    const old = list.filter(e => e.end && e.end < cut).reverse()
    const undated = list.filter(e => !e.end).sort((a, b) => a.name.localeCompare(b.name))
    return { recent, old, undated }
  }, [list])

  const select = (<>
    {other && running && (
      <button className="btn ev-other no-print" onClick={() => { setChosen(running.id); store.set(storageKey, running.id) }}
        title={`This board shows ${current?.name}. Tap to go back to the class running now.`}>
        Showing {current?.name} · back to {running.name}
      </button>
    )}
    <select
      className="ev-pick" aria-label="Class shown on this board" value={current?.id ?? ""}
      onChange={e => { setChosen(e.target.value); store.set(storageKey, e.target.value) }}
    >
      {!current && <option value="">{snap.status === "error" ? `Could not load classes: ${snap.error.message}` : "Loading classes…"}</option>}
      {options.recent.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
      {options.old.length > 0 && (
        <optgroup label="Earlier classes">
          {options.old.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
        </optgroup>
      )}
      {options.undated.length > 0 && (
        <optgroup label="No dates set">
          {options.undated.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
        </optgroup>
      )}
    </select>
  </>)
  return { current, running, other, list, select, loading: snap.status !== "success" && list.length === 0 }
}
