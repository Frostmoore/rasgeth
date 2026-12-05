// The person's three switches, the per-agent exceptions with caps, and one confirmation per job
// (2026-12-03), as tables.
import type { AgentException, CriticalChoices, CriticalDetail } from "@redgiant/protocol";
import { describe, expect, it } from "vitest";
import {
  applyChoices,
  CriticalGrants,
  choiceAsks,
  criticalOf,
  DEFAULT_POLICY,
  evaluate,
  grantKey,
  namedByPerson,
  paymentAmount,
} from "../src/index.js";

const ON: CriticalChoices = { payments: true, secrets: true, protections: true };
const LINUX = { roots: ["/work/app"], home: "/home/ann" };

type Row = [
  label: string,
  level: "payments" | "secrets" | "protections",
  choices: Partial<CriticalChoices>,
  exception: AgentException | undefined,
  amount: number | undefined,
  spentToday: number | undefined,
  asks: boolean,
];
const ROWS: Row[] = [
  ["all on: payments ask", "payments", {}, undefined, 5, 0, true],
  ["all on: keys ask", "secrets", {}, undefined, undefined, 0, true],
  ["all on: protections ask", "protections", {}, undefined, undefined, 0, true],
  ["payments off", "payments", { payments: false }, undefined, 5, 0, false],
  [
    "payments off does not open keys",
    "secrets",
    { payments: false },
    undefined,
    undefined,
    0,
    true,
  ],
  ["keys off", "secrets", { secrets: false }, undefined, undefined, 0, false],
  ["protections off", "protections", { protections: false }, undefined, undefined, 0, false],
  ["agent may pay, no cap", "payments", {}, { payments: { allow: true } }, 9999, 0, false],
  [
    "agent may pay under both caps",
    "payments",
    {},
    { payments: { allow: true, perOperation: 100, perDay: 500 } },
    80,
    300,
    false,
  ],
  [
    "agent over the per-operation cap",
    "payments",
    {},
    { payments: { allow: true, perOperation: 100 } },
    120,
    0,
    true,
  ],
  [
    "agent over the daily cap",
    "payments",
    {},
    { payments: { allow: true, perDay: 500 } },
    80,
    450,
    true,
  ],
  [
    "agent at exactly the caps",
    "payments",
    {},
    { payments: { allow: true, perOperation: 100, perDay: 500 } },
    100,
    400,
    false,
  ],
  [
    "a cap and an amount that is not known",
    "payments",
    {},
    { payments: { allow: true, perOperation: 100 } },
    undefined,
    0,
    true,
  ],
  [
    "an exception that says no keeps the switch",
    "payments",
    {},
    { payments: { allow: false } },
    5,
    0,
    true,
  ],
  [
    "an exception that says no with the switch off",
    "payments",
    { payments: false },
    { payments: { allow: false } },
    5,
    0,
    false,
  ],
  ["agent may send keys", "secrets", {}, { secrets: true }, undefined, 0, false],
  ["agent may touch protections", "protections", {}, { protections: true }, undefined, 0, false],
  [
    "a payment exception does not open keys",
    "secrets",
    {},
    { payments: { allow: true } },
    undefined,
    0,
    true,
  ],
];

describe("the person's choices", () => {
  for (const [label, level, choices, exception, amount, spentToday, asks] of ROWS)
    it(`${asks ? "asks" : "does not ask"}: ${label}`, () => {
      expect(
        choiceAsks(level, { choices: { ...ON, ...choices }, exception, amount, spentToday }),
      ).toBe(asks);
    });

  it("never and always-ask hits are not touched by the switches", () => {
    const hits = criticalOf(
      { callId: "c", name: "bash", input: { command: "rm -rf /work/app" } },
      LINUX,
    );
    const off: CriticalChoices = { payments: false, secrets: false, protections: false };
    expect(applyChoices(hits, { choices: off, exception: { secrets: true } })).toHaveLength(1);
  });

  it("finds the amount a call names", () => {
    expect(paymentAmount({ amount: 12.5 })).toBe(12.5);
    expect(paymentAmount({ total: "7,50" })).toBe(7.5);
    expect(paymentAmount({ foo: 1 })).toBeUndefined();
    expect(paymentAmount(null)).toBeUndefined();
  });

  const pay = { callId: "c", name: "mcp__shop__place_order", input: { amount: 30 } };
  const settings = (over: Record<string, unknown> = {}) => ({
    ...DEFAULT_POLICY,
    roots: ["/work/app"],
    home: "/home/ann",
    critical: { choices: () => ON, ...over },
  });
  it("the policy asks with the defaults, then follows the switch and the exception", () => {
    expect(evaluate("auto", pay, settings()).critical).toEqual(["critical-payment"]);
    expect(
      evaluate("auto", pay, settings({ choices: () => ({ ...ON, payments: false }) })).critical,
    ).toEqual([]);
    const ex = (perOperation: number) =>
      settings({ exception: () => ({ payments: { allow: true, perOperation } }) });
    expect(evaluate("auto", pay, ex(50)).critical).toEqual([]);
    expect(evaluate("auto", pay, ex(10)).critical).toEqual(["critical-payment"]);
    // The daily total comes from the server's ledger.
    const day = settings({
      exception: () => ({ payments: { allow: true, perDay: 100 } }),
      spentToday: () => 80,
    });
    expect(evaluate("auto", pay, day).critical).toEqual(["critical-payment"]);
  });

  it("with the switch off the call is an ordinary request, not a yes", () => {
    const e = evaluate("manual", pay, settings({ choices: () => ({ ...ON, payments: false }) }));
    expect(e.critical).toEqual([]);
    expect(e.decision).toBe("ask");
  });
});

const del = (target: string): CriticalDetail => ({
  id: "critical-delete",
  action: "delete-project",
  target,
});
const disk = (
  target: string,
  action: "disk-format" | "disk-write" = "disk-format",
): CriticalDetail => ({
  id: "critical-delete",
  action,
  target,
});

describe("one confirmation per job", () => {
  it("the same target passes after one yes", () => {
    const g = new CriticalGrants();
    expect(g.has("s1", disk("/dev/sdb"))).toBe(false);
    g.grant("s1", [disk("/dev/sdb")]);
    expect(g.has("s1", disk("/dev/sdb"))).toBe(true);
    // Format, partition, write and its partitions are one disk.
    expect(g.has("s1", disk("/dev/sdb1"))).toBe(true);
    expect(g.has("s1", disk("/dev/sdb", "disk-write"))).toBe(true);
  });

  it("another target asks again", () => {
    const g = new CriticalGrants();
    g.grant("s1", [disk("/dev/sdb")]);
    expect(g.has("s1", disk("/dev/sdc"))).toBe(false);
    expect(g.has("s1", disk("/dev/sdbb"))).toBe(false);
    expect(g.has("s1", del("/work/other"))).toBe(false);
  });

  it("another conversation asks again", () => {
    const g = new CriticalGrants();
    g.grant("s1", [disk("/dev/sdb")]);
    expect(g.has("s2", disk("/dev/sdb"))).toBe(false);
  });

  it("expires at the end of the job", () => {
    const g = new CriticalGrants();
    g.grant("s1", [disk("/dev/sdb"), del("/work/old")]);
    g.end("s1");
    expect(g.has("s1", disk("/dev/sdb"))).toBe(false);
    expect(g.has("s1", del("/work/old"))).toBe(false);
  });

  it("a confirmed folder covers what is under it, not its neighbours", () => {
    const g = new CriticalGrants();
    g.grant("s1", [del("/work/old")]);
    expect(g.has("s1", del("/work/old/src"))).toBe(true);
    expect(g.has("s1", del("/work/older"))).toBe(false);
  });

  it("an action that names no target is never granted", () => {
    const g = new CriticalGrants();
    const bare: CriticalDetail = { id: "critical-delete", action: "disk-format" };
    g.grant("s1", [bare]);
    expect(g.has("s1", bare)).toBe(false);
    expect(grantKey(bare)).toBeUndefined();
  });

  it("a disk by its partitions and by Windows letters", () => {
    expect(grantKey(disk("/dev/nvme0n1p2"))).toEqual(grantKey(disk("/dev/nvme0n1")));
    expect(grantKey(disk("/dev/mmcblk0p1"))).toEqual(grantKey(disk("/dev/mmcblk0")));
    expect(grantKey(disk("D:"))).toEqual(grantKey(disk("d:")));
  });

  it("the policy lets a granted target pass and asks for the next one", () => {
    const g = new CriticalGrants();
    const s = {
      ...DEFAULT_POLICY,
      ...LINUX,
      critical: { granted: (d: CriticalDetail) => g.has("s1", d) },
    };
    const call = (command: string) => ({ callId: "c", name: "bash", input: { command } });
    expect(evaluate("auto", call("mkfs.ext4 /dev/sdb1"), s).critical).toEqual(["critical-delete"]);
    g.grant("s1", [disk("/dev/sdb1")]);
    expect(evaluate("auto", call("mkfs.ext4 /dev/sdb1"), s).critical).toEqual([]);
    expect(evaluate("auto", call("parted /dev/sdb mklabel gpt"), s).critical).toEqual([]);
    expect(evaluate("auto", call("mkfs.ext4 /dev/sdc1"), s).critical).toEqual(["critical-delete"]);
    g.end("s1");
    expect(evaluate("auto", call("mkfs.ext4 /dev/sdb1"), s).critical).toEqual(["critical-delete"]);
  });
});

describe("a target the person already named (2026-12-05)", () => {
  const NOW = 1_800_000_000_000;
  const MIN = 60_000;
  const projects = [
    { id: "prova-vecchia", name: "Prova Vecchia", path: "/work/prova-vecchia" },
    { id: "app", name: "App", path: "/work/app" },
    { id: "gemelli-a", name: "Gemelli", path: "/work/gemelli-a" },
    { id: "gemelli-b", name: "Gemelli", path: "/work/gemelli-b" },
  ];
  const say = (text: string, ago = MIN) => [{ text, ts: NOW - ago }];
  const detail = (
    action: CriticalDetail["action"],
    target: string | undefined,
    more: Partial<CriticalDetail> = {},
  ): CriticalDetail => ({
    id: "critical-delete",
    action,
    ...(target !== undefined && { target }),
    ...more,
  });
  const ok = (d: CriticalDetail, words: ReturnType<typeof say>, p = projects) =>
    namedByPerson(d, words, p, NOW) !== undefined;

  type Row = [string, CriticalDetail, ReturnType<typeof say>, boolean];
  const ROWS: Row[] = [
    // a whole project
    [
      "project by its id",
      detail("delete-project", "/work/prova-vecchia"),
      say("cancella il progetto prova-vecchia"),
      true,
    ],
    [
      "project by its name, any case",
      detail("delete-project", "/work/prova-vecchia"),
      say("Elimina Prova Vecchia"),
      true,
    ],
    [
      "project by its folder",
      detail("delete-project", "/work/prova-vecchia"),
      say("rimuovi /work/prova-vecchia"),
      true,
    ],
    [
      "in English",
      detail("delete-project", "/work/prova-vecchia"),
      say("please delete prova-vecchia."),
      true,
    ],
    [
      "another project's name",
      detail("delete-project", "/work/prova-vecchia"),
      say("cancella il progetto app"),
      false,
    ],
    [
      "a longer name that contains it",
      detail("delete-project", "/work/app"),
      say("cancella app-vecchia"),
      false,
    ],
    [
      "a folder inside the named one",
      detail("delete-project", "/work/app"),
      say("cancella /work/app/src"),
      false,
    ],
    [
      "two projects with that name",
      detail("delete-project", "/work/gemelli-a"),
      say("cancella Gemelli"),
      false,
    ],
    [
      "two projects, but the folder is said",
      detail("delete-project", "/work/gemelli-a"),
      say("cancella /work/gemelli-a"),
      true,
    ],
    [
      "a call whose folder is no project of the server",
      detail("delete-project", "/work/altro"),
      say("cancella altro"),
      false,
    ],
    [
      "no deletion word",
      detail("delete-project", "/work/prova-vecchia"),
      say("il progetto prova-vecchia è vecchio"),
      false,
    ],
    [
      "a doubt in the words",
      detail("delete-project", "/work/prova-vecchia"),
      say("non cancellare prova-vecchia"),
      false,
    ],
    [
      "a question to wait on",
      detail("delete-project", "/work/prova-vecchia"),
      say("aspetta, cancella prova-vecchia?"),
      false,
    ],
    // a database
    [
      "database by its name",
      detail("db-drop", "clienti_test"),
      say("droppa il database clienti_test"),
      true,
    ],
    [
      "another database",
      detail("db-drop", "clienti"),
      say("droppa il database clienti_test"),
      false,
    ],
    ["database name too short", detail("db-drop", "db"), say("drop db"), false],
    // a folder
    [
      "a folder by its whole path",
      detail("delete-important", "/home/ann/Documenti/vecchi"),
      say("elimina /home/ann/Documenti/vecchi"),
      true,
    ],
    [
      "a folder by its name only",
      detail("delete-important", "/home/ann/Documenti/vecchi"),
      say("elimina vecchi"),
      false,
    ],
    [
      "a Windows folder, other case and slashes",
      detail("delete-important", "C:\\Users\\Ann\\Vecchi"),
      say("cancella c:/users/ann/vecchi"),
      true,
    ],
    ["a relative target", detail("delete-important", "vecchi"), say("cancella vecchi"), false],
    // never lifted
    ["the home", detail("delete-home", "/home/ann"), say("cancella /home/ann"), false],
    ["a disk", detail("delete-disk", "/dev/sdb"), say("cancella /dev/sdb"), false],
    ["a disk format", detail("disk-format", "/dev/sdb"), say("formatta /dev/sdb"), false],
    [
      "a repository's history",
      detail("delete-git", "/work/app/.git"),
      say("cancella /work/app/.git"),
      false,
    ],
    ["an unresolved variable", detail("delete-variable", "$DIR"), say("cancella $DIR"), false],
    [
      "the inside of a project",
      detail("delete-project", "/work/app", { inside: true }),
      say("cancella app"),
      false,
    ],
    [
      "on another machine",
      detail("delete-project", "/work/app", { machine: "nas" }),
      say("cancella app"),
      false,
    ],
    ["a payment", detail("pay-tool", "app"), say("cancella app"), false],
    ["a secret leaving", detail("secret-send", "app"), say("cancella app"), false],
    ["a protection", detail("protect-delete", "/work/app"), say("cancella /work/app"), false],
    ["no target", detail("delete-project", undefined), say("cancella app"), false],
    // whose words, how recent, how long
    ["nothing said", detail("delete-project", "/work/app"), [], false],
    ["too old", detail("delete-project", "/work/app"), say("cancella app", 31 * MIN), false],
    [
      "from the future",
      detail("delete-project", "/work/app"),
      say("cancella app", -10 * MIN),
      false,
    ],
    [
      "a pasted long text",
      detail("delete-project", "/work/app"),
      say(`cancella app ${"x ".repeat(300)}`),
      false,
    ],
    ["a quoted message", detail("delete-project", "/work/app"), say("> cancella app"), false],
    ["a code block", detail("delete-project", "/work/app"), say("```\nrm -rf app\n```"), false],
    [
      "a forwarded message",
      detail("delete-project", "/work/app"),
      say("messaggio inoltrato: cancella app"),
      false,
    ],
  ];
  it.each(ROWS)("%s", (_label, d, words, want) => {
    expect(ok(d, words)).toBe(want);
  });

  it("only the last two messages count", () => {
    const d = detail("delete-project", "/work/app");
    const words = [
      { text: "cancella app", ts: NOW - 5 * MIN },
      { text: "ok", ts: NOW - 3 * MIN },
      { text: "grazie", ts: NOW - 1 * MIN },
    ];
    expect(ok(d, words)).toBe(false);
    expect(ok(d, words.slice(1))).toBe(false);
    expect(ok(d, [words[0] as (typeof words)[number], words[1] as (typeof words)[number]])).toBe(
      true,
    );
  });

  it("says what it matched and what the person wrote, for the log", () => {
    const r = namedByPerson(
      detail("delete-project", "/work/prova-vecchia"),
      say("cancella il progetto prova-vecchia"),
      projects,
      NOW,
    );
    expect(r).toEqual({ matched: "prova-vecchia", quote: "cancella il progetto prova-vecchia" });
  });
});

describe("the policy with what the person named", () => {
  it("lets a named deletion through, says so, and keeps asking when nothing was named", () => {
    const call = { callId: "c", name: "bash", input: { command: "rm -rf /work/app" } };
    const base = { ...DEFAULT_POLICY, ...LINUX };
    expect(evaluate("auto", call, base).critical).toEqual(["critical-delete"]);
    const named = {
      ...base,
      critical: { named: (d: CriticalDetail) => (d.target === "/work/app" ? "named" : undefined) },
    };
    const e = evaluate("auto", call, named);
    expect(e.critical).toEqual([]);
    expect(e.granted).toBe(true);
    expect(e.named).toEqual(["named"]);
    const other = { ...base, critical: { named: () => undefined } };
    expect(evaluate("auto", call, other).critical).toEqual(["critical-delete"]);
  });

  it("never lifts the never level", () => {
    const call = { callId: "c", name: "bash", input: { command: "rm -rf /" } };
    const s = { ...DEFAULT_POLICY, ...LINUX, critical: { named: () => "named" } };
    expect(evaluate("auto", call, s).decision).toBe("deny");
  });
});
