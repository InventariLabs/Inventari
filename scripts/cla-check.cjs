// The CLA check of .github/workflows/cla.yml, run by actions/github-script.
// The job holds a write token: names, titles and comments are only ever data here.
'use strict';

const SENTENCE = 'I have read the CLA Document and I hereby sign the CLA.';
const WAIVER_LABEL = 'cla: trivial';
const ALLOWLIST = ['dependabot[bot]', 'renovate[bot]', 'github-actions[bot]', 'jerzypiatek'];
const BRANCH = 'cla-signatures';
const FILE = 'signatures/cla.json';
const COMMENT_MARKER = '<!-- cla-check -->';
const DOCUMENT = 'https://github.com/InventariLabs/Inventari/blob/main/CLA.md';

const SIGNED_COMMENT = `${COMMENT_MARKER}
✅ All contributors have signed the CLA. Thank you!`;

const REQUEST = `${COMMENT_MARKER}
## Contributor License Agreement

Thank you for your contribution to Inventari! Before we can merge this pull request,
we need you to sign our [Contributor License Agreement](${DOCUMENT}).

Signing takes 5 seconds — just add this comment to this PR:

\`\`\`
${SENTENCE}
\`\`\`

This grants Jerzy Piątek the rights needed for dual licensing (open-source + commercial),
while you retain full copyright over your contributions.

> **Trivial contribution?** If your change is only a typo fix, a formatting correction or
> similarly minor (see [§6 of the CLA](${DOCUMENT}#6-trivial-contributions)),
> say so in a comment and a maintainer will look at it. If they agree, they apply the
> \`${WAIVER_LABEL}\` label and the signature is not required. New commits pushed after that
> remove the label, and the maintainer decides again.`;

// An account is known by its id; a login can change. The allowlist names
// logins, and only the login GitHub linked to a commit counts, never the name
// written into the commit.
function missingSignatures(commits, signatures) {
  const signed = new Set(signatures.map((s) => s.id));
  const unsigned = new Map();
  const unlinked = [];
  for (const { sha, author } of commits) {
    if (!author?.id) unlinked.push(sha.slice(0, 10));
    else if (!ALLOWLIST.includes(author.login) && !signed.has(author.id)) {
      unsigned.set(author.id, author.login);
    }
  }
  return { unsigned: [...unsigned.values()], unlinked };
}

function requestComment({ unsigned, unlinked }) {
  const parts = [REQUEST];
  if (unsigned.length) {
    parts.push(`**Still to sign:** ${unsigned.map((login) => `@${login}`).join(', ')}`);
  }
  if (unlinked.length) {
    parts.push(
      `**No GitHub account for the author of:** ${unlinked.join(', ')}. The check cannot ` +
        `pass, because nobody can sign for these commits. [Add the email address of the ` +
        `commit to your GitHub account](https://github.com/settings/emails) and then post the ` +
        `signing sentence (again, if you have signed already), or rewrite the commits with ` +
        `an address your account has.`,
    );
  }
  return parts.join('\n\n');
}

// Throws on anything but the expected shape, so an unreadable file fails the
// check instead of reading as "nobody has signed" and being overwritten.
async function readSignatures(github, context) {
  const { data } = await github.rest.repos.getContent({ ...context.repo, path: FILE, ref: BRANCH });
  const content = JSON.parse(Buffer.from(data.content, 'base64').toString('utf8'));
  if (!Array.isArray(content.signedContributors)) {
    throw new Error(`${FILE} on ${BRANCH} has no signedContributors list`);
  }
  return { content, sha: data.sha };
}

async function check({ github, context, core }) {
  const pr = context.payload.pull_request;
  const issue = { ...context.repo, issue_number: pr.number };

  // The waiver (CLA.md §6) is a label only people with triage or write access
  // can apply. Read live, not from the event: a re-run replays the old payload.
  const labels = await github.paginate(github.rest.issues.listLabelsOnIssue, issue);
  if (labels.some((l) => l.name === WAIVER_LABEL)) {
    // It covers the commits the maintainer looked at. GitHub sends no
    // `synchronize` for a push to a closed pull request, so `reopened`
    // withdraws it too.
    if (!['synchronize', 'reopened'].includes(context.payload.action)) {
      core.notice(`A maintainer applied \`${WAIVER_LABEL}\`: CLA signature not required.`);
      return;
    }
    await github.rest.issues.removeLabel({ ...issue, name: WAIVER_LABEL });
    await github.rest.issues.createComment({
      ...issue,
      body:
        `New commits may have been pushed after a maintainer waived the CLA (the pull ` +
        `request was updated or reopened), so the \`${WAIVER_LABEL}\` label has been removed and ` +
        `the signature check applies again. A maintainer can label the pull request ` +
        `again if it is still a trivial contribution.`,
    });
  }

  const commits = await github.paginate(github.rest.pulls.listCommits, {
    ...context.repo,
    pull_number: pr.number,
    per_page: 100,
  });
  // GitHub lists at most 250 commits, and a push may land while this runs.
  if (!(commits.length >= pr.commits) || !commits.some((c) => c.sha === pr.head.sha)) {
    core.setFailed('Not every commit of this pull request can be read, so its authors are unknown.');
    return;
  }

  const { content } = await readSignatures(github, context);
  const missing = missingSignatures(commits, content.signedContributors);
  const passed = !missing.unsigned.length && !missing.unlinked.length;
  const body = passed ? SIGNED_COMMENT : requestComment(missing);

  const comments = await github.paginate(github.rest.issues.listComments, {
    ...issue,
    per_page: 100,
  });
  const own = comments.find(
    (c) => c.user?.login === 'github-actions[bot]' && c.body?.startsWith(COMMENT_MARKER),
  );
  if (own) {
    if (own.body !== body) {
      await github.rest.issues.updateComment({ ...context.repo, comment_id: own.id, body });
    }
  } else if (!passed) {
    await github.rest.issues.createComment({ ...issue, body });
  }

  if (!passed) {
    core.setFailed(
      `CLA not signed. Unsigned: ${missing.unsigned.join(', ') || 'none'}. ` +
        `Commits with no GitHub account: ${missing.unlinked.join(', ') || 'none'}.`,
    );
  }
}

async function storeSignature({ github, context, sleep }) {
  const { comment, issue, repository } = context.payload;
  const { id, login } = comment.user;
  if (ALLOWLIST.includes(login)) return;

  for (let attempt = 1; ; attempt++) {
    const { content, sha } = await readSignatures(github, context);
    if (content.signedContributors.some((s) => s.id === id)) return;
    content.signedContributors.push({
      name: login,
      id,
      comment_id: comment.id,
      created_at: comment.created_at,
      repoId: repository.id,
      pullRequestNo: issue.number,
    });
    try {
      await github.rest.repos.createOrUpdateFileContents({
        ...context.repo,
        path: FILE,
        branch: BRANCH,
        sha,
        message: `chore: ${login} signed the CLA`,
        content: Buffer.from(JSON.stringify(content, null, 2)).toString('base64'),
      });
      return;
    } catch (error) {
      // Somebody else signed between the read and the write: read again.
      if (error.status !== 409 || attempt === 10) throw error;
      await sleep(Math.random() * 1000 * attempt);
    }
  }
}

// The required check is the pull request's own run, on its head commit. A run
// started by a comment reports elsewhere, so it has that one run again.
async function rerunCheck({ github, context, core, sleep }) {
  const { data: pr } = await github.rest.pulls.get({
    ...context.repo,
    pull_number: context.payload.issue.number,
  });
  for (let attempt = 1; attempt <= 30; attempt++) {
    const { data } = await github.rest.actions.listWorkflowRuns({
      ...context.repo,
      workflow_id: 'cla.yml',
      event: 'pull_request_target',
      head_sha: pr.head.sha,
      per_page: 1,
    });
    const run = data.workflow_runs[0];
    if (!run) break;
    if (run.status === 'completed') {
      if (run.conclusion === 'success') return;
      try {
        await github.rest.actions.reRunWorkflow({ ...context.repo, run_id: run.id });
        return;
      } catch (error) {
        // Another signer may have started it a moment ago: look again.
        core.notice(error.message);
      }
    }
    // A run under way may have read the signatures before this one was stored.
    await sleep(10_000);
  }
  // GitHub refuses to rerun an old run, among others: only an event of the
  // pull request's own starts a new one.
  await github.rest.issues.createComment({
    ...context.repo,
    issue_number: context.payload.issue.number,
    body:
      'The signature is recorded, but the CLA check could not be run again. ' +
      'Close and reopen this pull request to run it.',
  });
  core.setFailed('Could not run the check again.');
}

async function run({
  github,
  context,
  core,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  if (context.eventName === 'pull_request_target') {
    await check({ github, context, core });
    return;
  }
  const { issue, comment } = context.payload;
  if (
    context.eventName === 'issue_comment' &&
    issue.pull_request &&
    comment.body.trim().toLowerCase() === SENTENCE.toLowerCase()
  ) {
    await storeSignature({ github, context, sleep });
    await rerunCheck({ github, context, core, sleep });
  }
}

module.exports = run;
module.exports.SENTENCE = SENTENCE;
