# Rotaract Zamboanga City West

Welcome to the official repository for the Rotaract Zamboanga City West website!

The website's primary purpose is proof of the club's legitimacy, activity, and
accountability. It presents affiliation, leadership, projects, recognition,
Foundation giving, and contact information in a light editorial dossier.
Participation is a supported secondary action.

## Project Info

- **Canonical public URL in source:** [Rotaract Zamboanga City West](https://rotaract.rotaryzcwest.org/). Verify the live deployment separately.
- **Domain guidance:** Read [CONTEXT.md](CONTEXT.md) before changes and [ADR 0002](docs/adr/0002-legitimacy-as-primary-purpose.md) for the current purpose and design decision.
- **Page behavior specs:** [openspec/specs/README.md](openspec/specs/README.md) (route index and per-page documentation).

## Tech Stack

This project is built with:

- [Node.js](https://nodejs.org/) 22 and npm – runtime and package manager (`package-lock.json` is the only lockfile)
- [Vite](https://vitejs.dev/) – Next Generation Frontend Tooling
- [TypeScript](https://www.typescriptlang.org/) – Typed JavaScript at Any Scale
- [React](https://react.dev/) – A JavaScript library for building user interfaces
- [shadcn/ui](https://ui.shadcn.com/) – Beautifully designed UI components
- [Tailwind CSS](https://tailwindcss.com/) – Utility-first CSS framework
- [PostHog](https://posthog.com/) – Product analytics suite

## Getting Started

Follow these steps to set up and run the project locally:

### Prerequisites

- [Node.js](https://nodejs.org/) 22 or later with npm

### Installation & Development

1. **Clone the repository:**
   ```sh
   git clone <YOUR_GIT_URL>
   cd <YOUR_PROJECT_NAME>
   ```
2. **Install dependencies:**
   ```sh
   npm ci
   ```
3. **Start the development server:**
   ```sh
   npm run dev
   ```
   The app will be available at [http://localhost:8080](http://localhost:8080) by default.

## Continuous integration

`.github/workflows/ci.yml` runs the **Tests and build** check on every pull
request and push to `main` or `develop`. It uses Node.js 22 and `npm ci`, then
runs `npm run check-all`, `npm run test:coverage`, and `npx vite build`.
Type, lint, test, coverage, or bundle errors fail the check.

GitHub builds the browser bundle without Contentful credentials. Cloudflare
Workers Builds keeps the coverage, lint, and full build checks, including
CMS-backed prerendering and generated page validation.

## Local Contentful draft review

Set `VITE_CONTENTFUL_PREVIEW_TOKEN` in your ignored `.env.local`, using the
preview token associated with the existing Contentful delivery API key. Then run:

```sh
npm run dev:drafts
```

This binds to `127.0.0.1` and reads the latest entries and asset captions through
Contentful's read-only Preview API. Refresh the page after changing a draft.
Nothing is published. Do not expose this local server or its token publicly.
Regular development, `build`, and `build:dev` continue to use published content.
Missing preview credentials stop draft mode instead of silently showing live copy.

## Publication and deployment

### Develop draft review

The `develop` branch uses `npm run build:draft-review`. It reads project and
event drafts at build time and marks every page as a draft preview. Other
sections still use published records. The browser reads a saved record snapshot;
rebuild develop to review later Contentful edits.

Use `CONTENTFUL_PREVIEW_TOKEN` as the server-side credential. Workers Builds
variables are shared by every branch, so the guarded build refuses to run on any
branch except `develop` (`WORKERS_CI_BRANCH`). The guarded build can also reuse
`VITE_CONTENTFUL_PREVIEW_TOKEN` and removes that variable before Vite runs. It is never used by
the hosted review browser.
The build fails when access is missing or when run for a branch other than `develop`.
Production and other preview branches keep their existing published-content
builds. Draft review output has `noindex, nofollow` protection; this controls
indexing, not access to the review URL.

For a local check, supply the server-side token to `npm run build:draft-review`
and serve `dist` locally. The build does not publish entries or assets.

### Release states

Keep these states distinct:

- **Local draft review:** The read-only Preview API shows unpublished edits.
- **Publication:** An approved Contentful publication changes the public record.
- **Build output:** The build uses published records to generate route HTML,
  public-only query snapshots, the sitemap, and `404.html`.
- **Verified deployment:** Check the matching Cloudflare deployment, initial HTML,
  headers, sitemap, and missing-route HTTP status on the live host.

Preserve branch and deploy-preview `noindex, nofollow` protection, real HTTP 404
responses, and cached records when a browser refresh fails. New project and event
links appear only when their detail routes exist in the deployed snapshot.

CMS publication and build-hook changes require separate approval. Local checks
do not verify current CMS evidence, draft/publication versions, active hooks, OG
asset approval, or release status. See the
[SEO and release rules](openspec/specs/seo/spec.md#content-publication-and-rebuilds)
for the remaining external checks. Seasonal intake intent and its current
closed-intake gap are in the [home spec](openspec/specs/pages/home/spec.md#seasonal-intake).

## Cloudflare deployment & cutover

The site is a Cloudflare Worker with static assets (`wrangler.jsonc`, Worker
name `rotaract-zambo-city-west`). Static output in `dist` is served by the
assets layer (`html_handling: drop-trailing-slash`, so `/projects/` redirects to
`/projects`; unknown paths get the generated `404.html` with HTTP 404). Only
`/api/*` runs the Worker (`worker/index.ts`).

**Workers Builds.** Connect the repo, enable **Preview Builds**, and set:

- Build command: `npm run build:cloudflare`; deploy command: `npx wrangler deploy`.
  Non-production branches deploy with `npx wrangler preview`, which needs the
  `"previews": {}` block that `wrangler.jsonc` already has.
- Package manager: Workers Builds picks it from the lockfile. Keep
  `package-lock.json` as the only lockfile. A leftover `bun.lockb` makes it run
  `bun install --frozen-lockfile`, which fails when `package.json` has changed.
- Branch rule (Workers Builds only provides `WORKERS_CI_BRANCH`): unset (local) or
  `main` is production (`build`: indexable robots and `_headers.prod`); `develop`
  is the draft review (`build:draft-review`); any other branch is non-production
  (`build:dev`: `noindex, nofollow` and `_headers.dev`). Variables are shared by
  all branches, so production-only values cannot be scoped to `main`.
  Every `develop` build, including PR previews of `develop`, is therefore a
  draft-review build, because Workers Builds cannot tell them apart.
- Build variables (Settings, Builds, Variables and secrets): `VITE_CONTENTFUL_SPACE_ID`,
  `VITE_CONTENTFUL_DELIVERY_TOKEN`, `VITE_CONTENTFUL_ENVIRONMENT`,
  `VITE_PUBLIC_POSTHOG_KEY`, `VITE_PUBLIC_POSTHOG_HOST`, `VITE_TURNSTILE_SITE_KEY`
  (public), `CONTENTFUL_PREVIEW_TOKEN` (develop review, store as a secret and do
  not give it a `VITE_` prefix, which would inline it into the browser bundle),
  and optional `OG_IMAGE_ORIGIN` (defaults to `https://rotaract.rotaryzcwest.org`,
  so preview social images point at production). `VITE_*` values are baked in at
  build time, so a Worker runtime variable does not reach them.
- Production and preview builds have separate variable lists. Each branch also
  gets its own build trigger the first time it is pushed, copying the preview
  list as it was then. If a branch build fails with `Expected parameter
  accessToken`, its trigger has no variables: add them to that branch's trigger.
- Previews have no `CONTACT_LIMITER` binding and are not in `ALLOWED_HOSTNAMES`,
  so the contact form does not work on them. Test it on the custom domain.

**Contact form** (`POST /api/contact`: Turnstile check, then Resend email).
Worker secrets: `TURNSTILE_SECRET_KEY`, `RESEND_API_KEY`. Worker variables:
`CONTACT_TO_EMAIL`, `CONTACT_FROM_EMAIL`, optional `ALLOWED_HOSTNAMES`
(comma-separated, checked against Turnstile's returned hostname). Locally, put
them in an untracked `.dev.vars`; Cloudflare's always-pass Turnstile test secret
(`1x0000000000000000000000000000000AA`) works with `npx wrangler dev`. Add every
hostname that serves the form (production, and any `*.workers.dev` preview you
want to test) to the Turnstile
widget. The sender domain in `CONTACT_FROM_EMAIL` needs Resend DKIM/SPF records
on its DNS. A per-IP rate limit (`CONTACT_LIMITER`, 5/min) is bound in
`wrangler.jsonc`.

**Domain.** The `rotaryzcwest.org` DNS zone is on Cloudflare and
`rotaract.rotaryzcwest.org` is attached to this Worker as a custom domain (a
dashboard step, not done by this repo). `wrangler.jsonc` sets `workers_dev: false`,
so after the first production deploy the site is served only on that domain and the
`*.workers.dev` copy is not indexable. Contact email is sent from a Resend domain
verified on `email.rotaract.rotaryzcwest.org`; set `ALLOWED_HOSTNAMES` to
`rotaract.rotaryzcwest.org` in production. Before decommissioning Netlify,
**export the existing Netlify Forms submissions** (Netlify dashboard, Forms,
Export CSV); they are not migrated.

## Contributing

Pull requests are welcome! For major changes, please open an issue first to discuss what you would like to change.

## License

This project is licensed under the MIT License.
