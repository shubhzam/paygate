import { createServer, type ServerResponse } from "node:http";

import type { HealthResponse } from "@paygate/shared";

export function createHealthServer(checkHealth: () => Promise<HealthResponse>) {
  return createServer(async (request, response) => {
    const path = request.url?.split("?", 1)[0];
    if (path !== "/health") {
      return send(response, 404, { error: "NOT_FOUND" });
    }

    if (request.method !== "GET") {
      response.setHeader("Allow", "GET");
      return send(response, 405, { error: "METHOD_NOT_ALLOWED" });
    }

    const health = await checkHealth();
    send(response, health.status === "healthy" ? 200 : 503, health);
  });
}

function send(response: ServerResponse, status: number, body: HealthResponse | { error: string }) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(body));
}
