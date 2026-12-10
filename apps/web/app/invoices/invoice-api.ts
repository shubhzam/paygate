import { configureStore } from "@reduxjs/toolkit";
import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";

import { isInvoiceError, type InvoiceErrorCode, type InvoiceReceipt } from "@paygate/shared/invoices";

export const invoiceClientHeaders = { "X-Paygate-Client": "web" };

const invoiceApi = createApi({
  baseQuery: fetchBaseQuery({
    baseUrl: "/api/invoices",
    timeout: 40_000,
    prepareHeaders(headers) {
      headers.set("X-Paygate-Client", invoiceClientHeaders["X-Paygate-Client"]);
    },
  }),
  endpoints: (build) => ({
    submitInvoice: build.mutation<InvoiceReceipt, { file: File; key: string }>({
      query: ({ file, key }) => ({
        url: "",
        method: "POST",
        body: file,
        headers: { "Content-Type": "application/pdf", "Idempotency-Key": key },
      }),
    }),
    lookupInvoice: build.query<InvoiceReceipt, string>({
      query: (invoiceId) => ({ url: encodeURIComponent(invoiceId), cache: "no-store" }),
    }),
  }),
});

export const { useSubmitInvoiceMutation, useLazyLookupInvoiceQuery } = invoiceApi;

export function makeInvoiceStore() {
  return configureStore({
    reducer: { [invoiceApi.reducerPath]: invoiceApi.reducer },
    middleware: (getDefaultMiddleware) => getDefaultMiddleware().concat(invoiceApi.middleware),
  });
}

const errorMessages: Record<InvoiceErrorCode, string> = {
  INVALID_KEY: "Start a new submission and choose the file again.",
  INVALID_INVOICE_ID: "Enter the Paygate invoice ID shown on the receipt.",
  INVALID_PDF: "That file could not be accepted as a PDF. Start a new submission and choose a valid PDF.",
  INVALID_REQUEST: "Paygate could not read the request. Check the input and try again.",
  UNAUTHORIZED: "Invoice intake is unavailable. Check the local Paygate setup.",
  FORBIDDEN: "Open the invoice intake page from the configured local Paygate address.",
  INVOICE_NOT_FOUND: "Paygate could not find that invoice. Check the ID and try again.",
  METHOD_NOT_ALLOWED: "Paygate could not perform this action. Reload the page and try again.",
  UPLOAD_TIMEOUT: "The upload timed out. Try again with the same file.",
  SUBMISSION_KEY_CONFLICT: "This submission belongs to a different file. Choose New submission to upload this file.",
  FILE_TOO_LARGE: "Choose a PDF that is 10 MiB or smaller.",
  UNSUPPORTED_MEDIA_TYPE: "Choose an uncompressed PDF file.",
  INTERNAL_ERROR: "Paygate could not finish the request. Try again or check the local logs.",
  API_UNREACHABLE: "The Paygate API is temporarily unreachable. Try again shortly.",
  STORAGE_UNAVAILABLE: "Invoice storage is temporarily unavailable. Try again shortly.",
  INTAKE_BUSY: "Paygate is handling other document transfers. Try again shortly.",
  EXTRACT_PDF_REJECTED: "Paygate could not read this PDF. It may be damaged or password-protected.",
  EXTRACT_OUTPUT_LIMIT: "The PDF contains more text than Paygate can display.",
  EXTRACT_BUSY: "Paygate is extracting text from other invoices. Try again shortly.",
  EXTRACT_UNAVAILABLE: "The text extraction sandbox is temporarily unavailable. Try again shortly.",
  EXTRACT_TIMEOUT: "Text extraction timed out. Try again.",
};

export function invoiceErrorMessage(result: unknown) {
  const body = result && typeof result === "object" && "data" in result ? result.data : result;
  return isInvoiceError(body)
    ? errorMessages[body.error.code]
    : "Paygate could not finish the request. Try again shortly.";
}
