# Paygate scaffold tech spec

## Version targets

Implementation pins verified December 8, 2026. The workspace lockfile records the transitive dependency versions.

| Component | Target | Official reference |
|---|---|---|
| Runtime and HTTP server | Node.js 24 LTS (24.23.0 container image), built-in `node:http` | [Node.js 24 LTS](https://nodejs.org/en/blog/release/v24.11.0) · [HTTP API](https://nodejs.org/docs/latest-v24.x/api/http.html) |
| Language | TypeScript 5.9.3 | [TypeScript 5.9](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-5-9.html) |
| Workspace | pnpm 10.34.5 and Turborepo 2.11.13 | [pnpm compatibility](https://pnpm.io/installation) · [Turborepo 2.11](https://turborepo.dev/blog/2-11) |
| Web | Next.js 16.5.1 App Router and React / React DOM 19.3.1 | [Next.js 16.5.1](https://github.com/vercel/next.js/releases/tag/v16.5.1) · [Next.js installation](https://nextjs.org/docs/app/getting-started/installation) · [React releases](https://react.dev/versions) |
| Styling and state | Tailwind CSS 4.3.5, Redux Toolkit 2.15.0 with RTK Query, React Redux 9.3.1 | [Tailwind with Next.js](https://tailwindcss.com/docs/installation/framework-guides/nextjs) · [Redux Toolkit releases](https://github.com/reduxjs/redux-toolkit/releases) · [Redux with Next.js](https://redux.js.org/usage/nextjs) · [React Redux](https://github.com/reduxjs/react-redux/releases/tag/v9.2.0) |
| PostgreSQL | PostgreSQL 17.12, Prisma ORM 7.10.1, matching `@prisma/client` and `@prisma/adapter-pg`, `pg` 8.23.0 | [PostgreSQL support](https://www.postgresql.org/support/versioning/) · [Prisma requirements](https://www.prisma.io/docs/orm/v7/reference/system-requirements) · [Prisma PostgreSQL adapter](https://www.prisma.io/docs/orm/v7/core-concepts/supported-databases/postgresql) · [node-postgres releases](https://github.com/brianc/node-postgres/blob/master/CHANGELOG.md) |
| Redis | Redis Open Source 8.8.5, node-redis 6.0.1 | [Redis 8.8](https://redis.io/docs/latest/operate/oss_and_stack/stack-with-enterprise/release-notes/redisce/redisos-8.8-release-notes/) · [node-redis releases](https://github.com/redis/node-redis/releases) |
| Containers | Docker Compose v2 or v5 plugin | [Compose releases](https://docs.docker.com/compose/releases/release-notes/) · [Startup order](https://docs.docker.com/compose/how-tos/startup-order/) |

## Requirements and boundaries

The local scaffold proves connectivity and shows recovery from dependency failure. Use `apps/api`, `apps/web`, and `packages/shared`. The shared package holds the response types. The web app uses an RTK Query API slice for the single status page. PostgreSQL and Redis run on `paygate-net`, with separate Dockerfiles for API and web. Publish the web port `3000` and API port `3001` on localhost for development.

Compose first waits for PostgreSQL's `pg_isready` and Redis's `redis-cli ping`. The API's readiness is then measured by the real queries below. Start the web service once the API service has started so the same page can display startup and outage states.

## Contracts

`GET /health` on the API accepts no body. Return JSON with `Cache-Control: no-store` and a stable dependency field for each service.

| HTTP status | Body | Meaning |
|---|---|---|
| 200 | `{"status":"healthy","checks":{"postgres":"up","redis":"up"}}` | Both probes succeeded. |
| 503 | `{"status":"degraded","checks":{"postgres":"down","redis":"up"}}` | At least one probe failed or timed out. Either or both checks can be `down`. |
| 404 | `{"error":"NOT_FOUND"}` | The API path is unknown. |
| 405 | `{"error":"METHOD_NOT_ALLOWED"}` | A method other than GET was sent to `/health`. Include `Allow: GET`. |

The browser calls `GET /api/health` on the web app. The Next.js route calls `http://api:3001/health` inside Compose with caching disabled, forwarding the API's valid `200` and `503` responses. A connection error, timeout, invalid payload, or unexpected upstream status yields `502` with `{"error":"API_UNREACHABLE"}`. The page reads a valid `503` body from RTK Query's error result and displays the reported dependency states. It shows a separate API-unreachable status for `502` or loss of the web request.

## Data and failure handling

Prisma sends `SELECT 1 AS ok` through the configured application connection. Redis sends `PING` and requires `PONG`. The checks run concurrently with a one-second API response budget and a two-second web-to-API deadline. Bound PostgreSQL pool acquisition and query execution separately. Disable Redis offline queuing and bound command lifetime. The API reports a timeout as `down`, keeps the process running, and avoids starting duplicate driver operations while the shared probe is settling.

Schemas, migrations, indexes, and seeds are n/a. A gitignored local `.env` contains connection settings. Keep the database URL server-side, omit raw exceptions and configuration from responses, and expose health only through the local development ports. Feature policy and audit contracts are n/a.
