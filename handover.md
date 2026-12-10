# Paygate handover

Continue in `~/Desktop/systems/paygate`. Read the [Paygate system prompt](https://chatgpt.com/library?file_id=libfile_a431f0ac0e848191a390225305196223) first. The local copy is `~/Downloads/paygate-system-prompt.md`. Run `git status --short --branch` and check the [repository](https://github.com/shubhzam/paygate) before making changes.

## What works

- At `/invoices`, a local finance operator can submit one synthetic PDF up to 10 MiB, look up the receipt by Paygate invoice UUID, and download the original bytes. Retrying the same submission key with the same bytes returns the existing receipt. Reusing the key with different valid bytes returns a conflict.
- **Extract text** reads the original PDF by receipt UUID. A short-lived Poppler container extracts the embedded text. The receipt shows either the extracted text or **No text layer found**. The text is transient. Up to two distinct receipts can run concurrently, and overlapping requests for the same receipt share one attempt in the API process.
- PostgreSQL stores the original and the audit events. The extraction attempt records its start and outcome under one request UUID. The API delivers text after the outcome commits. The API sends the PDF to the runner over a private Unix socket. The runner can access the local Docker daemon. The parser runs as a separate unprivileged, network-disabled container with bounded resources and no application credentials. Use the local stack with synthetic PDFs.

See the [run instructions](README.md), [receipt schema](apps/api/prisma/schema.prisma), [invoice handler](apps/api/src/invoice-http.ts), [extraction service](apps/api/src/extraction.ts), and [sandbox runner](apps/api/src/extraction-runner.ts). The first migration creates the receipt and audit tables. The second adds extraction audit outcomes.

Build the parser image with `docker compose build invoice-parser` before starting the stack. The local gitignored `.env` supplies the intake secret. If port 3001 is in use, set `PAYGATE_API_HOST_PORT=13301` when starting Compose. The isolated test stack and its synthetic receipts were removed after verification. Use a fresh synthetic invoice for the next walkthrough.

The local extraction design ZIP is at `~/.codex/visualizations/2026/12/09/01a25867-ee3f-76c3-92b3-132551984fe9/paygate-invoice-text.zip`.

## Verification completed

The frozen pnpm install, workspace tests, production build, and Prisma schema comparison passed. Standalone extraction checks covered readable text, image-only input, malformed PDFs, output limits, container isolation and cleanup, overlapping requests, timeout and retry, runner and PostgreSQL outage recovery, and an audit write failure that blocked text delivery. Chrome verified the synthetic $2,400 `INV-1042` receipt, the image-only message, and clearing the view on reload. The feature checks ran against an isolated Compose stack. The repository's `pnpm test` command still runs the scaffold health tests.

## Proposed next feature

Discuss **structured invoice field extraction for operator review** with Shubham. Use the existing receipt and its embedded text as the input. Use synthetic `INV-1042` as the walkthrough. Have the operator inspect proposed values with their source text before any decision. A small proposed output is invoice reference `INV-1042`, currency `USD`, and invoice total `240000` in minor units.

Agree on these choices before drafting:

1. Which fields belong in the first slice, which source evidence the operator sees, and how the UI represents a missing or ambiguous value. Include a fixture with conflicting totals, such as a subtotal and a total due.
2. Whether the first implementation uses deterministic rules for the synthetic fixtures or a model for varied layouts. If a model enters scope, follow the system prompt's Gemini and LiteLLM requirements, agree on data handling and redaction, and verify the official versions, model availability, and pricing.
3. Whether candidates are a transient preview or an operator-reviewed record. Agree what triggers extraction and what a retry should do. Keep OCR, vendor or duplicate checks, policy decisions, and payments for later scoped features.

After agreeing on scope, produce the planning, tech spec, and dataflow Markdown documents in that order and deliver them in one ZIP. Include a sequence diagram for `INV-1042` and an ambiguous or missing-field path. Verify current official documentation before proposing dependency versions. Discuss the plan and wait for explicit implementation approval, then verify the backend before connecting the UI.
