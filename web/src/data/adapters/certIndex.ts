// Leaf module around generated/certs.json (certificate fields per solution file, written by verify-catalog), imported only
// dynamically by `catalog.ensureCertIndex` so the table stays out of the shell entry chunk (same pattern as byteSizes.ts).
import certs from '../generated/certs.json' with { type: 'json' };

export const CERT_INDEX: Record<string, Record<string, number>> = certs as Record<string, Record<string, number>>;
