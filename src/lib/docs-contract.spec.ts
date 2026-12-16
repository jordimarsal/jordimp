import { existsSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

interface Flagging {
  readonly text: string;
  readonly flagged: readonly string[];
}

interface LighthouseConfig {
  readonly ci: {
    readonly assert: {
      readonly assertions: Readonly<Record<string, readonly unknown[]>>;
    };
  };
}

type NamedPassage = readonly [name: string, passage: string];

const repoFile = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

const README = repoFile('README.md');
const CONVENTIONS = repoFile('docs/conventions.md');
const GSC_CHECKLIST = repoFile('docs/gsc-checklist.md');
const AGENTS = repoFile('AGENTS.md');
const INSTALL_HOOKS = repoFile('scripts/install-hooks.mjs');

const PARITY_ORACLE = 'tests/fixtures/parity.json';
const SITEMAP = 'sitemap-0.xml';
const AUDIT_WORKFLOW = 'quality.yml';
const AUDIT_CONTRACT = 'quality.spec.ts';
const DEPENDENCY_CONTRACT = 'src/lib/dependency-contract.spec.ts';

const BLANK_LINE = '\n\n';
const E2E_BULLET = '- **e2e**';
const CONTENT_BULLET = '- **content**';
const LIGHTHOUSE_BULLET = '- **lighthouse**';
const LIGHTHOUSE_ROW = '`npm run qa:lighthouse`';
const COMMANDS_HEADING = '## Commands';
const LAYOUT_HEADING = '## Layout';
const TEST_RULES_BULLET = '- TS: Vitest for units';
const JAVA_BULLET = '- Java:';
const GSC_COVERAGE_STEP = '3. Coverage re-check';
const HOOK_PARAGRAPH = '`npm install` / `npm ci` arms';
const HOOKS_ARMED = 'hooks armed';

const LOCAL_INVOCATION_TOKENS: readonly string[] = [
  'ASTRO_PREVIEW_BACKGROUND=1',
  'CHROME_PATH=',
  'npx astro preview stop',
  'npx playwright install chromium --dry-run',
  'npm run qa:lighthouse',
];
const PINNED_CHROMIUM_BUILD = /chromium-\d+/;

const COMMIT_MSG_HOOK_TOKENS: readonly string[] = [
  '.githooks/commit-msg',
  'Conventional Commits',
  'git commit --no-verify',
];
const COMMIT_MSG_ENFORCER = /\.githooks\/commit-msg` enforces/;

// The mention stops at the hook name: the surrounding prose (a closing backtick,
// a comma) is not part of the path.
const TRACKED_HOOK_MENTION = /\.githooks\/[\w.-]+/g;
const UNTRACKED_HOOKS_DIR = '.git/hooks/';
const EXECUTABLE_BITS = 0o111;

const trackedHooksNamed = (text: string): readonly string[] =>
  [...text.matchAll(TRACKED_HOOK_MENTION)].map((mention) => mention[0]);

// the two forms the stale sentences used
const HAND_COPIED_COUNT = /\b\d{2,3}-page\b|\b\d{2,3} locale routes\b/g;

const handCopiedCounts = (text: string): readonly string[] => text.match(HAND_COPIED_COUNT) ?? [];

const FIRST_FLOOR = /≥\s*(\d+(?:\.\d+)?)/;
const EVERY_FLOOR = new RegExp(FIRST_FLOOR.source, 'g');
const BOLD = '**';

const unbolded = (passage: string): string => passage.replaceAll(BOLD, '');

const statedFloors = (passage: string): Set<number> =>
  new Set([...unbolded(passage).matchAll(EVERY_FLOOR)].map((match) => Number(match[1])));

const boundFloor = (passage: string, category: string): number | undefined => {
  const text = unbolded(passage).toLowerCase();
  const namedAt = text.indexOf(category.toLowerCase());
  if (namedAt === -1) {
    return undefined;
  }
  const floor = FIRST_FLOOR.exec(text.slice(namedAt));
  return floor === null ? undefined : Number(floor[1]);
};

// A missing anchor is a renamed heading, i.e. a programmer error: it throws so
// the suite turns red instead of reading a passage that is no longer there.
const anchoredPassage = (text: string, start: string, end: string): string => {
  const from = text.indexOf(start);
  if (from === -1) {
    throw new Error(`start anchor not found: ${start}`);
  }
  const to = text.indexOf(end, from + start.length);
  if (to === -1) {
    throw new Error(`end anchor not found after ${start}: ${JSON.stringify(end)}`);
  }
  return text.slice(from, to);
};

const tableRow = (text: string, cell: string): string => {
  const row = text.split('\n').find((line) => line.startsWith('|') && line.includes(cell));
  if (row === undefined) {
    throw new Error(`table row not found: ${cell}`);
  }
  return row;
};

const lineContaining = (text: string, anchor: string): string => {
  const line = text.split('\n').find((candidate) => candidate.includes(anchor));
  if (line === undefined) {
    throw new Error(`line not found: ${anchor}`);
  }
  return line;
};

const LIGHTHOUSERC = JSON.parse(repoFile('lighthouserc.json')) as LighthouseConfig;
const CATEGORY_ASSERTION_PREFIX = 'categories:';
const LIGHTHOUSE_CATEGORIES: readonly string[] = [
  'performance',
  'accessibility',
  'best-practices',
  'seo',
];

const minScoreOf = (rules: readonly unknown[]): number => {
  for (const rule of rules) {
    if (typeof rule === 'object' && rule !== null && 'minScore' in rule && typeof rule.minScore === 'number') {
      return rule.minScore;
    }
  }
  throw new Error(`lighthouserc.json assertion carries no numeric minScore: ${JSON.stringify(rules)}`);
};

const assertedFloors = (config: LighthouseConfig): ReadonlyMap<string, number> =>
  new Map(
    Object.entries(config.ci.assert.assertions)
      .filter(([name]) => name.startsWith(CATEGORY_ASSERTION_PREFIX))
      .map(([name, rules]): readonly [string, number] => [
        name.slice(CATEGORY_ASSERTION_PREFIX.length),
        minScoreOf(rules),
      ]),
  );

const FLOORS = assertedFloors(LIGHTHOUSERC);
const ASSERTED_FLOOR_VALUES = new Set(FLOORS.values());

const LIGHTHOUSE_PASSAGES: readonly NamedPassage[] = [
  ['lighthouse bullet', anchoredPassage(README, LIGHTHOUSE_BULLET, BLANK_LINE)],
  ['qa:lighthouse row', tableRow(README, LIGHTHOUSE_ROW)],
];

const HOOK_CLAIM_DOCS: readonly NamedPassage[] = [
  ['README.md', README],
  ['AGENTS.md', AGENTS],
  ['docs/conventions.md', CONVENTIONS],
];

const namedCategories = (passage: string): readonly string[] => {
  const text = passage.toLowerCase();
  return LIGHTHOUSE_CATEGORIES.filter((category) => text.includes(category));
};

const ascending = (floors: ReadonlySet<number>): readonly number[] =>
  [...floors].sort((left, right) => left - right);

// After the fix the real files hold nothing left to detect: these two tests
// prove the readers on synthetic input, so the negative assertions of the
// contract below cannot pass over a wrong regular expression.
describe('documentation contract — reader mechanisms', () => {
  it('hand-copied count detector flags the stale forms and spares benign numbers', () => {
    const STALE_FORMS: readonly Flagging[] = [
      { text: '86-page sweep', flagged: ['86-page'] },
      { text: 'the 86-page site matrix (84 locale routes + roots)', flagged: ['86-page', '84 locale routes'] },
      { text: '98-page sweep', flagged: ['98-page'] },
      { text: '96 locale routes', flagged: ['96 locale routes'] },
    ];
    const BENIGN_NUMBERS: readonly string[] = ['404', 'seven floors', '< 120 s', 'v0.4.0', '2026-12-16'];

    for (const { text, flagged } of STALE_FORMS) {
      expect(handCopiedCounts(text), text).toEqual(flagged);
    }
    for (const benign of BENIGN_NUMBERS) {
      expect(handCopiedCounts(benign), benign).toEqual([]);
    }
  });

  it('lighthouse floor reader reports the floors a passage states and the category it binds them to', () => {
    const SHARED_FLOOR = 0.95;
    const PERFORMANCE_FLOOR = 0.9;
    const bullet = `accessibility / best-practices / SEO ≥ **${SHARED_FLOOR}**, performance ≥ **${PERFORMANCE_FLOOR}**`;
    const row = `(performance ≥ ${PERFORMANCE_FLOOR}, other categories ≥ ${SHARED_FLOOR})`;
    const swappedRow = `(performance ≥ ${SHARED_FLOOR}, other categories ≥ ${PERFORMANCE_FLOOR})`;
    const unnamed = 'local thresholds ≥ 0.95';
    const namedWithoutFloor = 'performance on CI runners';

    expect(ascending(statedFloors(bullet))).toEqual([PERFORMANCE_FLOOR, SHARED_FLOOR]);
    expect(ascending(statedFloors(row))).toEqual([PERFORMANCE_FLOOR, SHARED_FLOOR]);
    expect(ascending(statedFloors(unnamed))).toEqual([SHARED_FLOOR]);
    expect(statedFloors('no floor stated')).toEqual(new Set());

    expect(boundFloor(bullet, 'seo')).toBe(SHARED_FLOOR);
    expect(boundFloor(bullet, 'accessibility')).toBe(SHARED_FLOOR);
    expect(boundFloor(bullet, 'performance')).toBe(PERFORMANCE_FLOOR);
    expect(boundFloor(row, 'performance')).toBe(PERFORMANCE_FLOOR);
    // the swapped row states the same set of floors: only the binding tells them apart
    expect(statedFloors(swappedRow)).toEqual(statedFloors(row));
    expect(boundFloor(swappedRow, 'performance')).toBe(SHARED_FLOOR);
    expect(boundFloor(unnamed, 'performance')).toBeUndefined();
    expect(boundFloor(namedWithoutFloor, 'performance')).toBeUndefined();
  });
});

describe('documentation contract', () => {
  it('readme sizes the e2e sweep by the parity oracle instead of a hand-copied count', () => {
    expect(anchoredPassage(README, E2E_BULLET, CONTENT_BULLET)).toContain(PARITY_ORACLE);
    expect(handCopiedCounts(README)).toEqual([]);
  });

  it('conventions size the smoke sweep by the parity oracle instead of a hand-copied count', () => {
    expect(anchoredPassage(CONVENTIONS, TEST_RULES_BULLET, JAVA_BULLET)).toContain(PARITY_ORACLE);
    expect(handCopiedCounts(CONVENTIONS)).toEqual([]);
  });

  it('gsc checklist compares discovered pages against the sitemap url count', () => {
    expect(anchoredPassage(GSC_CHECKLIST, GSC_COVERAGE_STEP, BLANK_LINE)).toContain(SITEMAP);
    expect(handCopiedCounts(GSC_CHECKLIST)).toEqual([]);
  });

  it('readme states exactly the lighthouse floors that lighthouserc.json asserts', () => {
    for (const [name, passage] of LIGHTHOUSE_PASSAGES) {
      expect(ascending(statedFloors(passage)), `${name} states the asserted floors`).toEqual(
        ascending(ASSERTED_FLOOR_VALUES),
      );
      for (const category of namedCategories(passage)) {
        expect(boundFloor(passage, category), `${name} binds ${category}`).toBe(FLOORS.get(category));
      }
    }
  });

  it('readme documents the local lighthouse invocation without a pinned chromium build', () => {
    const commands = anchoredPassage(README, COMMANDS_HEADING, LAYOUT_HEADING);
    for (const token of LOCAL_INVOCATION_TOKENS) {
      expect(commands, token).toContain(token);
    }
    expect(commands).not.toMatch(PINNED_CHROMIUM_BUILD);
  });

  it('conventions name the dependency contract beside the quality.yml contract', () => {
    const testRules = anchoredPassage(CONVENTIONS, TEST_RULES_BULLET, JAVA_BULLET);
    expect(testRules).toContain(AUDIT_WORKFLOW);
    expect(testRules).toContain(AUDIT_CONTRACT);
    expect(testRules).toContain(DEPENDENCY_CONTRACT);
  });

  it('docs name only tracked executable hooks', () => {
    for (const [name, text] of HOOK_CLAIM_DOCS) {
      expect(text, `${name} names no hook under ${UNTRACKED_HOOKS_DIR}`).not.toContain(UNTRACKED_HOOKS_DIR);
      for (const hook of trackedHooksNamed(text)) {
        const path = new URL(`../../${hook}`, import.meta.url);
        expect(existsSync(path), `${name} names ${hook}: no such file in the tree`).toBe(true);
        const { mode } = statSync(path);
        expect(
          mode & EXECUTABLE_BITS,
          `${name} names ${hook}: git silently ignores a hook without the executable bit`,
        ).not.toBe(0);
      }
    }
  });

  it('install-hooks announces the commit-msg guard when it arms the hooks', () => {
    const armed = lineContaining(INSTALL_HOOKS, HOOKS_ARMED);
    expect(armed).toContain('pre-push');
    expect(armed).toContain('commit-msg');
  });

  it('readme documents the commit-msg hook beside the pre-push guard', () => {
    const paragraph = anchoredPassage(README, HOOK_PARAGRAPH, BLANK_LINE);
    for (const token of COMMIT_MSG_HOOK_TOKENS) {
      expect(paragraph, token).toContain(token);
    }
  });

  it('agents name the tracked commit-msg hook as the enforcer', () => {
    expect(AGENTS).toMatch(COMMIT_MSG_ENFORCER);
  });
});
