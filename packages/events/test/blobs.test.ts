// p3.20.7: pictures out of the log. An event with a picture's bytes is written with a reference;
// the bytes sit once in `rg_blobs` (per owner); old events with `data` keep working.
import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { EventStore, migrate, type SqlClient, verifyEvents } from "../src/index.js";
import { memoryDb } from "./pglite.js";

let db: SqlClient;
let store: EventStore;

const picture = () => randomBytes(30_000).toString("base64");
const withPicture = (data: string) => ({
  type: "tool.result" as const,
  payload: {
    callId: "c1",
    ok: true,
    output: "Image a.png",
    images: [{ type: "image" as const, mediaType: "image/png" as const, data, name: "a.png" }],
  },
});

beforeEach(async () => {
  ({ db } = await memoryDb());
  await migrate(db);
  store = new EventStore(db);
});

const blobRows = async () => (await db.query("SELECT owner_id, hash FROM rg_blobs")).length;

describe("blob store", () => {
  it("keeps the bytes in rg_blobs and only a small reference in the event", async () => {
    const data = picture();
    const e = await store.append({ sessionId: "s", body: withPicture(data) });
    const im = (e.payload as { images: Record<string, unknown>[] }).images[0] as Record<
      string,
      unknown
    >;
    expect(im).toMatchObject({
      type: "image",
      mediaType: "image/png",
      name: "a.png",
      ref: `${e.seq}/0`,
    });
    expect(im.blob).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(im.size).toBe(Buffer.from(data, "base64").length);
    expect(im.data).toBeUndefined();
    const [row] = await db.query<{ payload: string }>("SELECT payload FROM rg_events");
    expect(row?.payload.length).toBeLessThan(600);
    expect(row?.payload).not.toContain(data.slice(0, 40));
    expect(await blobRows()).toBe(1);
    // What is read back is the same, the chain verifies, and the bytes are the ones sent.
    const [listed] = await store.list();
    expect(listed).toEqual(e);
    expect(verifyEvents(await store.list())).toEqual({ ok: true, checked: 1 });
    const found = await store.blob("local", im.blob as string);
    expect(found?.bytes.toString("base64")).toBe(data);
    expect(found?.mediaType).toBe("image/png");
  });

  it("the same picture twice is one row; another owner has its own", async () => {
    const data = picture();
    await store.append({ sessionId: "s", body: withPicture(data) });
    await store.append({ sessionId: "s", body: withPicture(data) });
    expect(await blobRows()).toBe(1);
    const other = await store.append({ ownerId: "other", sessionId: "t", body: withPicture(data) });
    expect(await blobRows()).toBe(2);
    const blob = (other.payload as { images: { blob: string }[] }).images[0]?.blob as string;
    expect(await store.blob("other", blob)).toBeDefined();
    expect(await store.blob("third", blob)).toBeUndefined();
  });

  it("withImageBytes gives back exactly the bytes, in the old form's key order", async () => {
    const data = picture();
    const e = await store.append({ sessionId: "s", body: withPicture(data) });
    const [back] = await store.withImageBytes([e]);
    const images = (back as { payload: { images: unknown[] } }).payload.images;
    expect(JSON.stringify(images)).toBe(
      JSON.stringify([{ type: "image", mediaType: "image/png", data, name: "a.png" }]),
    );
  });

  it("covers message.user and room.message pictures too", async () => {
    const image = { type: "image" as const, mediaType: "image/jpeg" as const, data: picture() };
    const u = await store.append({
      sessionId: "s",
      body: { type: "message.user", payload: { text: "look", images: [image] } },
    });
    const r = await store.append({
      sessionId: "room",
      body: {
        type: "room.message",
        payload: { from: "human", name: "me", text: "x", images: [image] },
      },
    });
    for (const e of [u, r])
      expect((e.payload as { images: { blob?: string }[] }).images[0]?.blob).toMatch(/^sha256:/);
    expect(await blobRows()).toBe(1);
  });

  it("an old event with its data stays as it is, and so does base64 that would not round-trip", async () => {
    await db.query(
      `INSERT INTO rg_events (seq, id, ts, owner_id, type, payload, payload_hash, hash)
       VALUES (0, 'old', '2026-01-01T00:00:00.000Z', 'local', 'message.user', $1, 'h', 'h')`,
      [
        JSON.stringify({
          text: "old",
          images: [{ type: "image", mediaType: "image/png", data: "QUJD" }],
        }),
      ],
    );
    const [old] = await store.list();
    const [same] = await store.withImageBytes([old as never]);
    expect(same).toBe(old);
    // Not canonical (no padding): kept inline, so the request cannot change by a letter.
    const odd = await store.append({
      sessionId: "s",
      body: {
        type: "message.user",
        payload: { text: "x", images: [{ type: "image", mediaType: "image/png", data: "QUJDRA" }] },
      },
    });
    expect((odd.payload as { images: { data: string }[] }).images[0]?.data).toBe("QUJDRA");
    expect(await blobRows()).toBe(0);
  });

  it("an erased event leaves its blob (another event may use it); the chain still verifies", async () => {
    const data = picture();
    const a = await store.append({ sessionId: "s", body: withPicture(data) });
    await store.append({ sessionId: "t", body: withPicture(data) });
    await store.erase(a.seq, "test");
    expect(await blobRows()).toBe(1);
    expect((await store.verify()).ok).toBe(true);
  });
});
