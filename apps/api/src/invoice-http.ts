import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { finished } from "node:stream/promises";

import {
  createDocumentTransferLimit,
  invoiceError,
  invoiceErrorStatus,
  invoiceFilename,
  MAX_PDF_BYTES,
  UPLOAD_TIMEOUT_MS,
  uploadHeaderError,
  UUID_V4,
  type InvoiceErrorCode,
} from "@paygate/shared/invoices";

import type { createInvoiceExtraction } from "./extraction.ts";
import { isStorageUnavailable, type createInvoiceService } from "./invoices.ts";

class UploadError extends Error {
  constructor(readonly code: InvoiceErrorCode) {
    super(code);
  }
}

function readPdf(request: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const timer = setTimeout(() => fail("UPLOAD_TIMEOUT"), UPLOAD_TIMEOUT_MS);

    function cleanup() {
      clearTimeout(timer);
      request.off("data", onData);
      request.off("end", onEnd);
      request.off("close", onClose);
    }
    function fail(code: InvoiceErrorCode) {
      request.pause();
      cleanup();
      reject(new UploadError(code));
    }
    function onData(chunk: Buffer) {
      size += chunk.length;
      if (size > MAX_PDF_BYTES) return fail("FILE_TOO_LARGE");
      chunks.push(chunk);
    }
    function onEnd() {
      cleanup();
      resolve(Buffer.concat(chunks, size));
    }
    function onClose() {
      fail("INVALID_REQUEST");
    }
    // A peer can reset the stream after a size or timeout error has already been sent.
    request.once("error", () => fail("INVALID_REQUEST"));
    request.on("data", onData).once("end", onEnd).once("close", onClose);
  });
}

const pdfFooter = Buffer.from("%%EOF");
const pdfWhitespace = new Set([0, 9, 10, 12, 13, 32]);

function looksLikePdf(pdf: Buffer) {
  if (!/^%PDF-[12]\.\d[\r\n]/.test(pdf.toString("latin1", 0, 9))) return false;
  let end = pdf.length;
  while (end > 0 && pdfWhitespace.has(pdf[end - 1])) end--;
  return end >= pdfFooter.length && pdf.subarray(end - pdfFooter.length, end).equals(pdfFooter);
}

function hash(value: string) {
  return createHash("sha256").update(value).digest();
}

export function createInvoiceHandler(
  service: ReturnType<typeof createInvoiceService>,
  secret?: string,
  extract?: ReturnType<typeof createInvoiceExtraction>,
) {
  const expectedAuthorization = secret ? hash(`Bearer ${secret}`) : null;
  const acquireTransfer = createDocumentTransferLimit();

  return async function handleInvoice(path: string, request: IncomingMessage, response: ServerResponse) {
    const route = /^\/invoices(?:\/([^/]+)(?:\/(document|extraction))?)?$/.exec(path);
    if (!route) return false;

    const [, invoiceId, resource] = route;
    const action = !invoiceId ? "submit" : resource ?? "lookup";
    const allowed = action === "submit" || action === "extraction" ? "POST" : "GET";
    const requestId = randomUUID();
    let knownId = invoiceId && UUID_V4.test(invoiceId) ? invoiceId.toLowerCase() : undefined;
    let bodyConsumed = false;

    function log(outcome: string) {
      console.log(JSON.stringify({ requestId, invoiceId: knownId, action: action === "document" ? "download" : action, outcome }));
    }

    function fail(code: InvoiceErrorCode) {
      log(code);
      if (response.destroyed) return;
      if (!bodyConsumed && request.method === "POST") response.setHeader("Connection", "close");
      response.writeHead(invoiceErrorStatus[code], {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      }).end(JSON.stringify(invoiceError(code)));
    }

    function sendJson(status: number, body: object | null) {
      if (!body) return fail("INVOICE_NOT_FOUND");
      if (response.destroyed) return;
      response.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      }).end(JSON.stringify(body));
    }

    if (!expectedAuthorization || !timingSafeEqual(hash(request.headers.authorization ?? ""), expectedAuthorization)) {
      fail("UNAUTHORIZED");
      return true;
    }
    if (request.method !== allowed) {
      response.setHeader("Allow", allowed);
      fail("METHOD_NOT_ALLOWED");
      return true;
    }
    if (invoiceId && !knownId) {
      fail("INVALID_INVOICE_ID");
      return true;
    }

    const key = request.headers["idempotency-key"];
    if (action === "submit") {
      if (typeof key !== "string" || !UUID_V4.test(key)) {
        fail("INVALID_KEY");
        return true;
      }
      const headerError = uploadHeaderError(
        request.headers["content-type"] ?? null,
        request.headers["content-encoding"] ?? null,
        request.headers["content-length"] ?? null,
      );
      if (headerError) {
        fail(headerError);
        return true;
      }
    }

    if (action === "extraction") {
      if (request.headers["transfer-encoding"] || (request.headers["content-length"] ?? "0") !== "0") {
        fail("INVALID_REQUEST");
        return true;
      }
      bodyConsumed = true;
    }

    const release = action === "submit" || action === "document" ? acquireTransfer() : undefined;
    if (release === null) {
      fail("INTAKE_BUSY");
      return true;
    }

    try {
      if (!knownId) {
        const pdf = await readPdf(request);
        bodyConsumed = true;
        if (!looksLikePdf(pdf)) {
          fail("INVALID_PDF");
          return true;
        }
        const result = await service.submit(String(key).toLowerCase(), pdf, requestId);
        if (result.kind === "conflict") {
          fail("SUBMISSION_KEY_CONFLICT");
          return true;
        }
        knownId = result.receipt.invoiceId;
        log(result.kind);
        sendJson(result.kind === "created" ? 201 : 200, result.receipt);
      } else if (action === "extraction") {
        const outcome = await extract?.(knownId, requestId);
        if (!outcome) fail("EXTRACT_UNAVAILABLE");
        else if ("error" in outcome) fail(outcome.error);
        else {
          log(outcome.result.status);
          sendJson(200, outcome.result);
        }
      } else if (action === "document") {
        const pdf = await service.download(knownId, requestId);
        if (!pdf) {
          fail("INVOICE_NOT_FOUND");
          return true;
        }
        log("download_prepared");
        if (!response.destroyed) {
          response.writeHead(200, {
            "Content-Type": "application/pdf",
            "Content-Disposition": `attachment; filename="${invoiceFilename(knownId)}"`,
            "Content-Length": pdf.byteLength,
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
          }).end(pdf);
        }
      } else {
        const receipt = await service.lookup(knownId);
        if (receipt) log("found");
        sendJson(200, receipt);
      }
    } catch (error) {
      fail(error instanceof UploadError ? error.code : isStorageUnavailable(error) ? "STORAGE_UNAVAILABLE" : "INTERNAL_ERROR");
    } finally {
      if (release) {
        await finished(response, { cleanup: true }).catch(() => {});
        release();
      }
    }
    return true;
  };
}
