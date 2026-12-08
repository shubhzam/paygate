# Paygate scaffold dataflow

## Both dependencies respond

Shubham opens `http://localhost:3000`. The page starts in a loading state and the browser sends `GET /api/health` to the web app. The web route calls `GET http://api:3001/health` over `paygate-net`. The browser uses the localhost address throughout. The web container resolves the internal name `api`.

The API runs two checks in parallel. Prisma sends PostgreSQL `SELECT 1 AS ok`, which returns one row with `ok = 1`. The Redis client sends `PING` and gets `PONG`. Both are real round trips over the same connections the API configures for its dependencies.

```mermaid
sequenceDiagram
    participant B as Browser
    participant W as Web app
    participant A as API
    participant P as PostgreSQL
    participant R as Redis
    B->>W: GET /api/health
    W->>A: GET /health
    par Check database
        A->>P: SELECT 1 AS ok
        P-->>A: ok = 1
    and Check Redis
        A->>R: PING
        R-->>A: PONG
    end
    A-->>W: 200 Healthy
    W-->>B: 200 Healthy
```

The browser receives `{"status":"healthy","checks":{"postgres":"up","redis":"up"}}`. The page displays both dependency states. No rows or cache keys are read or written, and model routes, policy decisions, and trace IDs are n/a.

## Redis stops after startup

With the stack running, stop Redis and refresh the status page. PostgreSQL still returns its one row, while the Redis client reports a failed connection or hits its deadline. The API and web route both return `503` with `{"status":"degraded","checks":{"postgres":"up","redis":"down"}}`. The page remains reachable and shows Redis as down. This verifies the difference between a reachable API reporting a dependency failure and a failed API call.

Start Redis again and refresh after it accepts connections. Once the Redis client reconnects and receives `PONG`, the same request returns `200` and the page shows both services up. A completed result is never reused for the next refresh, so recovery appears as soon as a new probe succeeds.
