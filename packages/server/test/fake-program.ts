// A fake program the product can spawn directly (no shell), on every platform: a Node script. On
// Linux and macOS the file is the script itself with a `#!node` line. Windows spawns only real
// executables (a script gives EFTYPE, a .cmd EINVAL), so there the file is a tiny launcher .exe,
// built once with the C# compiler every Windows has, that runs `node <itself>.cjs <arguments>`.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { chmod, copyFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const LAUNCHER = (node: string) => `
using System;
using System.Diagnostics;
using System.Text;
static class Launcher {
  static string Quote(string a) {
    if (a.Length > 0 && a.IndexOfAny(new[] { ' ', '\\t', '"' }) < 0) return a;
    var b = new StringBuilder("\\""); int slashes = 0;
    foreach (char c in a) {
      if (c == '\\\\') { slashes++; continue; }
      if (c == '"') { b.Append('\\\\', slashes * 2 + 1); b.Append('"'); }
      else { b.Append('\\\\', slashes); b.Append(c); }
      slashes = 0;
    }
    b.Append('\\\\', slashes * 2); b.Append('"');
    return b.ToString();
  }
  static int Main(string[] args) {
    string self = System.Reflection.Assembly.GetExecutingAssembly().Location;
    var parts = new System.Collections.Generic.List<string> { Quote(self + ".cjs") };
    foreach (var a in args) parts.Add(Quote(a));
    var p = Process.Start(new ProcessStartInfo(@"${node}", string.Join(" ", parts)) { UseShellExecute = false });
    p.WaitForExit();
    return p.ExitCode;
  }
}
`;

let launcher: string | undefined;

/** The launcher .exe (Windows), built once per node binary and kept in the temp folder. */
function launcherExe(): string {
  if (launcher) return launcher;
  const dir = join(tmpdir(), "rg-fake-launcher");
  mkdirSync(dir, { recursive: true });
  const tag = Buffer.from(process.execPath).toString("hex").slice(-24);
  const exe = join(dir, `launcher-${tag}.exe`);
  if (!existsSync(exe)) {
    const src = join(dir, `launcher-${tag}-${process.pid}.cs`);
    const tmp = join(dir, `launcher-${tag}-${process.pid}.exe`);
    writeFileSync(src, LAUNCHER(process.execPath));
    const csc = join(
      process.env.WINDIR ?? "C:\\Windows",
      "Microsoft.NET",
      "Framework64",
      "v4.0.30319",
      "csc.exe",
    );
    execFileSync(csc, ["/nologo", "/target:exe", `/out:${tmp}`, src], { stdio: "pipe" });
    try {
      copyFileSync(tmp, exe);
    } catch {}
  }
  launcher = existsSync(exe) ? exe : join(dir, `launcher-${tag}-${process.pid}.exe`);
  return launcher;
}

/**
 * Writes a fake program at `exe` that runs `js` (CommonJS: `require`, `process.argv.slice(2)` are
 * its arguments). Rewriting the file with another script is fine.
 */
export async function writeFakeProgram(exe: string, js: string): Promise<void> {
  if (process.platform === "win32") {
    await copyFile(launcherExe(), exe);
    await writeFile(`${exe}.cjs`, js);
    return;
  }
  await writeFile(exe, `#!${process.execPath}\n${js}`);
  await chmod(exe, 0o755);
}
