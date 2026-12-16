// Routines before an appointment (p3.18.0): the calendars open to the agents, looked at every few
// minutes. Each event whose moment («minutes» before it starts) fell since the last look starts
// the routine once, the event given to the agent as data. The first look only remembers the time:
// what fell while the server was off is not run late.
import type { AutomationService } from "@redgiant/automations";
import type { CalendarEvent, CalendarInfo } from "@redgiant/protocol";

/**
 * How far around the moment events are fetched: a whole day is a date, which calendars place at a
 * midnight of their own time zone, not always the server's.
 */
const SLACK_MS = 86_400_000;

export interface CalendarTriggerHost {
  automations: Pick<AutomationService, "watchingCalendars" | "eventSoon">;
  /** The person's calendars open to the agents. */
  open(ownerId: string): Promise<CalendarInfo[]>;
  events(
    ownerId: string,
    from: Date,
    to: Date,
    ids: readonly string[],
  ): Promise<{ events: CalendarEvent[] }>;
  now(): number;
}

/** When an event starts, as an instant (a whole day starts at its local midnight). */
export function startOf(e: CalendarEvent): number {
  return e.allDay ? new Date(`${e.start.slice(0, 10)}T00:00:00`).getTime() : Date.parse(e.start);
}

export class CalendarTriggers {
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  /** When each routine last looked. */
  private readonly looked = new Map<string, number>();
  /** The events already started, by routine, event and start (forgotten a day after). */
  private readonly fired = new Map<string, number>();

  constructor(private readonly o: CalendarTriggerHost) {}

  /** One look at every routine that waits for appointments; returns how many runs started. */
  async check(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let started = 0;
    try {
      const now = this.o.now();
      for (const [k, at] of this.fired) if (at < now - 86_400_000) this.fired.delete(k);
      const watching = await this.o.automations.watchingCalendars();
      const ids = new Set(watching.map((w) => w.id));
      for (const id of this.looked.keys()) if (!ids.has(id)) this.looked.delete(id);
      for (const w of watching) {
        const c = w.recipe.on.calendar;
        if (!c) continue;
        const since = this.looked.get(w.id);
        this.looked.set(w.id, now);
        // The first look only remembers.
        if (since === undefined) continue;
        const lead = c.minutes * 60_000;
        const open = await this.o.open(w.ownerId).catch(() => []);
        const names = c.calendars?.map((x) => x.toLowerCase());
        const chosen = open
          .filter(
            (x) =>
              !names || names.includes(x.id.toLowerCase()) || names.includes(x.name.toLowerCase()),
          )
          .map((x) => x.id);
        if (chosen.length === 0) continue;
        const r = await this.o
          .events(
            w.ownerId,
            new Date(since + lead - SLACK_MS),
            new Date(now + lead + SLACK_MS),
            chosen,
          )
          .catch(() => ({ events: [] as CalendarEvent[] }));
        for (const e of r.events) {
          if (e.allDay && !c.allDay) continue;
          const at = startOf(e) - lead;
          if (!(at > since && at <= now)) continue;
          const key = `${w.id}|${e.uid}|${e.start}`;
          if (this.fired.has(key)) continue;
          this.fired.set(key, now);
          const run = await this.o.automations.eventSoon(w.ownerId, w.id, e).catch(() => null);
          if (run) {
            started++;
            run.done.catch(() => {});
          }
        }
      }
    } finally {
      this.running = false;
    }
    return started;
  }

  start(everyMs = 60_000): void {
    void this.check().catch(() => {});
    this.timer = setInterval(() => void this.check().catch(() => {}), everyMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }
}
