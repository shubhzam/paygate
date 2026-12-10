import { PrismaPg } from "@prisma/adapter-pg";
import { createClient } from "redis";

import { PrismaClient } from "../generated/prisma/client.ts";
import { createInvoiceExtraction, createSandboxParser } from "./extraction.ts";
import { createHealthChecker } from "./health.ts";
import { createHealthServer } from "./http.ts";
import { createInvoiceHandler } from "./invoice-http.ts";
import { createInvoiceService } from "./invoices.ts";

const { DATABASE_URL, REDIS_URL, PAYGATE_INTAKE_SECRET, PORT = "3001", HOST = "127.0.0.1" } = process.env;
if (!DATABASE_URL || !REDIS_URL) {
  throw new Error("Set DATABASE_URL and REDIS_URL before starting the Paygate API.");
}

const postgres = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: DATABASE_URL,
    connectionTimeoutMillis: 400,
    statement_timeout: 400,
    query_timeout: 500,
  }),
});

const invoiceDatabase = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: DATABASE_URL,
    connectionTimeoutMillis: 500,
    statement_timeout: 3_800,
    query_timeout: 4_500,
    max: 4,
  }),
});
const extractInvoice = createInvoiceExtraction(invoiceDatabase, createSandboxParser(process.env.PAYGATE_EXTRACTION_SOCKET));
const handleInvoice = createInvoiceHandler(createInvoiceService(invoiceDatabase), PAYGATE_INTAKE_SECRET, extractInvoice);

const redis = createClient({
  url: REDIS_URL,
  disableOfflineQueue: true,
  socket: {
    connectTimeout: 500,
  },
});
redis.on("error", () => {
  // The health check reports the state while the client reconnects.
});
function connectRedis() {
  void redis.connect().catch(() => {
    console.error("Redis client stopped connecting.");
  });
}

connectRedis();

const server = createHealthServer(createHealthChecker(
  async () => {
    const rows = await postgres.$queryRaw<{ ok: number }[]>`SELECT 1 AS ok`;
    return rows[0]?.ok === 1;
  },
  async () => {
    if (!redis.isReady) {
      return false;
    }

    // A written command cannot be aborted. Close the stalled connection so
    // the pending probe can settle and the next refresh can try a fresh socket.
    const timeout = setTimeout(() => {
      redis.destroy();
      connectRedis();
    }, 800);
    try {
      return (await redis.ping()) === "PONG";
    } finally {
      clearTimeout(timeout);
    }
  },
), handleInvoice);

server.listen(Number(PORT), HOST, () => {
  console.log(`Paygate API listening on http://${HOST}:${PORT}`);
});

function stop() {
  server.close(() => {
    if (redis.isOpen) {
      redis.destroy();
    }
    void Promise.all([postgres.$disconnect(), invoiceDatabase.$disconnect()]).catch(() => {
      console.error("PostgreSQL client failed to disconnect.");
      process.exitCode = 1;
    });
  });
}

process.once("SIGINT", stop);
process.once("SIGTERM", stop);
