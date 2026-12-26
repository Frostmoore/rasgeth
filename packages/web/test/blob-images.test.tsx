// @vitest-environment jsdom
// p3.20.7: a picture the log keeps in the blob store (`blob`, with its `ref`) is drawn through the
// image route; an old one with its `data` is drawn from the data, as before.
import { act, cleanup, render } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";

const sessionImage = vi.fn((_session: string, _ref: string) =>
  Promise.resolve(new Blob(["x"], { type: "image/png" })),
);
vi.mock("../src/state.js", async (orig) => ({
  ...(await orig<typeof import("../src/state.js")>()),
  getApi: () => ({ sessionImage }),
}));

const { Images, ImageSession } = await import("../src/components/Images.js");

afterEach(() => {
  cleanup();
  sessionImage.mockClear();
});

describe("pictures by reference", () => {
  it("a blob part is fetched through the image route and drawn", async () => {
    URL.createObjectURL = vi.fn(() => "blob:fake-1");
    const { container } = render(
      <ImageSession.Provider value="sess_1">
        <Images
          images={[
            {
              type: "image",
              mediaType: "image/png",
              blob: `sha256:${"a".repeat(64)}`,
              size: 1,
              ref: "42/0",
            },
          ]}
        />
      </ImageSession.Provider>,
    );
    await act(async () => {});
    expect(sessionImage).toHaveBeenCalledWith("sess_1", "42/0");
    expect(container.querySelector("img")?.getAttribute("src")).toBe("blob:fake-1");
  });

  it("an old part with its data is drawn from the data, with no request", async () => {
    const { container } = render(
      <ImageSession.Provider value="sess_1">
        <Images images={[{ type: "image", mediaType: "image/png", data: "QUJD" }]} />
      </ImageSession.Provider>,
    );
    await act(async () => {});
    expect(sessionImage).not.toHaveBeenCalled();
    expect(container.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,QUJD");
  });
});
