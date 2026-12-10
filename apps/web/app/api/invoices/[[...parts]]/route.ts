import {
  createDocumentTransferLimit,
  invoiceError,
  invoiceErrorStatus,
  invoiceFilename,
  isInvoiceError,
  isInvoiceExtraction,
  isInvoiceReceipt,
  MAX_PDF_BYTES,
  UPLOAD_TIMEOUT_MS,
  uploadHeaderError,
  UUID_V4,
  type InvoiceErrorCode,
} from "@paygate/shared/invoices";

export const runtime = "nodejs";

const cacheHeaders = { "Cache-Control": "no-store" };
const acquireTransfer = createDocumentTransferLimit();
const proxyTimeoutMs = 23_000;

function failure(code: InvoiceErrorCode) {
  return Response.json(invoiceError(code), { status: invoiceErrorStatus[code], headers: cacheHeaders });
}

function checkBrowserRequest(request: Request) {
  const origin = new URL(process.env.PAYGATE_WEB_ORIGIN ?? "http://localhost:3000");
  return request.headers.get("host") === origin.host
    && request.headers.get("x-paygate-client") === "web"
    && (request.method !== "POST" || request.headers.get("origin") === origin.origin);
}

async function readUpload(request: Request) {
  if (!request.body) return new Uint8Array(0);

  const chunks: Uint8Array[] = [];
  let size = 0;
  const deadline = AbortSignal.timeout(UPLOAD_TIMEOUT_MS);
  const signal = AbortSignal.any([deadline, request.signal]);
  try {
    await request.body.pipeTo(new WritableStream<Uint8Array>({
      write(chunk) {
        size += chunk.byteLength;
        if (size > MAX_PDF_BYTES) throw new RangeError("Upload exceeds the size limit.");
        chunks.push(chunk);
      },
    }), { signal });
  } catch {
    if (size > MAX_PDF_BYTES) return failure("FILE_TOO_LARGE");
    return failure(deadline.aborted ? "UPLOAD_TIMEOUT" : "INVALID_REQUEST");
  }

  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

async function forward(request: Request, parts: string[], body?: Uint8Array<ArrayBuffer>, release?: () => void) {
  let streamOwnsSlot = false;
  try {
    const secret = process.env.PAYGATE_INTAKE_SECRET;
    if (!secret) return failure("UNAUTHORIZED");
    const isExtraction = parts[1] === "extraction";
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(isExtraction ? 26_000 : proxyTimeoutMs)]);
    const headers = new Headers({ Authorization: `Bearer ${secret}` });
    if (request.method === "POST" && parts.length === 0) {
      headers.set("Content-Type", "application/pdf");
      headers.set("Idempotency-Key", request.headers.get("idempotency-key")!);
    }
    const baseUrl = process.env.PAYGATE_API_URL ?? "http://127.0.0.1:3001";
    const upstream = await fetch(new URL(["/invoices", ...parts].join("/"), baseUrl), {
      method: request.method, headers, body, cache: "no-store", redirect: "error", signal,
    });

    if (parts[1] === "document" && upstream.status === 200) {
      const length = upstream.headers.get("content-length");
      if (!upstream.body || upstream.headers.get("content-type") !== "application/pdf"
        || length === null || !/^\d+$/.test(length) || Number(length) < 1 || Number(length) > MAX_PDF_BYTES) {
        await upstream.body?.cancel();
        return failure("API_UNREACHABLE");
      }

      // Keep the slot until the last chunk is consumed or the pipe is cancelled.
      const { readable, writable } = new TransformStream<Uint8Array>();
      void upstream.body.pipeTo(writable, { signal }).catch(() => {}).finally(release);
      streamOwnsSlot = true;
      return new Response(readable, {
        headers: {
          ...cacheHeaders,
          "Content-Type": "application/pdf",
          "Content-Length": length,
          "Content-Disposition": `attachment; filename="${invoiceFilename(parts[0])}"`,
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    const result: unknown = await upstream.json();
    if (isInvoiceError(result) && invoiceErrorStatus[result.error.code] === upstream.status) {
      return Response.json(result, { status: upstream.status, headers: cacheHeaders });
    }
    if (isExtraction) {
      return upstream.status === 200 && isInvoiceExtraction(result)
        ? Response.json(result, { headers: cacheHeaders })
        : failure("API_UNREACHABLE");
    }
    if ((upstream.status === 200 || (request.method === "POST" && upstream.status === 201)) && isInvoiceReceipt(result)) {
      return Response.json(result, { status: upstream.status, headers: cacheHeaders });
    }
    return failure("API_UNREACHABLE");
  } catch {
    return failure("API_UNREACHABLE");
  } finally {
    if (!streamOwnsSlot) release?.();
  }
}

type Context = { params: Promise<{ parts?: string[] }> };

export async function POST(request: Request, { params }: Context) {
  if (!checkBrowserRequest(request)) return failure("FORBIDDEN");
  const { parts = [] } = await params;
  if (parts.length > 0) {
    if (parts.length !== 2 || parts[1] !== "extraction") return failure("METHOD_NOT_ALLOWED");
    if (!UUID_V4.test(parts[0])) return failure("INVALID_INVOICE_ID");
    if (request.headers.has("transfer-encoding") || (request.headers.get("content-length") ?? "0") !== "0") {
      return failure("INVALID_REQUEST");
    }
    return forward(request, parts);
  }

  const key = request.headers.get("idempotency-key");
  if (!key || !UUID_V4.test(key)) return failure("INVALID_KEY");
  const headerError = uploadHeaderError(
    request.headers.get("content-type"), request.headers.get("content-encoding"), request.headers.get("content-length"),
  );
  if (headerError) return failure(headerError);

  const release = acquireTransfer();
  if (!release) return failure("INTAKE_BUSY");

  const body = await readUpload(request);
  if (body instanceof Response) {
    release();
    return body;
  }
  return forward(request, [], body, release);
}

export async function GET(request: Request, { params }: Context) {
  if (!checkBrowserRequest(request)) return failure("FORBIDDEN");
  const { parts = [] } = await params;
  if (parts.length === 0 || parts.length > 2 || (parts.length === 2 && parts[1] !== "document")) {
    return failure("METHOD_NOT_ALLOWED");
  }
  if (!UUID_V4.test(parts[0])) return failure("INVALID_INVOICE_ID");

  const release = parts.length === 2 ? acquireTransfer() : undefined;
  if (release === null) return failure("INTAKE_BUSY");
  return forward(request, parts, undefined, release);
}
