// The local 3D engine for the page and the app (G41.14, 3.15.8): whether TripoSR is offered on this
// computer, whether it is downloaded, and its download as a job with its bar.
//   GET  /api/triposr/status    {offered, why?, gpu?, vramGb?, minVramGb, installed, size:{download,disk}}
//   POST /api/triposr/install   the engine downloaded now (a job with six steps), 409 if not offered

import type { Context, Hono } from "hono";
import { BadRequestError, type RedGiantCore } from "./core.js";
import { detectHardware, type Gpu } from "./hardware.js";
import type { InstallDeps } from "./triposr.js";
import {
  installTriposr,
  TRIPOSR_MIN_VRAM_GB,
  TRIPOSR_STEPS,
  type TriposrOffer,
  triposrOffer,
  triposrReady,
} from "./triposr.js";

export interface TriposrStatus {
  offered: boolean;
  /** Why not: "os" | "arch" | "no-nvidia" | "vram". */
  why?: string;
  gpu?: string;
  vramGb?: number;
  minVramGb: number;
  installed: boolean;
  /** About what it weighs, in GB. */
  size: { download: number; disk: number };
}

// biome-ignore lint/suspicious/noExplicitAny: the app's own Env, kept private in app.ts
export function triposrRoutes<E extends { Variables: any }>(
  app: Hono<E>,
  core: RedGiantCore,
  owner: (c: Context<E>) => string,
  o: {
    /** Tests: the computer's cards and system, and the download's fakes. */
    gpus?: () => Promise<Gpu[]>;
    platform?: string;
    arch?: string;
    install?: InstallDeps;
  } = {},
): void {
  const offer = async (): Promise<TriposrOffer> => {
    const hw = await detectHardware({
      dataDir: core.dataDir,
      ...(o.gpus && { gpus: o.gpus }),
      ...(o.platform && { platform: o.platform as NodeJS.Platform }),
      ...(o.arch && { arch: o.arch as NodeJS.Architecture }),
    });
    return triposrOffer({
      platform: o.platform ?? process.platform,
      arch: o.arch ?? process.arch,
      gpus: hw.gpus,
    });
  };

  app.get("/api/triposr/status", async (c) => {
    const f = await offer();
    const body: TriposrStatus = {
      offered: f.offered,
      ...(!f.offered && { why: f.why }),
      ...(f.offered && { gpu: f.gpu }),
      ...(f.vramGb !== undefined && { vramGb: f.vramGb }),
      minVramGb: TRIPOSR_MIN_VRAM_GB,
      installed: triposrReady(core.dataDir, o.platform),
      size: { download: 5, disk: 10 },
    };
    return c.json(body, 200);
  });

  app.post("/api/triposr/install", async (c) => {
    const f = await offer();
    if (!f.offered) throw new BadRequestError(`TripoSR is not offered on this computer (${f.why})`);
    const job = core.jobs.start(owner(c), "triposr_install", [...TRIPOSR_STEPS], async (h) => {
      await installTriposr({ dataDir: core.dataDir, handle: h, ...o.install });
      return { installed: true };
    });
    return c.json(job, 202);
  });
}
