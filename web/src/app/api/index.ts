// `@app`: the ONLY part of src/app that other packages may import (SPEC §4.1). Hooks only; types in contracts/app.ts.
export {
  useRouter, usePrefs, useMemory, useToast, useHotkeys, useCatalog, useOmniboxProvider, useHotkeyRegistry, useHistoryStore,
} from './context.tsx';
