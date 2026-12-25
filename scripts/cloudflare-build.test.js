import { expect, it } from 'vitest';
import { missingVariables, selectBuild } from './cloudflare-build';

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

const contentful = {
  WORKERS_CI: '1',
  VITE_CONTENTFUL_SPACE_ID: 'space',
  VITE_CONTENTFUL_DELIVERY_TOKEN: 'token',
};

it.each([
  ['a complete branch build', contentful, []],
  ['a local build that uses .env', {}, []],
  [
    'a trigger with no variables',
    { WORKERS_CI: '1' },
    ['VITE_CONTENTFUL_SPACE_ID', 'VITE_CONTENTFUL_DELIVERY_TOKEN'],
  ],
  [
    'a develop build without a preview token',
    { ...contentful, WORKERS_CI_BRANCH: 'develop' },
    ['CONTENTFUL_PREVIEW_TOKEN'],
  ],
  [
    'a develop build with the VITE_ preview token',
    {
      ...contentful,
      WORKERS_CI_BRANCH: 'develop',
      VITE_CONTENTFUL_PREVIEW_TOKEN: 'preview',
    },
    [],
  ],
])('reports missing build variables for %s', (_, env, expected) => {
  expect(missingVariables(env)).toEqual(expected);
});
