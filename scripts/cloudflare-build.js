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

// Without these the prerender step crashes, but only after the tests and lint
// have run. Checked on Workers Builds only: local builds read them from .env.
export function missingVariables(env) {
  if (!env.WORKERS_CI) return [];
  const missing = [
    'VITE_CONTENTFUL_SPACE_ID',
    'VITE_CONTENTFUL_DELIVERY_TOKEN',
  ].filter(name => !env[name]);
  if (
    selectBuild(env) === 'build:draft-review' &&
    !env.CONTENTFUL_PREVIEW_TOKEN &&
    !env.VITE_CONTENTFUL_PREVIEW_TOKEN
  ) {
    missing.push('CONTENTFUL_PREVIEW_TOKEN');
  }
  return missing;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const missing = missingVariables(process.env);
  if (missing.length) {
    console.error(
      `Missing build variables: ${missing.join(', ')}. Add them to this branch's build trigger (see README, Workers Builds).`
    );
    process.exit(1);
  }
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
