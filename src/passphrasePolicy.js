// Passphrase policy change (Michael's announcement): from 2027-01-01 00:00
// Europe/Amsterdam banner authors aren't asked any more and there is no 30-day
// wait; answers are published as soon as a moderator has reviewed them.
// Keep in step with NO_WAIT_FROM in server/passphrases.mjs.
export const PASSPHRASE_NO_WAIT_FROM = Date.parse("2027-01-01T00:00:00+01:00");

export function passphraseNoWait(at = Date.now()) {
  return at >= PASSPHRASE_NO_WAIT_FROM;
}
