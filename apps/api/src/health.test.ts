import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";

import { createHealthChecker } from "./health.ts";
import { createHealthServer } from "./http.ts";

test("a slow probe degrades the response without starting another driver operation", async () => {
  const pending = Promise.withResolvers<boolean>();
  let postgresCalls = 0;
  const check = createHealthChecker(
    () => ++postgresCalls === 1 ? pending.promise : Promise.resolve(true),
    async () => true,
    25,
  );

  const first = check();
  assert.equal(check(), first);
  assert.deepEqual(await first, {
    status: "degraded",
    checks: { postgres: "down", redis: "up" },
  });
  assert.equal(check(), first);
  assert.equal(postgresCalls, 1);

  pending.resolve(true);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal((await check()).status, "healthy");
  assert.equal(postgresCalls, 2);
});

test("the HTTP route reports healthy, degraded, and recovered dependencies", async (context) => {
  let postgresUp = true;
  let redisUp = true;
  const server = createHealthServer(createHealthChecker(
    async () => {
      if (!postgresUp) {
        throw new Error("Connection refused");
      }
      return true;
    },
    async () => redisUp,
  ));
  server.listen(0, "127.0.0.1");
  context.after(() => server.close());
  await once(server, "listening");

  const address = server.address();
  assert(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}`;
  let response = await fetch(`${url}/health`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), {
    status: "healthy",
    checks: { postgres: "up", redis: "up" },
  });

  redisUp = false;
  response = await fetch(`${url}/health`);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    status: "degraded",
    checks: { postgres: "up", redis: "down" },
  });

  redisUp = true;
  postgresUp = false;
  response = await fetch(`${url}/health`);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    status: "degraded",
    checks: { postgres: "down", redis: "up" },
  });

  postgresUp = true;
  response = await fetch(`${url}/health`);
  assert.equal(response.status, 200);
  await response.arrayBuffer();

  response = await fetch(`${url}/health`, { method: "POST" });
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("Allow"), "GET");
  await response.arrayBuffer();

  response = await fetch(`${url}/missing`);
  assert.equal(response.status, 404);
  await response.arrayBuffer();
});
