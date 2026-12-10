// "The key was refused" in one pure function (2026-12-11): the same words for every provider, so the
// conversation and Settings can say «the key is no longer valid» instead of the provider's raw
// error. Tested as a table. Nothing here ever returns, or looks past, the text it is given.

/** What providers say when they do not know the key (Anthropic, OpenAI, Gemini, DeepSeek, OpenRouter...). */
const AUTH_WORDS = [
  /invalid[\s_-]*(x-)?api[\s_-]*key/i,
  /incorrect api key/i,
  /api[\s_-]*key (is )?(not valid|invalid|expired|revoked|disabled)/i,
  /api_key_invalid/i,
  /authentication[\s_-]*(error|fails?|failed|required)/i,
  /unauthori[sz]ed/i,
  /no auth credentials/i,
  /invalid[\s_-]*(access[\s_-]*)?(token|credentials?)/i,
  /(user|key|account) not found/i,
  /permission_denied.*\bkey\b/is,
  /\bkey\b.*(revoked|expired|disabled|deactivated)/is,
];

/**
 * Whether an HTTP answer means the key (or token) was refused and a new one is needed. A 401 always
 * does; a 403 only with authentication wording (it is also "not in your region" or "no access to
 * this model"); Gemini answers 400 "API key not valid" to a wrong key. Never 408, 429 or 5xx: the
 * moment is wrong, not the key.
 */
export function isKeyRefused(status: number | undefined, text = ""): boolean {
  if (status === 401) return true;
  if (status === 403) return AUTH_WORDS.some((r) => r.test(text));
  if (status === 400) return /api[\s_-]*key (is )?not valid|api_key_invalid/i.test(text);
  return false;
}
