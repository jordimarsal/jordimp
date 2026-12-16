import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

type LockPackages = Readonly<Record<string, LockEntry>>;
type MirroredField = 'engines' | 'dependencies' | 'devDependencies';
type StringRecord = Readonly<Record<string, string>>;
type Triple = readonly [number, number, number];

interface LockEntry extends MirroredValues {
  readonly version?: string;
}

interface MatcherCase {
  readonly packageName: string;
  readonly version: string;
  readonly vulnerable: boolean;
}

type MatcherRow = readonly [readonly string[], readonly string[]];

interface MirroredValues {
  readonly engines?: StringRecord;
  readonly dependencies?: StringRecord;
  readonly devDependencies?: StringRecord;
}

interface ParsedVersion {
  readonly triple: Triple;
  readonly prerelease: boolean;
}

const repoJson = (file: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8'));

const PACKAGE_JSON = repoJson('package.json') as MirroredValues;
const LOCK = (repoJson('package-lock.json') as { readonly packages: LockPackages }).packages;

const LHCI_CLI = '@lhci/cli';
const LHCI_CONTRACT_RANGE = '^0.17.0';
const LIGHTHOUSE = 'lighthouse';
const LIGHTHOUSE_MINIMUM = '13.8.0';
const NODE_FLOOR = '>=22.19.0';

const VULNERABLE: Readonly<Record<string, string>> = {
  '@lhci/cli': '<=0.16.1',
  '@lhci/utils': '0.14.0 - 0.15.1',
  '@puppeteer/browsers': '<=2.13.2',
  'basic-ftp': '<=6.2.3',
  'chromium-bidi': '0.5.13 - 157.0.8081-0',
  'extract-zip': '*',
  'get-uri': '5.0.0 - 8.0.1',
  'lighthouse': '11.7.0-dev.20240320 - 13.3.0',
  'pac-proxy-agent': '6.0.0 - 9.1.0',
  'proxy-agent': '6.0.0 - 8.0.2',
  'puppeteer-core': '19.8.4 - 25.12.0',
  'tmp': '<=0.2.5',
  'ws': '7.0.0 - 7.5.13 || 8.0.0 - 8.22.2',
  'zod': '<4.6.6',
  'chrome-launcher': '0.3.1 - 0.13.4',
  'glob': '<=14.0.5',
  'rimraf': '2.3.0 - 3.0.2 || 4.2.0 - 6.1.3',
  'semver': '<=5.7.2 || 6.0.0 - 6.3.1 || 7.0.0 - 7.8.5',
  'uuid': '<11.1.1',
  'external-editor': '>=1.1.1',
  'inquirer': '3.0.0 - 8.2.6 || 9.0.0 - 9.3.7',
};

const vulnerableRange = (packageName: string): string => {
  const range = VULNERABLE[packageName];
  if (range === undefined) {
    throw new Error(`no vulnerable range recorded for ${packageName}`);
  }
  return range;
};

const ALTERNATIVE_SEPARATOR = ' || ';
const ANY_VERSION = '*';
const COMPARATOR = /^(<=|<|>=)(.+)$/;
const EQUAL = 0;
const HYPHEN_RANGE = /^(.+) - (.+)$/;
const NUMERIC_PART = /^\d+$/;
const PRERELEASE_MARK = '-';
const PRERELEASE_RANK = 0;
const RELEASE_RANK = 1;
const TRIPLE_PARTS = 3;

const parseVersion = (version: string): ParsedVersion => {
  const mark = version.indexOf(PRERELEASE_MARK);
  const core = mark === -1 ? version : version.slice(0, mark);
  const parts = core.split('.');
  if (parts.length !== TRIPLE_PARTS || parts.some((part) => !NUMERIC_PART.test(part))) {
    throw new Error(`not a major.minor.patch version: ${version}`);
  }
  const [major, minor, patch] = parts.map((part) => Number(part));
  return { triple: [major, minor, patch], prerelease: mark !== -1 };
};

const compareTriple = (left: Triple, right: Triple): number =>
  Math.sign(left[0] - right[0] || left[1] - right[1] || left[2] - right[2]);

const releaseRank = (version: ParsedVersion): number =>
  version.prerelease ? PRERELEASE_RANK : RELEASE_RANK;

const compare = (left: string, right: string): number => {
  const a = parseVersion(left);
  const b = parseVersion(right);
  const byTriple = compareTriple(a.triple, b.triple);
  if (byTriple !== EQUAL) {
    return byTriple;
  }
  // Two prereleases of one triple rank equal on purpose: without prerelease ordering no
  // build can be proven newer than the vulnerable ones, so it stays inside the range.
  return releaseRank(a) - releaseRank(b);
};

const satisfies = (relation: number, operator: string): boolean => {
  if (operator === '<=') {
    return relation <= EQUAL;
  }
  if (operator === '<') {
    return relation < EQUAL;
  }
  return relation >= EQUAL;
};

const inAlternative = (version: string, alternative: string): boolean => {
  if (alternative === ANY_VERSION) {
    return true;
  }
  const hyphen = HYPHEN_RANGE.exec(alternative);
  if (hyphen !== null) {
    return compare(version, hyphen[1]) >= EQUAL && compare(version, hyphen[2]) <= EQUAL;
  }
  const comparator = COMPARATOR.exec(alternative);
  if (comparator === null) {
    throw new Error(`unsupported range alternative: ${alternative}`);
  }
  return satisfies(compare(version, comparator[2]), comparator[1]);
};

const isVulnerable = (version: string, range: string): boolean =>
  range.split(ALTERNATIVE_SEPARATOR).some((alternative) => inAlternative(version, alternative.trim()));

const LOCK_ROOT = '';
const MIRRORED_FIELDS: readonly MirroredField[] = ['engines', 'dependencies', 'devDependencies'];
const NODE_MODULES = 'node_modules/';

const nameOf = (path: string): string =>
  path.slice(path.lastIndexOf(NODE_MODULES) + NODE_MODULES.length);

const versionsOf = (lock: LockPackages, packageName: string): readonly string[] =>
  Object.entries(lock)
    .filter(([path]) => nameOf(path) === packageName)
    .map(([, entry]) => entry.version)
    .filter((version): version is string => typeof version === 'string');

const canonical = (record: StringRecord | undefined): string =>
  JSON.stringify(Object.entries(record ?? {}).sort(([left], [right]) => left.localeCompare(right)));

const driftedFields = (lockRoot: MirroredValues, manifest: MirroredValues): MirroredField[] =>
  MIRRORED_FIELDS.filter((field) => canonical(lockRoot[field]) !== canonical(manifest[field]));

const MATCHER_TABLE: Readonly<Record<string, MatcherRow>> = {
  '@lhci/cli': [['0.16.1'], ['0.17.0']],
  '@lhci/utils': [['0.14.0', '0.15.1'], ['0.13.9', '0.16.0']],
  '@puppeteer/browsers': [['2.13.2'], ['2.13.3']],
  'basic-ftp': [['5.3.1', '6.2.3'], ['6.2.4']],
  'chromium-bidi': [['14.0.0', '157.0.8081-0'], ['157.0.8081', '157.0.8090-0']],
  'extract-zip': [['2.0.1', '99.0.0'], []],
  'get-uri': [['6.0.5', '8.0.1'], ['4.0.0', '8.0.2']],
  lighthouse: [['12.6.1', '13.3.0'], ['11.6.0', '13.3.1', '13.8.0']],
  'pac-proxy-agent': [['7.2.0', '9.1.0'], ['5.9.9', '9.1.1']],
  'proxy-agent': [['6.5.0', '8.0.2'], ['8.0.3']],
  'puppeteer-core': [['19.8.4', '24.43.1', '25.12.0'], ['19.8.3', '25.12.1']],
  tmp: [['0.0.33', '0.2.5'], ['0.2.6']],
  ws: [['7.0.0', '7.5.13', '8.0.0', '8.21.3', '8.22.2'], ['6.2.2', '7.5.14', '8.23.0', '9.0.0']],
  zod: [['3.25.76', '4.6.5'], ['4.6.6', '4.6.7']],
  'chrome-launcher': [['0.3.1', '0.13.4'], ['0.3.0', '1.2.1', '1.2.3']],
  glob: [['7.2.3', '14.0.5'], ['14.0.6']],
  rimraf: [['2.3.0', '3.0.2', '4.2.0', '6.1.3'], ['3.0.3', '4.1.0', '6.1.4']],
  semver: [['5.7.2', '6.3.1', '7.8.5'], ['5.7.3', '6.3.2', '7.8.6', '8.0.0']],
  uuid: [['8.3.2', '11.1.0'], ['11.1.1']],
  'external-editor': [['1.1.1', '3.1.0'], ['1.1.0']],
  inquirer: [['6.5.2', '8.2.6', '9.3.7'], ['8.2.7', '9.3.8']],
};

const toCases = (packageName: string, versions: readonly string[], vulnerable: boolean): readonly MatcherCase[] =>
  versions.map((version): MatcherCase => ({ packageName, version, vulnerable }));

const MATCHER_CASES: readonly MatcherCase[] = Object.entries(MATCHER_TABLE).flatMap(
  ([packageName, [vulnerable, safe]]) => [
    ...toCases(packageName, vulnerable, true),
    ...toCases(packageName, safe, false),
  ],
);

const SYNTHETIC_MANIFEST: MirroredValues = {
  engines: { node: '>=22.19.0' },
  dependencies: { astro: '^7.3.3' },
  devDependencies: { '@lhci/cli': '^0.17.0', vitest: '^5.0.1' },
};

const LAGGING_ROOT: MirroredValues = {
  engines: { node: '>=22.18' },
  dependencies: { astro: '^7.3.3' },
  devDependencies: { '@lhci/cli': '^0.15.1', vitest: '^5.0.1' },
};

describe('npm audit baseline 2026-12-16 — range matcher', () => {
  it.each(MATCHER_CASES)('$packageName $version is vulnerable: $vulnerable', ({ packageName, version, vulnerable }) => {
    expect(isVulnerable(version, vulnerableRange(packageName))).toBe(vulnerable);
  });
});

describe('dependency contract — manifest', () => {
  it('declares @lhci/cli ^0.17.0 as a devDependency', () => {
    expect(PACKAGE_JSON.devDependencies?.[LHCI_CLI]).toBe(LHCI_CONTRACT_RANGE);
  });

  it('declares engines.node >=22.19.0', () => {
    expect(PACKAGE_JSON.engines?.node).toBe(NODE_FLOOR);
  });

  it('mirrors package.json engines and dependency ranges in the lockfile root entry', () => {
    expect(driftedFields(LOCK[LOCK_ROOT] ?? {}, PACKAGE_JSON)).toEqual([]);
  });

  it('names the drifted fields when the lockfile root entry lags behind package.json', () => {
    expect(driftedFields(LAGGING_ROOT, SYNTHETIC_MANIFEST)).toEqual(['engines', 'devDependencies']);
  });
});

describe('dependency contract — resolved tree', () => {
  it('resolves every lighthouse instance to 13.8.0 or later', () => {
    const outdated = versionsOf(LOCK, LIGHTHOUSE).filter(
      (version) => compare(version, LIGHTHOUSE_MINIMUM) < EQUAL,
    );
    expect(outdated).toEqual([]);
  });

  it.each(Object.keys(VULNERABLE))(
    '%s resolves outside its vulnerable range or is absent from the lockfile',
    (packageName) => {
      const inside = versionsOf(LOCK, packageName).filter((version) =>
        isVulnerable(version, vulnerableRange(packageName)),
      );
      expect(inside).toEqual([]);
    },
  );
});
