// Background commands (p3.3.1, the user: «Certo che li deve eseguire»): `bash` with
// `background: true` starts a command that keeps running (a dev server, a watcher, a long build)
// and answers at once with its id; `bash_output` reads what it wrote since the last look, waits
// for a text to appear, says how it is, or stops it. They run where `bash` runs and as it runs
// (the workspace's shell, the agents' environment without secrets, the same approvals), with a
// limit per conversation, their output in a file with a ceiling, and they are stopped with
// their whole tree when the conversation's sub-agent ends or RedGiant stops. The host records
// their start and end as events, so the page draws them and a restart marks them interrupted.

import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Tool, ToolContext } from "@redgiant/agent";
import { z } from "zod";
import { describe, type ModelProfile } from "./profiles.js";
import { truncateMiddle } from "./text.js";
import type { ExecOptions, ExecResult, RemoteProc, Workspace } from "./workspace.js";

export type CommandStatus = "running" | "done" | "failed" | "stopped" | "interrupted";

export interface BackgroundCommand {
  id: string;
  sessionId: string;
  command: string;
  /** The log (absolute): `<workspace>/.redgiant/commands/<id>.log`. */
  file: string;
  /** The same, relative to the workspace (the agent can read it with read_file). */
  path: string;
  /** Where it runs (the workspace's folder). */
  cwd: string;
  /** Who started it, in words (agent, kind, conversation). */
  by: string;
  startedAt: string;
  endedAt?: string;
  status: CommandStatus;
  exitCode: number | null;
  pid?: number;
  /** A command on another machine: the process there (never `pid`, which is a local one). */
  remote?: RemoteProc;
  /** The tool call that started it. */
  callId?: string;
  /** Why it ended the way it did, when the exit code does not say (stopped by the person, connection lost). */
  reason?: string;
  /** The agent asked to be woken (2026-12-07): on its exit, and on lines matching `pattern`. */
  wake?: WakeRequest;
}

/** What an agent asks when it starts a command it will not wait for. */
export interface WakeRequest {
  /** Wake on a clean exit too (a failed one always wakes). */
  onExit: boolean;
  /** A regular expression (case-insensitive) on the output's lines. */
  pattern?: string | undefined;
}

/** Reads a wake request from a tool's input; an invalid pattern is an error text. */
export function wakeRequestOf(i: {
  wake_on_exit?: boolean | undefined;
  wake_on_lines?: string | undefined;
}): { wake?: WakeRequest; error?: string } {
  const pattern = i.wake_on_lines?.trim();
  if (pattern) {
    try {
      new RegExp(pattern, "i");
    } catch (err) {
      return {
        error: `wake_on_lines is not a valid regular expression: ${(err as Error).message}`,
      };
    }
    if (pattern.length > 200) return { error: "wake_on_lines: at most 200 characters." };
  }
  if (!pattern && !i.wake_on_exit) return {};
  return { wake: { onExit: i.wake_on_exit === true, ...(pattern && { pattern }) } };
}

/** The input fields every command tool offers for waking (same words everywhere). */
export const WAKE_INPUT = {
  wake_on_exit: { type: "boolean" },
  wake_on_lines: { type: "string" },
} as const;

/** Where a command's start and end are recorded (the server: events in the conversation). */
export interface BackgroundEvents {
  started(c: BackgroundCommand, ctx: ToolContext): Promise<void> | void;
  ended(c: BackgroundCommand, ctx: ToolContext): Promise<void> | void;
  /** The process on the other machine is known (once per command): recorded, to stop it after a restart. */
  remote?(c: BackgroundCommand, proc: RemoteProc, ctx: ToolContext): Promise<void> | void;
}

export interface BackgroundOptions {
  events?: BackgroundEvents;
  /** Who started it, in words, for the log's header. */
  who?: (ctx: ToolContext) => string;
  /** Running at once in one conversation (default 4). */
  maxPerSession?: number;
  /** The log's ceiling: past it the oldest half of the lines goes (default 8 MB). */
  maxBytes?: number;
  /** A command never runs longer than this (default 24 hours). */
  maxMs?: number;
  /**
   * The person's limits (G36.16), read when a command starts; they win over the fixed ones above.
   * `null` is no limit: any number at once, a run until stopped, a log that keeps everything.
   */
  limits?: (ownerId: string) => BackgroundLimits;
  now?: () => Date;
  /** New complete output lines of a command that has a `wake.pattern` (the host decides what to do). */
  onLines?: (c: BackgroundCommand, lines: string[], ctx: ToolContext) => void;
  /**
   * The agent read a command that had already ended (its status says how it ended): the host
   * need not wake it for that end (2026-12-11).
   */
  onEndSeen?: (c: BackgroundCommand, ctx: ToolContext) => void;
  /** How long a foreground command holds the turn before it moves (default `FOREGROUND_LIMIT_MS`). */
  foregroundMs?: number;
  /** How long `stop` waits for the command to confirm its end (default 8 s). */
  stopWaitMs?: number;
}

export interface BackgroundLimits {
  maxPerSession: number | null;
  maxMs: number | null;
  maxBytes: number | null;
}

interface Live {
  c: BackgroundCommand;
  ctx: ToolContext;
  stop: AbortController;
  done: Promise<void>;
  started: number;
  /** A line not yet ended, per stream. */
  partial: { out: string; err: string };
  bytes: number;
  /** Where the agent's next plain read starts (an output line's number). */
  cursor: number;
  stoppedByHand: boolean;
  /** Its end was written (once). */
  finished?: boolean;
  /** The start event is written: from here a remote process is recorded as soon as it is known. */
  announced?: boolean;
  /** The log's ceiling when it started (null: none). */
  maxBytes: number | null;
}

export class BackgroundLimitError extends Error {}

/**
 * A foreground command (bash, ssh_run, node_run) still running after this long moves to the
 * background by itself (2026-12-07: a `sleep` loop held the conversation for ten minutes and the
 * person could not ask anything). One constant for every command tool.
 */
export const FOREGROUND_LIMIT_MS = 45_000;

/** A command already running in the foreground, taken over by the background machinery. */
interface Adopted {
  done: Promise<ExecResult>;
  stop: AbortController;
  /** What it wrote before the move. */
  replay: { out: string; err: string };
  /** From now on its output goes here. */
  redirect(f: (text: string, stream: "out" | "err") => void): void;
  pid(): number | undefined;
  /** The process on another machine, when it is known already. */
  remote?(): RemoteProc | undefined;
  /** From now on a remote process is told here. */
  onRemote?(f: (proc: RemoteProc) => void): void;
  startedAt: Date;
}

/** What `runUntil` returns: the command ended, or it went on in the background. */
export type ForegroundOutcome<R extends ExecResult> =
  | {
      kind: "done";
      r: R;
      /** It could not move (the conversation's limit) and was stopped at its time. */
      forced?: boolean;
    }
  | { kind: "moved"; c: BackgroundCommand; soFar: string; afterMs: number };

/** The answer of a command tool whose foreground command moved to the background by itself. */
export function movedText(
  m: { c: BackgroundCommand; soFar: string; afterMs: number },
  where = "",
): string {
  const { c, soFar } = m;
  const secs = Number((m.afterMs / 1000).toFixed(1));
  return [
    `Still running${where} after ${secs} s, so it moved to the background as ${c.id} (the conversation is free: it does not wait for it).`,
    `Its output so far:\n${soFar ? truncateMiddle(soFar, 4_000) : "(nothing yet)"}`,
    `Every line is logged with its time in ${c.path}. Check it with bash_output {"id": "${c.id}"} (new lines), wait for a text with wait_for, stop it with stop: true. Check when the person asks or between other work; never wait for it with a sleep loop.`,
  ].join("\n");
}

/** Per stream, what a foreground command's output keeps in memory before the move. */
const FOREGROUND_CAP = 4 * 1024 * 1024;

// ---------------------------------------------------------------- The log

/**
 * The log of a background command, made to be read by people and by programs:
 *
 *   # command  cmd_ab12cd34ef
 *   # started  2026-11-07 15:03:12.000 +01:00
 *   # folder   /data/workspaces/me/demo
 *   # by       Coder (agent agent_1a2b), conversation sess_3c4d
 *   # run      npm run dev
 *   [15:03:12.481 +0.481s] out  > vite
 *   [15:03:12.900 +0.900s] err  warning: ...
 *   # ended    2026-11-07 15:05:00.120 +01:00  exit 0  after 108.120 s  (done)
 *
 * Every line has its clock time and its time since the start; `out` and `err` keep stdout and
 * stderr apart. Past the ceiling the oldest lines go and `# dropped <n> older lines` says so.
 */
const two = (n: number, w = 2) => String(n).padStart(w, "0");
export function clockOf(d: Date): string {
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}.${two(d.getMilliseconds(), 3)}`;
}
export function stampOf(d: Date): string {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${clockOf(d)} ${sign}${two(Math.floor(Math.abs(off) / 60))}:${two(Math.abs(off) % 60)}`;
}

export interface LogLine {
  /** Its number among the output lines, from 1 (dropped ones counted). */
  n: number;
  clock: string;
  /** Seconds since the start. */
  at: number;
  stream: "out" | "err";
  text: string;
}

export interface ParsedLog {
  id?: string;
  started?: string;
  folder?: string;
  by?: string;
  command?: string;
  ended?: { stamp: string; exit: number | null; seconds: number; status: string };
  dropped: number;
  lines: LogLine[];
}

const LINE = /^\[(\d\d:\d\d:\d\d\.\d{3}) \+(\d+(?:\.\d+)?)s\] (out|err) {1,2}(.*)$/;

export function parseLog(text: string): ParsedLog {
  const log: ParsedLog = { dropped: 0, lines: [] };
  let n = 0;
  for (const raw of text.split("\n")) {
    const m = raw.match(LINE);
    if (m) {
      n++;
      log.lines.push({
        n: n + log.dropped,
        clock: m[1] as string,
        at: Number(m[2]),
        stream: m[3] as "out" | "err",
        text: m[4] ?? "",
      });
      continue;
    }
    const h = raw.match(/^# (\w+)\s+(.*)$/);
    if (!h) continue;
    const [, key, value] = h as unknown as [string, string, string];
    if (key === "command") log.id = value;
    else if (key === "started") log.started = value;
    else if (key === "folder") log.folder = value;
    else if (key === "by") log.by = value;
    else if (key === "run") log.command = value;
    else if (key === "dropped") log.dropped = Number(value.match(/^\d+/)?.[0] ?? 0);
    else if (key === "ended") {
      const e = value.match(/^(.*?)\s+exit (\S+)\s+after ([\d.]+) s\s+\((\w+)\)/);
      if (e)
        log.ended = {
          stamp: e[1] as string,
          exit: e[2] === "none" ? null : Number(e[2]),
          seconds: Number(e[3]),
          status: e[4] as string,
        };
    }
  }
  return log;
}

/** A time filter: "+30" / "30s" (seconds since the start) or "15:04:10" (clock). */
export function secondsOf(when: string, log: ParsedLog): number | undefined {
  const w = when.trim();
  const rel = w.match(/^\+?(\d+(?:\.\d+)?)s?$/);
  if (rel) return Number(rel[1]);
  const clock = w.match(/^(\d{1,2}):(\d\d)(?::(\d\d(?:\.\d+)?))?$/);
  const start = log.started?.match(/ (\d\d):(\d\d):(\d\d\.\d+)/);
  if (!clock || !start) return undefined;
  const sec = (h: string, m: string, x?: string) =>
    Number(h) * 3600 + Number(m) * 60 + Number(x ?? 0);
  let d =
    sec(clock[1] as string, clock[2] as string, clock[3]) -
    sec(start[1] as string, start[2] as string, start[3]);
  if (d < -60) d += 24 * 3600;
  return d;
}

export interface LogQuery {
  /** From this output line (its number). */
  from?: number;
  /** At most this many lines (default 200); with `tail`, the last ones. */
  lines?: number;
  tail?: boolean;
  grep?: string;
  stream?: "out" | "err";
  since?: string;
  until?: string;
}

/** Lines that look like problems (errors first). */
const ERROR =
  /\b(error|errors|failed|failure|fatal|exception|traceback|panic|cannot|unable to)\b|ERR!/i;
const WARNING = /\b(warn|warning|deprecated)\b/i;

export function queryLog(log: ParsedLog, q: LogQuery): LogLine[] {
  const since = q.since ? secondsOf(q.since, log) : undefined;
  const until = q.until ? secondsOf(q.until, log) : undefined;
  const re = q.grep ? textMatcher(q.grep) : undefined;
  let lines = log.lines.filter(
    (l) =>
      (q.from === undefined || l.n >= q.from) &&
      (!q.stream || l.stream === q.stream) &&
      (since === undefined || l.at >= since) &&
      (until === undefined || l.at <= until) &&
      (!re || re(l.text)),
  );
  const max = q.lines ?? 200;
  if (lines.length > max) lines = q.tail ? lines.slice(-max) : lines.slice(0, max);
  return lines;
}

export function textMatcher(pattern: string): (t: string) => boolean {
  if (/^\/.+\/[a-z]*$/.test(pattern)) {
    const at = pattern.lastIndexOf("/");
    const re = new RegExp(pattern.slice(1, at), pattern.slice(at + 1));
    return (t) => re.test(t);
  }
  const low = pattern.toLowerCase();
  return (t) => t.toLowerCase().includes(low);
}

export const formatLines = (lines: LogLine[]) =>
  lines.map((l) => `${l.n}  [${l.clock} +${l.at.toFixed(3)}s] ${l.stream}  ${l.text}`).join("\n");

/** Lines, streams, problems and the last activity, in a few lines. */
export function summarizeLog(log: ParsedLog, now = new Date()): string {
  const err = log.lines.filter((l) => l.stream === "err").length;
  const errors = log.lines.filter((l) => ERROR.test(l.text));
  const warnings = log.lines.filter((l) => !ERROR.test(l.text) && WARNING.test(l.text));
  const last = log.lines.at(-1);
  const startMs = log.started
    ? Date.parse(log.started.replace(" ", "T").replace(/ ([+-]\d\d:\d\d)$/, "$1"))
    : NaN;
  const quiet =
    last && Number.isFinite(startMs) && !log.ended
      ? ` (${Math.max(0, Math.round((now.getTime() - startMs) / 1000 - last.at))} s ago)`
      : "";
  return [
    `${log.lines.length + log.dropped} lines (${err} on stderr${log.dropped ? `, ${log.dropped} oldest dropped` : ""}); ${errors.length} look like errors, ${warnings.length} like warnings.`,
    last
      ? `Last activity: line ${last.n} at ${last.clock} (+${last.at.toFixed(1)} s)${quiet}.`
      : "No output yet.",
    ...errors.slice(-5).map((l) => `  error? ${l.n} [${l.clock}] ${l.text.slice(0, 200)}`),
    ...warnings.slice(-3).map((l) => `  warning? ${l.n} [${l.clock}] ${l.text.slice(0, 200)}`),
  ].join("\n");
}

// ---------------------------------------------------------------- The commands

export class BackgroundCommands {
  private readonly live = new Map<string, Live>();
  private readonly maxPerSession: number;
  private readonly maxBytes: number;
  private readonly maxMs: number;
  private readonly now: () => Date;

  constructor(private readonly o: BackgroundOptions = {}) {
    this.maxPerSession = o.maxPerSession ?? 4;
    this.maxBytes = o.maxBytes ?? 8 * 1024 * 1024;
    this.maxMs = o.maxMs ?? 24 * 60 * 60 * 1000;
    this.now = o.now ?? (() => new Date());
  }

  /** The limits for a conversation's owner: the person's (G36.16), or the fixed ones. */
  limitsFor(ownerId: string): BackgroundLimits {
    return (
      this.o.limits?.(ownerId) ?? {
        maxPerSession: this.maxPerSession,
        maxMs: this.maxMs,
        maxBytes: this.maxBytes,
      }
    );
  }

  /** Starts a command; it runs until it ends, is stopped, or its conversation's work ends. */
  async start(
    ws: Workspace,
    command: string,
    ctx: ToolContext,
    from?: Adopted,
    wake?: WakeRequest,
  ): Promise<BackgroundCommand> {
    const limits = this.limitsFor(ctx.ownerId);
    const running = this.list(ctx.sessionId).filter((c) => c.status === "running");
    if (limits.maxPerSession !== null && running.length >= limits.maxPerSession)
      throw new BackgroundLimitError(
        `${running.length} background commands are already running in this conversation (${running.map((c) => c.id).join(", ")}); the person's limit is ${limits.maxPerSession}. Stop one with bash_output (stop: true) first.`,
      );
    const id = `cmd_${randomUUID().replace(/-/g, "").slice(0, 10)}`;
    const path = `.redgiant/commands/${id}.log`;
    const dir = join(ws.root, ".redgiant", "commands");
    const file = join(dir, `${id}.log`);
    mkdirSync(dir, { recursive: true });
    const at = from?.startedAt ?? this.now();
    const by = this.o.who?.(ctx) ?? `agent ${ctx.agentId ?? "-"}, conversation ${ctx.sessionId}`;
    const c: BackgroundCommand = {
      id,
      sessionId: ctx.sessionId,
      command,
      file,
      path,
      cwd: ws.root,
      by,
      startedAt: at.toISOString(),
      status: "running",
      exitCode: null,
      ...(ctx.callId && { callId: ctx.callId }),
      ...(wake && { wake }),
    };
    const header = [
      `# command  ${id}`,
      `# started  ${stampOf(at)}`,
      `# folder   ${ws.root}`,
      `# by       ${by}`,
      `# run      ${command.replace(/\n/g, " ")}`,
      ...(from ? ["# note     it ran in the foreground first and moved to the background"] : []),
      "",
    ].join("\n");
    writeFileSync(file, header);
    const stop = from?.stop ?? new AbortController();
    const l: Live = {
      c,
      ctx,
      stop,
      done: Promise.resolve(),
      started: at.getTime(),
      partial: { out: "", err: "" },
      bytes: Buffer.byteLength(header),
      cursor: 1,
      stoppedByHand: false,
      maxBytes: limits.maxBytes,
    };
    this.live.set(id, l);
    let spawned: () => void = () => {};
    const ready = new Promise<void>((ok) => {
      spawned = ok;
      setTimeout(ok, from ? 0 : 2000);
    });
    if (from) {
      const pid = from.pid();
      if (pid !== undefined) c.pid = pid;
      this.take(l, from.replay.out, "out");
      this.take(l, from.replay.err, "err");
      from.redirect((text, stream) => this.take(l, text, stream));
      const proc = from.remote?.();
      if (proc) c.remote = proc;
      from.onRemote?.((p) => this.noteRemote(l, p));
    }
    l.done = (
      from?.done ??
      ws.exec(command, {
        // No limit: it runs until it is stopped (a development server, G36.16).
        timeoutMs: limits.maxMs ?? Number.POSITIVE_INFINITY,
        signal: stop.signal,
        env: { REDGIANT_COMMAND: id },
        onOutput: (text, stream) => this.take(l, text, stream ?? "out"),
        onSpawn: (pid) => {
          c.pid = pid;
          spawned();
        },
        onRemote: (p) => this.noteRemote(l, p),
      })
    )
      .then(
        (r) => {
          if (l.finished) return;
          // A workspace that collects the output (no streaming) gives it at the end.
          if (r.stdout) this.take(l, r.stdout, "out");
          if (r.stderr) this.take(l, r.stderr, "err");
          c.exitCode = r.exitCode;
          if (r.note) {
            this.take(l, `${r.note}\n`, "err");
            c.reason = l.stoppedByHand ? "stopped by the person" : r.note;
          } else if (l.stoppedByHand) c.reason = "stopped by the person";
          c.status =
            l.stoppedByHand || stop.signal.aborted || r.timedOut
              ? "stopped"
              : r.exitCode === 0
                ? "done"
                : "failed";
        },
        (err: Error) => {
          if (l.finished) return;
          this.take(l, `${err.message}\n`, "err");
          c.reason = l.stoppedByHand ? "stopped by the person" : err.message;
          c.status = l.stoppedByHand ? "stopped" : "failed";
        },
      )
      .then(() => this.finish(l));
    await ready;
    await Promise.resolve(this.o.events?.started(c, ctx)).catch(() => {});
    l.announced = true;
    if (c.remote) await this.recordRemote(l, c.remote);
    return c;
  }

  /** The process on the other machine is known: kept, and recorded once the start is. */
  private noteRemote(l: Live, proc: RemoteProc): void {
    if (l.c.remote) return;
    l.c.remote = proc;
    if (l.announced) void this.recordRemote(l, proc);
  }

  private async recordRemote(l: Live, proc: RemoteProc): Promise<void> {
    await Promise.resolve(this.o.events?.remote?.(l.c, proc, l.ctx)).catch(() => {});
  }

  /**
   * Runs a command in the foreground and, if it is still running after `afterMs`, moves it to the
   * background as if it had been started there: same log, same events, same `bash_output`. The
   * command's own `timeoutMs` (an explicit timeout the agent asked for) keeps killing it; without
   * one the command runs on like any background command (the person's limit). `run` starts it
   * with the options it is given (output, process id, stop signal). Without a background host,
   * or when the conversation already has its limit of background commands, it stays in the
   * foreground and is stopped at `fallbackMs`.
   */
  async runUntil<R extends ExecResult>(
    ws: Workspace,
    label: string,
    ctx: ToolContext,
    run: (o: ExecOptions) => Promise<R>,
    o: {
      /** The agent's own timeout (clamped to the person's maximum); undefined: none asked. */
      timeoutMs: number | undefined;
      /** Wake the agent when it ends or prints (the agent's own request). */
      wake?: WakeRequest | undefined;
      /** How long a command without a timeout may hold the turn when it cannot move. */
      fallbackMs: number;
      afterMs?: number;
    },
  ): Promise<ForegroundOutcome<R>> {
    const afterMs = o.afterMs ?? this.o.foregroundMs ?? FOREGROUND_LIMIT_MS;
    const stop = new AbortController();
    const forward = () => stop.abort();
    if (ctx.signal?.aborted) stop.abort();
    ctx.signal?.addEventListener("abort", forward, { once: true });
    const limits = this.limitsFor(ctx.ownerId);
    const startedAt = this.now();
    const replay = { out: "", err: "" };
    let sink: ((text: string, stream: "out" | "err") => void) | undefined;
    let pid: number | undefined;
    let remote: RemoteProc | undefined;
    let remoteSink: ((proc: RemoteProc) => void) | undefined;
    const keep = (text: string, stream: "out" | "err") => {
      if (sink) return sink(text, stream);
      const k = stream === "out" ? "out" : "err";
      if (replay[k].length < FOREGROUND_CAP) replay[k] += text;
    };
    const timeoutMs =
      o.timeoutMs ?? (limits.maxMs === null ? Number.POSITIVE_INFINITY : limits.maxMs);
    const running = run({
      timeoutMs,
      signal: stop.signal,
      onOutput: keep,
      onSpawn: (p) => {
        pid = p;
      },
      onRemote: (p) => {
        remote = p;
        remoteSink?.(p);
      },
    });
    const finish = (r: R, forced = false): ForegroundOutcome<R> => {
      ctx.signal?.removeEventListener("abort", forward);
      return {
        kind: "done",
        r: { ...r, stdout: r.stdout || replay.out, stderr: r.stderr || replay.err },
        ...(forced && { forced }),
      };
    };
    const quick = Symbol("still running");
    let timer: NodeJS.Timeout | undefined;
    const first = await Promise.race([
      running,
      new Promise<typeof quick>((ok) => {
        timer = setTimeout(() => ok(quick), afterMs);
      }),
    ]).finally(() => clearTimeout(timer));
    if (first !== quick) return finish(first);
    const soFar = () =>
      [replay.out.trimEnd(), replay.err.trimEnd() && `stderr:\n${replay.err.trimEnd()}`]
        .filter(Boolean)
        .join("\n");
    try {
      const snapshot = soFar();
      const c = await this.start(
        ws,
        label,
        ctx,
        {
          done: running,
          stop,
          replay,
          redirect: (f) => {
            sink = f;
          },
          pid: () => pid,
          remote: () => remote,
          onRemote: (f) => {
            remoteSink = f;
          },
          startedAt,
        },
        o.wake,
      );
      // The turn's own stop no longer ends it: a background command outlives the turn.
      ctx.signal?.removeEventListener("abort", forward);
      return { kind: "moved", c, soFar: snapshot, afterMs };
    } catch (err) {
      if (!(err instanceof BackgroundLimitError)) throw err;
      // It cannot move: it holds the turn up to its usual time, then stops.
      const rest = Math.max(0, Math.min(o.timeoutMs ?? o.fallbackMs, o.fallbackMs) - afterMs);
      let forced = false;
      const cut = setTimeout(() => {
        forced = true;
        stop.abort();
      }, rest);
      try {
        return finish(await running, forced);
      } finally {
        clearTimeout(cut);
      }
    }
  }

  /**
   * The end of a command, written once: the log's last line and the host's event. Called when the
   * run ends, or by `stop` when the machine never confirms (a command is never «running» forever).
   */
  private async finish(l: Live): Promise<void> {
    if (l.finished) return;
    l.finished = true;
    this.flush(l);
    const end = this.now();
    l.c.endedAt = end.toISOString();
    this.append(
      l,
      `# ended    ${stampOf(end)}  exit ${l.c.exitCode ?? "none"}  after ${((end.getTime() - l.started) / 1000).toFixed(3)} s  (${l.c.status})${l.c.reason ? `  ${l.c.reason}` : ""}\n`,
    );
    await Promise.resolve(this.o.events?.ended(l.c, l.ctx)).catch(() => {});
  }

  /** Output in pieces: written line by line, each with its time and stream. */
  private take(l: Live, text: string, stream: "out" | "err"): void {
    const parts = (l.partial[stream] + text).split(/\r\n|\n|\r/);
    l.partial[stream] = parts.pop() ?? "";
    if (parts.length === 0) return;
    const d = this.now();
    const prefix = `[${clockOf(d)} +${((d.getTime() - l.started) / 1000).toFixed(3)}s] ${stream}  `;
    this.append(l, parts.map((p) => `${prefix}${p}\n`).join(""));
    if (l.c.wake?.pattern && this.o.onLines) {
      try {
        this.o.onLines(l.c, parts, l.ctx);
      } catch {
        // A host that fails to look at the lines never stops the command.
      }
    }
  }

  /** The agent has just read how this command ended (a tool result said it). */
  endSeen(c: BackgroundCommand, ctx: ToolContext): void {
    if (c.status === "running" || !this.o.onEndSeen) return;
    try {
      this.o.onEndSeen(c, ctx);
    } catch {
      // A host that fails to note it never breaks the read.
    }
  }

  private flush(l: Live): void {
    for (const stream of ["out", "err"] as const) if (l.partial[stream]) this.take(l, "\n", stream);
  }

  private append(l: Live, text: string): void {
    try {
      appendFileSync(l.c.file, text);
      l.bytes += Buffer.byteLength(text);
      if (l.maxBytes !== null && l.bytes > l.maxBytes) this.shrink(l, l.maxBytes);
    } catch {
      // The workspace's folder went away: the command keeps running, its output is lost.
    }
  }

  /** Past the ceiling: the header, a line that says how many went, and the latest half. */
  private shrink(l: Live, maxBytes: number): void {
    const text = readFileSync(l.c.file, "utf8");
    const log = parseLog(text);
    const all = text.split("\n");
    const head = all.filter(
      (x) => x.startsWith("# ") && !x.startsWith("# dropped") && !x.startsWith("# ended"),
    );
    const body = all.filter((x) => LINE.test(x));
    let keep = body.length;
    let size = 0;
    while (keep > 0 && size + Buffer.byteLength(body[keep - 1] as string) + 1 < maxBytes / 2) {
      size += Buffer.byteLength(body[keep - 1] as string) + 1;
      keep--;
    }
    const dropped = log.dropped + keep;
    const out = [...head, `# dropped  ${dropped} older lines`, ...body.slice(keep), ""].join("\n");
    writeFileSync(l.c.file, out);
    l.bytes = Buffer.byteLength(out);
  }

  get(id: string): BackgroundCommand | undefined {
    return this.live.get(id)?.c;
  }

  list(sessionId?: string): BackgroundCommand[] {
    return [...this.live.values()]
      .filter((l) => sessionId === undefined || l.c.sessionId === sessionId)
      .map((l) => l.c);
  }

  /** The command's log, parsed. */
  log(id: string): ParsedLog {
    const l = this.live.get(id);
    if (!l) throw new Error(`There is no background command "${id}".`);
    try {
      return parseLog(readFileSync(l.c.file, "utf8"));
    } catch {
      return { dropped: 0, lines: [] };
    }
  }

  /**
   * Lines of its output. Without `from` and filters: the new ones since the agent last read
   * (its cursor then moves).
   */
  read(
    id: string,
    q: LogQuery = {},
  ): { lines: LogLine[]; log: ParsedLog; c: BackgroundCommand; more: number } {
    const l = this.live.get(id);
    if (!l) throw new Error(`There is no background command "${id}".`);
    const log = this.log(id);
    const plain = q.from === undefined && !q.grep && !q.since && !q.until && !q.stream && !q.tail;
    const query = plain ? { ...q, from: l.cursor } : q;
    const lines = queryLog(log, query);
    const all = queryLog(log, { ...query, lines: Number.MAX_SAFE_INTEGER });
    if (plain) l.cursor = (lines.at(-1)?.n ?? l.cursor - 1) + 1;
    return { lines, log, c: l.c, more: all.length - lines.length };
  }

  /** Waits until `pattern` shows in its output (any line so far), it ends, or the time is up. */
  async waitFor(
    id: string,
    pattern: string,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<"found" | "ended" | "timeout"> {
    const l = this.live.get(id);
    if (!l) throw new Error(`There is no background command "${id}".`);
    const has = textMatcher(pattern);
    const end = Date.now() + timeoutMs;
    for (;;) {
      if (this.log(id).lines.some((x) => has(x.text)) || has(l.partial.out) || has(l.partial.err))
        return "found";
      if (l.c.status !== "running") return "ended";
      if (Date.now() >= end || signal?.aborted) return "timeout";
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  /** Stops a command and everything it started; waits (a little) for it to end. */
  async stop(id: string): Promise<BackgroundCommand> {
    const l = this.live.get(id);
    if (!l) throw new Error(`There is no background command "${id}".`);
    if (l.c.status === "running") {
      l.stoppedByHand = true;
      l.stop.abort();
      await Promise.race([l.done, new Promise((r) => setTimeout(r, this.o.stopWaitMs ?? 8000))]);
      // The machine never confirmed (a remote command whose channel stays open): the stop is
      // still written, with its reason, instead of leaving it «running».
      if (!l.finished) {
        l.c.status = "stopped";
        l.c.reason = "stopped by the person (the machine did not confirm the end)";
        await this.finish(l);
      }
    }
    return l.c;
  }

  /** Waits for a command's end to be written (tests, shutdown). */
  async settled(id: string): Promise<void> {
    await this.live.get(id)?.done;
  }

  /** Stops every command of a conversation (its sub-agent's work ended). */
  async stopSession(sessionId: string): Promise<void> {
    await Promise.all(
      this.list(sessionId)
        .filter((c) => c.status === "running")
        .map((c) => this.stop(c.id)),
    );
  }

  /** Stops everything (RedGiant stops). */
  async stopAll(): Promise<void> {
    await Promise.all(
      this.list()
        .filter((c) => c.status === "running")
        .map((c) => this.stop(c.id)),
    );
  }

  /** The log's size now. */
  size(id: string): number {
    const l = this.live.get(id);
    if (!l) return 0;
    try {
      return statSync(l.c.file).size;
    } catch {
      return 0;
    }
  }
}

const elapsed = (from: string) => {
  const s = Math.round((Date.now() - Date.parse(from)) / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
};

/** How a command is, in one line for the model. */
export function commandLine(c: BackgroundCommand): string {
  const state =
    c.status === "running"
      ? `running for ${elapsed(c.startedAt)}`
      : c.status === "stopped"
        ? "stopped"
        : c.status === "interrupted"
          ? "interrupted"
          : `exited with code ${c.exitCode}`;
  return `${c.id} (${state}): ${c.command.length > 120 ? `${c.command.slice(0, 117)}...` : c.command}`;
}

const OutputInput = z.object({
  id: z.string().min(1).optional(),
  stop: z.boolean().optional(),
  wait_for: z.string().min(1).optional(),
  timeout_s: z.number().int().min(1).max(600).optional(),
  from: z.number().int().min(1).optional(),
  lines: z.number().int().min(1).max(5000).optional(),
  tail: z.boolean().optional(),
  grep: z.string().min(1).optional(),
  stream: z.enum(["out", "err"]).optional(),
  since: z.string().optional(),
  until: z.string().optional(),
  summary: z.boolean().optional(),
});
export type OutputInput = z.infer<typeof OutputInput>;

/** The answer about one command: its state, what was asked of its log. */
export function describeCommand(
  c: BackgroundCommand,
  log: ParsedLog,
  lines: LogLine[],
  more: number,
  o: { summary?: boolean; waited?: string; plain?: boolean } = {},
): string {
  return [
    commandLine(c),
    `Started ${log.started ?? c.startedAt} in ${c.cwd}, by ${c.by}.${c.endedAt ? ` Ended ${c.endedAt}, exit ${c.exitCode ?? "none"}.` : ""}`,
    o.waited ?? "",
    o.summary ? summarizeLog(log) : "",
    lines.length
      ? `${o.plain ? "New output" : "Output"} (line, [clock +seconds], stream):\n${truncateMiddle(formatLines(lines), 30_000)}`
      : o.plain
        ? "No new output."
        : "No lines match.",
    more > 0 ? `(${more} more lines: ask with from, lines, tail, grep, since or until)` : "",
    `Whole log: ${c.path}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** Reads, waits on, or stops a background command started with bash (background: true). */
export function bashOutputTool(
  bg: BackgroundCommands | undefined,
  profile: ModelProfile,
): Tool<z.infer<typeof OutputInput>> {
  return {
    def: {
      name: "bash_output",
      description: describe(profile, {
        full: 'A background command (bash background: true): new output since your last look, every line with its time and stream. from/lines/tail, grep (text or /regex/), stream (out|err), since/until ("+30" seconds from start or "15:04:10"), summary (counts, errors, last activity), wait_for a text up to timeout_s (it holds the conversation while it waits: only for a short wait), stop. No id: list.',
        compact: "Read (with times), filter, wait on or stop a background command. No id: list.",
      }),
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string" },
          stop: { type: "boolean" },
          wait_for: { type: "string" },
          timeout_s: { type: "integer" },
          from: { type: "integer" },
          lines: { type: "integer" },
          tail: { type: "boolean" },
          grep: { type: "string" },
          stream: { type: "string", enum: ["out", "err"] },
          since: { type: "string" },
          until: { type: "string" },
          summary: { type: "boolean" },
        },
      },
    },
    schema: OutputInput,
    async run(i, ctx) {
      if (!bg) return { content: "Background commands are not available here.", isError: true };
      if (!i.id) {
        const mine = bg.list(ctx.sessionId);
        for (const c of mine) bg.endSeen(c, ctx);
        return mine.length
          ? mine.map(commandLine).join("\n")
          : "No background commands in this conversation.";
      }
      const c = bg.get(i.id);
      if (!c || c.sessionId !== ctx.sessionId)
        return {
          content: `There is no background command "${i.id}" in this conversation.`,
          isError: true,
        };
      if (i.stop) await bg.stop(i.id);
      let waited: string | undefined;
      if (i.wait_for && !i.stop) {
        const how = await bg.waitFor(i.id, i.wait_for, (i.timeout_s ?? 60) * 1000, ctx.signal);
        waited =
          how === "found"
            ? `«${i.wait_for}» appeared.`
            : how === "ended"
              ? `It ended before «${i.wait_for}» appeared.`
              : `«${i.wait_for}» did not appear within ${i.timeout_s ?? 60} s.`;
      }
      const q: LogQuery = {
        ...(i.from !== undefined && { from: i.from }),
        ...(i.lines !== undefined && { lines: i.lines }),
        ...(i.tail !== undefined && { tail: i.tail }),
        ...(i.grep && { grep: i.grep }),
        ...(i.stream && { stream: i.stream }),
        ...(i.since && { since: i.since }),
        ...(i.until && { until: i.until }),
      };
      const plain = Object.keys(q).length === 0;
      const r = bg.read(i.id, i.stop ? { tail: true, lines: 40 } : q);
      // The answer says how it ended: the end is seen (no wake for it).
      bg.endSeen(c, ctx);
      return describeCommand(c, r.log, r.lines, r.more, {
        ...(i.summary && { summary: true }),
        ...(waited && { waited }),
        plain: plain && !i.stop,
      });
    },
  };
}
