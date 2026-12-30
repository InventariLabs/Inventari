// Run with: node --test scripts/test_cla_check.cjs
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const cla = require('./cla-check.cjs');

const WORKFLOW = fs.readFileSync(path.join(__dirname, '../.github/workflows/cla.yml'), 'utf8');
const ALICE = { id: 11, login: 'alice' };
const BOB = { id: 12, login: 'bob' };

const commit = (sha, author) => ({
  sha: sha.repeat(40),
  author,
  commit: { author: { name: 'jerzypiatek', email: 'someone@example.com' } },
});

// GitHub as far as the script reaches it, held in memory.
function fakeGitHub({ commits = [], signed = [], labels = [], comments = [], runs = [] } = {}) {
  const state = {
    file: JSON.stringify({ signedContributors: signed }),
    version: 1,
    labels: [...labels],
    comments: [...comments],
    runs,
    rerun: [],
    writes: [],
    beforeWrite: null,
  };
  const reply = (data) => Promise.resolve({ data });
  const rest = {
    issues: {
      listLabelsOnIssue: () => reply(state.labels.map((name) => ({ name }))),
      removeLabel: ({ name }) => {
        state.labels = state.labels.filter((l) => l !== name);
        return reply({});
      },
      listComments: () => reply(state.comments),
      createComment: ({ body }) => {
        const user = { login: 'github-actions[bot]' };
        state.comments.push({ id: 100 + state.comments.length, body, user });
        return reply({});
      },
      updateComment: ({ comment_id, body }) => {
        state.comments.find((c) => c.id === comment_id).body = body;
        return reply({});
      },
    },
    pulls: {
      listCommits: () => reply(commits),
      get: () => reply({ head: { sha: commits.at(-1)?.sha } }),
    },
    repos: {
      getContent: ({ ref }) => {
        assert.equal(ref, 'cla-signatures');
        if (state.file === null) return Promise.reject(Object.assign(new Error(), { status: 404 }));
        const content = Buffer.from(state.file).toString('base64');
        return reply({ content, sha: String(state.version) });
      },
      createOrUpdateFileContents: ({ branch, sha, content }) => {
        assert.equal(branch, 'cla-signatures');
        state.beforeWrite?.();
        if (sha !== String(state.version)) {
          return Promise.reject(Object.assign(new Error('conflict'), { status: 409 }));
        }
        state.file = Buffer.from(content, 'base64').toString('utf8');
        state.version++;
        state.writes.push(state.file);
        return reply({});
      },
    },
    actions: {
      listWorkflowRuns: ({ head_sha }) => {
        assert.equal(head_sha, commits.at(-1).sha);
        return reply({ workflow_runs: state.runs.length > 1 ? [state.runs.shift()] : state.runs });
      },
      reRunWorkflow: ({ run_id }) => {
        state.rerun.push(run_id);
        return reply({});
      },
    },
  };
  const paginate = async (method, params) => (await method(params)).data;
  return { github: { rest, paginate }, state };
}

async function run(github, eventName, payload) {
  const failures = [];
  const core = { setFailed: (m) => failures.push(m), notice: () => {} };
  const context = { eventName, payload, repo: { owner: 'o', repo: 'r' } };
  await cla({ github, context, core, sleep: async () => {} });
  return failures;
}

function checkPr(github, commits, { action = 'opened', count = commits.length, head } = {}) {
  const pr = { number: 7, commits: count, head: { sha: head ?? commits.at(-1).sha } };
  return run(github, 'pull_request_target', { action, pull_request: pr });
}

function comment(github, { user = ALICE, body = cla.SENTENCE, onPr = true } = {}) {
  return run(github, 'issue_comment', {
    repository: { id: 5 },
    issue: { number: 7, ...(onPr && { pull_request: {} }) },
    comment: { id: 900, body, user, created_at: '2030-01-01T00:00:00Z' },
  });
}

const ids = (state) => JSON.parse(state.file).signedContributors.map((s) => s.id);
const failedRun = { id: 1, status: 'completed', conclusion: 'failure' };

test('every commit author has to sign, and one request comment names those left', async () => {
  const commits = [commit('a', ALICE), commit('b', BOB), commit('c', ALICE)];
  const { github, state } = fakeGitHub({ commits, signed: [{ id: BOB.id, name: 'bob' }] });

  assert.equal((await checkPr(github, commits)).length, 1);
  await checkPr(github, commits, { action: 'synchronize' });

  assert.equal(state.comments.length, 1);
  assert.match(state.comments[0].body, /Still to sign:\*\* @alice$/m);
  assert.ok(state.comments[0].body.includes(cla.SENTENCE));
});

test('a signature is matched by account id, not by login', async () => {
  const commits = [commit('a', { id: ALICE.id, login: 'alice-renamed' })];
  const signed = [{ id: ALICE.id, name: 'alice' }];
  const { github, state } = fakeGitHub({ commits, signed });
  assert.deepEqual(await checkPr(github, commits), []);
  assert.deepEqual(state.comments, []);

  const taken = [commit('b', { id: 99, login: 'alice' })];
  const other = fakeGitHub({ commits: taken, signed });
  assert.equal((await checkPr(other.github, taken)).length, 1);
});

test('the allowlisted accounts need no signature', async () => {
  const logins = ['dependabot[bot]', 'renovate[bot]', 'github-actions[bot]', 'jerzypiatek'];
  const commits = logins.map((login, i) => commit(String(i), { id: 50 + i, login }));
  const { github } = fakeGitHub({ commits });
  assert.deepEqual(await checkPr(github, commits), []);
});

test('a commit with no GitHub account fails and says why, whatever name it carries', async () => {
  const commits = [commit('d', null)];
  const { github, state } = fakeGitHub({ commits });

  assert.equal((await checkPr(github, commits)).length, 1);
  assert.match(state.comments[0].body, /No GitHub account for the author of:\*\* dddddddddd\./);
  assert.doesNotMatch(state.comments[0].body, /someone@example\.com/);
});

test('the request turns into the confirmation once everybody has signed', async () => {
  const commits = [commit('a', ALICE)];
  const { github, state } = fakeGitHub({ commits });
  await checkPr(github, commits);
  state.file = JSON.stringify({ signedContributors: [{ id: ALICE.id }] });

  assert.deepEqual(await checkPr(github, commits), []);
  assert.equal(state.comments.length, 1);
  assert.match(state.comments[0].body, /All contributors have signed the CLA/);
});

test("somebody else's comment carrying the marker is left alone", async () => {
  const commits = [commit('a', ALICE)];
  const forged = { id: 1, body: '<!-- cla-check --> mine', user: BOB };
  const { github, state } = fakeGitHub({ commits, comments: [forged] });
  await checkPr(github, commits);
  assert.equal(state.comments[0].body, forged.body);
  assert.equal(state.comments.length, 2);
});

test('signatures that cannot be read never pass the check', async () => {
  const commits = [commit('a', { id: 1, login: 'jerzypiatek' })];
  for (const file of [null, 'not json', '{}']) {
    const { github, state } = fakeGitHub({ commits });
    state.file = file;
    await assert.rejects(checkPr(github, commits));
    await assert.rejects(comment(github));
    assert.deepEqual(state.writes, []);
  }
});

test('commits that cannot all be read never pass the check', async () => {
  const commits = [commit('a', ALICE)];
  const { github } = fakeGitHub({ commits, signed: [{ id: ALICE.id }] });
  assert.equal((await checkPr(github, commits, { count: 251 })).length, 1);
  assert.equal((await checkPr(github, commits, { head: 'f'.repeat(40) })).length, 1);
});

test('the waiver passes, and new commits or reopening withdraw it', async () => {
  const commits = [commit('a', ALICE)];
  for (const action of ['labeled', 'opened', 'unlabeled']) {
    const { github } = fakeGitHub({ commits, labels: ['cla: trivial'] });
    assert.deepEqual(await checkPr(github, commits, { action }), []);
  }
  for (const action of ['synchronize', 'reopened']) {
    const { github, state } = fakeGitHub({ commits, labels: ['cla: trivial', 'docs'] });
    assert.equal((await checkPr(github, commits, { action })).length, 1);
    assert.deepEqual(state.labels, ['docs']);
    assert.match(state.comments[0].body, /label has been removed/);
  }
});

test('signing stores the commenting account in the present format and reruns', async () => {
  const commits = [commit('a', ALICE)];
  const earlier = { id: 0, login: 'jerzypiatek', name: 'Jerzy' };
  const { github, state } = fakeGitHub({ commits, signed: [earlier], runs: [failedRun] });

  assert.deepEqual(await comment(github, { body: ` ${cla.SENTENCE}\n` }), []);

  assert.deepEqual(JSON.parse(state.file).signedContributors, [
    earlier,
    {
      name: 'alice',
      id: 11,
      comment_id: 900,
      created_at: '2030-01-01T00:00:00Z',
      repoId: 5,
      pullRequestNo: 7,
    },
  ]);
  assert.deepEqual(state.rerun, [1]);
});

test('signing twice stores once and still reruns a red check', async () => {
  const commits = [commit('a', ALICE)];
  const { github, state } = fakeGitHub({ commits, signed: [{ id: 11 }], runs: [failedRun] });
  await comment(github);
  assert.deepEqual(state.writes, []);
  assert.deepEqual(state.rerun, [1]);
});

test('only the sentence, and only on a pull request, signs', async () => {
  const commits = [commit('a', ALICE)];
  const { github, state } = fakeGitHub({ commits, runs: [failedRun] });
  await comment(github, { onPr: false });
  await comment(github, { body: `> ${cla.SENTENCE}` });
  await comment(github, { body: 'I have read the CLA Document' });
  assert.deepEqual(state.writes, []);
  assert.deepEqual(state.rerun, []);
});

test('two people signing at the same moment both end up in the file', async () => {
  const commits = [commit('a', ALICE), commit('b', BOB)];
  const { github, state } = fakeGitHub({ commits, runs: [failedRun] });
  state.beforeWrite = () => {
    state.beforeWrite = null;
    state.file = JSON.stringify({ signedContributors: [{ id: BOB.id }] });
    state.version++;
  };
  await comment(github);
  assert.deepEqual(ids(state), [BOB.id, ALICE.id]);
});

test('a check still running is waited for, then rerun if it failed', async () => {
  const commits = [commit('a', ALICE)];
  const running = { id: 1, status: 'in_progress', conclusion: null };
  const { github, state } = fakeGitHub({ commits, runs: [running, failedRun] });
  assert.deepEqual(await comment(github), []);
  assert.deepEqual(state.rerun, [1]);
});

test('a green check is left, and a missing one is reported', async () => {
  const commits = [commit('a', ALICE)];
  const green = { id: 1, status: 'completed', conclusion: 'success' };
  const passed = fakeGitHub({ commits, runs: [green] });
  assert.deepEqual(await comment(passed.github), []);
  assert.deepEqual(passed.state.rerun, []);

  const none = fakeGitHub({ commits });
  assert.equal((await comment(none.github)).length, 1);
  assert.match(none.state.comments[0].body, /Close and reopen/);
});

test('a rerun refused because another signer started it is not a failure', async () => {
  const commits = [commit('a', ALICE)];
  const green = { id: 1, status: 'completed', conclusion: 'success' };
  const { github, state } = fakeGitHub({ commits, runs: [failedRun, green] });
  github.rest.actions.reRunWorkflow = () => Promise.reject(new Error('already running'));
  assert.deepEqual(await comment(github), []);
  assert.deepEqual(state.comments, []);
});

test('the workflow keeps the required check, the sentence and nothing third-party', () => {
  assert.match(WORKFLOW, /^ {2}cla-assistant:$/m);
  assert.ok(WORKFLOW.includes(`comment.body == '${cla.SENTENCE}'`));
  const used = [...WORKFLOW.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1]);
  assert.deepEqual(
    used.filter((u) => !u.startsWith('actions/')),
    [],
  );
  assert.deepEqual(
    [...WORKFLOW.matchAll(/secrets\.(\w+)/g)].map((m) => m[1]),
    [],
  );
  assert.match(WORKFLOW, /ref: \$\{\{ github\.event\.repository\.default_branch \}\}/);
});
