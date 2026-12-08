import { describe, expect, it } from "vitest";
import {
  createDiskProbe,
  decideLoad,
  driveLetter,
  majorMinor,
  mediaTypeCommand,
  parseMediaType,
} from "../src/disk-kind.js";

describe("loading from a mechanical disk (decideLoad)", () => {
  const table: [string, boolean | undefined, number, number, string, string][] = [
    ["HDD with room: whole into RAM", true, 36, 50, "ram", "mechanical_disk"],
    ["HDD, exactly the margin", true, 36, 38, "ram", "mechanical_disk"],
    ["HDD, no room: stays mapped", true, 36, 37, "mmap", "no_room_in_ram"],
    ["HDD, little RAM", true, 8, 6, "mmap", "no_room_in_ram"],
    ["SSD: today's behaviour", false, 36, 50, "mmap", "solid_state"],
    ["SSD, little RAM", false, 36, 5, "mmap", "solid_state"],
    ["unknown disk: today's behaviour", undefined, 36, 50, "mmap", "unknown_disk"],
  ];
  for (const [name, rotational, modelGb, freeRamGb, mode, reason] of table)
    it(name, () => {
      expect(decideLoad({ rotational, modelGb, freeRamGb })).toEqual({ mode, reason });
    });
});

describe("a model with a table read on demand (Qwen4, decideLoad lazyTable)", () => {
  const table: [string, boolean | undefined, number, number, string, string][] = [
    ["SSD with room (Rig, 64 GB): whole into RAM", false, 36, 50, "ram", "room_in_ram"],
    ["SSD without room (Coder, 23 GB): read on demand", false, 29, 20, "mmap", "solid_state"],
    ["unknown disk with room: whole into RAM", undefined, 36, 50, "ram", "room_in_ram"],
    ["unknown disk without room: as before", undefined, 36, 20, "mmap", "unknown_disk"],
    ["HDD with room: still the mechanical-disk rule", true, 36, 50, "ram", "mechanical_disk"],
    ["HDD without room: mapped", true, 36, 20, "mmap", "no_room_in_ram"],
  ];
  for (const [name, rotational, modelGb, freeRamGb, mode, reason] of table)
    it(name, () => {
      expect(decideLoad({ rotational, modelGb, freeRamGb, lazyTable: true })).toEqual({
        mode,
        reason,
      });
    });
});

describe("reading what the system says", () => {
  it("splits a device number like glibc", () => {
    // /dev/sda1 is 8:1, /dev/nvme0n1p2 is 259:2, /dev/dm-0 is 253:0.
    expect(majorMinor(0x801)).toEqual({ major: 8, minor: 1 });
    expect(majorMinor((259 << 8) | 2)).toEqual({ major: 259, minor: 2 });
    expect(majorMinor(BigInt((253 << 8) | 0))).toEqual({ major: 253, minor: 0 });
    // A minor above 255 spreads over the high bits.
    expect(majorMinor((8n << 8n) | (300n & 0xffn) | ((300n >> 8n) << 20n))).toEqual({
      major: 8,
      minor: 300,
    });
  });

  it("finds the drive letter of a Windows path or WSL's view of it", () => {
    expect(driveLetter("E:\\coding\\models\\x.gguf")).toBe("E");
    expect(driveLetter("e:/models/x.gguf")).toBe("E");
    expect(driveLetter("/mnt/d/models/x.gguf")).toBe("D");
    expect(driveLetter("/mnt/archive1/models/x.gguf")).toBeUndefined();
    expect(driveLetter("/models/x.gguf")).toBeUndefined();
    expect(driveLetter("\\\\server\\share\\x.gguf")).toBeUndefined();
  });

  it("reads Get-PhysicalDisk's media type", () => {
    expect(parseMediaType("HDD\r\n")).toBe(true);
    expect(parseMediaType("SSD\n")).toBe(false);
    expect(parseMediaType("Unspecified")).toBeUndefined();
    expect(parseMediaType("")).toBeUndefined();
  });

  it("builds the PowerShell call with the drive letter as a quoted literal, never a shell", () => {
    const [file, args] = mediaTypeCommand("E");
    expect(file).toBe("powershell.exe");
    expect(args.at(-1)).toContain("-DriveLetter 'E'");
    expect(args.at(-1)).toContain("Get-PhysicalDisk");
  });
});

describe("the probe, with a fake system", () => {
  it("Windows: asks PowerShell once per volume and caches it", async () => {
    const calls: string[][] = [];
    const probe = createDiskProbe({
      platform: "win32",
      run: async (file, args) => {
        calls.push([file, ...args]);
        return args.at(-1)?.includes("'E'") ? "HDD\r\n" : "SSD\r\n";
      },
    });
    expect(await probe.rotational("E:\\models\\a.gguf")).toBe(true);
    expect(await probe.rotational("E:\\other\\b.gguf")).toBe(true);
    expect(await probe.rotational("C:\\models\\c.gguf")).toBe(false);
    expect(calls.length).toBe(2);
  });

  it("Windows: an answer that says nothing, or a failure, is unknown", async () => {
    expect(
      await createDiskProbe({ platform: "win32", run: async () => "Unspecified" }).rotational(
        "D:\\x.gguf",
      ),
    ).toBeUndefined();
    expect(
      await createDiskProbe({ platform: "win32", run: async () => undefined }).rotational(
        "D:\\x.gguf",
      ),
    ).toBeUndefined();
    expect(
      await createDiskProbe({ platform: "win32", run: async () => "HDD" }).rotational("\\\\s\\x"),
    ).toBeUndefined();
  });

  it("WSL: a Windows drive under /mnt/<letter> goes through PowerShell too", async () => {
    const probe = createDiskProbe({ platform: "linux", run: async () => "HDD" });
    expect(await probe.rotational("/mnt/e/models/x.gguf")).toBe(true);
  });

  it("Linux: the block device's queue/rotational, the disk above a partition, cached per device", async () => {
    const reads: string[] = [];
    const files: Record<string, string> = {
      "/sys/dev/block/8:1/../queue/rotational": "1\n",
      "/sys/dev/block/259:2/queue/rotational": "0\n",
    };
    const probe = createDiskProbe({
      platform: "linux",
      devOf: async (p) =>
        p.startsWith("/hdd") ? 0x801 : p.startsWith("/nvme") ? (259 << 8) | 2 : 0,
      read: async (p) => {
        reads.push(p);
        return files[p];
      },
    });
    expect(await probe.rotational("/hdd/models/a.gguf")).toBe(true);
    expect(await probe.rotational("/hdd/models/b.gguf")).toBe(true);
    expect(await probe.rotational("/nvme/models/c.gguf")).toBe(false);
    // An overlay (major 0) has no disk of its own.
    expect(await probe.rotational("/overlay/x.gguf")).toBeUndefined();
    expect(reads.filter((r) => r.includes("8:1")).length).toBe(2);
  });

  it("Linux: a path that cannot be read, or a device with no flag, is unknown", async () => {
    expect(
      await createDiskProbe({ platform: "linux", devOf: async () => undefined }).rotational(
        "/x/y.gguf",
      ),
    ).toBeUndefined();
    expect(
      await createDiskProbe({
        platform: "linux",
        devOf: async () => 0x801,
        read: async () => undefined,
      }).rotational("/x"),
    ).toBeUndefined();
  });

  it("a Mac is always solid state", async () => {
    expect(await createDiskProbe({ platform: "darwin" }).rotational("/Users/x/y.gguf")).toBe(false);
  });
});
