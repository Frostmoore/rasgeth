// `notify_person` (p3.18.0): an agent tells the person something now, as a notification on their
// phone and page (the notices switch «Messages», quiet hours included), instead of waiting for
// them to open the conversation. Any agent may use it, also inside an automation's run (an email
// that needs an answer today); it is capped per agent per day so a loop cannot flood the phone,
// and nothing is sent when the person is already looking at the conversation.
import { randomUUID } from "node:crypto";
import type { Tool } from "@redgiant/agent";
import { z } from "zod";

const Input = z.object({
  text: z.string().trim().min(1).max(500),
  title: z.string().trim().min(1).max(60).optional(),
});

/** At most this many notifications from one agent in a day. */
export const NOTIFY_PER_DAY = 20;

export interface NotifyHost {
  now(): number;
  /** When this agent's notifications went (kept by the server across conversations). */
  sentBy(agentId: string): number[];
  /** A page or an app follows this conversation now. */
  isWatched(sessionId: string): boolean;
  send(
    ownerId: string,
    n: { alertId: string; sessionId: string; agentName: string; title?: string; text: string },
  ): void;
}

export function notifyPersonTool(
  agent: { id: string; name: string },
  host: NotifyHost,
): Tool<z.infer<typeof Input>> {
  return {
    def: {
      name: "notify_person",
      description:
        "Send the person a notification now, on their phone and page: use it when something needs their attention before they would read this conversation (an urgent email, an appointment that moved, a job that is waiting for them). " +
        "text: what they need to know, short and complete (it is read on a lock screen). title: optional, a few words. " +
        `Not for every answer: at most ${NOTIFY_PER_DAY} a day; the person's quiet hours are kept. Nothing is sent while they are looking at this conversation.`,
      inputSchema: {
        type: "object",
        properties: { text: { type: "string" }, title: { type: "string" } },
        required: ["text"],
      },
    },
    schema: Input,
    async run(i, ctx) {
      if (host.isWatched(ctx.sessionId))
        return "The person is looking at this conversation now: say it in your answer, no notification was sent.";
      const now = host.now();
      const sent = host.sentBy(agent.id);
      while (sent.length > 0 && (sent[0] ?? 0) < now - 86_400_000) sent.shift();
      if (sent.length >= NOTIFY_PER_DAY)
        return {
          content: `You already sent ${NOTIFY_PER_DAY} notifications today: nothing was sent. Say it in your answer.`,
          isError: true,
        };
      sent.push(now);
      host.send(ctx.ownerId, {
        alertId: randomUUID(),
        sessionId: ctx.sessionId,
        agentName: agent.name,
        ...(i.title && { title: i.title }),
        text: i.text,
      });
      return "Notification sent to the person's phone and page.";
    },
  };
}
