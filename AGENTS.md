# AGENTS.md — github-profile-constellation

## What this project does
Generates animated SVG "constellation" badges for GitHub user profiles, visualizing repos as interconnected nodes in a starfield. Deployed as a Vercel Serverless Function.

## Architecture (single data flow)

```
Request → api/index.ts (validate) → lib/generateConstellation.ts
             parallel fetches (user, repos, Linguist YAML, 6 starred pages via fetchStarredPages())
                 → deterministic SVG layout via seedrandom
                 → SVG string → response
```

### Key files
- **`api/index.ts`** — Vercel handler. Validates `username` + optional `tuiColor`, `showStargazers`, `showBorders`, `fontFamily`, `fontSize`, applies input regex, sets cache header (`public, max-age=1800, s-maxage=1800, stale-while-revalidate=86400` — SWR keeps cold renders away from GitHub camo's timeout).
- **`lib/generateConstellation.ts`** — Core logic: parallel fetches, starred-pages helper, language counting, MST layout, SVG template assembly.
- **`lib/types/`** — Per-interface type files (`GitHubUser`, `GitHubRepo`, `LinguistEntry`, `ConstellationNode`).
- **`lib/__tests__/`** — Snapshot test with frozen `Date.now` and mocked GitHub/linguist API responses.
- **`tsconfig.json`** — TypeScript strict mode, `noEmit: true` (Vercel handles compilation via `@vercel/node@^3.0.0`).
- **`.github/workflows/ci.yml`** — Runs `typecheck`, `lint`, and `test` on push/PR to main, feature/*, fix/*, chore/*.
- **`.github/workflows/supply-chain.yml`** — Runs zizmor (GitHub Actions security audit of workflow files) on push/PR, and dependency-review (checks new/updated deps for vulnerabilities) on pull_request only (gated via job-level `if` condition).
- **`.github/workflows/codeql.yml`** — CodeQL SAST (JavaScript/TypeScript vulnerability analysis) on push, PR, and weekly schedule.
- **`.github/dependabot.yml`** — Weekly automated PRs for npm and GitHub Actions dependency updates.
- **`vercel.json`** — URL rewrite: `/` → `/api/index`.
- **`.eslintrc.json`** — `no-unused-vars: warn`, `no-undef: off` (TypeScript handles types).
- **`.gitattributes`** — `* text=auto eol=lf` to prevent cross-OS diff noise.

### How constellation nodes are computed
Each repo becomes a `<circle>` node positioned around a radial spiral (not a simple circle — uses per-repo `seedrandom` for **deterministic but varied** radius via `repo.size`, `repo.id`, `repo.created_at`, `repo.node_id`). Nodes connected by minimal spanning tree (Prim's algorithm via `flatMap` + `reduce`) using Euclidean distance. If the longest MST edge exceeds 35% of the canvas width, the whole constellation is scaled in (about its center) so all edges stay under the cutoff and the graph is always connected. The constellation is then scaled down (about its center) if its bounding box plus the largest node radius would breach the viewport padding (`viewportPadding`), so nodes never touch the Constellation panel borders. Twinkling animation durations are randomized based on stargazer count and `randNumGen()`.

## Commands

```bash
npm install             # install all deps (Node.js 22+)
npm run typecheck       # tsc --noEmit (strict mode)
npm run lint            # ESLint on api/ and lib/
npm test                # vitest snapshot test
npm run check           # typecheck + lint (fast prereq check)
```

Run the function locally via `vercel dev --debug` or deploy to Vercel.

## Coding conventions

- **TypeScript** with strict mode (`tsconfig.json`). Use ES modules (`import`/`export`).
- **Import `.js` extension** for all relative imports — this matches the ESM spec and the compiled output (TypeScript resolves `.js` → `.mts`/`.ts` at compile time).
- **`import type`** for type-only imports (`import type { GitHubUser } from './types/GitHubUser.js'`).
- **Interfaces** live in `lib/types/`, one file per interface, `export interface` declared inline.
- **Exports**: named only (`export { generateConstellation }`). No default exports from source files.
- **No nested if/for** — prefer early returns, `.filter().forEach()`, `flatMap` + `reduce`.
- **Input validation** in `api/index.ts`: username `/^[a-zA-Z0-9-]{1,39}$/`, color normalized via `normalizeHexColor` (accepts bare hex, optional `#` or `%23` prefix) then checked with `/^#[0-9a-fA-F]{3,6}$/`, `fontFamily` `/^[a-zA-Z0-9 ,'"-]{1,50}$/`, `fontSize` `/^\d{1,2}$/` then clamped to 8–40.
- **SVG output**: string template concatenation (not a library). Color interpolation and glow filters use inline FE composite SVG elements.
- **Terminal text rendered twice**: once with `neonTextGlow` filter, once without — for readability on all backgrounds.
- **User, repos, linguist and starred fetches** batched in a single `Promise.all`; starred pages come from the extracted `fetchStarredPages()` helper. Essential APIs (`user`, `repos`, `linguist`) validated with `res.ok` throws; starred endpoint failure degrades gracefully to empty array.
- **Avoid bare `process.env` access** outside `generateConstellation` — `GITHUB_TOKEN` is read once at the top of the fetch block and passed as `fetchInit`.

## Gotchas & non-obvious details

1. **No build step.** Everything runs on Vercel's Node runtime. `tsconfig.json` uses `noEmit: true` — don't add a build step. Vercel compiles via `@vercel/node@^3.0.0`. **Do not upgrade to v5** — v5 preserves ESM `import` syntax but Vercel's Lambda bundle strips the root `"type": "module"`, causing `SyntaxError: Cannot use import statement outside a module`.

2. **ESM module type is set in the root `package.json`** (`"type": "module"`). Do not add nested `package.json` files under `api/` or `lib/`: Vercel's Node builder treats the nearest `package.json` to the function as its package, so a nested one hides the root dependencies (build logs `typescript is missing from devDependencies` and every module as not found) and the function fails at runtime with `500 FUNCTION_INVOCATION_FAILED`.

3. **The `generateConstellation` function is pure except for the `GITHUB_TOKEN` env var** (used in the Authorization header for rate limiting). To test locally, set `GITHUB_TOKEN` in `.env.local`. The token is optional — `fetchInit` is `undefined` when absent, making unauthenticated requests with stricter rate limits.

4. **Linguist colors** are fetched live from `github/linguist/master/lib/linguist/languages.yml`. New languages won't appear until this fetch runs again — not a bug, just how it works. Hardcoded fallback is `"Python"`.

5. **Deterministic layouts**: Every node position and animation duration uses `seedrandom` with specific string seeds (`${userName}-${userInfo.id}`). Changing any part of the seed formula will shift all positions for a given user — intentional for consistent per-user profiles but surprising if debugging layout issues. Same seed applies to background starfield via `randNumGen()`.

6. **`constellationNodesCount = repos.length`** is used as padding when `repos` is empty (`Array(constellationNodesCount).fill({})`). The API can still generate output with an empty repo list (blank constellation with starfield only).

7. **No caching on the library side** beyond the response header (`public, max-age=1800, s-maxage=1800, stale-while-revalidate=86400` — SWR keeps cold renders away from GitHub camo's timeout). Each request recomputes everything from scratch (3 fetches + 6 starred pages + full SVG template assembly).

8. **Snapshot test freezes `Date.now()` and mocks all fetch calls** via fixture files in `lib/__tests__/__fixtures__/`. The fixtures are anonymized from real R0kshan GitHub data. Run `npm test` after any change to the SVG template to verify the output hasn't drifted. To update the snapshot: `npm test -- --update`.

9. **`fetchStarredPages()`** is a top-level async helper, not nested inside `generateConstellation`. Fetches a fixed `STARRED_PAGES` (6) × `STARRED_PER_PAGE` (50) pages all at once instead of reading the Link header first, so the starfield is capped at 300 stars. Starred repos only feed the background starfield and REST returns ~5.5 KB per repo, so this was measured at ~0.8s vs ~3s for header-driven paging; it must stay under GitHub camo's ~4s timeout. No token required (6 of the 60 unauthenticated requests/hour per IP). Starred fetches share a 2s `AbortSignal.timeout` as a safety net; failed or timed-out pages are skipped silently — empty starfield is preferable to a 500.

10. **Repository URL** in `package.json` was corrected from `vercel-svg-badge-example.git` to `github-profile-constellation.git`.
