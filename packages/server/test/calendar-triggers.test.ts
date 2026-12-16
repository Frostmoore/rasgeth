// Routines before an appointment (p3.18.0): with a fake clock and a fake iCal feed, each event
// starts the routine once, «minutes» before it starts, with the event as data; the first look only
// remembers, whole days wait for allDay, and a calendar not named is not looked at.
import type { AutomationRun, CompletionRequest } from "@redgiant/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { CalendarTriggers } from "../src/calendar/triggers.js";
import { startServer } from "./helpers.js";

type Server = Awaited<ReturnType<typeof startServer>>;
let s: Server | undefined;
afterEach(async () => {
  await s?.close();
  s = undefined;
});

const HOME = "https://cal.example.test/home.ics";
const WORK = "https://cal.example.test/work.ics";
const ev = (uid: string, summary: string, start: string, extra = "") =>
  `BEGIN:VEVENT\r\nUID:${uid}\r\nDTSTART${start}\r\nSUMMARY:${summary}\r\n${extra}END:VEVENT\r\n`;
const feed = (...events: string[]) =>
  `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${events.join("")}END:VCALENDAR\r\n`;

const FEEDS: Record<string, string> = {
  [HOME]: feed(
    ev("d@x", "Dentist", ":20261220T100000Z", "LOCATION:Via Roma 1\r\n"),
    ev("g@x", "Gym", ":20261220T120000Z"),
    ev("h@x", "Holiday", ";VALUE=DATE:20261221"),
  ),
  [WORK]: feed(ev("m@x", "Meeting", ":20261220T101000Z")),
};
const fetcher = async (url: string) =>
  FEEDS[url] ? new Response(FEEDS[url], { status: 200 }) : new Response("no", { status: 404 });

async function boot(on: string) {
  const prompts: string[] = [];
  s = await startServer(
    (req: CompletionRequest) => {
      prompts.push(
        req.messages
          .filter((m) => m.role === "user")
          .flatMap((m) => m.parts.map((p) => (p.type === "text" ? p.text : "")))
          .join("\n"),
      );
      return { text: "Ricordato." };
    },
    { contextWindow: 65_536 },
    { calendarFetch: fetcher as never },
  );
  for (const [name, url] of [
    ["Home", HOME],
    ["Work", WORK],
  ])
    expect(
      (await s.api("POST", "/api/settings/calendars", { name, kind: "ics", url, agents: true }))
        .status,
    ).toBe(201);
  await s.api("POST", "/api/agents", { kind: "god", parentId: null, name: "God" });
  const created = await s.api<{ automation: { id: string } }>("POST", "/api/automations", {
    yaml: ["name: before", `on: ${on}`, "instructions: Remind me what to bring."].join("\n"),
  });
  expect(created.status).toBe(201);
  let now = Date.parse("2026-12-20T09:00:00Z");
  const srv = s;
  const triggers = new CalendarTriggers({
    automations: srv.core.automations,
    open: (o) => srv.core.calendars.open(o),
    events: (o, from, to, ids) => srv.core.calendars.events(o, from, to, ids),
    now: () => now,
  });
  const runs = async () =>
    (await srv.api<AutomationRun[]>("GET", `/api/automations/${created.body.automation.id}/runs`))
      .body;
  const at = async (iso: string) => {
    now = Date.parse(iso);
    const n = await triggers.check();
    await srv.core.automations.idle?.();
    return n;
  };
  return { at, runs, prompts };
}

describe("before an appointment", () => {
  it("starts once per event, minutes before it, with the event as data", async () => {
    const b = await boot("{calendar: {minutes: 30, calendars: [Home]}}");
    // The first look only remembers.
    expect(await b.at("2026-12-20T09:00:00Z")).toBe(0);
    expect(await b.at("2026-12-20T09:20:00Z")).toBe(0);
    // 09:30 is 30 minutes before the dentist: once, even when looked at again.
    expect(await b.at("2026-12-20T09:31:00Z")).toBe(1);
    expect(await b.at("2026-12-20T09:32:00Z")).toBe(0);
    // The meeting is in Work, not named: never.
    expect(await b.at("2026-12-20T11:29:00Z")).toBe(0);
    expect(await b.at("2026-12-20T11:30:00Z")).toBe(1);
    // A whole day waits for allDay.
    expect(await b.at("2026-12-21T00:10:00Z")).toBe(0);
    const runs = await b.runs();
    expect(runs.map((r) => r.trigger)).toEqual(["calendar", "calendar"]);
    expect(b.prompts.join("\n")).toContain("Dentist");
    expect(b.prompts.join("\n")).toContain("Via Roma 1");
    expect(b.prompts.join("\n")).toContain("Gym");
    expect(b.prompts.join("\n")).not.toContain("Meeting");
  });

  it("whole days too when asked, at their day's start", async () => {
    const b = await boot("{calendar: {minutes: 0, allDay: true, calendars: [Home]}}");
    // The day's start on the server's clock, whatever its time zone.
    const start = new Date("2026-12-21T00:00:00").getTime();
    await b.at(new Date(start - 3_600_000).toISOString());
    expect(await b.at(new Date(start + 60_000).toISOString())).toBe(1);
    expect(b.prompts.join("\n")).toContain("Holiday");
  });
});
