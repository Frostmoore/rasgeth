// p3.20.9: heap kept by a resumed conversation full of OLD inline pictures, before and after.
// Run: node --expose-gc scripts/measure-image-memory.mjs [megabytes=150] [old|new]
// Builds an in-process Postgres (PGlite), writes `MB` of base64 pictures straight into old-form events,
// then compares the history held in memory the old way (bytes inline) and the new way (references).
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const root = new URL("../", import.meta.url);
const imp = (p) => import(pathToFileURL(new URL(p, root).pathname).href);
const require = createRequire(new URL("packages/agent/package.json", root));
const { PGlite } = await import(pathToFileURL(require.resolve("@electric-sql/pglite")).href);
const { EventStore, migrate } = await imp("packages/events/dist/index.js");
const { AgentSession, rebuildHistory } = await imp("packages/agent/dist/index.js");
const { FakeProvider, ProviderRegistry } = await imp("packages/providers/dist/index.js");

const MB = Number(process.argv[2] ?? 150);
const pg = await PGlite.create();
const db = {
  query: async (t, p) => (await pg.query(t, p)).rows,
  transaction: (fn) =>
    pg.transaction((tx) =>
      fn({ query: async (t, p) => (await tx.query(t, p)).rows, transaction: (f) => f(db) }),
    ),
};
await migrate(db);
const store = new EventStore(db);
const providers = new ProviderRegistry().register(new FakeProvider([{ text: "ok" }]));
const options = {
  store,
  providers,
  model: { provider: "fake", model: "m1" },
  system: "s",
  tools: [],
  sessionId: "big",
  projectId: "p",
};
await AgentSession.start(options);
const per = 3 * 1024 * 1024;
const n = Math.ceil(MB / (per / 1024 / 1024 / 0.75 / 1.0 / 1.333));
for (let i = 0; i < n; i++) {
  const data = randomBytes(per).toString("base64");
  const payload = {
    text: `picture ${i}`,
    images: [{ type: "image", mediaType: "image/png", data }],
  };
  await db.query(
    `INSERT INTO rg_events (seq, id, ts, owner_id, session_id, type, payload, payload_hash, hash) VALUES ($1,$2,$3,'local','big','message.user',$4,'h','h')`,
    [10000 + i, `old-${i}`, new Date().toISOString(), JSON.stringify(payload)],
  );
}
const inlineMB = (n * per * 1.3333) / 1048576;
const heap = () => {
  global.gc();
  global.gc();
  return process.memoryUsage().heapUsed / 1048576;
};

// One mode per run (a second one would start from a heap the first one dirtied): `old` or `new`.
const mode = process.argv[3] ?? "new";
const base = heap();
let kept;
if (mode === "old") kept = rebuildHistory(await store.list({ sessionId: "big" }));
else kept = (await AgentSession.resume(options)).messages;
const mb = heap() - base;
console.log(
  JSON.stringify({
    mode,
    inlineBase64MB: Math.round(inlineMB),
    pictures: n,
    retainedHeapMB: Math.round(mb * 10) / 10,
    messages: kept.length,
  }),
);
