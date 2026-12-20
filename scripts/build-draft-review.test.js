import { expect, it } from 'vitest';
import { prepareDraftReviewEnvironment } from './build-draft-review';

it('allows local checks and develop branch builds with server-side credentials', () => {
  expect(() =>
    prepareDraftReviewEnvironment({ CONTENTFUL_PREVIEW_TOKEN: 'test' })
  ).not.toThrow();
  expect(() =>
    prepareDraftReviewEnvironment({
      CONTENTFUL_PREVIEW_TOKEN: 'test',
      WORKERS_CI_BRANCH: 'develop',
    })
  ).not.toThrow();
});

it.each([undefined, 'server-token'])(
  'removes the legacy Vite key while preserving server token precedence (%s)',
  serverToken => {
    const env = {
      CONTENTFUL_PREVIEW_TOKEN: serverToken,
      VITE_CONTENTFUL_PREVIEW_TOKEN: 'legacy-token',
    };
    prepareDraftReviewEnvironment(env);
    expect(env.CONTENTFUL_PREVIEW_TOKEN).toBe(serverToken || 'legacy-token');
    expect(env).not.toHaveProperty('VITE_CONTENTFUL_PREVIEW_TOKEN');
  }
);

it('rejects missing access and any hosted branch other than develop', () => {
  expect(() => prepareDraftReviewEnvironment({})).toThrow(
    'CONTENTFUL_PREVIEW_TOKEN'
  );
  for (const WORKERS_CI_BRANCH of ['main', 'feature/x']) {
    expect(() =>
      prepareDraftReviewEnvironment({
        CONTENTFUL_PREVIEW_TOKEN: 'test',
        WORKERS_CI_BRANCH,
      })
    ).toThrow('restricted to develop');
  }
});
