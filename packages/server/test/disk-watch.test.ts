// p3.20.9: the size of each project and the warning when it grows too big: the decisions as a table, and the whole
// path (measure, settings, one notice on every channel, the size in the project's list) on a fake clock.
import { afterEach, describe, expect, it } from "vitest";
import {
  biggestFolders,
  cleanWarnSettings,
  DEFAULT_DISK_WARN,
  decideCrossing,
  fmtSize,
  parseDu,
  projectStepGb,
} from "../src/disk-watch.js";
import { startServer } from "./helpers.js";

const GB = 1024 ** 3;

describe("decideCrossing: one warning per crossing, again only after a big step", () => {
  const step = 25;
  const cases: [string, number, number | null, boolean, number | null][] = [
    // name, value, last, warns, last after
    ["under the line, nothing told", 30, null, false, null],
    ["crosses the line: told", 52, null, true, 52],
    ["still over, same size: quiet", 52, 52, false, 52],
    ["grew a little: quiet", 70, 52, false, 52],
    ["grew a big step: told again", 77, 52, true, 77],
    ["just under the line: still remembered (no flapping)", 47, 52, false, 52],
    ["well under: forgotten", 40, 52, false, null],
    ["crosses again after being forgotten: told", 55, null, true, 55],
  ];
  it.each(cases)("%s", (_n, value, last, warn, after) => {
    expect(decideCrossing({ value, threshold: 50, step, last })).toEqual({ warn, last: after });
  });

  it("the step is half the threshold, five at the least", () => {
    expect(projectStepGb(50)).toBe(25);
    expect(projectStepGb(5)).toBe(5);
    expect(projectStepGb(200)).toBe(100);
  });
});

describe("the measure's words", () => {
  const du = [
    "300\t/p/a",
    `${75 * 1024 * 1024}\t/p/.worktrees/agent_x/target`,
    `${76 * 1024 * 1024}\t/p/.worktrees/agent_x`,
    `${150 * 1024 * 1024}\t/p/.worktrees`,
    `${50 * 1024 * 1024}\t/p/.worktrees/agent_y/target`,
    `${51 * 1024 * 1024}\t/p/.worktrees/agent_y`,
    `${160 * 1024 * 1024}\t/p`,
  ].join("\n");

  it("reads du and names the biggest folders, the most specific ones", () => {
    const { total, entries } = parseDu(du, "/p");
    expect(total).toBe(160 * 1024 ** 3);
    const top = biggestFolders(entries);
    expect(top.map((f) => f.rel)).toEqual([
      ".worktrees/agent_x/target",
      ".worktrees/agent_y/target",
      "a",
    ]);
  });

  it("sizes in words and settings kept in range", () => {
    expect(fmtSize(73 * GB)).toBe("73 GB");
    expect(fmtSize(2.4 * GB)).toBe("2.4 GB");
    expect(fmtSize(640 * 1024 ** 2)).toBe("640 MB");
    expect(cleanWarnSettings(undefined)).toEqual(DEFAULT_DISK_WARN);
    expect(cleanWarnSettings({ projectGb: 7000, diskPct: 10 })).toEqual({
      projectGb: 1000,
      diskPct: 50,
    });
    expect(cleanWarnSettings({ projectGb: "x", diskPct: 90 })).toEqual({
      projectGb: 50,
      diskPct: 90,
    });
  });
});

type Server = Awaited<ReturnType<typeof startServer>>;
let s: Server | undefined;
afterEach(async () => {
  await s?.close();
  s = undefined;
});

describe("the watch, on a fake clock", () => {
  it("measures, tells once on every channel, shows the size, tells again after a big step", async () => {
    let clock = 1_000_000;
    let bytes = 30 * GB;
    let diskPct = 40;
    let measures = 0;
    s = await startServer(
      () => ({ text: "ok" }),
      {},
      {
        diskWatch: {
          now: () => clock,
          everyMs: 30 * 60_000,
          measure: async () => {
            measures++;
            return {
              total: bytes,
              entries: [
                { rel: ".worktrees/agent_x/target", bytes: bytes * 0.6 },
                { rel: ".worktrees/agent_y/target", bytes: bytes * 0.3 },
                { rel: "src", bytes: 1024 },
              ],
            };
          },
          disk: async () => ({ pct: diskPct, freeBytes: 50 * GB }),
        },
      },
    );
    const project = (await s.api<{ id: string }>("POST", "/api/projects", { name: "Jrpg" })).body;
    const page: string[] = [];
    const chats: string[] = [];
    s.core.onNotice((_o, text) => {
      page.push(text);
      return true;
    });
    s.core.notify = async (_o, text) => {
      chats.push(text);
      return undefined;
    };
    const sizeShown = async () =>
      (
        await s?.api<{ id: string; sizeBytes?: number; sizeTop?: { path: string }[] }[]>(
          "GET",
          "/api/projects",
        )
      )?.body.find((p) => p.id === project.id);

    // Before the first measure, no size.
    expect((await sizeShown())?.sizeBytes).toBeUndefined();

    await s.core.diskWatch.tick();
    expect((await sizeShown())?.sizeBytes).toBe(30 * GB);
    expect(page).toHaveLength(0);

    // Crosses the default 50 GB: one notice on the page and in the chats, with the biggest folders.
    clock += 31 * 60_000;
    bytes = 80 * GB;
    await s.core.diskWatch.tick();
    expect(page).toHaveLength(1);
    expect(chats).toHaveLength(1);
    expect(page[0]).toContain("Jrpg");
    expect(page[0]).toContain(".worktrees/agent_x/target 48 GB");
    expect((await sizeShown())?.sizeTop?.[0]?.path).toBe(".worktrees/agent_x/target");

    // The same size, or a small growth: not again; and not measured again before its time.
    const before = measures;
    await s.core.diskWatch.tick();
    expect(measures).toBe(before);
    clock += 31 * 60_000;
    bytes = 90 * GB;
    await s.core.diskWatch.tick();
    expect(page).toHaveLength(1);

    // Another big step (25 GB over the 80 told): again.
    clock += 31 * 60_000;
    bytes = 110 * GB;
    await s.core.diskWatch.tick();
    expect(page).toHaveLength(2);

    // The disk passing its line: one notice, then quiet.
    clock += 31 * 60_000;
    diskPct = 88;
    await s.core.diskWatch.tick();
    expect(page).toHaveLength(3);
    expect(page[2]).toContain("88%");
    clock += 31 * 60_000;
    await s.core.diskWatch.tick();
    expect(page).toHaveLength(3);
  });

  it("the person's threshold is theirs: a higher one stays quiet", async () => {
    const clock = 5_000_000;
    s = await startServer(
      () => ({ text: "ok" }),
      {},
      {
        diskWatch: {
          now: () => clock,
          measure: async () => ({ total: 80 * GB, entries: [] }),
          disk: async () => ({ pct: 10, freeBytes: 1 }),
        },
      },
    );
    await s.api("POST", "/api/projects", { name: "Big" });
    const set = (await s.api<{ projectGb: number }>("PUT", "/api/disk-warning", { projectGb: 100 }))
      .body;
    expect(set.projectGb).toBe(100);
    expect((await s.api("GET", "/api/disk-warning")).body).toEqual({ projectGb: 100, diskPct: 85 });
    const page: string[] = [];
    s.core.onNotice((_o, text) => {
      page.push(text);
      return true;
    });
    await s.core.diskWatch.tick();
    expect(page).toHaveLength(0);
  });
});
