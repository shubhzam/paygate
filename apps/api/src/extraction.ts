import { randomUUID } from "node:crypto";
import { request } from "node:http";

import {
  MAX_ACTIVE_EXTRACTIONS,
  MAX_EXTRACTED_TEXT_BYTES,
  MAX_PDF_BYTES,
  type InvoiceExtraction,
} from "@paygate/shared/invoices";

import type { PrismaClient } from "../generated/prisma/client.ts";
import { transactionOptions } from "./invoices.ts";

type ParserResult =
  | { kind: "text"; text: string }
  | { kind: "rejected" | "output_limit" | "timeout" | "unavailable" };

type ExtractionResult = { result: InvoiceExtraction } | { error: keyof typeof parserErrors | "EXTRACT_BUSY" | "INVOICE_NOT_FOUND" };

const parserErrors = {
  EXTRACT_PDF_REJECTED: "INVOICE_EXTRACTION_REJECTED",
  EXTRACT_OUTPUT_LIMIT: "INVOICE_EXTRACTION_OUTPUT_LIMIT",
  EXTRACT_TIMEOUT: "INVOICE_EXTRACTION_TIMEOUT",
  EXTRACT_UNAVAILABLE: "INVOICE_EXTRACTION_UNAVAILABLE",
} as const;

const parserFailure = {
  rejected: "EXTRACT_PDF_REJECTED",
  output_limit: "EXTRACT_OUTPUT_LIMIT",
  timeout: "EXTRACT_TIMEOUT",
  unavailable: "EXTRACT_UNAVAILABLE",
} as const;

const maxCallersPerReceipt = 8;

export function createInvoiceExtraction(database: PrismaClient, parse: (pdf: Uint8Array) => Promise<ParserResult>) {
  const active = new Map<string, { task: Promise<ExtractionResult>; callers: number }>();

  async function extract(invoiceId: string, requestId: string): Promise<ExtractionResult> {
    const audit = { invoiceId, requestId, actor: "local-operator" };
    const row = await database.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL synchronous_commit = on`;
      const stored = await tx.invoiceReceipt.findUnique({
        where: { id: invoiceId },
        select: { pdfBytes: true },
      });
      if (stored) {
        await tx.invoiceAuditEvent.create({
          data: { ...audit, id: randomUUID(), type: "INVOICE_EXTRACTION_STARTED" },
        });
      }
      return stored;
    }, transactionOptions);
    if (!row) return { error: "INVOICE_NOT_FOUND" };

    const parsed = row.pdfBytes.byteLength > 0 && row.pdfBytes.byteLength <= MAX_PDF_BYTES
      ? await parse(row.pdfBytes)
      : { kind: "rejected" } as const;
    const text = parsed.kind === "text" ? parsed.text.trim() : "";
    const error = parsed.kind === "text" ? undefined : parserFailure[parsed.kind];
    const type = error ? parserErrors[error] : text ? "INVOICE_EXTRACTION_SUCCEEDED" : "INVOICE_EXTRACTION_NO_TEXT";

    await database.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL synchronous_commit = on`;
      await tx.invoiceAuditEvent.create({ data: { ...audit, id: randomUUID(), type } });
    }, transactionOptions);

    if (error) return { error };
    return { result: text ? { status: "extracted", text } : { status: "no_text" } };
  }

  return async (invoiceId: string, requestId: string): Promise<ExtractionResult> => {
    const existing = active.get(invoiceId);
    if (existing) {
      if (existing.callers >= maxCallersPerReceipt) return { error: "EXTRACT_BUSY" };
      existing.callers++;
      return existing.task;
    }
    if (active.size >= MAX_ACTIVE_EXTRACTIONS) return { error: "EXTRACT_BUSY" };

    const task = extract(invoiceId, requestId).finally(() => active.delete(invoiceId));
    active.set(invoiceId, { task, callers: 1 });
    return task;
  };
}

export function createSandboxParser(socketPath?: string) {
  return async (pdf: Uint8Array): Promise<ParserResult> => {
    if (!socketPath) return { kind: "unavailable" };

    // Bound the socket request, including the runner response and cleanup.
    const deadline = AbortSignal.timeout(13_000);
    return new Promise((resolve) => {
      const outgoing = request({
        socketPath, path: "/extract", method: "POST", agent: false,
        headers: { "Content-Type": "application/pdf", "Content-Length": pdf.byteLength },
        signal: deadline,
      }, async (incoming) => {
        const outcomes = { 413: "output_limit", 422: "rejected", 504: "timeout" } as const;
        if (incoming.statusCode !== 200) {
          incoming.destroy();
          const status = incoming.statusCode as keyof typeof outcomes;
          resolve({ kind: outcomes[status] ?? "unavailable" });
          return;
        }

        const chunks: Buffer[] = [];
        let size = 0;
        try {
          for await (const chunk of incoming) {
            size += chunk.length;
            if (size > MAX_EXTRACTED_TEXT_BYTES) {
              resolve({ kind: "output_limit" });
              incoming.destroy();
              return;
            }
            chunks.push(chunk);
          }
          resolve({ kind: "text", text: new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size)) });
        } catch {
          resolve({ kind: deadline.aborted ? "timeout" : "unavailable" });
        }
      });
      outgoing.on("error", () => resolve({ kind: deadline.aborted ? "timeout" : "unavailable" }));
      outgoing.end(pdf);
    });
  };
}
