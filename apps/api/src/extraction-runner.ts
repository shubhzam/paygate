import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { promisify } from "node:util";

import { MAX_ACTIVE_EXTRACTIONS, MAX_EXTRACTED_TEXT_BYTES, MAX_PDF_BYTES } from "../../../packages/shared/invoices.ts";

const docker = promisify(execFile);
const socketPath = "/run/paygate-extraction/runner.sock";
const parserImage = process.env.PAYGATE_PARSER_IMAGE ?? "paygate-invoice-parser:local";

function runParser(pdf: Buffer): Promise<{ status: number; text?: Buffer }> {
  return new Promise((resolve) => {
    const name = `paygate-parse-${randomUUID()}`;
    const child = spawn("docker", [
      "run", "--rm", "--interactive", "--pull=never", "--name", name,
      "--network=none", "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges",
      "--user=65532:65532", "--memory=128m", "--memory-swap=128m", "--cpus=0.5",
      "--pids-limit=32", "--ulimit=core=0", "--log-driver=none",
      parserImage,
    ], { stdio: ["pipe", "pipe", "ignore"] });

    const output: Buffer[] = [];
    let size = 0;
    let stopStatus: number | undefined;
    const deadline = setTimeout(() => stop(504), 8_000);

    function stop(status: number) {
      if (stopStatus) return;
      stopStatus = status;
      child.kill("SIGKILL");
    }

    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_EXTRACTED_TEXT_BYTES) stop(413);
      else output.push(chunk);
    });
    child.stdin.on("error", () => {
      // A parser can exit before consuming all input. The exit status determines the outcome.
    });
    child.on("error", () => { stopStatus ??= 503; });
    child.once("close", async (code) => {
      clearTimeout(deadline);
      if (stopStatus) {
        if (stopStatus !== 503) {
          // Killing the local CLI does not kill the container. It may have already exited and auto-removed.
          await docker("docker", ["container", "rm", "-f", name], { timeout: 2_000, killSignal: "SIGKILL" }).catch(() => {});
        }
        resolve({ status: stopStatus });
      } else if (code === 0) {
        resolve({ status: 200, text: Buffer.concat(output, size) });
      } else if (code === 1 || code === 3 || code === 99) {
        resolve({ status: 422 });
      } else {
        resolve({ status: code === 124 ? 504 : 503 });
      }
    });
    child.stdin.end(pdf);
  });
}

async function readInput(request: IncomingMessage, size: number) {
  const pdf = Buffer.allocUnsafe(size);
  let offset = 0;
  for await (const chunk of request) {
    if (offset + chunk.length > size) return null;
    offset += chunk.copy(pdf, offset);
  }
  return offset === size ? pdf : null;
}

let active = 0;
const server = createServer({ headersTimeout: 2_000, requestTimeout: 3_000, connectionsCheckingInterval: 500 },
  async (request, response) => {
    const length = request.headers["content-length"] ?? "";
    const size = Number(length);
    if (request.method !== "POST" || request.url !== "/extract" || request.headers["content-type"] !== "application/pdf"
      || !/^\d+$/.test(length) || size < 1 || size > MAX_PDF_BYTES || request.headers["content-encoding"]) {
      response.writeHead(422, { Connection: "close" }).end();
      return;
    }
    if (active >= MAX_ACTIVE_EXTRACTIONS) {
      response.writeHead(503, { Connection: "close" }).end();
      return;
    }
    active++;
    try {
      const pdf = await readInput(request, size);
      const { status, text } = pdf ? await runParser(pdf) : { status: 422, text: undefined };
      response.writeHead(status, {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Length": text?.byteLength ?? 0,
        "Cache-Control": "no-store",
      }).end(text);
    } catch {
      if (!response.destroyed) response.writeHead(503).end();
    } finally {
      active--;
    }
  },
);

rmSync(socketPath, { force: true });
server.listen(socketPath, () => chmodSync(socketPath, 0o666));

process.once("SIGTERM", () => server.close());
