// Looks up known vulnerabilities of the system packages in the images that Compose uses, at osv.dev.
// Sends names and versions of public Alpine packages, nothing else. npm packages: `pnpm audit`.
// The programs that an image adds itself (Node.js, PostgreSQL, Redis) are not Alpine packages: their
// versions are printed, compare them with the release notes.
// Usage: node scripts/scan-images.mjs [image...]   Exit code 1 if there is something with a fix.
import { execFileSync } from 'node:child_process';

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' });
const read = (image, file) =>
  docker('run', '--rm', '--network=none', '--entrypoint=cat', image, file);
const given = process.argv.slice(2);
const images = given.length
  ? given
  : [
      ...new Set(
        docker('compose', '--profile', '*', 'config', '--images')
          .trim()
          .split('\n')
          .filter(Boolean),
      ),
    ];

async function ask(path, body) {
  const reply = await fetch(`https://api.osv.dev/v1/${path}`, {
    ...(body && { method: 'POST', body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!reply.ok) throw new Error(`osv.dev answered ${reply.status}`);
  return reply.json();
}

const known = new Map();
/** The version of Alpine's package that repairs it, or undefined. */
async function fixOf(id, name, ecosystem) {
  if (!known.has(id)) known.set(id, await ask(`vulns/${id}`));
  return known
    .get(id)
    .affected?.filter(
      (entry) => entry.package.name === name && entry.package.ecosystem === ecosystem,
    )
    .flatMap(({ ranges = [] }) => ranges.flatMap(({ events }) => events))
    .find(({ fixed }) => fixed)?.fixed;
}

let found = 0;
for (const image of images) {
  const release = read(image, '/etc/alpine-release').trim();
  const packages = new Map();
  for (const entry of read(image, '/lib/apk/db/installed').split('\n\n')) {
    const field = (key) => new RegExp(`^${key}:(.*)$`, 'm').exec(entry)?.[1];
    // Alpine lists vulnerabilities by source package.
    const [name, version] = [field('o') ?? field('P'), field('V')];
    if (name && version) packages.set(`${name} ${version}`, { name, version });
  }
  if (packages.size === 0) throw new Error(`${image}: no package list`);
  const ecosystem = `Alpine:v${release.split('.').slice(0, 2).join('.')}`;
  const list = [...packages.values()];
  const { results } = await ask('querybatch', {
    queries: list.map(({ name, version }) => ({ package: { name, ecosystem }, version })),
  });
  const hits = [];
  for (const [at, { vulns = [] }] of results.entries()) {
    for (const { id } of vulns) {
      const { name, version } = list[at];
      hits.push({ name, version, id, fix: await fixOf(id, name, ecosystem) });
    }
  }
  const own = docker('image', 'inspect', '--format', '{{json .Config.Env}}', image);
  const versions = JSON.parse(own).filter((line) => /^(NODE|PG|REDIS|NGINX)_VERSION=/.test(line));
  console.log(
    `${image}: Alpine ${release}, ${list.length} packages, ${hits.length} known vulnerabilities`,
  );
  if (versions.length) console.log(`  ${versions.join(' ')}`);
  for (const { name, version, id, fix } of hits) {
    console.log(`  ${name} ${version}: ${id}, ${fix ? `fixed in ${fix}` : 'no fix yet'}`);
  }
  found += hits.filter(({ fix }) => fix).length;
}
process.exitCode = found ? 1 : 0;
