// Gallery (`#/?gallery=1[&kit=<set>]`, SPEC §4.1, §7.3): lazy-loads the ds gallery (WP1) or a kit fixture set.
// Fixture sets: honest, nav, read, draw, family, practice, review, reports, lab → src/kit/<set>/__fixtures__/index.tsx.
import { lazy, Suspense, type ComponentType, type LazyExoticComponent } from 'react';
import type { FixtureModule } from '@contracts';
import { EmptyState } from '../ds/EmptyState/index.tsx';

const SETS: Record<string, () => Promise<FixtureModule>> = {
  ds: () => import('../ds/__gallery/index.tsx'),
  honest: () => import('../kit/honest/__fixtures__/index.tsx'),
  nav: () => import('../kit/nav/__fixtures__/index.tsx'),
  read: () => import('../kit/read/__fixtures__/index.tsx'),
  draw: () => import('../kit/draw/__fixtures__/index.tsx'),
  family: () => import('../kit/family/__fixtures__/index.tsx'),
  practice: () => import('../kit/practice/__fixtures__/index.tsx'),
  review: () => import('../kit/review/__fixtures__/index.tsx'),
  reports: () => import('../kit/reports/__fixtures__/index.tsx'),
  lab: () => import('../kit/lab/__fixtures__/index.tsx'),
};

const LAZY: Record<string, LazyExoticComponent<ComponentType>> = Object.fromEntries(
  Object.entries(SETS).map(([k, load]) => [k, lazy(load)]),
);

export function Gallery({ kit }: { kit?: string }) {
  const set = kit ?? 'ds';
  const C = Object.hasOwn(LAZY, set) ? LAZY[set] : null;
  if (!C) {
    return <EmptyState icon="warn" title={`Unknown fixture set "${set}"`} body={`Known sets: ${Object.keys(SETS).join(', ')}`} />;
  }
  return (
    <Suspense fallback={<div data-test="gallery-loading" />}>
      <C />
    </Suspense>
  );
}
