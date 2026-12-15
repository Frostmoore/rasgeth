import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CompletionRequest } from "@redgiant/providers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bringInto, maskOwnTags, ownTags, safeRelative } from "../src/attachments.js";
import { startServer } from "./helpers.js";

type Server = Awaited<ReturnType<typeof startServer>>;
let s: Server | undefined;
afterEach(async () => {
  await s?.close();
  s = undefined;
  vi.restoreAllMocks();
});

const NAME = "WhatsApp Ptt 2026-12-14 at 15.23.36.ogg";
const PATH = `.attachments/2026-12-14/mxnrfews-${NAME}`;
const TAG = `<attachment name="${NAME}" path="${PATH}" size="330160" />`;

const lastText = (req: CompletionRequest) => {
  const m = [...req.messages].reverse().find((x) => x.role === "user");
  return m?.parts.map((p) => (p.type === "text" ? p.text : "")).join("") ?? "";
};
const lastResult = (req: CompletionRequest) => {
  const p = req.messages.at(-1)?.parts.find((x) => x.type === "tool_result");
  return p?.type === "tool_result" ? JSON.stringify(p.content) : undefined;
};

describe("attachment tags", () => {
  it("the real case: the path is never taken for a secret, the tag is kept whole", () => {
    expect(ownTags(`ascolta\n\n${TAG}`)).toEqual([{ name: NAME, path: PATH }]);
    const m = maskOwnTags(`ascolta\n\n${TAG}`);
    expect(m.text).not.toContain("attachments");
    expect(m.restore(m.text)).toBe(`ascolta\n\n${TAG}`);
    expect(safeRelative(".attachments/../x")).toBe(false);
    expect(safeRelative("/etc/passwd")).toBe(false);
  });
});

describe("attachments stay out of the project's git (3.17.4)", () => {
  it("a copied attachment is ignored by git, the folder's .gitignore too", async () => {
    const repo = await mkdtemp(join(tmpdir(), "rg-att-git-"));
    const from = await mkdtemp(join(tmpdir(), "rg-att-src-"));
    execFileSync("git", ["init", "-q", repo]);
    await writeFile(join(repo, "app.js"), "x");
    const rel = ".attachments/2026-12-14/abc-vocale.ogg";
    await mkdir(join(from, ".attachments/2026-12-14"), { recursive: true });
    await writeFile(join(from, rel), "ogg");
    expect(await bringInto(repo, rel, [from])).toBe(join(repo, rel));
    const seen = execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], {
      cwd: repo,
      encoding: "utf8",
    });
    expect(seen).toContain("app.js");
    expect(seen).not.toContain(".attachments");
  });
});

describe("attachments reach the agent whole (2026-12-14)", () => {
  const setup = async (reply: (req: CompletionRequest) => unknown) => {
    s = await startServer(reply as never);
    const god = await s.api<{ id: string }>("POST", "/api/agents", {
      kind: "god",
      parentId: null,
      name: "God",
    });
    return god.body.id;
  };
  const upload = (scope: string) =>
    s?.api("PUT", "/api/files/content", {
      scope,
      path: PATH,
      content: Buffer.from("OGGDATA").toString("base64"),
      encoding: "base64",
    });
  const open = async (agentId: string) =>
    (await s?.api<{ sessionId: string }>("POST", "/api/sessions", { agentId }))?.body
      .sessionId as string;

  it("the tag is intact, no secret note, a real secret in the text is delivered as written", async () => {
    const seen: string[] = [];
    const god = await setup((req) => {
      seen.push(lastText(req));
      return { text: "ok" };
    });
    await upload("platform");
    const sid = await open(god);
    await (await (s as Server).core.send("me", sid, `ascolta\n\n${TAG}`, { watch: true })).done;
    expect(seen[0]).toContain(TAG);
    expect(seen[0]).not.toContain("removed");
    // A real secret in the person's words: delivered as written, flagged after (never silently).
    await (
      await (s as Server).core.send("me", sid, `My password is hunter2\n\n${TAG}`, { watch: true })
    ).done;
    expect(seen[1]).toContain("hunter2");
    expect(seen[1]).toContain(TAG);
    const events = await (s as Server).core.history("me", sid);
    expect(events.filter((e) => e.type === "secret.flagged")).toHaveLength(1);
  });

  it("the Chat assistant gets the file in its own folder, saved by a client in God's folder", async () => {
    let step = 0;
    let listing = "";
    let content = "";
    const god = await setup((req) => {
      step++;
      if (step === 1) return { toolCalls: [{ name: "read_file", input: { path: PATH } }] };
      if (step === 2) {
        content = lastResult(req) ?? "";
        return {
          toolCalls: [{ name: "bash", input: { command: `ls -l ".attachments/2026-12-14"` } }],
        };
      }
      listing = lastResult(req) ?? "";
      return { text: "done" };
    });
    const a = await (s as Server).api<{ id: string }>("POST", "/api/agents", {
      kind: "assistant",
      parentId: god,
      name: "Chat",
      role: "Talks with me.",
    });
    // The page used to save it in God's folder (scope platform): the agent works in the desk.
    await upload("platform");
    const sid = await open(a.body.id);
    await (await (s as Server).core.send("me", sid, `leggi\n\n${TAG}`, { watch: true })).done;
    expect(content).toContain("OGGDATA");
    expect(listing).toContain("mxnrfews");
    const desk = (s as Server).core.assistantsPath("me");
    expect(await readFile(join(desk, PATH), "utf8")).toBe("OGGDATA");
  });

  it("God and a project agent find it where they work", async () => {
    const results: string[] = [];
    let step = 0;
    const god = await setup((req) => {
      step++;
      if (step % 2 === 1) return { toolCalls: [{ name: "read_file", input: { path: PATH } }] };
      results.push(lastResult(req) ?? "");
      return { text: "done" };
    });
    await upload("platform");
    await (await (s as Server).core.send("me", await open(god), `x\n\n${TAG}`, { watch: true }))
      .done;
    await (s as Server).api("POST", "/api/projects", { name: "Proj" });
    const orch = await (s as Server).api<{ id: string }>("POST", "/api/agents", {
      kind: "orchestrator",
      parentId: god,
      name: "Orch",
      projectId: "proj",
    });
    const pa = await (s as Server).api<{ id: string }>("POST", "/api/agents", {
      kind: "agent",
      parentId: orch.body.id,
      name: "Dev",
      projectId: "proj",
    });
    expect(pa.body, JSON.stringify(pa.body)).toMatchObject({ id: expect.any(String) });
    await upload("project:proj");
    await (
      await (s as Server).core.send("me", await open(pa.body.id), `x\n\n${TAG}`, { watch: true })
    ).done;
    expect(results).toHaveLength(2);
    for (const r of results) expect(r).toContain("OGGDATA");
    const roots = (s as Server).core as unknown as { agentRoots: Map<string, string[]> };
    const root = roots.agentRoots.get(pa.body.id)?.[0] as string;
    expect(existsSync(join(root, PATH))).toBe(true);
  });

  it("a recording comes with its transcript; without a service the tag says so", async () => {
    const seen: string[] = [];
    const god = await setup((req) => {
      seen.push(lastText(req));
      return { text: "ok" };
    });
    await upload("platform");
    const sid = await open(god);
    // No transcription service: said, never silent.
    await (await (s as Server).core.send("me", sid, `ascolta\n\n${TAG}`, { watch: true })).done;
    expect(seen[0]).toContain('<transcript of="');
    expect(seen[0]).toContain('available="false"');
    expect(seen[0]).toContain("Settings > Voice");
    expect(seen[0]).toContain(PATH);
    await s?.close();
    // With one (a fake HTTP answer): the transcript is data in a tag.
    const real = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) =>
      String(input).startsWith("http://stt.invalid")
        ? new Response("ciao, sono un vocale", { status: 200 })
        : real(input, init),
    );
    const again: string[] = [];
    s = await startServer(
      ((req: CompletionRequest) => {
        again.push(lastText(req));
        return { text: "ok" };
      }) as never,
      {},
      { transcription: { api: "openai", url: "http://stt.invalid/v1", key: "k", name: "Fake" } },
    );
    const g = await s.api<{ id: string }>("POST", "/api/agents", {
      kind: "god",
      parentId: null,
      name: "God",
    });
    await upload("platform");
    const sid2 = await open(g.body.id);
    await (await s.core.send("me", sid2, `ascolta\n\n${TAG}`, { watch: true })).done;
    expect(again[0]).toContain('<transcript of="');
    expect(again[0]).toContain("ciao, sono un vocale");
    expect(again[0]).not.toContain('available="false"');
    await s.close();
    // No service of its own, but the voice's OpenAI key (3.17.5): it transcribes with that.
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) =>
      String(input).startsWith("https://api.openai.com/v1/audio/transcriptions")
        ? new Response("ciao dalla chiave della voce", { status: 200 })
        : real(input, init),
    );
    const third: string[] = [];
    s = await startServer(((req: CompletionRequest) => {
      third.push(lastText(req));
      return { text: "ok" };
    }) as never);
    s.core.setVoiceKeys({ openai: "sk-voice-test" });
    expect(s.core.transcription).toMatchObject({ api: "openai", model: "whisper-1" });
    const g3 = await s.api<{ id: string }>("POST", "/api/agents", {
      kind: "god",
      parentId: null,
      name: "God",
    });
    await upload("platform");
    const sid3 = await open(g3.body.id);
    await (await s.core.send("me", sid3, `ascolta\n\n${TAG}`, { watch: true })).done;
    expect(third[0]).toContain("ciao dalla chiave della voce");
  });
});
