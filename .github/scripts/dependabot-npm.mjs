import { isDeepStrictEqual } from 'node:util';

const GROUP = 'weekly-dependencies';
const NAME = '(?:@[a-z0-9._-]+/)?[a-z0-9._-]+';
const VERSION = '(?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*)';
const SPEC = new RegExp(`^([~^]?)(${VERSION})$`);
const UPDATE = new RegExp(`^Updates \`(${NAME})\` from (${VERSION}) to (${VERSION})$`);
const SECTIONS = { dependencies: 'production', devDependencies: 'development', optionalDependencies: 'production', peerDependencies: 'production' };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function semverUpdate(directory, name, from, to) {
  const [major, minor, patch] = from.split('.').map(BigInt);
  const [nextMajor, nextMinor, nextPatch] = to.split('.').map(BigInt);
  if (major !== nextMajor || nextMinor < minor || (minor === nextMinor && nextPatch <= patch)) return;
  // Keep the 0.x ban except for patch releases on the server's pinned sharp 0.35 line (#46).
  if (major === 0n && !(directory === '/server' && name === 'sharp' && minor === 35n && nextMinor === minor)) return;
  return minor === nextMinor ? 'patch' : 'minor';
}

function signedUpdates(message, directory, grouped) {
  const blocks = message.split('\n---\nupdated-dependencies:\n');
  if (blocks.length !== 2) return;
  const [body, trailer] = blocks;
  const lines = trailer.match(/^([\s\S]+?)\n\.\.\.(?:\n|$)/)?.[1].split('\n');
  const width = grouped ? 5 : 4;
  if (!lines || lines.length % width) return;
  const versions = new Map();
  const summaries = grouped ? body.split('\n').filter(line => line.startsWith('Updates ')) : [body.split('\n')[0].replace(/^Bump (\S+) /, 'Updates `$1` ')];
  for (const summary of summaries) {
    const update = summary.match(UPDATE);
    if (!update || versions.has(update[1])) return;
    versions.set(update[1], update.slice(2));
  }
  const updates = new Map();
  const scalar = (prefix, value, line) => ['', '"', "'"].some(q => line === `${prefix}${q}${value}${q}`);
  for (let i = 0; i < lines.length; i += width) {
    const [dependency, version, type, change, group] = lines.slice(i, i + width);
    const name = dependency.replace(/^- dependency-name: /, '').replace(/^["']|["']$/g, '');
    const pair = versions.get(name);
    if (!pair || updates.has(name) || !scalar('- dependency-name: ', name, dependency)) return;
    const [from, to] = pair;
    const kind = semverUpdate(directory, name, from, to);
    if (!kind || !scalar('  dependency-version: ', to, version) ||
        !/^  dependency-type: direct:(production|development)$/.test(type) ||
        change !== `  update-type: version-update:semver-${kind}` ||
        (grouped && !scalar('  dependency-group: ', GROUP, group))) return;
    updates.set(name, { from, to, type: type.split(':').at(-1) });
  }
  if (updates.size && updates.size === versions.size && (grouped || updates.size === 1)) return updates;
}

// Read Yarn classic's selectors and resolved versions only; ignore nested/transitive
// dependency lists. Unsupported top-level syntax and ambiguous selectors fail closed.
function yarnVersions(text) {
  if (!text.split('\n').includes('# yarn lockfile v1')) return;
  const selectors = new Map();
  let keys = [];
  let version;
  function flush() {
    for (const key of keys) {
      if (!version || selectors.has(key)) return false;
      selectors.set(key, version);
    }
    return true;
  }
  for (const line of text.split('\n')) {
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith(' ')) {
      if (!keys.length) return;
      if (line.startsWith('  version ')) {
        const match = line.match(/^  version (?:"([^"\\\s]+)"|([^"\\\s]+))$/);
        if (version || !match) return;
        version = match[1] ?? match[2];
      }
      continue;
    }
    if (!flush() || !line.endsWith(':')) return;
    const tokens = line.slice(0, -1).match(/"(?:[^"\\]|\\.)*"|[^, "\s]+/g);
    if (!tokens || `${tokens.join(', ')}:` !== line) return;
    keys = tokens.map(token => token.startsWith('"') ? JSON.parse(token) : token);
    version = undefined;
  }
  if (flush()) return selectors;
}

function lockedVersions(directory, text, manifest) {
  if (directory === '/') {
    const selectors = yarnVersions(text);
    return selectors && ((name, spec) => selectors.get(`${name}@${spec}`));
  }
  const lock = JSON.parse(text);
  if (lock.lockfileVersion !== 3 || !object(lock.packages) || !object(lock.packages['']) ||
      !Object.keys(SECTIONS).every(section => isDeepStrictEqual(lock.packages[''][section], manifest[section]))) return;
  return name => {
    const entry = lock.packages[`node_modules/${name}`];
    return !entry?.link && entry?.version;
  };
}

export function eligibleNpm(pr, message, paths, before, after) {
  try {
    const [manifestPath, lockPath] = paths;
    const directory = manifestPath === 'package.json' ? '/' : '/server';
    const prefix = `dependabot/npm_and_yarn/${directory === '/' ? '' : 'server/'}`;
    const branch = pr.head.ref.slice(prefix.length);
    if (!pr.head.ref.startsWith(prefix)) return false;
    const grouped = /^weekly-dependencies-[a-f0-9]+$/.test(branch);
    if (!grouped && (branch.startsWith(`${GROUP}-`) || branch.includes(`${GROUP}/`))) return false;
    if (!grouped && pr.title !== message.split('\n')[0]) return false;
    const updates = signedUpdates(message, directory, grouped);
    if (!updates) return false;
    const old = JSON.parse(before[manifestPath]);
    const next = JSON.parse(after[manifestPath]);
    if (!object(old) || !object(next)) return false;
    const other = manifest => Object.fromEntries(Object.entries(manifest).filter(([key]) => !Object.hasOwn(SECTIONS, key)));
    if (!isDeepStrictEqual(other(old), other(next))) return false;
    const oldVersion = lockedVersions(directory, before[lockPath], old);
    const nextVersion = lockedVersions(directory, after[lockPath], next);
    if (!oldVersion || !nextVersion) return false;
    for (const [section, type] of Object.entries(SECTIONS)) {
      if (Object.hasOwn(old, section) !== Object.hasOwn(next, section)) return false;
      const a = Object.hasOwn(old, section) ? old[section] : {};
      const b = Object.hasOwn(next, section) ? next[section] : {};
      if (!object(a) || !object(b) || !isDeepStrictEqual(Object.keys(a).sort(), Object.keys(b).sort())) return false;
      for (const name of Object.keys(a)) {
        const from = oldVersion(name, a[name]);
        const to = nextVersion(name, b[name]);
        if (typeof from !== 'string' || typeof to !== 'string') return false;
        if (a[name] === b[name] && from === to) continue;
        if (section !== 'dependencies' && section !== 'devDependencies') return false;
        const update = updates.get(name);
        if (!update || update.type !== type || update.from !== from || update.to !== to) return false;
        const beforeSpec = typeof a[name] === 'string' && a[name].match(SPEC);
        const afterSpec = typeof b[name] === 'string' && b[name].match(SPEC);
        if (!beforeSpec || !afterSpec || beforeSpec[1] !== afterSpec[1] ||
            (a[name] !== b[name] && (afterSpec[2] !== to || !semverUpdate(directory, name, beforeSpec[2], afterSpec[2]))) ||
            (directory === '/server' && name === 'sharp' && from.startsWith('0.') && (a[name] !== from || b[name] !== to))) return false;
        updates.delete(name);
      }
    }
    return updates.size === 0;
  } catch (error) {
    if (error instanceof SyntaxError) return false;
    throw error;
  }
}

// Compare immutable commit trees, not a mutable PR patch or partial diff. Reject
// symlinks, mode changes, renames, additions, deletions and any other file change.
export async function npmSnapshot(api, paths, base, head) {
  const trees = await Promise.all([base, head].map(sha => api(`git/trees/${sha}?recursive=1`)));
  if (trees.some(tree => tree.truncated !== false)) return;
  const [a, b] = trees.map(tree => new Map(tree.tree.filter(entry => entry.type !== 'tree').map(entry => [entry.path, entry])));
  const files = [...new Set([...a.keys(), ...b.keys()])].filter(path => !isDeepStrictEqual(a.get(path), b.get(path)));
  const pair = paths.find(pair => files.includes(pair[1]) && files.every(path => pair.includes(path)));
  if (!pair || [a, b].some(tree => pair.some(path => tree.get(path)?.mode !== '100644' || tree.get(path).type !== 'blob'))) return;
  const revisions = await Promise.all([a, b].map(async tree => Object.fromEntries(await Promise.all(pair.map(async path => {
    const blob = await api(`git/blobs/${tree.get(path).sha}`);
    if (blob.encoding !== 'base64' || blob.sha !== tree.get(path).sha) throw new Error('Unexpected Git blob');
    return [path, Buffer.from(blob.content, 'base64').toString('utf8')];
  })))));
  return { pair, revisions, fileCount: files.length };
}
