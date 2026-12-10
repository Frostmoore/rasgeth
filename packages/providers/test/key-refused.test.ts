import { describe, expect, it } from "vitest";
import { isKeyRefused, ProviderError } from "../src/index.js";

describe("isKeyRefused", () => {
  const table: [string, number | undefined, string, boolean][] = [
    ["Anthropic 401", 401, "Anthropic API error 401: invalid x-api-key", true],
    ["Anthropic authentication_error", 401, '{"type":"authentication_error"}', true],
    ["Anthropic 403 permission with auth words", 403, "authentication_error: key revoked", true],
    ["OpenAI 401", 401, "openai: HTTP 401 Incorrect API key provided: sk-***abcd", true],
    ["OpenAI 403 region, not the key", 403, "Country, region, or territory not supported", false],
    ["Gemini 400 key not valid", 400, "API key not valid. Please pass a valid API key.", true],
    [
      "Gemini 403 API_KEY_INVALID",
      403,
      '{"status":"PERMISSION_DENIED","reason":"API_KEY_INVALID"}',
      true,
    ],
    ["Gemini 400 bad request", 400, "Unable to process input image", false],
    ["DeepSeek 401", 401, "Authentication Fails, Your api key: ****f00d is invalid", true],
    [
      "OpenRouter 401 no credentials",
      401,
      '{"error":{"message":"No auth credentials found","code":401}}',
      true,
    ],
    ["OpenRouter 401 user not found", 401, "User not found.", true],
    ["OpenRouter 403 moderation", 403, "Your chosen model requires moderation", false],
    ["429 with auth-looking words", 429, "invalid api key rate", false],
    ["500", 500, "Unauthorized internal", false],
    ["503", 503, "authentication_error", false],
    ["no status", undefined, "invalid x-api-key", false],
    ["200", 200, "", false],
  ];
  it.each(table)("%s", (_n, status, text, want) => {
    expect(isKeyRefused(status, text)).toBe(want);
  });
  it("is what ProviderError.rejectedKey says", () => {
    expect(new ProviderError("x", false, { status: 401 }).rejectedKey).toBe(true);
    expect(new ProviderError("x", false, { status: 403 }).rejectedKey).toBe(false);
    expect(new ProviderError("x", true, { status: 429 }).rejectedKey).toBe(false);
  });
});
