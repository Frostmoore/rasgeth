import { randomUUID } from "node:crypto";
import { type Event, type EventBody, LOCAL_OWNER_ID } from "@redgiant/protocol";
import {
  carriesImageBytes,
  externalizeImages,
  getBlob,
  inlineImages,
  putBlob,
  withRefs,
} from "./blobs.js";
import { canonicalJson } from "./canonical.js";
import { eventHash, payloadHashOf } from "./hash.js";
import type { Redactor } from "./redact.js";
import type { SqlClient } from "./sql.js";
import { type VerifyResult, verifyEvents } from "./verify.js";

export interface AppendInput {
  ownerId?: string;
  projectId?: string | null;
  agentId?: string | null;
  sessionId?: string | null;
  body: EventBody;
  /** Kept from another installation's log (a backup being imported); new ones otherwise. */
  id?: string;
  ts?: string;
}

export interface EventFilter {
  sessionId?: string;
  projectId?: string;
  /** Only these event types. */
  types?: string[];
  fromSeq?: number;
  limit?: number;
}

interface Row {
  seq: string | number;
  id: string;
  ts: string;
  owner_id: string;
  project_id: string | null;
  agent_id: string | null;
  session_id: string | null;
  type: string;
  payload: string | null;
  payload_hash: string;
  prev_hash: string | null;
  hash: string;
  erased: boolean;
}

/** Arbitrary constant for the advisory lock that serialises appends. */
const APPEND_LOCK = 0x52474c47;

export interface EventStoreOptions {
  redactor?: Redactor;
  now?: () => Date;
  newId?: () => string;
}

/** The append-only, hash-chained event log. Single global chain across all owners. */
export class EventStore {
  private readonly listeners = new Set<(e: Event) => void>();

  constructor(
    private readonly db: SqlClient,
    private readonly options: EventStoreOptions = {},
  ) {}

  /** Called after every committed append (in-process fan-out to live clients). */
  subscribe(listener: (e: Event) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * What the log keeps of a body. The person's own words are kept as they wrote them
   * (2026-12-14, `secretOk`): the warning before sending and the one after are theirs to answer,
   * never a silent redaction; everything else an agent or a tool writes is still cleaned.
   */
  private redacted(body: AppendInput["body"]): AppendInput["body"] {
    const redactor = this.options.redactor as Redactor;
    if (body.type === "message.user" && body.payload.secretOk === true) {
      const { text, quotes, ...rest } = body.payload;
      const kept = redactor.redact(rest).value;
      return { ...body, payload: { ...kept, text, ...(quotes && { quotes }) } } as typeof body;
    }
    return redactor.redact(body).value;
  }

  async append(input: AppendInput): Promise<Event> {
    const body = this.options.redactor ? this.redacted(input.body) : input.body;
    // Round-trip through JSON so the stored text and the hashed text are the same.
    let payload = JSON.parse(JSON.stringify(body.payload)) as unknown;
    // Pictures go to the blob store first; the event keeps only their reference (p3.20.7).
    const ownerId = input.ownerId ?? LOCAL_OWNER_ID;
    const blobbed = carriesImageBytes(payload);
    if (blobbed) payload = await externalizeImages(this.db, ownerId, payload);

    const event = await this.db.transaction(async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock($1)", [APPEND_LOCK]);
      const [head] = await tx.query<{ seq: string | number; hash: string }>(
        "SELECT seq, hash FROM rg_events ORDER BY seq DESC LIMIT 1",
      );
      const seq = head ? Number(head.seq) + 1 : 0;
      if (blobbed) payload = withRefs(payload, seq);
      const payloadJson = canonicalJson(payload);
      const fields = {
        id: input.id ?? this.options.newId?.() ?? randomUUID(),
        seq,
        ts: input.ts ?? (this.options.now?.() ?? new Date()).toISOString(),
        ownerId,
        projectId: input.projectId ?? null,
        agentId: input.agentId ?? null,
        sessionId: input.sessionId ?? null,
        type: body.type,
        payloadHash: payloadHashOf(payloadJson),
        prevHash: head?.hash ?? null,
      };
      const hash = eventHash(fields);
      await tx.query(
        `INSERT INTO rg_events (seq, id, ts, owner_id, project_id, agent_id, session_id, type, payload, payload_hash, prev_hash, hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          fields.seq,
          fields.id,
          fields.ts,
          fields.ownerId,
          fields.projectId,
          fields.agentId,
          fields.sessionId,
          fields.type,
          payloadJson,
          fields.payloadHash,
          fields.prevHash,
          hash,
        ],
      );
      return { ...fields, hash, erased: false, payload } as Event;
    });
    for (const l of this.listeners) l(event);
    return event;
  }

  /** The bytes of a stored picture of this owner (`sha256:<hex>`), or undefined. */
  async blob(ownerId: string, blob: string) {
    return getBlob(this.db, ownerId, blob);
  }

  /**
   * Writes one picture of the log's old form (inline base64) into the blob store (idempotent) and
   * returns its reference, or undefined when the base64 would not come back letter for letter
   * (such a picture stays inline: the request must be byte-identical). The event log is not touched.
   */
  async putImage(ownerId: string, mediaType: string, data: string): Promise<string | undefined> {
    const bytes = Buffer.from(data, "base64");
    if (bytes.toString("base64") !== data) return undefined;
    return putBlob(this.db, ownerId, mediaType, bytes);
  }

  /**
   * The events with the bytes of every picture moved to the blob store (in the returned copies
   * only: the log keeps what it has, nothing is rewritten). What a session rebuilds its history
   * from, so a conversation full of old inline pictures does not hold them in memory (p3.20.9).
   * One event at a time, so the bytes never pile up.
   */
  async lightenImages(events: Event[]): Promise<Event[]> {
    const out: Event[] = [];
    for (const e of events) {
      if (!e.payload || !carriesImageBytes(e.payload)) {
        out.push(e);
        continue;
      }
      const payload = await externalizeImages(this.db, e.ownerId, e.payload);
      out.push(payload === e.payload ? e : ({ ...e, payload } as Event));
    }
    return out;
  }

  /**
   * The events with every picture's reference turned back into its bytes (`data`): the form a
   * model request is built from, so it is byte for byte what it was with the bytes in the log.
   * Events without references come back as they are.
   */
  async withImageBytes(events: Event[]): Promise<Event[]> {
    return Promise.all(
      events.map(async (e) => {
        if (!e.payload) return e;
        const payload = await inlineImages(this.db, e.ownerId, e.payload);
        return payload === e.payload ? e : ({ ...e, payload } as Event);
      }),
    );
  }

  async list(filter: EventFilter = {}): Promise<Event[]> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (filter.sessionId !== undefined)
      where.push(`session_id = $${params.push(filter.sessionId)}`);
    if (filter.projectId !== undefined)
      where.push(`project_id = $${params.push(filter.projectId)}`);
    if (filter.fromSeq !== undefined) where.push(`seq >= $${params.push(filter.fromSeq)}`);
    if (filter.types !== undefined) where.push(`type = ANY($${params.push(filter.types)})`);
    const limit = filter.limit !== undefined ? ` LIMIT $${params.push(filter.limit)}` : "";
    const rows = await this.db.query<Row>(
      `SELECT * FROM rg_events${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY seq${limit}`,
      params,
    );
    return rows.map(fromRow);
  }

  /** Verifies the whole chain (or a filtered slice of it). */
  async verify(filter: EventFilter = {}): Promise<VerifyResult> {
    return verifyEvents(await this.list(filter));
  }

  /**
   * Erases the payload of one event (e.g. a data-protection request) and records the
   * erasure. The chain stays verifiable because hashes cover the payload hash only.
   */
  async erase(seq: number, reason: string, by: { ownerId?: string } = {}): Promise<Event> {
    const [row] = await this.db.query<Row>("SELECT * FROM rg_events WHERE seq = $1", [seq]);
    if (!row) throw new Error(`No event with seq ${seq}`);
    await this.db.query("UPDATE rg_events SET payload = NULL, erased = true WHERE seq = $1", [seq]);
    return this.append({
      ownerId: by.ownerId ?? row.owner_id,
      projectId: row.project_id,
      sessionId: row.session_id,
      body: { type: "redaction", payload: { targetSeq: seq, reason } },
    });
  }

  /**
   * Retention: erases the payloads of every event older than `before` (the chain stays
   * verifiable) and records it with one `redaction` event. Returns how many were erased.
   */
  async eraseBefore(before: Date, reason: string, ownerId = "local"): Promise<number> {
    const rows = await this.db.query<{ seq: string | number }>(
      "UPDATE rg_events SET payload = NULL, erased = true WHERE ts < $1 AND NOT erased AND type <> 'redaction' RETURNING seq",
      [before.toISOString()],
    );
    if (rows.length === 0) return 0;
    const last = Math.max(...rows.map((r) => Number(r.seq)));
    await this.append({
      ownerId,
      body: {
        type: "redaction",
        payload: { targetSeq: last, reason: `${reason} (${rows.length} events)` },
      },
    });
    return rows.length;
  }

  /** JSON Lines export, verifiable offline with `verifyEvents`. */
  async *exportJsonl(filter: EventFilter = {}): AsyncGenerator<string> {
    for (const e of await this.list(filter)) yield `${JSON.stringify(e)}\n`;
  }
}

function fromRow(r: Row): Event {
  return {
    seq: Number(r.seq),
    id: r.id,
    ts: r.ts,
    ownerId: r.owner_id,
    projectId: r.project_id,
    agentId: r.agent_id,
    sessionId: r.session_id,
    type: r.type,
    payload: r.payload === null ? null : JSON.parse(r.payload),
    payloadHash: r.payload_hash,
    prevHash: r.prev_hash,
    hash: r.hash,
    erased: r.erased,
  } as Event;
}
