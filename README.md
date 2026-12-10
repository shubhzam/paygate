# Paygate

Paygate accepts a synthetic invoice PDF and returns a receipt you can look up by Paygate invoice ID. The system status page checks PostgreSQL and Redis connectivity.

## Run locally

Start Docker Desktop or another Docker Engine with the Compose plugin. Use Compose v2 or v5.

```sh
cp .env.example .env  # Skip if .env already exists.
# Set PAYGATE_INTAKE_SECRET in .env to a local value from: openssl rand -hex 32
docker compose build invoice-parser
docker compose up -d --build web
```

Open [the status page](http://localhost:3000). Compose applies the Prisma migrations before starting the API. PostgreSQL and Redis are reachable from the API on `paygate-net`. The API and web ports are bound to localhost. If another process uses host port 3001, run `PAYGATE_API_HOST_PORT=13301 docker compose up -d --build web`. The web app still listens on port 3000.

The example credentials are for local development. If a custom PostgreSQL credential contains URL-reserved characters, add a matching `DATABASE_URL` with the credential URL-encoded to your local `.env`.

## Try invoice intake

1. Open [invoice intake](http://localhost:3000/invoices) and choose one synthetic PDF up to 10 MiB.
2. Upload it and copy the Paygate invoice ID from the receipt.
3. Look up the receipt by that ID and use **Download PDF** to retrieve the original.
4. To verify recovery, stop PostgreSQL with `docker compose stop postgres` before uploading. Once you see the temporary storage error, run `docker compose start postgres` and use **Retry upload** on the same page. The browser reuses the submission key.

The default web origin is `http://localhost:3000`. Set `PAYGATE_WEB_ORIGIN` to the exact origin when using a different local address. An empty `PAYGATE_INTAKE_SECRET` disables intake. The status page remains available.

## Try sandboxed text extraction

1. Look up or upload a digitally generated synthetic invoice such as INV-1042 and choose **Extract text** on the receipt.
2. Inspect the embedded text. Upload an image-only synthetic PDF to see **No text layer found**. The text is available on the current receipt view until you reload or switch receipts.
3. Run `docker compose stop extraction-runner` and try extraction to see the temporary sandbox error. Run `docker compose start extraction-runner` and choose **Retry extraction**.
4. The audit records the start and outcome of each attempt. You can inspect the event types with `docker compose exec -T postgres psql -U paygate -d paygate -c "SELECT invoice_id, request_id, type, occurred_at FROM invoice_audit_event ORDER BY occurred_at;"` using the default database configuration.

The local runner uses the Docker socket to start one restricted parser container per attempt. The socket is available to the runner only. The API communicates with it over a separate Unix socket and sends the parser the PDF bytes. Use this setup with synthetic PDFs. The runner has Docker daemon privileges and the parser dependencies receive security updates independently of the app.

## Verify recovery

1. Run `docker compose stop redis` and refresh the page. Expect `503` from the API with Redis down and PostgreSQL up.
2. Run `docker compose start redis` and refresh after Redis reconnects. Expect `200` and both services up.
3. Repeat the stop, check, and start steps for `postgres`. Confirm the API process keeps serving during each outage.
4. Stop `api` and refresh. Expect the page to report **API unreachable**. Run `docker compose start api` to restore service.

Use `docker compose down` when you are done. The PostgreSQL volume is retained.

## Workspace checks

With Node.js 24 LTS and pnpm 10.34.5 installed, run `pnpm install --frozen-lockfile`, `pnpm test`, and `pnpm build`. The Node tests exercise the HTTP contract and probe timeout using simulated dependencies. The recovery steps above exercise running services.
