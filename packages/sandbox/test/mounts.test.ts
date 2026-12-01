import { describe, expect, it } from "vitest";
import { DockerSandboxProvider, translateMount } from "../src/index.js";

describe("translateMount", () => {
  const vol = { name: "redgiant-data", mountPoint: "/data" };

  it("mounts workspaces under the data volume from the volume, with a subpath", () => {
    expect(translateMount({ type: "bind", source: "/data/workspaces/local/demo" }, vol)).toEqual({
      type: "volume",
      name: "redgiant-data",
      subpath: "workspaces/local/demo",
    });
    expect(translateMount({ type: "bind", source: "/data/" }, vol)).toEqual({
      type: "volume",
      name: "redgiant-data",
    });
  });

  it("leaves everything else alone", () => {
    const outside = { type: "bind" as const, source: "/database/x" };
    expect(translateMount(outside, vol)).toEqual(outside);
    expect(translateMount({ type: "bind", source: "/data/x" })).toEqual({
      type: "bind",
      source: "/data/x",
    });
    const already = { type: "volume" as const, name: "v", subpath: "a" };
    expect(translateMount(already, vol)).toEqual(already);
  });
});

describe("programs the server downloaded (Godot, G41.10)", () => {
  /** A Docker that only records what a container is made with. */
  const made = async (o: { dataVolume?: { name: string; mountPoint: string } }) => {
    let options: { HostConfig: { Mounts: Record<string, unknown>[] } } | undefined;
    const docker = {
      listNetworks: async () => [{ Name: "net" }],
      getImage: () => ({ inspect: async () => ({}) }),
      getContainer: () => ({ remove: async () => {} }),
      createContainer: async (opts: typeof options) => {
        options = opts;
        return { start: async () => {} };
      },
    };
    const provider = new DockerSandboxProvider({
      docker: docker as never,
      image: "img",
      network: "net",
      ...o,
      programMounts: [{ source: "/data/tools/godot-linux", target: "/opt/redgiant/godot" }],
    });
    await provider.create({
      id: "p",
      localPath: "/data/workspaces/p",
      mount: { type: "bind", source: "/data/workspaces/p" },
    });
    return options?.HostConfig.Mounts;
  };

  it("mounts them read-only, from the data volume with a subpath (never a host path)", async () => {
    const mounts = await made({ dataVolume: { name: "vol", mountPoint: "/data" } });
    expect(mounts).toHaveLength(2);
    expect(mounts?.[0]).toMatchObject({ Type: "volume", Target: "/workspace", ReadOnly: false });
    expect(mounts?.[1]).toMatchObject({
      Type: "volume",
      Source: "vol",
      Target: "/opt/redgiant/godot",
      ReadOnly: true,
      VolumeOptions: { NoCopy: true, Subpath: "tools/godot-linux" },
    });
  });

  it("without the volume it is a read-only bind of the same folder", async () => {
    const mounts = await made({});
    expect(mounts?.[1]).toEqual({
      Type: "bind",
      Source: "/data/tools/godot-linux",
      Target: "/opt/redgiant/godot",
      ReadOnly: true,
    });
  });
});
