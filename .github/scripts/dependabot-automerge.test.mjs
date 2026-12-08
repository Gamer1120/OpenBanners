import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { eligible, policies } from './dependabot-automerge.mjs';
import { npmSnapshot } from './dependabot-npm.mjs';

const policy = policies['Gamer1120/OpenBanners'];
const base = '9c7920b69540534887f589fb7f21532976f96ad7';
const head = '2dc574dbeee595b5c2f4e543bdd8e21aa05c82cc';
const bot = { login: 'dependabot[bot]', id: 49699333, type: 'Bot' };
const fixture = file => readFileSync(new URL(`./fixtures/website-pr-46/${file}`, import.meta.url), 'utf8');

function server() {
  const pair = policy.paths[1];
  const pr = { state: 'open', user: bot, commits: 1, changed_files: 2,
    title: 'Bump sharp from 0.35.5 to 0.35.6 in /server in the weekly-dependencies group',
    base: { ref: 'main', repo: { id: policy.id } },
    head: { ref: 'dependabot/npm_and_yarn/server/weekly-dependencies-42a47294f6', sha: head, repo: { id: policy.id } } };
  const commits = [{ sha: head, parents: [{ sha: base }], author: bot,
    commit: { message: fixture('commit-message.txt'), verification: { verified: true, reason: 'valid' } } }];
  const revisions = ['before', 'after'].map(side => Object.fromEntries(pair.map(path => [path, fixture(`${side}-${path.split('/')[1]}`)])));
  return { pr, commits, files: pair.map(filename => ({ filename, status: 'modified' })), snapshot: { pair, revisions, fileCount: 2 } };
}

const check = ({ pr, commits, files, snapshot }) => eligible(policy, pr, head, commits, files, base, snapshot);

test('PR #46: real Dependabot singleton group and exact-pinned sharp 0.35 patch', () => {
  assert.equal(check(server()), true);
});

function root() {
  const result = server();
  const { pr, commits, snapshot } = result;
  pr.head.ref = 'dependabot/npm_and_yarn/weekly-dependencies-f229f51cd6';
  pr.title = 'Bump the weekly-dependencies group across 1 directory with 2 updates';
  const packageJson = version => JSON.stringify({ dependencies: { '@scope/foo': '^1.2.0' }, devDependencies: { bar: `~${version}` }, scripts: { build: 'vite build' } });
  const lock = (foo, bar, spec = bar) => `# yarn lockfile v1\n\n"@scope/foo@^1.2.0", "@scope/foo@^1.2.1":\n  version "${foo}"\n\nbar@~${spec}:\n  version "${bar}"\n`;
  const pair = policy.paths[0];
  result.files = pair.map(filename => ({ filename, status: 'modified' }));
  snapshot.pair = pair;
  snapshot.revisions = [
    { 'package.json': packageJson('2.3.0'), 'yarn.lock': lock('1.2.2', '2.3.0') },
    { 'package.json': packageJson('2.4.0'), 'yarn.lock': lock('1.2.3', '2.4.0') },
  ];
  commits[0].commit.message = `${pr.title}

Updates \`@scope/foo\` from 1.2.2 to 1.2.3
Updates \`bar\` from 2.3.0 to 2.4.0

---
updated-dependencies:
- dependency-name: "@scope/foo"
  dependency-version: 1.2.3
  dependency-type: direct:production
  update-type: version-update:semver-patch
  dependency-group: weekly-dependencies
- dependency-name: bar
  dependency-version: 2.4.0
  dependency-type: direct:development
  update-type: version-update:semver-minor
  dependency-group: weekly-dependencies
...
`;
  return result;
}

test('root weekly group checks a manifest minor and a lockfile-only patch independently', () => {
  assert.equal(check(root()), true);
});

test('existing stable single bump can remain lockfile-only', () => {
  const r = root();
  r.pr.head.ref = 'dependabot/npm_and_yarn/scope/foo-1.2.3';
  r.pr.title = 'Bump @scope/foo from 1.2.2 to 1.2.3';
  r.pr.changed_files = r.snapshot.fileCount = 1;
  r.files = r.files.slice(1);
  r.snapshot.revisions[1]['package.json'] = r.snapshot.revisions[0]['package.json'];
  r.snapshot.revisions[1]['yarn.lock'] = r.snapshot.revisions[1]['yarn.lock'].replaceAll('2.4.0', '2.3.0');
  r.commits[0].commit.message = `${r.pr.title}\n\n---\nupdated-dependencies:\n- dependency-name: "@scope/foo"\n  dependency-version: 1.2.3\n  dependency-type: direct:production\n  update-type: version-update:semver-patch\n...\n`;
  assert.equal(check(r), true);
});

const after = r => r.snapshot.revisions[1];
const message = (r, from, to) => { r.commits[0].commit.message = r.commits[0].commit.message.replaceAll(from, to); };
for (const [label, change] of Object.entries({
  'wrong bot identity': r => { r.pr.user = { ...bot, id: 1 }; },
  'wrong bot commit author': r => { r.commits[0].author = { ...bot, id: 1 }; },
  'unsigned commit': r => { r.commits[0].commit.verification.verified = false; },
  'head does not match CI': r => { r.pr.head.sha = 'elsewhere'; },
  'ahead of an older base': r => { r.commits[0].parents[0].sha = 'elsewhere'; },
  'GitHub update-branch merge commit': r => { r.commits[0].parents.push({ sha: 'elsewhere' }); },
  'Actions branch': r => { r.pr.head.ref = 'dependabot/github_actions/weekly-dependencies-f229f51cd6'; },
  'workflow file': r => { r.files[0].filename = '.github/workflows/pull-request.yml'; },
  'mixed directories': r => { r.files[0].filename = 'server/package.json'; },
  'nonweekly metadata': r => message(r, 'dependency-group: weekly-dependencies', 'dependency-group: other'),
  'transitive update metadata': r => message(r, 'direct:development', 'indirect'),
  'wrong update-type': r => message(r, 'semver-minor', 'semver-patch'),
  'malformed metadata': r => message(r, '  dependency-version:', '  version:'),
  'version missing from signed metadata': r => { after(r)['yarn.lock'] = after(r)['yarn.lock'].replace('1.2.3', '1.2.4'); },
  'prerelease': r => { message(r, '1.2.3', '1.2.3-rc.1'); after(r)['yarn.lock'] = after(r)['yarn.lock'].replace('1.2.3', '1.2.3-rc.1'); },
  'mixed-major group': r => { message(r, '2.4.0', '3.0.0'); message(r, 'semver-minor', 'semver-major'); for (const p in after(r)) after(r)[p] = after(r)[p].replaceAll('2.4.0', '3.0.0'); },
  'unrelated manifest script change': r => { after(r)['package.json'] = after(r)['package.json'].replace('vite build', 'vite'); },
  'unrelated manifest change in the same section': r => { after(r)['package.json'] = after(r)['package.json'].replace('^1.2.0', '^1.2.1'); },
  'added direct dependency': r => { after(r)['package.json'] = after(r)['package.json'].replace('"bar":', '"extra":"1.0.0","bar":'); },
  'unlisted lockfile-only direct change': r => {
    message(r, 'Updates `@scope/foo` from 1.2.2 to 1.2.3\n', '');
    r.commits[0].commit.message = r.commits[0].commit.message.replace(/- dependency-name: "@scope\/foo"\n(?:  .*\n){4}/, '');
  },
  'duplicate lockfile selector': r => { after(r)['yarn.lock'] += '\nbar@~2.4.0:\n  version "2.4.0"\n'; },
})) {
  test(`rejects ${label}`, () => {
    const r = root();
    change(r);
    assert.equal(check(r), false);
  });
}

for (const [dep, version] of [['sharp', '0.36.0'], ['other', '0.35.6']]) {
  test(`0.x exception does not cover ${dep} ${version}`, () => {
    const r = server();
    message(r, 'sharp', dep);
    message(r, '0.35.6', version);
    if (version === '0.36.0') message(r, 'semver-patch', 'semver-minor');
    for (const [i, revision] of r.snapshot.revisions.entries()) {
      for (const path in revision) {
        revision[path] = revision[path].replaceAll('sharp', dep);
        if (i) revision[path] = revision[path].replaceAll('0.35.6', version);
      }
    }
    assert.equal(check(r), false);
  });
}

test('immutable tree check rejects a script or file mode change before fetching blobs', async () => {
  const entries = policy.paths[1].map((path, i) => ({ path, mode: '100644', type: 'blob', sha: `before-${i}` }));
  for (const extra of [{ path: '.github/workflows/pull-request.yml', mode: '100644', type: 'blob', sha: 'extra' },
    { ...entries[0], mode: '120000' }]) {
    const next = [entries[0], { ...entries[1], sha: 'changed-lock' }].filter(entry => entry.path !== extra.path);
    const api = async path => {
      assert.match(path, /^git\/trees\//);
      return { truncated: false, tree: path.includes(base) ? entries : [...next, extra] };
    };
    assert.equal(await npmSnapshot(api, policy.paths, base, head), undefined);
  }
});
