// Inline SVG icon set (SPEC §3.2): 16/20 px, 1.5 px stroke, currentColor. No emoji anywhere. Owner: WP0a.
import type { ReactNode } from 'react';
import type { IconName } from '@contracts';

const P: Record<IconName, ReactNode> = {
  search: <><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></>,
  'chevron-down': <path d="M6 9l6 6 6-6" />,
  'chevron-up': <path d="M6 15l6-6 6 6" />,
  'chevron-left': <path d="M15 6l-6 6 6 6" />,
  'chevron-right': <path d="M9 6l6 6-6 6" />,
  swap: <><path d="M4 8h14l-3.5-3.5" /><path d="M20 16H6l3.5 3.5" /></>,
  pin: <><path d="M9 4h6l-1 5 3 3H7l3-3z" /><path d="M12 12v8" /></>,
  eye: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.75" /></>,
  'eye-off': <><path d="M4 4l16 16" /><path d="M10 6c.6-.2 1.3-.5 2-.5 6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3 3.6M6.5 7.6A17 17 0 0 0 2.5 12S6 18.5 12 18.5c1.4 0 2.6-.3 3.7-.8" /></>,
  info: <><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5.5" /><path d="M12 7.5v.5" /></>,
  warn: <><path d="M12 4l9 15.5H3z" /><path d="M12 10v4.5" /><path d="M12 17v.5" /></>,
  lock: <><rect x="5" y="10.5" width="14" height="9.5" rx="1.5" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /></>,
  dice: <><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M8.5 8.5h.01M15.5 15.5h.01M15.5 8.5h.01M8.5 15.5h.01M12 12h.01" strokeWidth="2.5" /></>,
  play: <path d="M8 5.5v13l10.5-6.5z" />,
  pause: <><path d="M9 5.5v13" /><path d="M15 5.5v13" /></>,
  retry: <><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" /><path d="M19.5 4.5v4.5H15" /></>,
  undo: <><path d="M9 14L4.5 9.5 9 5" /><path d="M4.5 9.5H14a5.5 5.5 0 0 1 0 11h-3" /></>,
  link: <><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></>,
  copy: <><rect x="8.5" y="8.5" width="11" height="11" rx="1.5" /><path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5" /></>,
  filter: <path d="M4 5h16l-6 7.5V19l-4-2v-4.5z" />,
  sort: <><path d="M8 4v16M4.5 7.5L8 4l3.5 3.5" /><path d="M16 20V4M12.5 16.5L16 20l3.5-3.5" /></>,
  expand: <><path d="M14 4h6v6" /><path d="M10 20H4v-6" /><path d="M20 4l-6.5 6.5M4 20l6.5-6.5" /></>,
  collapse: <><path d="M20 10h-6V4" /><path d="M4 14h6v6" /><path d="M14 10l6.5-6.5M10 14l-6.5 6.5" /></>,
  table: <><rect x="3.5" y="4.5" width="17" height="15" rx="1.5" /><path d="M3.5 9.5h17M3.5 14.5h17M9.5 9.5v10" /></>,
  chart: <><path d="M4 20h16" /><path d="M7 16v-5M12 16V7M17 16v-8" /></>,
  matrix: <><rect x="4" y="4" width="6.5" height="6.5" rx="1" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1" /></>,
  cards: <><rect x="7.5" y="3.5" width="11" height="15" rx="1.5" transform="rotate(8 13 11)" /><rect x="4.5" y="5.5" width="11" height="15" rx="1.5" /></>,
  // cog: 8-tooth ring around a hub
  gear: <><path d="M18.31 10.05L20.82 10.21L20.82 13.79L18.31 13.95L17.84 15.08L19.5 16.97L16.97 19.5L15.08 17.84L13.95 18.31L13.79 20.82L10.21 20.82L10.05 18.31L8.92 17.84L7.03 19.5L4.5 16.97L6.16 15.08L5.69 13.95L3.18 13.79L3.18 10.21L5.69 10.05L6.16 8.92L4.5 7.03L7.03 4.5L8.92 6.16L10.05 5.69L10.21 3.18L13.79 3.18L13.95 5.69L15.08 6.16L16.97 4.5L19.5 7.03L17.84 8.92Z" strokeLinejoin="round" /><circle cx="12" cy="12" r="2.75" /></>,
  keyboard: <><rect x="3" y="6" width="18" height="12" rx="1.5" /><path d="M6.5 9.5h.01M10 9.5h.01M13.5 9.5h.01M17 9.5h.01M8 14.5h8" /></>,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  'family-hu': <><path d="M3.5 12h17" /><path d="M7 8.5L3.5 12 7 15.5" /><path d="M17 8.5l3.5 3.5-3.5 3.5" /></>,
  'family-mw': <circle cx="12" cy="12" r="7.5" />,
  'family-rc': <><circle cx="12" cy="12" r="7.5" /><circle cx="12" cy="12" r="3" /></>,
  'family-td': <path d="M4.5 7.5h15M4.5 12h15M4.5 16.5h15" />,
  'grade-best': <path d="M12 3.5l7.5 8.5-7.5 8.5L4.5 12z" fill="currentColor" />,
  'grade-good': <path d="M5 12.5l4.5 4.5L19 7.5" />,
  'grade-slip': <><path d="M5 10c2.3-2 4.7 2 7 0s4.7-2 7 0" /><path d="M5 15c2.3-2 4.7 2 7 0s4.7-2 7 0" /></>,
  'grade-miss': <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />,
  'grade-blunder': <><circle cx="12" cy="12" r="8" /><path d="M6.5 17.5l11-11" /></>,
  'grade-off': <><rect x="4.5" y="4.5" width="15" height="15" rx="2" /><path d="M8.5 8.5l7 7M15.5 8.5l-7 7" /></>,
  diamond: <path d="M12 3l8 9-8 9-8-9z" fill="currentColor" stroke="none" />,
  more: <path d="M6 12h.01M12 12h.01M18 12h.01" strokeWidth="3" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  help: <><circle cx="12" cy="12" r="8.5" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6" /><path d="M12 17v.5" /></>,
  menu: <path d="M4.5 7h15M4.5 12h15M4.5 17h15" />,
};

export const ICON_NAMES = Object.keys(P) as IconName[];

export interface IconProps { name: IconName; size?: 16 | 20 | 24; title?: string; className?: string }

/** `<Icon name="search" />`. Decorative unless `title` is given. */
export function Icon({ name, size = 16, title, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5 * (24 / size)}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      {P[name]}
    </svg>
  );
}
