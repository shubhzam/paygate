import { createHash, randomUUID } from "node:crypto";

import type { InvoiceReceipt } from "@paygate/shared/invoices";

import { Prisma, type PrismaClient } from "../generated/prisma/client.ts";

export const transactionOptions = {
  isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
  maxWait: 750,
  timeout: 4_000,
};

const receiptFields = { id: true, receivedAt: true } as const;

function receipt(row: { id: string; receivedAt: Date }): InvoiceReceipt {
  return { invoiceId: row.id, status: "received", receivedAt: row.receivedAt.toISOString() };
}

type Submission =
  | { kind: "created" | "replayed"; receipt: InvoiceReceipt }
  | { kind: "conflict" };

export function createInvoiceService(database: PrismaClient) {
  return {
    submit(submissionKey: string, pdf: Buffer, requestId: string): Promise<Submission> {
      const sha256 = createHash("sha256").update(pdf).digest();
      const invoiceId = randomUUID();

      return database.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL synchronous_commit = on`;
        const [created] = await tx.$queryRaw<{ id: string; receivedAt: Date }[]>`
          INSERT INTO invoice_receipt (id, submission_key, sha256, pdf_bytes)
          VALUES (${invoiceId}::uuid, ${submissionKey}::uuid, ${sha256}, ${pdf})
          ON CONFLICT (submission_key) DO NOTHING
          RETURNING id, received_at AS "receivedAt"
        `;
        if (created) {
          await tx.invoiceAuditEvent.create({
            data: { id: randomUUID(), invoiceId, type: "INVOICE_RECEIVED", actor: "local-operator", requestId },
          });
          return { kind: "created", receipt: receipt(created) };
        }

        // A fresh Read Committed snapshot sees the winning insert after the conflict.
        const existing = await tx.invoiceReceipt.findUniqueOrThrow({
          where: { submissionKey },
          select: { ...receiptFields, sha256: true },
        });
        return sha256.equals(existing.sha256)
          ? { kind: "replayed", receipt: receipt(existing) }
          : { kind: "conflict" };
      }, transactionOptions);
    },

    async lookup(invoiceId: string) {
      const row = await database.invoiceReceipt.findUnique({ where: { id: invoiceId }, select: receiptFields });
      return row && receipt(row);
    },

    download(invoiceId: string, requestId: string) {
      return database.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL synchronous_commit = on`;
        const row = await tx.invoiceReceipt.findUnique({
          where: { id: invoiceId },
          select: { pdfBytes: true },
        });
        if (!row) return null;

        await tx.invoiceAuditEvent.create({
          data: { id: randomUUID(), invoiceId, type: "DOCUMENT_DOWNLOAD_PREPARED", actor: "local-operator", requestId },
        });
        return row.pdfBytes;
      }, transactionOptions);
    },
  };
}

export function isStorageUnavailable(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientInitializationError) {
    return ["P1001", "P1002", "P1008", "P1017"].includes(error.errorCode ?? "");
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (["P1001", "P1002", "P1008", "P1017", "P2024", "P2028", "P2034", "P2037"].includes(error.code)) {
      return true;
    }
    if (error.code === "P2010" && typeof error.meta?.code === "string") {
      const code = error.meta.code;
      return code.startsWith("08") || ["40001", "40P01", "53300", "55P03", "57014", "57P01", "57P02", "57P03"].includes(code);
    }
  }
  const connectionFailures = [
    "ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH", "ENOTFOUND", "EPIPE", "ETIMEDOUT",
  ];
  return error instanceof Error && "code" in error && connectionFailures.includes(String(error.code));
}
