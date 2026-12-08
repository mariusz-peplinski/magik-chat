// Sample conversation for the dev-server mock (dev/mock-electron-api.ts) and for README screenshots.
// Plain data only, so it can also be imported from Node. Not part of the app bundle.
import type { Message, RosterEntry, SavedMessage, UiState } from '../shared/types';

export const QUESTION = 'What is the difference between git merge and git rebase? Answer in at most four short lines.';

export const ROSTER: RosterEntry[] = [
  { provider: 'codex', model: 'gpt-5.6-luna', count: 1, effort: 'low' },
  { provider: 'agy', model: 'gemini-3.8-flash', count: 1, effort: 'low' },
  { provider: 'agy', model: 'claude-sonnet-4-6', count: 1 },
];

export const UI_STATE: UiState = { roster: ROSTER, cwd: '', toolMode: 'readonly', includeContext: true };

const CODEX_LOG = [
  'OpenAI Codex v0.171.0 (research preview)',
  '--------',
  'workdir: C:\\Users\\dev',
  'model: gpt-5.6-luna',
  'provider: openai',
  'approval: never',
  'sandbox: read-only',
  'reasoning effort: low',
  'session id: 0199f3c2-5a1e-7b40-9d1c-4e8a2f6b7c30',
  '--------',
  'user',
  QUESTION,
  'thinking',
  'Comparing merge and rebase in four lines.',
  'codex',
].join('\n');

const ANSWERS = {
  codex: [
    '`git merge` combines branches with a new merge commit, preserving both histories.',
    '`git rebase` moves your commits onto another base, creating a linear history.',
    'Merge is safer for shared branches; rebase keeps history cleaner but rewrites commits.',
  ].join('\n'),
  gemini: [
    '* `git merge` combines branches by creating a new 3-way merge commit, preserving exact branch history.',
    "* `git rebase` moves your branch's base by replaying its commits on top of another branch, rewriting history.",
    '* **Merge** keeps a non-linear, true historical record; **rebase** creates a clean, linear project history.',
    '* **Rule of thumb**: Never rebase commits that have already been pushed to a shared public branch.',
  ].join('\n'),
  sonnet: [
    '- `git merge` combines two branches by creating a new "merge commit," preserving the full history of both branches.',
    '- `git rebase` replays your commits on top of another branch, rewriting history for a cleaner, linear log.',
    '- Merge is safer for shared/public branches; rebase is preferred for local cleanup before merging.',
    '- The golden rule: **never rebase commits that have already been pushed and shared.**',
  ].join('\n'),
  merged: [
    '`git merge` combines histories; it may fast-forward or create a merge commit, preserving existing commits and branch structure.',
    '`git rebase` replays commits onto a new base, rewriting their IDs and usually producing a linear history.',
    'Merge is generally safer for shared branches; rebase is useful for local cleanup before publishing.',
    '“Never rebase pushed commits” is a strong rule of thumb, not an absolute—avoid it when others may have based work on them.',
  ].join('\n'),
};

const T0 = Date.UTC(2026, 11, 8, 9, 14, 0);

function group(id: string, kind: Message['kind'], question: string, answers: Partial<Message>[]): Message[] {
  const groupId = `g-${id}`;
  return [
    { id: `${groupId}-user`, role: 'user', kind, provider: answers[0]?.provider ?? '', model: answers[0]?.model ?? '',
      content: question, stderr: '', status: 'done', groupId },
    ...answers.map((a, i): Message => ({
      id: `${id}-${i}`, role: 'agent', kind, provider: '', model: '', content: '', stderr: '', status: 'done',
      groupId, startedAt: T0, ...a,
    })),
  ];
}

/** The three answers from the README's first screenshot. */
export const ANSWERS_GROUP: Message[] = group('mergerebase', 'chat', QUESTION, [
  { provider: 'codex', model: 'gpt-5.6-luna', effort: 'low', content: ANSWERS.codex, stderr: CODEX_LOG,
    stats: { durationMs: 9_200, tokens: 21_480 } },
  { provider: 'agy', model: 'gemini-3.8-flash', effort: 'low', content: ANSWERS.gemini, stats: { durationMs: 7_100 } },
  { provider: 'agy', model: 'claude-sonnet-4-6', content: ANSWERS.sonnet, stats: { durationMs: 8_900 } },
]);

/** Codex merging the three answers above (README's third screenshot). */
export const CONSOLIDATED_GROUP: Message[] = group('merged', 'consolidate', `Consolidate 3 answers to: ${QUESTION}`, [
  { provider: 'codex', model: 'gpt-5.6-luna', effort: 'low', content: ANSWERS.merged, stderr: CODEX_LOG,
    stats: { durationMs: 10_300, tokens: 22_010 } },
]);

/** A second thread started from a pinned answer, with a verify run and a cost line. */
export const THREAD: Message[] = [
  { id: 'divider-1', role: 'user', kind: 'divider', provider: '', model: '', content: 'New thread', stderr: '', status: 'done' },
  { id: 'context-1', role: 'user', kind: 'context', provider: 'codex', model: 'gpt-5.6-luna', content: ANSWERS.merged,
    stderr: '', status: 'done' },
  ...group('followup', 'chat', 'Show the two commands for bringing a feature branch up to date with main, one per strategy.', [
    { provider: 'claude', model: 'sonnet', content: [
      'Merge `main` into the branch:',
      '',
      '```sh',
      'git switch feature',
      'git merge main',
      '```',
      '',
      'Or replay the branch on top of `main`:',
      '',
      '```sh',
      'git switch feature',
      'git rebase main',
      '```',
      '',
      '| Strategy | History | Safe on shared branches |',
      '|---|---|---|',
      '| merge | keeps both lines | yes |',
      '| rebase | linear | only if nobody else uses the branch |',
      '',
      'See [git-rebase](https://git-scm.com/docs/git-rebase) for the details.',
    ].join('\n'), stats: { durationMs: 14_200, tokens: 9_830, costUsd: 0.041 } },
    { provider: 'kimi', model: 'kimi-code/k3', content: [
      '### Merge',
      '`git checkout feature && git merge main`',
      '',
      '### Rebase',
      '`git checkout feature && git rebase main`',
      '',
      '> Rebasing rewrites the feature branch, so push it with `--force-with-lease` afterwards.',
    ].join('\n'), stats: { durationMs: 11_600 } },
  ]),
];

/** Runs that ended badly: cancelled, a failing CLI, and one interrupted by closing the app. */
export const ERRORS: Message[] = group('errors', 'verify', 'Verify the answer from Codex · GPT-5.6 Luna (low)\n\nFocus: check the commands', [
  { provider: 'claude', model: 'opus', effort: 'high', status: 'error', error: 'Cancelled',
    stderr: 'Reading README.md\nSearching: git rebase --onto' },
  { provider: 'kimi', model: 'kimi-code/k3', status: 'error', error: 'Exited with code 1',
    stderr: 'Error: authentication required. Run `kimi login` and try again.' },
  // pending runs cannot survive a restart: the app marks this one "Interrupted (app closed)"
  { provider: 'codex', model: 'gpt-5.6-sol', status: 'pending', stderr: 'OpenAI Codex v0.171.0 (research preview)' },
]);

export const SAVED: SavedMessage[] = [
  { id: 'mergerebase-2', provider: 'agy', model: 'claude-sonnet-4-6', content: ANSWERS.sonnet, timestamp: T0 + 60_000 },
  { id: 'merged-0', provider: 'codex', model: 'gpt-5.6-luna', content: ANSWERS.merged, timestamp: T0 + 120_000 },
];

export const SCENARIOS: Record<string, Message[]> = {
  empty: [],
  answers: ANSWERS_GROUP,
  consolidated: [...ANSWERS_GROUP, ...CONSOLIDATED_GROUP],
  thread: [...ANSWERS_GROUP, ...CONSOLIDATED_GROUP, ...THREAD],
  errors: [...ANSWERS_GROUP, ...ERRORS],
};

/** Canned reply for runs started in the dev server. */
export const CANNED_REPLY = [
  'Here is what I found:',
  '',
  '- The prompt reached this mock, not a real CLI.',
  '- Answers appear after a few seconds, like a short real run.',
  '',
  '```ts',
  "window.electronAPI.sendPrompt({ id, provider: 'codex', model: 'gpt-5.6-luna', prompt, toolMode: 'readonly', effort: 'low' });",
  '```',
].join('\n');
