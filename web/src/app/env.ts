// Boot-time environment flags (SPEC D17). Owner: WP0a.
/** freeze=1 in the URL, or a WebDriver-controlled browser: reduced motion, fixed clock, seed 1, no auto-open UI. */
export function bootFrozen(): boolean {
  if (typeof window === 'undefined') return false;
  return /[?&]freeze=(1|true)(&|$)/.test(window.location.hash) || navigator.webdriver === true;
}

/** Fixed clock under freeze (2026-01-01T00:00:00Z), so dates and "x minutes ago" render deterministically. */
export const FROZEN_NOW = Date.UTC(2026, 0, 1);

export function installFrozenClock(): void {
  Date.now = () => FROZEN_NOW;
}
