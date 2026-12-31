// Tally importer for the "I AM" Temple of Chicago.
//
// Tally's own Notion integration already drops every form answer into the
// Tally Import DB. This worker reads the rows that haven't been handled yet and
// brings them into the Participation list (TOC- Event Assignments):
//
// - New sign-up, person known, no Participation row yet for that class:
//   create the Participation row (status Pending) and mark the intake row Imported.
// - New sign-up or date update that matches an existing Participation row:
//     same dates  -> link the intake row and mark it Imported (nothing changes)
//     other dates -> park it for approval: Applies to = that row, Approval = Pending,
//                    Import Status = Needs Review. Dates are only written after a
//                    person sets Approval = Approved (decided Dec 9 2026).
// - Anything unclear (person not found by email, two people with one email,
//   two Participation rows, "not attending") -> Needs Review with a note.
// - Older answers from the same person for the same class are marked Duplicate;
//   only the newest one counts.
//
// It never deletes anything, never touches rooms, beds, seats or arrival ticks,
// and never sends messages.
//
// Runs every hour. Outside every class's helper window it only does real work
// once a day (at DAILY_HOUR_UTC). Each run writes one summary row to the
// worker's own "Tally importer runs" database.
//
// Environment (ntn workers env):
//   NOTION_API_TOKEN  token of the connection that reaches the four databases
//   IMPORTER_MODE     "live" to write; anything else is a dry run (plans only)
//   IMPORTER_MAX      optional: handle at most this many intake rows per run (tests)

import { Worker } from "@notionhq/workers"
import * as Builder from "@notionhq/workers/builder"
import * as Schema from "@notionhq/workers/schema"
import type { Client } from "@notionhq/client"

const worker = new Worker()
export default worker

// ---- Workspace ids (I AM TOC's Space) ----
const DS = {
  intake: "d7812d81-5204-4146-b013-fd441a3a7014", // Tally Import DB — Sign-ups
  participation: "96607e73-fce0-83ed-9b34-87e23d73ad89", // TOC- Event Assignments
  people: "73507e73-fce0-82e9-860a-0767cd84b22a", // TOC- Students - Contact Manager
  events: "58f07e73-fce0-83b9-b74d-870e26274e62", // Temple Events
}
// Rows that arrived before this were handled by the Dec 9 one-off import.
const CUTOFF = "2026-12-10T00:00:00Z"
const DAILY_HOUR_UTC = 15 // 9 AM in Chicago in winter
const NOTE_PROP = "Importer note"

// ---- Run log database (managed by the worker) ----
const runs = worker.database("runs", {
  type: "managed",
  initialTitle: "Tally importer runs",
  primaryKeyProperty: "Run",
  schema: {
    properties: {
      Run: Schema.title(),
      Mode: Schema.select([
        { name: "live", color: "green" },
        { name: "dry run", color: "gray" },
        { name: "skipped", color: "default" },
        { name: "error", color: "red" },
      ]),
      Checked: Schema.number(),
      Created: Schema.number(),
      Linked: Schema.number(),
      "Waiting for approval": Schema.number(),
      "Dates applied": Schema.number(),
      Duplicates: Schema.number(),
      "Needs review": Schema.number(),
      Details: Schema.richText(),
      "Ran at": Schema.date(),
    },
  },
})

worker.sync("tallyImport", {
  database: runs,
  mode: "incremental",
  schedule: "1h",
  execute: async (_state, { notion }) => {
    const now = new Date()
    const runKey = now.toISOString().slice(0, 16).replace("T", " ") + " UTC"
    const live = (process.env.IMPORTER_MODE ?? "").trim().toLowerCase() === "live"
    const max = Number(process.env.IMPORTER_MAX ?? "0") || 0
    let summary: Summary
    try {
      const events = await loadEvents(notion)
      const busy = events.some((e) => inWindow(e, now))
      if (!busy && now.getUTCHours() !== DAILY_HOUR_UTC) {
        summary = emptySummary("skipped", "Outside class weeks: runs once a day.")
      } else {
        summary = await importAll(notion, events, live, max)
      }
    } catch (err) {
      summary = emptySummary("error", String((err as Error)?.stack ?? err).slice(0, 1900))
    }
    /* counts only: names stay in the Notion run list, never in logs that GitHub can show */
    const { details: _details, ...counts } = summary
    console.log(JSON.stringify({ run: runKey, ...counts }))
    return {
      changes: [
        {
          type: "upsert" as const,
          key: runKey,
          properties: {
            Run: Builder.title(runKey),
            Mode: Builder.select(summary.mode),
            Checked: Builder.number(summary.checked),
            Created: Builder.number(summary.created),
            Linked: Builder.number(summary.linked),
            "Waiting for approval": Builder.number(summary.pending),
            "Dates applied": Builder.number(summary.applied),
            Duplicates: Builder.number(summary.duplicates),
            "Needs review": Builder.number(summary.review),
            Details: Builder.richText(summary.details.slice(0, 1990)),
            "Ran at": Builder.dateTime(now.toISOString()),
          },
        },
      ],
      hasMore: false,
    }
  },
})

// ---------------------------------------------------------------------------

type Summary = {
  mode: "live" | "dry run" | "skipped" | "error"
  checked: number
  created: number
  linked: number
  pending: number
  applied: number
  duplicates: number
  review: number
  details: string
}
function emptySummary(mode: Summary["mode"], details: string): Summary {
  return { mode, checked: 0, created: 0, linked: 0, pending: 0, applied: 0, duplicates: 0, review: 0, details }
}

type EventRow = { id: string; title: string; key: string; start?: string; end?: string; helperStart?: string; helperEnd?: string }

type Intake = {
  id: string
  name: string
  email: string
  type: "signup" | "dates"
  eventKey: string
  submittedAt: string
  arrival?: string
  departure?: string
  notAttending: boolean
  approval?: string
  status?: string
  note: string
  appliesTo: string[]
  props: any
}

async function importAll(notion: Client, events: EventRow[], live: boolean, max: number): Promise<Summary> {
  const s = emptySummary(live ? "live" : "dry run", "")
  const lines: string[] = []
  const log = (l: string) => lines.push(l)

  peopleCache = undefined
  const rows = await loadIntake(notion)
  s.checked = rows.length

  // Group by person (email, else name) + class; only the newest answer counts.
  const groups = new Map<string, Intake[]>()
  for (const r of rows) {
    // Couples often share one email, so the name is part of the key.
    const k = r.email + "|" + norm(r.name) + "|" + r.eventKey
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k)!.push(r)
  }

  let handled = 0
  for (const group of groups.values()) {
    if (max && handled >= max) break
    group.sort((a, b) => b.submittedAt.localeCompare(a.submittedAt))
    const [newest, ...older] = group
    handled++

    const ev = events.find((e) => e.key === newest.eventKey)
    if (!ev) {
      await review(notion, live, newest, `No Temple Event matches "${newest.eventKey}".`, s, log)
      continue
    }

    // A row already approved or rejected by a person is handled on its own terms.
    if (newest.approval === "Rejected") continue
    if (newest.approval === "Approved" && newest.appliesTo.length === 1) {
      if (newest.notAttending) {
        await note(notion, live, newest, "Approved, but the guest says they are not attending: change the status by hand.")
        s.review++
        log(`${newest.name}: approved but not attending, left for a person`)
        continue
      }
      const target = newest.appliesTo[0]
      if (live) {
        await notion.pages.update({ page_id: target, properties: dateProps(newest) as any })
        await addSignupSource(notion, target, newest.id)
        await setIntake(notion, newest.id, { "Import Status": sel("Imported") }, "Dates applied after approval.")
      }
      s.applied++
      log(`${newest.name}: approved dates written (${newest.arrival ?? "-"} to ${newest.departure ?? "-"})`)
      for (const o of older) await duplicate(notion, live, o, s, log)
      continue
    }
    if (newest.approval === "Pending") continue // still waiting for a person

    const person = await findPerson(notion, newest)
    if (person.kind !== "one") {
      await review(notion, live, newest, person.kind === "none" ? "No person in the Contact Manager has this email." : "More than one person has this email, and none has exactly this name.", s, log)
      continue
    }

    const parts = await findParticipation(notion, person.id, ev.id)
    if (parts.length > 1) {
      await review(notion, live, newest, "This person has more than one Participation row for this class.", s, log)
      continue
    }

    if (parts.length === 0) {
      if (newest.type === "dates") {
        await review(notion, live, newest, "Date update, but this person has no Participation row for this class.", s, log)
        continue
      }
      if (newest.notAttending) {
        await review(notion, live, newest, "Sign-up says not attending.", s, log)
        continue
      }
      if (live) {
        const page: any = await notion.pages.create({
          parent: { type: "data_source_id", data_source_id: DS.participation } as any,
          properties: newParticipationProps(newest, person.id, ev.id) as any,
        })
        await setIntake(notion, newest.id, { "Import Status": sel("Imported") }, `Created Participation row ${page.id}.`)
      }
      s.created++
      log(`${newest.name}: new Participation row (${newest.arrival ?? "no arrival"} to ${newest.departure ?? "no departure"})`)
      for (const o of older) await duplicate(notion, live, o, s, log)
      continue
    }

    // One existing Participation row.
    const part = parts[0]
    if (newest.notAttending) {
      if (live) {
        await setIntake(notion, newest.id, { "Applies to": rel([part.id]), "Import Status": sel("Needs Review") }, "Guest says not attending: change the status by hand.")
      }
      s.review++
      log(`${newest.name}: says not attending, left for a person`)
      for (const o of older) await duplicate(notion, live, o, s, log)
      continue
    }
    if (sameDates(part, newest)) {
      if (live) {
        await addSignupSource(notion, part.id, newest.id)
        await setIntake(notion, newest.id, { "Import Status": sel("Imported") }, "Dates already match the Participation row.")
      }
      s.linked++
      log(`${newest.name}: dates already match, linked`)
    } else {
      if (live) {
        await setIntake(
          notion,
          newest.id,
          { "Applies to": rel([part.id]), Approval: sel("Pending"), "Import Status": sel("Needs Review") },
          `List has ${part.arrival ?? "-"} to ${part.departure ?? "-"}; form says ${newest.arrival ?? "-"} to ${newest.departure ?? "-"}. Set Approval to Approved to apply.`,
        )
      }
      s.pending++
      log(`${newest.name}: dates differ (list ${part.arrival ?? "-"} to ${part.departure ?? "-"}, form ${newest.arrival ?? "-"} to ${newest.departure ?? "-"}), waiting for approval`)
    }
    for (const o of older) await duplicate(notion, live, o, s, log)
  }

  s.details = (live ? "" : "DRY RUN, nothing written.\n") + (lines.join("\n") || "Nothing new.")
  return s
}

// ---- reading ----

async function queryAll(notion: Client, dataSourceId: string, body: any): Promise<any[]> {
  const out: any[] = []
  let cursor: string | undefined
  do {
    const res: any = await (notion as any).dataSources.query({ data_source_id: dataSourceId, start_cursor: cursor, page_size: 100, ...body })
    out.push(...res.results)
    cursor = res.has_more ? res.next_cursor : undefined
  } while (cursor)
  return out
}

async function loadEvents(notion: Client): Promise<EventRow[]> {
  const pages = await queryAll(notion, DS.events, {})
  return pages.map((p) => {
    const title = plain(p.properties["SGF Classes"])
    const dates = p.properties["Dates"]?.date
    const helper = p.properties["Helper window"]?.date
    return {
      id: p.id,
      title,
      key: eventKey(title),
      start: dates?.start,
      end: dates?.end ?? dates?.start,
      helperStart: helper?.start,
      helperEnd: helper?.end ?? helper?.start,
    }
  })
}

function inWindow(e: EventRow, now: Date): boolean {
  const from = e.helperStart ?? e.start
  const to = e.helperEnd ?? e.end
  if (!from || !to) return false
  const day = now.toISOString().slice(0, 10)
  return day >= from.slice(0, 10) && day <= to.slice(0, 10)
}

async function loadIntake(notion: Client): Promise<Intake[]> {
  const pages = await queryAll(notion, DS.intake, {
    filter: {
      and: [
        { property: "Tally submission ID", rich_text: { is_not_empty: true } },
        { property: "Imported to", relation: { is_empty: true } },
        { property: "Copied from", select: { is_empty: true } },
        { property: "Event", select: { is_not_empty: true } },
        { property: "Received in Notion", created_time: { on_or_after: CUTOFF } },
        { or: [{ property: "Import Status", select: { is_empty: true } }, { property: "Import Status", select: { equals: "New" } }, { property: "Import Status", select: { equals: "Needs Review" } }] },
      ],
    },
  })
  const out: Intake[] = []
  for (const p of pages) {
    const pr = p.properties
    const name = plain(pr["Name"]) || plain(pr["Name-Event"])
    if (/\btest/i.test(name)) continue
    const status = pr["Import Status"]?.select?.name
    const approval = pr["Approval"]?.select?.name
    // Needs Review rows come back once a person has approved them, or when nothing was linked yet
    // (so a fix to the Contact Manager, or to this code, is picked up on the next run).
    const appliesTo = (pr["Applies to"]?.relation ?? []).map((r: any) => r.id)
    if (status === "Needs Review" && approval !== "Approved" && (approval || appliesTo.length)) continue
    const subType = plain(pr["Submission Type"]).toLowerCase()
    // walk-ins are checked in at the Lobby Desk, which makes their sign-up there
    if (subType.includes("walk")) continue
    out.push({
      id: p.id,
      name,
      email: (pr["Email"]?.email ?? "").trim().toLowerCase(),
      type: subType.includes("date") ? "dates" : "signup",
      eventKey: eventKey(pr["Event"]?.select?.name ?? ""),
      submittedAt: pr["Submitted at"]?.date?.start ?? p.created_time,
      arrival: pr["Arrival Date"]?.date?.start ?? undefined,
      departure: pr["Departure Date"]?.date?.start ?? undefined,
      notAttending: !!pr["NOT attending"]?.checkbox,
      approval,
      status,
      note: plain(pr[NOTE_PROP]),
      appliesTo,
      props: pr,
    })
  }
  return out
}

type PersonMatch = { kind: "one"; id: string } | { kind: "none" } | { kind: "many" }
// Notion's email filter is case-sensitive (Dec 27: "Iamcaring..." vs "iamcaring..." was missed),
// so the Contact Manager's emails are loaded once per run and compared in lower case.
let peopleCache: { id: string; name: string; emails: string[] }[] | undefined
async function findPerson(notion: Client, r: Intake): Promise<PersonMatch> {
  if (!r.email) return { kind: "none" }
  if (!peopleCache) {
    const all = await queryAll(notion, DS.people, {
      filter: { or: [{ property: "Email", email: { is_not_empty: true } }, { property: "Alternate Email", email: { is_not_empty: true } }] },
    })
    peopleCache = all.map((p) => ({
      id: p.id,
      name: norm(plain(p.properties["First, Last Name"])),
      emails: [p.properties["Email"]?.email, p.properties["Alternate Email"]?.email].filter(Boolean).map((e: string) => e.trim().toLowerCase()),
    }))
  }
  const hits = peopleCache.filter((p) => p.emails.includes(r.email))
  if (hits.length === 1) return { kind: "one", id: hits[0].id }
  if (hits.length === 0) return { kind: "none" }
  // Several people share the email (often a couple): pick the one whose name matches exactly.
  const named = hits.filter((p) => p.name === norm(r.name))
  return named.length === 1 ? { kind: "one", id: named[0].id } : { kind: "many" }
}

type Part = { id: string; arrival?: string; departure?: string; sources: string[] }
async function findParticipation(notion: Client, personId: string, eventId: string): Promise<Part[]> {
  const found = await queryAll(notion, DS.participation, {
    filter: { and: [{ property: "Person", relation: { contains: personId } }, { property: "Event", relation: { contains: eventId } }] },
  })
  return found
    .filter((p) => !p.in_trash && !p.archived)
    .map((p) => ({
      id: p.id,
      arrival: p.properties["Arrival Date"]?.date?.start ?? undefined,
      departure: p.properties["Departure Date"]?.date?.start ?? undefined,
      sources: (p.properties["Sign-up source"]?.relation ?? []).map((x: any) => x.id),
    }))
}

// ---- writing ----

async function setIntake(notion: Client, id: string, props: Record<string, any>, noteText: string) {
  await notion.pages.update({ page_id: id, properties: { ...props, [NOTE_PROP]: txt(noteText) } as any })
}
async function note(notion: Client, live: boolean, r: Intake, text: string) {
  if (live) await setIntake(notion, r.id, {}, text)
}
async function review(notion: Client, live: boolean, r: Intake, why: string, s: Summary, log: (l: string) => void) {
  if (r.status === "Needs Review" && r.note === why) return // already flagged for the same reason
  if (live) await setIntake(notion, r.id, { "Import Status": sel("Needs Review") }, why)
  s.review++
  log(`${r.name}: needs review (${why})`)
}
async function duplicate(notion: Client, live: boolean, r: Intake, s: Summary, log: (l: string) => void) {
  if (live) await setIntake(notion, r.id, { "Import Status": sel("Duplicate") }, "A newer answer from the same person for this class was used instead.")
  s.duplicates++
  log(`${r.name}: older answer marked Duplicate`)
}
async function addSignupSource(notion: Client, participationId: string, intakeId: string) {
  const page: any = await notion.pages.retrieve({ page_id: participationId })
  const current: string[] = (page.properties["Sign-up source"]?.relation ?? []).map((x: any) => x.id)
  if (current.some((c) => norm(c) === norm(intakeId))) return
  await notion.pages.update({ page_id: participationId, properties: { "Sign-up source": rel([...current, intakeId]) } as any })
}

function dateProps(r: Intake) {
  const p: Record<string, any> = {}
  if (r.arrival) p["Arrival Date"] = { date: { start: r.arrival } }
  if (r.departure) p["Departure Date"] = { date: { start: r.departure } }
  return p
}

function newParticipationProps(r: Intake, personId: string, eventId: string) {
  const pr = r.props
  const p: Record<string, any> = {
    Name: { title: [{ type: "text", text: { content: r.name } }] },
    Person: rel([personId]),
    Event: rel([eventId]),
    Status: sel("Pending"),
    "Intake channel": sel("Tally form"),
    "Sign-up source": rel([r.id]),
    ...dateProps(r),
  }
  const reg = pr["Registration Type"]?.select?.name
  if (reg && ["Guest", "Server", "Service Program", "Guest - Volunteer"].includes(reg)) p["Registration Type"] = sel(reg)
  const lodging = mapLodging(pr["During the class"]?.select?.name, pr["Where staying"]?.select?.name, !!pr["Permanent Room"]?.checkbox)
  if (lodging) p["Lodging"] = sel(lodging)
  const meals = mapMeals((pr["Meals"]?.multi_select ?? []).map((o: any) => o.name))
  if (meals.length) p["Meals"] = { multi_select: meals.map((name) => ({ name })) }
  const chr = mapBanquets((pr["CHR- Banquets"]?.multi_select ?? []).map((o: any) => o.name), "chr")
  if (chr.length) p["CHR-Banquets"] = { multi_select: chr.map((name) => ({ name })) }
  const est = mapBanquets((pr["EST- Banquets"]?.multi_select ?? []).map((o: any) => o.name), "est")
  if (est.length) p["EST-Banquets"] = { multi_select: est.map((name) => ({ name })) }
  // Thanksgiving: the form's spare banquet question lands in "Other Banquets" (older forms used "THG- Banquets").
  const thgNames = [...(pr["Other Banquets"]?.multi_select ?? []), ...(pr["THG- Banquets"]?.multi_select ?? [])].map((o: any) => o.name)
  const thg = mapBanquets(thgNames, "thg")
  if (thg.length) p["THG-Banquets"] = { multi_select: thg.map((name) => ({ name })) }
  if (pr["Liability Waiver"]?.checkbox) p["Liability Waiver"] = { checkbox: true }
  if (pr["Volunteering"]?.checkbox) p["Volunteering"] = { checkbox: true }
  if (pr["Fit to Serve (certified)"]?.checkbox) p["Fit to Serve Confirmation"] = { checkbox: true }
  if (pr["Waiting List"]?.checkbox) p["Waiting List"] = { checkbox: true }
  if (pr["Independent Student"]?.checkbox) p["Independent Student"] = { checkbox: true }
  if (pr["Dates not known yet"]?.checkbox) p["Dates to be delivered"] = { checkbox: true }
  const first = pr["First time at Temple"]?.select?.name ?? ""
  if (pr["First-Timer"]?.checkbox || /^yes/i.test(first)) p["First Timer"] = { checkbox: true }
  const comments = plain(pr["Comments"])
  if (comments) p["Comments"] = txt(comments)
  return p
}

// ---- mapping ----

function mapLodging(during?: string, where?: string, permanent?: boolean): string | undefined {
  const d = (during ?? "").toLowerCase()
  const w = (where ?? "").toLowerCase()
  if (permanent || d.includes("have a room") || d.includes("already have a room") || d.includes("would like to stay at the temple")) return "Temple"
  if (d.includes("hyatt") || w.includes("hotel")) return "Hotel"
  if (d.includes("live locally") || w.includes("local")) return "Local home"
  if (d.includes("independently") || w.includes("airbnb") || w.includes("other")) return "Airbnb / other"
  return undefined
}
function mapMeals(names: string[]): string[] {
  const out = new Set<string>()
  for (const n of names.map((x) => x.toLowerCase())) {
    if (n.startsWith("breakfast")) out.add("Breakfast (7:45am-8:45am)")
    else if (n.startsWith("lunch")) out.add("Lunch (main meal - right after the Morning Class)")
    else if (n.startsWith("supper")) out.add("Supper (soup +... 5:00pm-5:45pm )")
    else if (n.includes("not eat")) out.add("I do not eat at the Temple")
  }
  return [...out]
}
function mapBanquets(names: string[], kind: "chr" | "est" | "thg"): string[] {
  const out = new Set<string>()
  for (const n of names.map((x) => x.toLowerCase())) {
    if (n.includes("cannot")) out.add("I cannot attend the banquets")
    else if (kind === "chr" && n.includes("christmas day")) out.add("Christmas Day Banquet")
    else if (kind === "chr" && n.includes("new year")) out.add("New Year's Day Banquet")
    else if (kind === "est" && n.includes("palm sunday")) out.add("Palm Sunday Banquet")
    else if (kind === "est" && (n.includes("easter sunday") || n.includes("easter day"))) out.add("Easter Day Banquet")
    else if (kind === "thg" && n.includes("thanksgiving day")) out.add("Thanksgiving Day Banquet")
    else if (kind === "thg" && n.includes("thanksgiving sunday")) out.add("Thanksgiving Sunday banquet")
  }
  return [...out]
}

// ---- small helpers ----

function sameDates(part: Part, r: Intake): boolean {
  const d = (x?: string) => (x ?? "").slice(0, 10)
  return d(part.arrival) === d(r.arrival) && d(part.departure) === d(r.departure)
}
function eventKey(name: string): string {
  return norm(name).split(" ").filter(Boolean).sort().join(" ")
}
function norm(s: string): string {
  return (s ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim()
}
function plain(prop: any): string {
  if (!prop) return ""
  const arr = prop.title ?? prop.rich_text
  if (Array.isArray(arr)) return arr.map((t: any) => t.plain_text ?? t.text?.content ?? "").join("").trim()
  if (typeof prop.email === "string") return prop.email
  return ""
}
const sel = (name: string) => ({ select: { name } })
const rel = (ids: string[]) => ({ relation: ids.map((id) => ({ id })) })
const txt = (content: string) => ({ rich_text: [{ type: "text", text: { content: content.slice(0, 1990) } }] })
