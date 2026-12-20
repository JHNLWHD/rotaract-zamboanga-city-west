// Workers Builds has one build command; this picks the build for the branch.
// WORKERS_CI_BRANCH is the only context Cloudflare provides (no CONTEXT or
// DEPLOY_PRIME_URL). Rule: unset (local) or `main` => production; `develop` =>
// draft review; any other branch => non-production (noindex).
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export function selectBuild(env) {
  const branch = env.WORKERS_CI_BRANCH;
  if (!branch || branch === 'main') return 'build';
  return branch === 'develop' ? 'build:draft-review' : 'build:dev';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // TEMP diagnostic: names only, never values.
  console.log('build env names:', Object.keys(process.env).filter((k) => /^(VITE_|CONTENTFUL|WORKERS_CI)/.test(k)).sort().join(', '));
  const steps = [
    ['run', 'test:coverage'],
    ['run', 'lint:check'],
    ['run', selectBuild(process.env)],
  ];
  for (const args of steps) {
    const { status } = spawnSync('npm', args, { stdio: 'inherit' });
    if (status !== 0) process.exit(status ?? 1);
  }
}
