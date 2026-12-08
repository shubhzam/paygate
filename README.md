# Paygate

The local scaffold checks whether the Paygate API can reach PostgreSQL and Redis. The status page shows each dependency and lets you run a fresh check.

## Run locally

Start Docker Desktop or another Docker Engine with the Compose plugin. Use Compose v2 or v5.

```sh
cp .env.example .env
docker compose up -d --build api
curl -i http://127.0.0.1:3001/health
docker compose up -d --build web
```

Open [the status page](http://localhost:3000). The database and Redis are reachable from the API on `paygate-net`. The API and web ports are bound to localhost.

The example credentials are for local development. If a custom PostgreSQL credential contains URL-reserved characters, add a matching `DATABASE_URL` with the credential URL-encoded to your local `.env`.

## Verify recovery

1. Run `docker compose stop redis` and refresh the page. Expect `503` from the API with Redis down and PostgreSQL up.
2. Run `docker compose start redis` and refresh after Redis reconnects. Expect `200` and both services up.
3. Repeat the stop, check, and start steps for `postgres`. Confirm the API process keeps serving during each outage.
4. Stop `api` and refresh. Expect the page to report **API unreachable**. Run `docker compose start api` to restore service.

Use `docker compose down` when you are done. The PostgreSQL volume is retained.

## Workspace checks

With Node.js 24 LTS and pnpm 10.34.5 installed, run `pnpm install --frozen-lockfile`, `pnpm test`, and `pnpm build`. The Node tests exercise the HTTP contract and probe timeout using simulated dependencies. The recovery steps above exercise running services.
