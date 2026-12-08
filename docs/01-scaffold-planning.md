# Paygate scaffold planning

## Functional knowledge

Prove that a browser can reach the Paygate API and that the API can reach PostgreSQL and Redis. Start the two dependencies, bring up the API, and test it directly before adding the web page. At startup, Compose waits for both containers to pass their checks before starting the API. After startup, every probe reflects the dependencies' current state. The API stays up during an outage so the web page can show which dependency failed.

## Patterns

Contention applies because simultaneous status checks can occupy database connections or queue commands during an outage. Use one in-progress probe per API process and reuse its result only for requests already waiting on it. The other seven patterns are n/a for this scaffold. A manual refresh is enough to verify recovery.

## Core entities

No persisted entities. A health response represents a single observation of two named dependencies, owned by the API and discarded when the request finishes. Natural and surrogate keys, relationships, and entity lifecycle rules are n/a.

## Access patterns

| ID | Read or write | Key or filter | Result size | Frequency and load |
|---|---|---|---|---|
| H1 | Read via Prisma | Constant PostgreSQL `SELECT 1 AS ok` | One row | Once per probe, low local load |
| H2 | Read via Redis client | Connection `PING` | One reply | Once per probe, low local load |
| H3 | Read via the browser | `GET /api/health` on the web app | One status document | Page load and manual refresh, low local load |

Writes and indexes are n/a.

## Object design

Use a route handler, a health checker, and one client instance per dependency per API process. The web route forwards the API response. A small shared package defines the status contract. Plain functions cover these responsibilities.

## Concurrency

Run the two dependency checks in parallel under one request deadline. Share an outstanding probe so repeated refreshes cannot fill the database pool or leave a Redis backlog. Bound driver operations and release the shared probe when both checks finish. Once a dependency reconnects, the next refresh should succeed.

## Decision log

| Decision | Driver and consequence | Alternative and revisit signal |
|---|---|---|
| Use Node's built-in HTTP server | One read-only route needs little plumbing | A framework is right eventually, wrong now. Revisit when several routes need shared validation or middleware. |
| Give the browser a same-origin web route | The browser can reach localhost, and the web container can reach the Compose API hostname | Calling the API from the browser via its Compose hostname is wrong at any scale for this topology. Compose DNS names only resolve inside the network. |
| Share only live probes | Repeated refreshes should preserve recovery visibility and limit contention | Caching completed results is right eventually, wrong now. Revisit if measured probe traffic becomes material. |

## Where this breaks first and open questions

A dependency that stops answering can consume the full probe deadline. The first signal is a browser status change or `503` from the API. The API process is the single point of failure for status checks. The planning review should confirm the HTTP and browser routing choices above.

## Definition of done

- Start the dependencies cleanly and verify the API directly before wiring the page.
- See both dependencies healthy in the page running under Compose.
- Stop each dependency individually. Confirm the failed dependency, `503`, and a reachable API. Restart and confirm recovery without restarting the API.
- Stop the API and confirm the page reports it as unreachable.
