import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, onTestFinished } from 'vitest';

interface HookRun {
  readonly status: number | null;
  readonly stderr: string;
  readonly spawnError: string;
}

interface MessageCase {
  readonly why: string;
  readonly message: string;
}

interface SubjectCase {
  readonly why: string;
  readonly subject: string;
}

interface UnreadableCase {
  readonly why: string;
  readonly argumentsOf: (scratch: string) => readonly string[];
}

const HOOK = new URL('../../.githooks/commit-msg', import.meta.url);
const HOOK_TIMEOUT_MS = 10_000;
const AUDIT_DATE = '2026-12-21'; // stands in for $(date -I) in the workflow's message

const QUALITY_WORKFLOW = readFileSync(new URL('../../.github/workflows/quality.yml', import.meta.url), 'utf8');
const COMMIT_COMMAND = /git commit -m "([^"]*)"/;
const DATE_SUBSTITUTION = '$(date -I)';

const REJECTED = 'rejected';
const SKIPPED = 'skipping';
const EXPECTED_FORMAT = '<type>(<scope>)!:';

// Spawned by path with the message file as its only argument, which is how git
// runs it: the executable bit and the shebang are part of what is exercised.
const runHook = (args: readonly string[]): HookRun => {
  const run = spawnSync(fileURLToPath(HOOK), args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: HOOK_TIMEOUT_MS,
  });
  return { status: run.status, stderr: run.stderr, spawnError: run.error?.message ?? '' };
};

// A fresh directory per case: no shared mutable state between cases.
const scratchDirectory = (): string => {
  const directory = mkdtempSync(join(tmpdir(), 'commit-msg-spec-'));
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
};

const messageFile = (message: string): string => {
  const file = join(scratchDirectory(), 'COMMIT_EDITMSG');
  writeFileSync(file, message);
  return file;
};

// A hook that is missing or not executable never runs: spawnSync leaves the
// status null and its spawn error says why.
const evidenceOf = (run: HookRun): string => (run.spawnError === '' ? run.stderr : run.spawnError);

const expectAccepted = (run: HookRun): void => {
  expect(run.status, evidenceOf(run)).toBe(0);
  // exit 0 alone would also be the fail-open skip over an unreadable file
  expect(run.stderr, 'accepted, not skipped').not.toContain(SKIPPED);
};

// The workflow is the source of truth for the bot's message: a moved line is a
// red test, not a silent skip.
const botCommitMessage = (workflow: string): string => {
  const message = COMMIT_COMMAND.exec(workflow)?.[1];
  if (message === undefined) {
    throw new Error('quality.yml no longer commits with git commit -m "…" — the bot message moved');
  }
  return message.replaceAll(DATE_SUBSTITUTION, AUDIT_DATE);
};

const CONVENTIONAL_SUBJECTS: readonly MessageCase[] = [
  { why: 'bare type', message: 'chore: tidy\n' },
  { why: 'scope', message: 'feat(auth): add refresh-token rotation\n' },
  {
    why: 'scope and breaking mark',
    message: 'build(deps)!: bump @lhci/cli to 0.17.0 and clear 21 npm advisories\n\nBREAKING CHANGE: engines\n',
  },
  { why: 'breaking mark without scope', message: 'chore!: drop Node 18 support\n' },
  { why: 'non-standard type this repository uses', message: 'deploy: porter (ask-gen) a CPU\n' },
];

const GENERATED_SUBJECTS: readonly MessageCase[] = [
  { why: 'git merge default', message: "Merge branch 'feat/x' into main\n" },
  {
    why: 'GitHub merge subject',
    message: 'Merge pull request #1 from jordimarsal/feat/front-deps-hardening\n',
  },
  {
    why: "this repository's own merge form",
    message: 'Merge feature/f14-contact-email: publish hello@jordimp.net from a single CONTACT_EMAIL literal\n',
  },
  {
    why: 'git revert default',
    message: 'Revert "feat(deploy)!: production switch to the redesign"\n\nThis reverts commit abc1234.\n',
  },
  { why: 'fixup of a non-conforming target', message: 'fixup! ask-api: hardening (F25)\n' },
  { why: 'squash', message: 'squash! docs(readme): fix typo\n' },
];

const SUBJECT_LESS_MESSAGES: readonly MessageCase[] = [
  { why: 'empty file', message: '' },
  { why: 'spaces and tabs only', message: ' \t\n  \n' },
  {
    why: 'an editor left on the template',
    message:
      '\n# Please enter the commit message for your changes. Lines starting\n' +
      '# with "#" will be ignored, and an empty message aborts the commit.\n' +
      '#\n',
  },
];

const NON_CONFORMING_SUBJECTS: readonly SubjectCase[] = [
  { why: 'hyphen in the type', subject: 'ask-api: hardening (F25)' },
  { why: 'no type', subject: 'updated some stuff' },
  { why: 'uppercase type', subject: 'Feat: uppercase type' },
  { why: 'missing space', subject: 'feat:no-space' },
  { why: 'the bare version npm version writes', subject: '0.5.0' },
];

const UNREADABLE_MESSAGE_FILES: readonly UnreadableCase[] = [
  { why: 'a path that does not exist', argumentsOf: (scratch) => [join(scratch, 'absent')] },
  { why: 'no argument', argumentsOf: () => [] },
  { why: 'a directory', argumentsOf: (scratch) => [scratch] },
];

describe('commit-msg hook contract (R13–R17)', () => {
  it.each(CONVENTIONAL_SUBJECTS)('accepts conventional subjects — $why', ({ message }) => {
    expectAccepted(runHook([messageFile(message)]));
  });

  it('accepts the quality bot commit message read from quality.yml', () => {
    expectAccepted(runHook([messageFile(botCommitMessage(QUALITY_WORKFLOW))]));
  });

  it.each(GENERATED_SUBJECTS)('accepts git-generated subjects — $why', ({ message }) => {
    expectAccepted(runHook([messageFile(message)]));
  });

  it.each(SUBJECT_LESS_MESSAGES)('passes a subject-less message through to git — $why', ({ message }) => {
    expectAccepted(runHook([messageFile(message)]));
  });

  it.each(NON_CONFORMING_SUBJECTS)(
    'rejects a non-conforming subject without touching the message file — $why',
    ({ subject }) => {
      const file = messageFile(`${subject}\n`);
      const before = readFileSync(file);
      const run = runHook([file]);
      expect(run.status, evidenceOf(run)).toBe(1);
      expect(run.stderr).toContain(REJECTED);
      expect(run.stderr).toContain(subject);
      expect(run.stderr).toContain(EXPECTED_FORMAT);
      expect(readFileSync(file), 'the hook never rewrites the message').toEqual(before);
    },
  );

  it.each(UNREADABLE_MESSAGE_FILES)('fails open when the message file is unreadable — $why', ({ argumentsOf }) => {
    const run = runHook(argumentsOf(scratchDirectory()));
    expect(run.status, evidenceOf(run)).toBe(0);
    expect(run.stderr).toContain(SKIPPED);
  });
});
