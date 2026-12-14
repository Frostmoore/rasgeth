// A path or a file name is not a secret (2026-12-14: «attachments/2026-12-14/mxnrfews-WhatsApp»
// was blanked inside an attachment's path); real keys, tokens, PEM blocks and passwords still are.
import { describe, expect, it } from "vitest";
import { hasSecret, hideSecrets } from "../src/secrets.js";

const NOT_SECRET = [
  `.attachments/2026-12-14/mxnrfews-WhatsApp Ptt 2026-12-14 at 15.23.36.ogg`,
  `.attachments/2026-12-14/mxnrohr0-vocale.ogg`,
  `<attachment name="WhatsApp Ptt 2026-12-14 at 15.23.36.ogg" path=".attachments/2026-12-14/mxnrfews-WhatsApp Ptt 2026-12-14 at 15.23.36.ogg" size="330160" />`,
  `the file is in /data/platform/local/.attachments/2026-12-14/abcd1234-Report-Final-V2.pdf`,
  `home/ann/progetti/Quarterly-Report-Final-Draft2/Index`,
];

const SECRET = [
  "api key sk-proj-abc123def456ghi789jkl012",
  "token ghp_0123456789abcdefghijABCDEFGHIJ0123456789",
  "My password is hunter2",
  "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
  "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----",
  "Bearer abcdefghijklmnopqrstuvwxyz0123456789",
  "Ab3dE5fG7hJ9kL1mN3pQ5rS7tU",
];

describe("paths are not secrets", () => {
  for (const text of NOT_SECRET)
    it(`not a secret: ${text.slice(0, 50)}`, () => {
      expect(hasSecret(text)).toBe(false);
      expect(hideSecrets(text).text).toBe(text);
    });
  for (const text of SECRET)
    it(`still a secret: ${text.slice(0, 30)}`, () => {
      expect(hasSecret(text)).toBe(true);
    });
});
