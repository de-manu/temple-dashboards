import { dayNum } from "./read"

/* Plate counts: who signed up for a meal, what to expect, and what was really served.
   "In the house" = staying at the Temple (lodging Temple, or a room assigned). Everyone else is "outside".
   Same presence rule as the kitchen: here from the arrival day; on the departure day only for breakfast.
   People with no dates count for the whole class. */
export type Slot = "breakfast" | "lunch" | "supper"          // where the numbers are stored on the class day
export type MealType = "Breakfast" | "Brunch" | "Lunch" | "Banquet" | "Supper"  // what the estimate compares
export type Eater = { events: string[]; arrival: string | null; departure: string | null; meals: string[]; banquets: string[]; inHouse: boolean }
export type Signed = { inHouse: number; outside: number; total: number }

/* Which banquet a class day holds, to match the banquet answers on the sign-up form. */
export function banquetWord(dayIso: string, className: string, classStart: string | null): string {
  const md = dayIso.slice(5, 10), wd = new Date(dayIso + "T12:00:00Z").getUTCDay(), cn = className.toLowerCase()
  if (md === "12-25") return "christmas"
  if (md === "01-01") return "new year"
  if (cn.includes("thanksgiving")) return wd === 4 ? "thanksgiving day" : "thanksgiving sunday"
  if (cn.includes("easter")) return classStart && dayNum(dayIso) - dayNum(classStart) < 4 ? "palm" : "easter"
  if (cn.includes("election")) return "election"
  return ""
}

export function signedFor(people: Eater[], eventId: string, dayIso: string, type: MealType, banquet = ""): Signed {
  const n = dayNum(dayIso), morning = type === "Breakfast" || type === "Brunch"
  let inHouse = 0, outside = 0
  for (const p of people) {
    if (!p.events.includes(eventId)) continue
    if (type === "Banquet") {
      if (!p.banquets.some(b => !/cannot/i.test(b) && (!banquet || b.toLowerCase().includes(banquet)))) continue
    } else {
      if (p.arrival && dayNum(p.arrival) > n) continue
      if (p.departure && (morning ? dayNum(p.departure) < n : dayNum(p.departure) <= n)) continue
      const word = morning ? "Breakfast" : type
      if (!p.meals.some(m => m.startsWith(word))) continue
    }
    if (p.inHouse) inHouse++; else outside++
  }
  return { inHouse, outside, total: inHouse + outside }
}

export type Past = { day: string; type: MealType; signed: number; served: number }
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }

/* Expected plates = today's sign-ups × the show-up rate of the same kind of meal
   (plates served ÷ signed up), the middle value (median) of all earlier counts. No earlier counts: no estimate. */
export function expect(signed: number, type: MealType, history: Past[], beforeDay: string) {
  const same = history.filter(h => h.type === type && h.day < beforeDay)
  const last = [...same].sort((a, b) => b.day.localeCompare(a.day))[0] ?? null
  const rates = same.filter(h => h.signed > 0).map(h => h.served / h.signed)
  if (!rates.length) return { value: null as number | null, rate: null as number | null, last, n: 0 }
  const rate = median(rates)
  return { value: Math.round(rate * signed), rate, last, n: rates.length }
}
