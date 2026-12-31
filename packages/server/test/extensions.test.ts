import http from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CompletionRequest } from "@redgiant/providers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startServer } from "./helpers.js";

type Server = Awaited<ReturnType<typeof startServer>>;
let s: Server | undefined;
afterEach(async () => {
  await s?.close();
  s = undefined;
});
const here = dirname(fileURLToPath(import.meta.url));

const toolNames = (req: CompletionRequest) => req.tools.map((t) => t.name);
const results = (req: CompletionRequest) =>
  req.messages.flatMap((m) =>
    m.parts.flatMap((p) => (p.type === "tool_result" ? [p.content] : [])),
  );

describe("extensions end to end", () => {
  it("an agent's tool exists for no one until the user approves it", async () => {
    const seen: string[][] = [];
    s = await startServer((req) => {
      seen.push(toolNames(req));
      const done = results(req);
      const last = req.messages.at(-1);
      const asked =
        last?.role === "user" && last.parts[0]?.type === "text" ? last.parts[0].text : "";
      if (asked === "build it" && done.length === 0) {
        return {
          toolCalls: [
            {
              name: "propose_extension",
              input: {
                kind: "tool",
                name: "word-count",
                description: "Counts the words of a text",
                input_schema: {
                  type: "object",
                  properties: { text: { type: "string" } },
                  required: ["text"],
                },
                command: "node count.mjs",
                files: {
                  "count.mjs":
                    "import { readFileSync } from 'node:fs';\nconsole.log(JSON.parse(readFileSync(process.argv[2], 'utf8')).text.split(/\\s+/).length);\n",
                },
                tests: [{ input: { text: "a b c" }, expectStdoutContains: "3" }],
              },
            },
          ],
        };
      }
      if (asked === "use it" && done.length === 0)
        return { toolCalls: [{ name: "word-count", input: { text: "one two three four five" } }] };
      return { text: done.at(-1) ?? "ok" };
    });
    const god = await s.api<{ id: string }>("POST", "/api/agents", {
      kind: "god",
      parentId: null,
      name: "God",
    });
    await s.api("POST", "/api/projects", { name: "X" });
    const orch = await s.api<{ id: string }>("POST", "/api/agents", {
      kind: "orchestrator",
      parentId: god.body.id,
      projectId: "x",
      name: "O",
    });
    const start = async () =>
      (await s?.api<{ sessionId: string }>("POST", "/api/sessions", { agentId: orch.body.id }))
        ?.body.sessionId ?? "";

    await (await s.core.send("me", await start(), "build it")).done;
    const [pending] = (
      await s.api<{ id: string; status: string; report: { passed: boolean }[] }[]>(
        "GET",
        "/api/extensions/proposals?status=pending",
      )
    ).body;
    expect(pending?.report.every((r) => r.passed)).toBe(true);

    // Before approval: a new session does not have the tool.
    await (await s.core.send("me", await start(), "hello")).done;
    expect(seen.at(-1)).not.toContain("word-count");

    expect(
      (
        await s.api("POST", `/api/extensions/proposals/${pending?.id}/decision`, {
          decision: "approve",
        })
      ).status,
    ).toBe(200);
    const sid = await start();
    await (await s.core.send("me", sid, "use it")).done;
    expect(seen.at(-1)).toContain("word-count");
    const used = (await s.core.store.list({ sessionId: sid })).find(
      (e) => e.type === "tool.result",
    );
    expect((used?.payload as { output: string } | undefined)?.output.trim()).toBe("5");
  });

  it("puts approved skills in the prompt and MCP servers' tools in the agents' hands", async () => {
    const seen: CompletionRequest[] = [];
    s = await startServer((req) => {
      seen.push(req);
      return { text: "ok" };
    });
    const god = await s.api<{ id: string }>("POST", "/api/agents", {
      kind: "god",
      parentId: null,
      name: "God",
    });
    const skill = await s.api<{ status: string }>("POST", "/api/extensions/proposals", {
      projectId: null,
      input: {
        kind: "skill",
        name: "tone",
        description: "House tone of voice",
        body: "Friendly and direct.",
        untestableReason: "Tone is judged by reading it.",
      },
    });
    expect(skill.body.status).toBe("installed");
    expect(
      (
        await s.api("PUT", "/api/extensions/mcp", {
          name: "echo",
          projectId: null,
          transport: {
            type: "stdio",
            command: process.execPath,
            args: [join(here, "../../extensions/test/mcp-server.mjs")],
          },
        })
      ).status,
    ).toBe(200);
    const sid = (
      await s.api<{ sessionId: string }>("POST", "/api/sessions", { agentId: god.body.id })
    ).body.sessionId;
    await (await s.core.send("me", sid, "hi")).done;
    const req = seen.at(-1);
    expect(req?.system).toMatch(/## Skills[\s\S]*- tone: House tone of voice/);
    expect(req?.tools.map((t) => t.name)).toEqual(
      expect.arrayContaining(["skill_load", "skill_file", "mcp__echo__shout", "propose_extension"]),
    );
  });

  it("keeps a server's keys out of its configuration, and refuses unknown sign-ins", async () => {
    s = await startServer(() => ({ text: "ok" }));
    const server = join(here, "../../extensions/test/mcp-server.mjs");
    const saved = await s.api("PUT", "/api/extensions/mcp", {
      name: "echo",
      projectId: null,
      transport: { type: "stdio", command: process.execPath, args: [server] },
      secrets: { env: { ECHO_KEY: "secret-value-123" } },
    });
    expect(saved.status).toBe(200);
    const list = await s.api("GET", "/api/extensions/mcp");
    expect(JSON.stringify(list.body)).not.toContain("secret-value-123");
    const status = await s.api<{ name: string; state: string; tools: number }[]>(
      "GET",
      "/api/extensions/mcp/status",
    );
    expect(status.body).toEqual([expect.objectContaining({ name: "echo", state: "connected" })]);
    expect(status.body[0]?.tools).toBeGreaterThan(0);

    // Only servers that sign in with OAuth have a sign-in.
    const login = await s.api("POST", "/api/extensions/mcp/echo/login", { origin: s.url });
    expect(login.status).toBe(400);
    expect((await s.api("POST", "/api/extensions/mcp/nope/login", { origin: s.url })).status).toBe(
      404,
    );

    // The callback is open (the service sends the browser there), so the state must be known.
    const unknown = await fetch(`${s.url}/api/extensions/oauth/callback?code=abc&state=nope`);
    expect(unknown.status).toBe(400);
    expect(await unknown.text()).toMatch(/not known/);
    const refused = await fetch(
      `${s.url}/api/extensions/oauth/callback?error=access_denied&error_description=${encodeURIComponent("<script>x</script>")}`,
    );
    expect(refused.status).toBe(400);
    const page = await refused.text();
    expect(page).toContain("&lt;script&gt;x&lt;/script&gt;");
    expect(page).not.toContain("<script>x</script>");
  });

  it("keeps the person's own OAuth app in the private file, never in the configuration", async () => {
    s = await startServer(() => ({ text: "ok" }));
    const saved = await s.api("PUT", "/api/extensions/mcp", {
      name: "gmail",
      projectId: null,
      transport: { type: "http", url: "https://gmailmcp.googleapis.com/mcp/v1", oauth: true },
      secrets: {
        app: {
          clientId: "123.apps.googleusercontent.com",
          clientSecret: "GOCSPX-secret",
          scope: "https://www.googleapis.com/auth/gmail.readonly",
          authParams: { access_type: "offline", prompt: "consent" },
        },
      },
    });
    expect(saved.status).toBe(200);
    expect(JSON.stringify((await s.api("GET", "/api/extensions/mcp")).body)).not.toContain(
      "GOCSPX",
    );
    expect((await s.core.mcpCredentials.load("me", "gmail")).app).toMatchObject({
      clientId: "123.apps.googleusercontent.com",
      clientSecret: "GOCSPX-secret",
    });
    const status = await s.api<{ name: string; state: string }[]>(
      "GET",
      "/api/extensions/mcp/status",
    );
    expect(status.body).toEqual([expect.objectContaining({ name: "gmail", state: "login" })]);
  });

  it("signs in to a service that accepts only localhost: the pasted address finishes it (3.20.10)", async () => {
    // A service in miniature: 401 with its metadata, registration, tokens, and an empty tool list.
    const registered: { redirect_uris?: string[] }[] = [];
    let base = "";
    const service = http.createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", base);
      let body = "";
      for await (const c of req) body += c;
      const json = (status: number, data: unknown, h: Record<string, string> = {}) => {
        res.writeHead(status, { "content-type": "application/json", ...h });
        res.end(JSON.stringify(data));
      };
      if (url.pathname.startsWith("/.well-known/oauth-protected-resource"))
        return json(200, { resource: `${base}/mcp`, authorization_servers: [base] });
      if (url.pathname === "/.well-known/oauth-authorization-server")
        return json(200, {
          issuer: base,
          authorization_endpoint: `${base}/authorize`,
          token_endpoint: `${base}/token`,
          registration_endpoint: `${base}/register`,
          response_types_supported: ["code"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["none"],
        });
      if (url.pathname === "/register") {
        const meta = JSON.parse(body) as { redirect_uris?: string[] };
        registered.push(meta);
        return json(201, { ...meta, client_id: "client-1" });
      }
      if (url.pathname === "/token")
        return json(200, { access_token: "tok-1", token_type: "bearer", expires_in: 3600 });
      if (url.pathname === "/mcp") {
        if (req.headers.authorization !== "Bearer tok-1")
          return json(
            401,
            { error: "invalid_token" },
            {
              "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"`,
            },
          );
        const msg = body ? (JSON.parse(body) as { id?: number; method: string }) : undefined;
        if (!msg || msg.id === undefined) {
          res.writeHead(202);
          return res.end();
        }
        const result =
          msg.method === "initialize"
            ? {
                protocolVersion: "2025-06-18",
                capabilities: { tools: {} },
                serverInfo: { name: "fake", version: "1" },
              }
            : msg.method === "tools/list"
              ? { tools: [{ name: "ping", description: "Ping", inputSchema: { type: "object" } }] }
              : {};
        return json(200, { jsonrpc: "2.0", id: msg.id, result });
      }
      json(404, { error: "not found" });
    });
    await new Promise<void>((ok) => service.listen(0, "127.0.0.1", ok));
    base = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
    try {
      s = await startServer(() => ({ text: "ok" }));
      expect(
        (
          await s.api("PUT", "/api/extensions/mcp", {
            name: "loop",
            projectId: null,
            transport: { type: "http", url: `${base}/mcp`, oauth: true, loopback: true },
          })
        ).status,
      ).toBe(200);
      const login = await s.api<{ authorizeUrl: string; manual?: boolean }>(
        "POST",
        "/api/extensions/mcp/loop/login",
        { origin: "https://rg.example.org" },
      );
      expect(login.status).toBe(200);
      expect(login.body.manual).toBe(true);
      // The return address is localhost on RedGiant's port, never the browser's own address.
      const redirect = new URL(login.body.authorizeUrl).searchParams.get("redirect_uri") ?? "";
      expect(redirect).toBe(
        `http://localhost:${process.env.REDGIANT_PORT ?? 7600}/api/extensions/oauth/callback`,
      );
      expect(registered.at(-1)?.redirect_uris).toEqual([redirect]);
      const state = new URL(login.body.authorizeUrl).searchParams.get("state") ?? "";
      const finish = (name: string, body: unknown) =>
        s?.api<{ error?: string; tools?: number }>(
          "POST",
          `/api/extensions/mcp/${name}/finish`,
          body,
        );

      // Wrong state, missing code, nothing at all, another server's name: all refused in words.
      const wrong = await finish("loop", { url: `${redirect}?code=SECRETCODE&state=nope` });
      expect(wrong?.status).toBe(400);
      expect(wrong?.body.error).toMatch(/not valid any more or has expired/);
      expect(JSON.stringify(wrong?.body)).not.toContain("SECRETCODE");
      expect((await finish("loop", { url: `${redirect}?state=${state}` }))?.body.error).toMatch(
        /no code/,
      );
      expect((await finish("loop", { url: "" }))?.status).toBe(400);
      expect((await finish("other", { url: `${redirect}?code=c&state=${state}` }))?.status).toBe(
        400,
      );

      // Too old: the sign-in is forgotten after fifteen minutes.
      const now = Date.now();
      const spy = vi.spyOn(Date, "now").mockReturnValue(now + 16 * 60_000);
      const late = await finish("loop", { url: `${redirect}?code=c&state=${state}` });
      spy.mockRestore();
      expect(late?.status).toBe(400);
      expect(late?.body.error).toMatch(/expired/);

      // A fresh sign-in, finished by the pasted address.
      const again = await s.api<{ authorizeUrl: string }>(
        "POST",
        "/api/extensions/mcp/loop/login",
        {
          origin: "https://rg.example.org",
        },
      );
      const st2 = new URL(again.body.authorizeUrl).searchParams.get("state") ?? "";
      const ok = await finish("loop", { url: `${redirect}?code=goodcode&state=${st2}` });
      expect(ok?.status).toBe(200);
      expect(ok?.body.tools).toBe(1);
      const status = await s.api<{ name: string; state: string }[]>(
        "GET",
        "/api/extensions/mcp/status",
      );
      expect(status.body).toEqual([expect.objectContaining({ name: "loop", state: "connected" })]);
    } finally {
      await new Promise((ok) => service.close(ok));
    }
  });
});
