// Loopback sign-ins (3.20.10): what the person pastes after the service's page sends the browser
// to a localhost address that does not load.
import { describe, expect, it } from "vitest";
import { parsePastedReturn } from "../src/index.js";

const back = "http://localhost:7600/api/extensions/oauth/callback";

describe("parsePastedReturn", () => {
  it("reads the whole address", () => {
    expect(parsePastedReturn(`${back}?code=abc%2F1&state=st-9`)).toEqual({
      ok: true,
      code: "abc/1",
      state: "st-9",
    });
  });

  it("accepts the address with spaces around it, a bare query string, or the parts apart", () => {
    expect(parsePastedReturn(`  ${back}?code=c&state=s \n`)).toMatchObject({ ok: true, code: "c" });
    expect(parsePastedReturn("?code=c&state=s")).toMatchObject({ ok: true, state: "s" });
    expect(parsePastedReturn("code=c&state=s")).toMatchObject({ ok: true, state: "s" });
    expect(parsePastedReturn({ code: "c", state: "s" })).toEqual({
      ok: true,
      code: "c",
      state: "s",
    });
  });

  it("says what is missing, without ever repeating the code", () => {
    expect(parsePastedReturn("   ")).toEqual({ ok: false, reason: "empty" });
    expect(parsePastedReturn(`${back}?state=s`)).toEqual({ ok: false, reason: "no-code" });
    expect(parsePastedReturn(`${back}?code=SECRETCODE`)).toEqual({ ok: false, reason: "no-state" });
    expect(parsePastedReturn("not an address")).toMatchObject({ ok: false });
    expect(JSON.stringify(parsePastedReturn(`${back}?code=SECRETCODE`))).not.toContain(
      "SECRETCODE",
    );
  });

  it("reports a refusal from the service", () => {
    expect(
      parsePastedReturn(`${back}?error=access_denied&error_description=No+thanks&state=s`),
    ).toEqual({ ok: false, reason: "refused", detail: "No thanks" });
  });
});
