// 3.19, phase 1: the Dart app (apps/companion) against this real server. The app side is
// `apps/companion/test/e2e_real_server_test.dart`, run by `RG_APP_E2E_CMD` (Flutter is not on the
// usual test machines), e.g. in the companion's build image with node mounted:
//   REDGIANT_DOCKER_TESTS=1 RG_APP_E2E_CMD="flutter test test/e2e_real_server_test.dart" \
//     vitest run --config vitest.docker.config.ts packages/server/test/app-node-dart.docker.test.ts
// The server pairs the app (device token, no code), the app dials /nodes in link mode, and node
// tools run commands and files on it; the app then unpairs.
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { NodesState } from "@redgiant/protocol";
import { describe, expect, it } from "vitest";
import { startServer } from "./helpers.js";

const cmd = process.env.RG_APP_E2E_CMD;

async function until<T>(
  f: () => Promise<T | undefined | false> | T | undefined | false,
  ms = 60_000,
) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v as T;
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 100));
  }
}

describe.skipIf(!cmd || process.env.REDGIANT_DOCKER_TESTS !== "1")("the Dart app as a node", () => {
  it("is paired, answers commands and files, and unpairs", async () => {
    const s = await startServer(
      [{ text: "OK" }],
      {},
      { nodes: { hostName: "severino", reconnectMs: [60], waitMs: 3000, pollMs: 0 } },
    );
    const dir = await mkdtemp(join(tmpdir(), "rg-app-e2e-"));
    const done = join(dir, "done");
    let out = "";
    try {
      const dev = await s.core.devices.create("me", { name: "E2E app", platform: "linux" });
      const child = spawn("bash", ["-lc", cmd as string], {
        cwd: resolve(process.cwd(), "apps/companion"),
        env: { ...process.env, RG_E2E_URL: s.url, RG_E2E_TOKEN: dev.token, RG_E2E_DONE: done },
      });
      child.stdout.on("data", (d) => (out += String(d)));
      child.stderr.on("data", (d) => (out += String(d)));
      const exited = new Promise<number>((ok) => child.on("exit", (c) => ok(c ?? -1)));
      try {
        const app = await until(async () => {
          const st = (await s.api<NodesState>("GET", "/api/nodes")).body;
          const k = st.tree.children[0];
          return k && s.core.nodes.isOnline(k.fingerprint) ? k : undefined;
        });
        expect(app.app).toMatchObject({ platform: "linux", abilities: ["exec", "fs"] });
        await s.core.nodes.poll("me", app.fingerprint);
        const known = (await s.core.nodes.known("me")).find(
          (n) => n.fingerprint === app.fingerprint,
        );
        expect(known?.online).toBe(true);
        const ws = await s.core.nodeWorkspace(
          "me",
          { fingerprint: app.fingerprint, name: app.name },
          "e2e",
        );
        // Files: written and read back through the app, into its own home.
        await ws.writeText("e2e/hello.txt", "ciao dall'app è ü 日本\n");
        expect(await ws.readText("e2e/hello.txt")).toBe("ciao dall'app è ü 日本\n");
        expect(await ws.exists("e2e/hello.txt")).toBe(true);
        expect(await ws.isFile("e2e")).toBe(false);
        expect(await ws.glob("e2e/*.txt")).toEqual(["e2e/hello.txt"]);
        // Commands: output, exit code, the folder, a timeout and a stop.
        const r = await ws.exec("cat e2e/hello.txt; echo err >&2; exit 4", { timeoutMs: 20_000 });
        expect(r.stdout).toContain("ciao dall'app è ü 日本");
        expect(r.stderr.trim()).toBe("err");
        expect(r.exitCode).toBe(4);
        const slow = await ws.exec("sleep 30", { timeoutMs: 1000 });
        expect(slow.timedOut).toBe(true);
        const ac = new AbortController();
        const stopped = ws.exec("sleep 30", { timeoutMs: 60_000, signal: ac.signal });
        setTimeout(() => ac.abort(), 500);
        await expect(stopped).rejects.toThrow();
        // What wrecks a computer is refused by the app itself.
        await expect(ws.exec("rm -rf /", { timeoutMs: 5000 })).rejects.toThrow(
          /refused|Never done/,
        );
        await writeFile(done, "x");
        expect(await exited).toBe(0);
        // Unpaired by the app when its switch went off.
        await until(
          async () =>
            (await s.api<NodesState>("GET", "/api/nodes")).body.tree.children.length === 0,
        );
      } finally {
        await writeFile(done, "x").catch(() => {});
        child.kill("SIGKILL");
      }
    } catch (e) {
      console.log(out);
      throw e;
    } finally {
      await rm(dir, { recursive: true, force: true });
      await s.close();
    }
  }, 240_000);
});
