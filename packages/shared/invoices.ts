export const MAX_PDF_BYTES = 10 * 1024 * 1024;
export const MAX_EXTRACTED_TEXT_BYTES = 64 * 1024;
export const MAX_ACTIVE_EXTRACTIONS = 2;
export const UPLOAD_TIMEOUT_MS = 15_000;
export const MAX_DOCUMENT_TRANSFERS = 2;
export const UUID_V4 = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;

export interface InvoiceReceipt {
  invoiceId: string;
  status: "received";
  receivedAt: string;
}

export type InvoiceExtraction =
  | { status: "extracted"; text: string }
  | { status: "no_text" };

export function isInvoiceExtraction(value: unknown): value is InvoiceExtraction {
  return !!value && typeof value === "object" && "status" in value
    && (value.status === "no_text" || (value.status === "extracted" && "text" in value
      && typeof value.text === "string" && value.text.length > 0
      && value.text.length <= MAX_EXTRACTED_TEXT_BYTES
      && new TextEncoder().encode(value.text).byteLength <= MAX_EXTRACTED_TEXT_BYTES));
}

export const invoiceErrorStatus = {
  INVALID_KEY: 400,
  INVALID_INVOICE_ID: 400,
  INVALID_PDF: 400,
  INVALID_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  INVOICE_NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  UPLOAD_TIMEOUT: 408,
  SUBMISSION_KEY_CONFLICT: 409,
  FILE_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  INTERNAL_ERROR: 500,
  API_UNREACHABLE: 502,
  STORAGE_UNAVAILABLE: 503,
  INTAKE_BUSY: 503,
  EXTRACT_PDF_REJECTED: 422,
  EXTRACT_OUTPUT_LIMIT: 422,
  EXTRACT_BUSY: 503,
  EXTRACT_UNAVAILABLE: 503,
  EXTRACT_TIMEOUT: 504,
} as const;

export type InvoiceErrorCode = keyof typeof invoiceErrorStatus;

export function invoiceError(code: InvoiceErrorCode) {
  const status: number = invoiceErrorStatus[code];
  return { error: { code, retryable: status === 408 || status === 502 || status === 503 || status === 504 } };
}

export function uploadHeaderError(contentType: string | null, encoding: string | null, length: string | null) {
  if (contentType?.trim().toLowerCase() !== "application/pdf" || (encoding && encoding.toLowerCase() !== "identity")) {
    return "UNSUPPORTED_MEDIA_TYPE";
  }
  if (length !== null && !/^\d+$/.test(length)) {
    return "INVALID_REQUEST";
  }
  if (length !== null && Number(length) > MAX_PDF_BYTES) {
    return "FILE_TOO_LARGE";
  }
  return null;
}

export function createDocumentTransferLimit() {
  let active = 0;
  return function acquire() {
    if (active >= MAX_DOCUMENT_TRANSFERS) return null;
    active++;
    return () => { active--; };
  };
}

export function invoiceFilename(invoiceId: string) {
  return `invoice-${invoiceId}.pdf`;
}

export function isInvoiceReceipt(value: unknown): value is InvoiceReceipt {
  return !!value && typeof value === "object"
    && "invoiceId" in value && typeof value.invoiceId === "string" && UUID_V4.test(value.invoiceId)
    && "status" in value && value.status === "received"
    && "receivedAt" in value && typeof value.receivedAt === "string" && Number.isFinite(Date.parse(value.receivedAt));
}

export function isInvoiceError(value: unknown): value is ReturnType<typeof invoiceError> {
  if (!value || typeof value !== "object" || !("error" in value) || !value.error || typeof value.error !== "object") {
    return false;
  }
  const error = value.error;
  return "code" in error && typeof error.code === "string" && Object.hasOwn(invoiceErrorStatus, error.code)
    && "retryable" in error && error.retryable === invoiceError(error.code as InvoiceErrorCode).error.retryable;
}
