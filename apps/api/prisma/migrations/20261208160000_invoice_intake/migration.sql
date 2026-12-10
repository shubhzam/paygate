BEGIN;

CREATE TYPE "invoice_audit_event_type" AS ENUM ('INVOICE_RECEIVED', 'DOCUMENT_DOWNLOAD_PREPARED');

CREATE TABLE "invoice_receipt" (
    "id" UUID NOT NULL,
    "submission_key" UUID NOT NULL,
    "sha256" BYTEA NOT NULL,
    "pdf_bytes" BYTEA NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_receipt_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "invoice_receipt_sha256_length" CHECK (octet_length("sha256") = 32),
    CONSTRAINT "invoice_receipt_pdf_size" CHECK (octet_length("pdf_bytes") BETWEEN 1 AND 10485760)
);

CREATE UNIQUE INDEX "invoice_receipt_submission_key_key" ON "invoice_receipt"("submission_key");

CREATE TABLE "invoice_audit_event" (
    "id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "type" "invoice_audit_event_type" NOT NULL,
    "actor" TEXT NOT NULL,
    "request_id" UUID NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_audit_event_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "invoice_audit_event_invoice_id_fkey" FOREIGN KEY ("invoice_id")
        REFERENCES "invoice_receipt"("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

COMMIT;
