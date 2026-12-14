// StatusBar (SPEC §2.1, §3.3): 24 px line at the bottom of Study (and Practice), hidden at xs:
// `fullhand_deuce_cash_100bb.json · 3.9 MB · cached (SW) · 200,000 it · abstraction v2`. Clicking it opens
// Library › Quality at that row (`#/library/quality?file=<file>`). Owner: WP2.
import type { Route, StatusBarProps } from '@contracts';
import { useRouter } from '@app';
import s from './StatusBar.module.css';

/** "3.9 MB", "402 KB", "812 B". */
export function fmtBytes(n: number): string {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} MB`;
  if (n >= 1e3) return `${Math.round(n / 1e3)} KB`;
  return `${n} B`;
}

const CACHED: Record<'sw' | 'memory' | 'network', string> = { sw: 'cached (SW)', memory: 'in memory', network: 'network' };

export function StatusBar({ file, bytes, cached, iterations, abstraction }: StatusBarProps) {
  const { navigate, href } = useRouter();
  if (!file) return <div className={s.bar} aria-hidden />;
  const to: Route = { area: 'library', page: 'quality', params: { file } };
  const parts: { k: string; text: string; tone?: string }[] = [];
  if (bytes != null) parts.push({ k: 'bytes', text: fmtBytes(bytes) });
  if (cached) parts.push({ k: 'cached', text: CACHED[cached], tone: cached });
  if (iterations != null) parts.push({ k: 'it', text: `${iterations.toLocaleString('en-US')} it` });
  if (abstraction != null) parts.push({ k: 'abs', text: `abstraction v${abstraction}` });
  return (
    <a
      className={s.bar}
      href={`${href(to)}`}
      data-test="status-bar"
      title="Open Library › Quality for this file"
      onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); navigate(to); }}
    >
      <span className={s.file}>{file}</span>
      {parts.map((p) => (
        <span key={p.k} className={s.part} data-tone={p.tone}>{p.text}</span>
      ))}
    </a>
  );
}
