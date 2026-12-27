import { describe, expect, it } from "vitest";
import { PASSPHRASE_NO_WAIT_FROM, passphraseNoWait } from "./passphrasePolicy";

describe("passphrase policy cutover", () => {
  it("is 2027-01-01 00:00 in Amsterdam", () => {
    expect(new Date(PASSPHRASE_NO_WAIT_FROM).toISOString()).toBe("2026-12-31T23:00:00.000Z");
    expect(passphraseNoWait(Date.parse("2026-12-31T23:59:00+01:00"))).toBe(false);
    expect(passphraseNoWait(Date.parse("2027-01-01T00:00:00+01:00"))).toBe(true);
  });
});
