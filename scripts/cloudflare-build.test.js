import { expect, it } from 'vitest';
import { selectBuild } from './cloudflare-build';

it.each([
  [undefined, 'build'], // local build: production behavior
  ['', 'build'],
  ['main', 'build'],
  ['develop', 'build:draft-review'],
  ['feature/contact-form', 'build:dev'],
  ['chore/migrate-to-cloudflare', 'build:dev'],
])('maps WORKERS_CI_BRANCH=%j to npm run %s', (branch, script) => {
  expect(selectBuild({ WORKERS_CI_BRANCH: branch })).toBe(script);
});
