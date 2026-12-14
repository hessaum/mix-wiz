// Decision-score formatting shared by the FeedbackStrip, the HandReplayer and the session KPIs (review fixes: the strip
// printed the raw float "-90.26666666666665" while the session panel showed "-90.3"; negatives used the ASCII
// hyphen while the EV losses beside them use U+2212). One decimal, typographic minus, never "−0.0".
import { fmtMinus } from '@domain';

/** −100…100 decision / session score with one decimal: -90.26666 → "−90.3", 12 → "12.0", -0.04 → "0.0". */
export function fmtScore(v: number | null | undefined): string { return fmtMinus(v, 1); }
