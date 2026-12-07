import type { Tool } from "@redgiant/agent";
import { PRODUCT_NAME } from "@redgiant/protocol";
import { z } from "zod";
import { type BackgroundCommands, movedText, WAKE_INPUT, wakeRequestOf } from "./background.js";
import { diskWideSearch } from "./disk-wide.js";
import { describe, type ModelProfile } from "./profiles.js";
import { SubprojectWorkspace } from "./scoped.js";
import { truncateMiddle } from "./text.js";
import { type ExecResult, shellPath, type Workspace } from "./workspace.js";

const BashInput = z.object({
  command: z.string().min(1),
  // The ceiling is the person's (G36.16, Settings > Commands): a longer wait is cut to it.
  timeout_ms: z.number().int().min(1000).optional(),
  background: z.boolean().optional(),
  wake_on_exit: z.boolean().optional(),
  wake_on_lines: z.string().optional(),
});

export function bashTool(
  ws: Workspace,
  profile: ModelProfile,
  maxOutputChars = 30_000,
  bg?: BackgroundCommands,
  /** The longest wait for an owner (default 600 s); fixed text in the description either way. */
  maxMs: (ownerId: string) => number = () => DEFAULT_BASH_MAX_MS,
  /**
   * Commands run on this computer, not in a container (p3.4.0): a walk of a whole disk
   * (`diskWideSearch`) is answered at once instead of run.
   */
  host = false,
): Tool<z.infer<typeof BashInput>> {
  return {
    def: {
      name: "bash",
      description: describe(profile, {
        full:
          "Run a shell command in the workspace root and return exit code, stdout and stderr. " +
          "Every call is a new shell that starts in the workspace root: cd and variables (also $OLDPWD) do not carry over. " +
          "Stay in the project: never search a whole disk (find /, ls -R /, grep -r /, Get-ChildItem C:\\ -Recurse); inside the project use glob and grep, and to find files or programs elsewhere on this computer use find_files. " +
          "A command still running after 45 s moves to the background by itself and returns its id (read it with bash_output); a timeout_ms you set still stops it (cut to the person's maximum, 10 min unless they changed it). Long output keeps its beginning and end. " +
          "Long jobs and waits (installs, downloads, builds, polling, servers, watchers) go in the background: background: true returns an id at once. Never loop with sleep in the foreground to wait: start the work in the background and check it with bash_output when the person asks or between other work. Keep commands verbose (no -q/--silent, no >/dev/null): every line is logged with its time. " +
          "A background command wakes you when it fails, always; wake_on_exit: true wakes you when it ends well too, and wake_on_lines (a regular expression, e.g. ERROR|FAILED|done) when a line of its output matches. Tell the person you will report back, then report when you are woken. " +
          `Run on this computer (not in a container), ${PRODUCT_NAME}'s own ffmpeg and ffprobe, and Blender, LibreOffice and Scribus once downloaded, are on the PATH (call LibreOffice as plain soffice: it gets a profile of its own and no windows); ffmpeg's drawtext needs fontfile=.`,
        compact:
          "Run a shell command in the workspace root (a new shell each call). Never search a whole disk (find /): use find_files. Over 45 s it moves to the background by itself; long jobs and waits: background: true (bash_output), never a foreground sleep loop; keep it verbose.",
      }),
      inputSchema: {
        type: "object",
        properties: {
          command: { type: "string" },
          timeout_ms: { type: "integer" },
          background: { type: "boolean" },
          ...WAKE_INPUT,
        },
        required: ["command"],
      },
    },
    schema: BashInput,
    async run({ command, timeout_ms, background, ...asked }, ctx) {
      const { wake, error } = wakeRequestOf(asked);
      if (error) return { content: error, isError: true };
      if (background) {
        if (!bg) return { content: "Background commands are not available here.", isError: true };
        try {
          const c = await bg.start(ws, command, ctx, undefined, wake);
          return [
            `Started in the background as ${c.id} (at ${c.startedAt}, in ${c.cwd}).`,
            `Every line of its output is logged with its time and stream in ${c.path}.`,
            `Read it with bash_output {"id": "${c.id}"} (new lines), wait for a text with wait_for, stop it with stop: true.`,
            "Keep it verbose: a quiet command (-q, --silent, output thrown away) cannot be checked.",
          ].join("\n");
        } catch (err) {
          return { content: (err as Error).message, isError: true };
        }
      }
      if (host && diskWideSearch(command)) return { content: diskWideRefusal(ws), isError: true };
      // Always a real limit: a missing or broken setting falls back to the default.
      const chosen = maxMs(ctx.ownerId);
      const ceiling = Number.isFinite(chosen) && chosen > 0 ? chosen : DEFAULT_BASH_MAX_MS;
      const askedMs = timeout_ms ?? 120_000;
      const wait = Math.min(askedMs, ceiling);
      let r: ExecResult;
      let forced = false;
      if (bg) {
        const out = await bg.runUntil(ws, command, ctx, (o) => ws.exec(command, o), {
          // No timeout asked: it runs on in the background (the person's limit applies there).
          timeoutMs: timeout_ms === undefined ? undefined : wait,
          wake,
          fallbackMs: wait,
        });
        if (out.kind === "moved") return movedText(out);
        r = out.r;
        forced = out.forced === true;
      } else r = await ws.exec(command, { timeoutMs: wait, signal: ctx.signal });
      const timedOut = r.timedOut || forced;
      const parts = [timedOut ? `Timed out after ${wait} ms.` : `Exit code: ${r.exitCode}`];
      if (wait < askedMs)
        parts.push(
          `(timeout_ms was cut to ${Math.round(ceiling / 1000)} s, the person's maximum: use background: true for longer work.)`,
        );
      if (r.stdout) parts.push(`stdout:\n${r.stdout}`);
      if (r.stderr) parts.push(`stderr:\n${r.stderr}`);
      const output = `${r.stdout}\n${r.stderr}`;
      const hint =
        r.exitCode !== 0
          ? (ffmpegHint(command, output) ?? cmdHint(command, output) ?? gitHint(output))
          : undefined;
      if (hint) parts.push(hint);
      return {
        content: truncateMiddle(parts.join("\n"), maxOutputChars),
        isError: timedOut || r.exitCode !== 0,
      };
    },
  };
}

/** The answer to a command that would walk a whole disk (p3.4.0): where the project is instead. */
export function diskWideRefusal(ws: Workspace): string {
  return [
    "Not run: this command searches a whole disk (find /, ls -R /, grep -r /, Get-ChildItem C:\\ -Recurse…). On this computer that takes many minutes and finds other projects' files.",
    `Your project is ${shellPath(startFolder(ws))} and every command starts there (a new shell each call, so name this folder in full when you need it again).`,
    'To find a file or a program elsewhere on this computer use find_files (name "*.jar", path "*date_time*", executable: true for the PATH): it asks the system\'s index or walks the likely places first, within a short time limit.',
    'Search the project with glob and grep, or a narrow folder you know (/usr/include, "/c/Program Files"…); a find from the root with -maxdepth 3 or less runs.',
  ].join("\n");
}

/** Where an agent's commands start: the root, or its own subfolder in a subproject (G24.13). */
export function startFolder(ws: Workspace): string {
  if (!(ws instanceof SubprojectWorkspace) || !ws.own) return ws.root;
  const sep = ws.root.includes("\\") && !ws.root.includes("/") ? "\\" : "/";
  return `${ws.root.replace(/[\\/]+$/, "")}${sep}${ws.own.replaceAll("/", sep)}`;
}

/**
 * A project folder without its git repository (3.5.12, the person's test: «fatal: not a git
 * repository»): never silent, the agent learns how it gets one.
 */
export function gitHint(output: string): string | undefined {
  if (!/fatal: not a git repository/i.test(output)) return undefined;
  return 'Hint: this folder has no git repository. Every project should have one: the user can create it in Settings > Projects («Initialise git»), or you can, in the project\'s root: git init, git symbolic-ref HEAD refs/heads/main, git add -A, git commit -m "Initial commit". Say which you did.';
}

/**
 * A line for `cmd /c` written in Git's bash (p3.4.0, the benchmark): the bash turns `/c` into
 * `C:/`, so cmd.exe opens interactively (its banner is the output) instead of running the command.
 */
export function cmdHint(command: string, output: string): string | undefined {
  if (!/\bcmd(\.exe)?\s+\/[cCkK]\b/.test(command) || !/Microsoft Windows \[/.test(output))
    return undefined;
  return 'Hint: Git\'s bash turns /c into a path (C:/), so cmd.exe opened interactively instead of running your command: write cmd //c "…" (or put the commands in a .bat file and run cmd //c file.bat).';
}

/** The longest an ordinary bash call waits unless the person chose otherwise. */
export const DEFAULT_BASH_MAX_MS = 600_000;

/** Where a font file is on each system, for ffmpeg's drawtext. */
export const DRAWTEXT_FONTS =
  "Windows: fontfile='C\\:/Windows/Fonts/arial.ttf' (the colon escaped); macOS: fontfile=/System/Library/Fonts/Supplemental/Arial.ttf; Linux: fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf";

/**
 * A line for a failed ffmpeg command (p3.3.1, the agent who tried 3.3.0 on Windows): drawtext
 * without a font file crashes the static builds (they carry no font configuration), and a
 * system ffmpeg behind a WinGet link may refuse to start.
 */
export function ffmpegHint(command: string, output: string): string | undefined {
  if (!/\bffmpeg\b/.test(command)) return undefined;
  if (/drawtext/.test(command) && !/fontfile\s*=/.test(command))
    return `Hint: ffmpeg's drawtext needs a font file here (there is no font configuration): add ${DRAWTEXT_FONTS}.`;
  if (/permission denied|cannot execute|attendibile|untrusted mount point/i.test(output))
    return `Hint: ${PRODUCT_NAME}'s own ffmpeg is the first on your PATH (command -v ffmpeg): call it as plain ffmpeg, not through a WinGet link or another path.`;
  return undefined;
}
