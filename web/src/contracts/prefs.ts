// Shared contract (SPEC §4.2), written by WP0a. A change here must keep every consumer compiling.
import type { Family, GameSlug } from './ids.ts';
import type { Grouping } from './route.ts';

export interface Prefs { deck: '4' | '2'; theme: 'dark' | 'dark-cvd'; density: 'compact' | 'comfortable'; sizeUnit: 'bb' | 'pot'; evUnit: 'bb' | 'pot';
  flUnit: 'bb' | 'sb'; grouping: Grouping; scale: 'rh' | 'fh' | 'nm'; matrixMode: 'm' | 't' | 'auto'; hotkeyPreset: 'default' | 'legacy';
  hotkeyHints: boolean; reduceMotion: 'system' | 'on' | 'off'; showPickerOnStudy: boolean; cmpThresholdBb: number;
  layout: 'split' | 'split-m' | 'focus' | 'wide' | 'wide-m'; panelSize: 'S' | 'M' | 'L'; infoboxMode: 'text' | 'table';
  classTableCols: string[] | null; reviewDensity: 'S' | 'M' | 'L'; tourDone: boolean }
export interface Memory { game: GameSlug; lastByFamily: Partial<Record<Family, string>>; lastArea: string; lastLab?: string; panels: Record<string, number[]> }
