// Run only from the default branch. PR code and dependencies are never loaded here.
import { eligibleNpm, npmSnapshot } from './dependabot-npm.mjs';
const BOT = 'dependabot[bot]';
const BOT_ID = 49699333;
const UPDATE = /^Bump (\S+) from (\d+\.\d+\.\d+) to (\d+\.\d+\.\d+)$/;
const STABLE = /^[1-9]\d*\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;

export const policies = {
  'Gamer1120/OpenBanners': {
    id: 583027829, ecosystem: 'npm_and_yarn', check: 'Build Docker image',
    paths: [['package.json', 'yarn.lock'], ['server/package.json', 'server/package-lock.json']],
    deploy: 'docker-image.yml',
  },
  'Gamer1120/OpenBanners-overlay': {
    id: 1409137276, ecosystem: 'gradle', check: 'Build and test unsigned Android app',
    paths: [['app/build.gradle']],
  },
};

const isBot = user => user?.login === BOT && user.id === BOT_ID && user.type === 'Bot';

export function eligible(policy, pr, sha, commits, files, baseSha, snapshot) {
  if (!policy || pr.state !== 'open' || pr.draft || !isBot(pr.user) ||
      pr.base.ref !== 'main' || pr.base.repo?.id !== policy.id ||
      pr.head.repo?.id !== policy.id || pr.head.sha !== sha ||
      !pr.head.ref.startsWith(`dependabot/${policy.ecosystem}/`)) return false;

  if (files.length === 0 || files.length !== pr.changed_files ||
      !policy.paths.some(paths => files.every(file => paths.includes(file.filename) &&
        file.status === 'modified' && !file.previous_filename))) return false;

  // Require exactly one verified Dependabot commit; never admit GitHub update-branch merge commits.
  if (pr.commits !== 1 || commits.length !== 1) return false;
  const [commit] = commits;
  if (commit.sha !== sha || !isBot(commit.author) ||
      !commit.commit.verification.verified || commit.commit.verification.reason !== 'valid') return false;
  if (policy.ecosystem === 'npm_and_yarn') {
    if (!baseSha || commit.parents?.length !== 1 || commit.parents[0].sha !== baseSha || !snapshot ||
        snapshot.fileCount !== pr.changed_files) return false;
    return eligibleNpm(pr, commit.commit.message, snapshot.pair, ...snapshot.revisions);
  }
  const [subject] = commit.commit.message.split('\n');
  const update = subject.match(UPDATE);
  if (!update || pr.title !== subject) return false;
  const [, dep, oldVersion, newVersion] = update;
  if (![oldVersion, newVersion].every(version => STABLE.test(version))) return false;
  const old = oldVersion.split('.').map(BigInt);
  const next = newVersion.split('.').map(BigInt);
  if (old[0] !== next[0] || next[1] < old[1] ||
      (next[1] === old[1] && next[2] <= old[2])) return false;
  const type = next[1] === old[1] ? 'patch' : 'minor';
  const metadata = commit.commit.message.match(/\n---\nupdated-dependencies:\n([\s\S]+?)\n\.\.\.(?:\n|$)/)?.[1];
  const lines = metadata?.split('\n');
  if (lines?.length !== 4 ||
      ![`- dependency-name: ${dep}`, `- dependency-name: "${dep}"`, `- dependency-name: '${dep}'`].includes(lines[0]) ||
      ![`  dependency-version: ${newVersion}`, `  dependency-version: "${newVersion}"`, `  dependency-version: '${newVersion}'`].includes(lines[1]) ||
      !/^  dependency-type: direct:(development|production)$/.test(lines[2]) ||
      lines[3] !== `  update-type: version-update:semver-${type}`) return false;

  // app/build.gradle also houses versionCode and signing. Only the exact dependency bump is allowed.
  if (policy.ecosystem === 'gradle') {
    const [file] = files;
    if (files.length !== 1 || file.additions !== 1 || file.deletions !== 1 || !file.patch) return false;
    const changed = file.patch.split('\n').filter(line => /^[+-]/.test(line));
    const before = changed[0]?.match(/^-\s*(?:implementation|testImplementation|androidTestImplementation) ['"]([^'"]+)['"]$/);
    if (changed.length !== 2 || before?.[1] !== `${dep}:${oldVersion}` ||
        changed[1] !== '+' + changed[0].slice(1).replace(`${dep}:${oldVersion}`, `${dep}:${newVersion}`)) return false;
  }
  return true;
}

async function main() {
  const { GITHUB_EVENT_PATH, GITHUB_REPOSITORY, GITHUB_TOKEN } = process.env;
  const { readFile } = await import('node:fs/promises');
  const { workflow_run: run } = JSON.parse(await readFile(GITHUB_EVENT_PATH, 'utf8'));
  const policy = policies[GITHUB_REPOSITORY];
  if (!policy || run.event !== 'pull_request' || run.conclusion !== 'success' ||
      run.head_repository?.id !== policy.id || !isBot(run.actor) ||
      !run.head_branch.startsWith(`dependabot/${policy.ecosystem}/`)) return;

  async function api(path, method = 'GET', body) {
    const response = await fetch(`https://api.github.com/repos/${GITHUB_REPOSITORY}/${path}`, {
      method,
      headers: { Authorization: `Bearer ${GITHUB_TOKEN}`, Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28' },
      body: body && JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
    return response.status === 204 ? undefined : response.json();
  }

  const workflow = await api('actions/workflows/pull-request.yml');
  if (run.workflow_id !== workflow.id) return;
  const prs = run.pull_requests.filter(pr => pr.base.ref === 'main' && pr.base.repo.id === policy.id &&
    pr.head.repo.id === policy.id && pr.head.sha === run.head_sha);
  if (prs.length !== 1 || !Number.isSafeInteger(prs[0].number)) return;
  const { number } = prs[0];
  const pr = await api(`pulls/${number}`);
  // Require the actual PR merge commit to have passed on the current main base, not stale CI.
  const base = await api('git/ref/heads/main');
  if (prs[0].base.sha !== base.object.sha || pr.base.sha !== base.object.sha ||
      pr.mergeable !== true || pr.head.sha !== run.head_sha) {
    console.log(`PR #${number}: stale CI, conflict, or mergeability not ready; not merging`);
    return;
  }
  const jobs = await api(`actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`);
  if (jobs.jobs.filter(job => job.name === policy.check && job.conclusion === 'success').length !== 1) return;
  const [commits, files] = await Promise.all([
    api(`pulls/${number}/commits?per_page=100`), api(`pulls/${number}/files?per_page=100`),
  ]);
  const snapshot = policy.ecosystem === 'npm_and_yarn' && pr.commits === 1 && commits.length === 1 &&
    isBot(pr.user) && isBot(commits[0].author) && commits[0].sha === run.head_sha &&
    commits[0].commit.verification.verified && commits[0].commit.verification.reason === 'valid' &&
    commits[0].parents?.length === 1 && commits[0].parents[0].sha === base.object.sha &&
    await npmSnapshot(api, policy.paths, base.object.sha, run.head_sha);
  if (!eligible(policy, pr, run.head_sha, commits, files, base.object.sha, snapshot)) {
    console.log(`PR #${number}: not eligible; leave for manual review`);
    return;
  }

  // Do not queue permission on future heads. GitHub rejects the merge if the SHA
  // changes or the protected branch's required, up-to-date CI is not satisfied.
  if ((await api('git/ref/heads/main')).object.sha !== base.object.sha) return;
  const result = await api(`pulls/${number}/merge`, 'PUT', { sha: run.head_sha, merge_method: 'squash' });
  if (!result.merged) throw new Error(`PR #${number} did not merge`);
  console.log(`Merged PR #${number}: ${result.sha}`);
  if (policy.deploy) {
    // GITHUB_TOKEN can suppress push-triggered runs, but workflow_dispatch is exempt.
    await api(`actions/workflows/${policy.deploy}/dispatches`, 'POST', { ref: 'main' });
    console.log(`Dispatched Docker image for main after PR #${number}`);
  }
}

if (process.env.GITHUB_ACTIONS === 'true' && process.argv[1]?.endsWith('/dependabot-automerge.mjs')) {
  await main();
}
