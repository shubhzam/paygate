"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { Provider } from "react-redux";

import { invoiceFilename, isInvoiceError, isInvoiceExtraction, MAX_PDF_BYTES, type InvoiceExtraction, type InvoiceReceipt } from "@paygate/shared/invoices";

import {
  invoiceClientHeaders,
  invoiceErrorMessage,
  makeInvoiceStore,
  useLazyLookupInvoiceQuery,
  useSubmitInvoiceMutation,
} from "./invoice-api";

const panel = "rounded-2xl border border-slate-700 bg-slate-900 p-5 sm:p-7";
const button = "cursor-pointer rounded-lg border border-teal-700 px-4 py-2 text-sm font-medium text-teal-200 hover:bg-teal-950 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-teal-200 disabled:cursor-default disabled:opacity-50";
const secondaryButton = "cursor-pointer rounded-lg px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-teal-200 disabled:cursor-default disabled:opacity-50";

export default function InvoicePage() {
  const [store] = useState(makeInvoiceStore);
  return <Provider store={store}><InvoiceIntake /></Provider>;
}

function InvoiceIntake() {
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File>();
  const [submissionKey, setSubmissionKey] = useState<string>();
  const [lookupId, setLookupId] = useState("");
  const [receipt, setReceipt] = useState<InvoiceReceipt>();
  const [uploadError, setUploadError] = useState("");
  const [lookupError, setLookupError] = useState("");
  const [downloadError, setDownloadError] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [extraction, setExtraction] = useState<InvoiceExtraction>();
  const [extractionError, setExtractionError] = useState<{ message: string; retryable: boolean }>();
  const [uploadComplete, setUploadComplete] = useState(false);
  const [submitInvoice, { isLoading: uploading, reset: resetUpload }] = useSubmitInvoiceMutation();
  const [lookupInvoice, { isFetching: lookingUp }] = useLazyLookupInvoiceQuery();
  const busy = uploading || lookingUp || downloading || extracting;

  function clearExtraction() {
    setExtraction(undefined);
    setExtractionError(undefined);
  }

  function newSubmission() {
    setFile(undefined);
    setSubmissionKey(undefined);
    setUploadError("");
    setUploadComplete(false);
    resetUpload();
    if (fileInput.current) {
      fileInput.current.value = "";
      window.requestAnimationFrame(() => fileInput.current?.focus());
    }
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || busy || uploadComplete) return;
    if (file.size > MAX_PDF_BYTES) {
      setUploadError("Choose a PDF that is 10 MiB or smaller.");
      return;
    }
    const key = submissionKey ?? crypto.randomUUID();
    setSubmissionKey(key);
    setUploadError("");
    try {
      const result = await submitInvoice({ file, key }).unwrap();
      clearExtraction();
      setReceipt(result);
      setLookupId(result.invoiceId);
      setLookupError("");
      setDownloadError("");
      setUploadComplete(true);
    } catch (error) {
      setUploadError(invoiceErrorMessage(error));
    }
  }

  async function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !lookupId.trim()) return;
    setLookupError("");
    setDownloadError("");
    clearExtraction();
    setReceipt(undefined);
    try {
      setReceipt(await lookupInvoice(lookupId.trim()).unwrap());
    } catch (error) {
      setLookupError(invoiceErrorMessage(error));
    }
  }

  async function download() {
    if (!receipt || busy) return;
    setDownloading(true);
    setDownloadError("");
    try {
      const { invoiceId } = receipt;
      const response = await fetch(`/api/invoices/${encodeURIComponent(invoiceId)}/document`, {
        headers: invoiceClientHeaders,
        cache: "no-store",
        signal: AbortSignal.timeout(40_000),
      });
      if (!response.ok) {
        setDownloadError(invoiceErrorMessage(await response.json()));
        return;
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = invoiceFilename(invoiceId);
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    } catch (error) {
      setDownloadError(invoiceErrorMessage(error));
    } finally {
      setDownloading(false);
    }
  }

  async function extractText() {
    if (!receipt || busy) return;
    clearExtraction();
    setExtracting(true);
    try {
      const response = await fetch(`/api/invoices/${encodeURIComponent(receipt.invoiceId)}/extraction`, {
        method: "POST",
        headers: invoiceClientHeaders,
        cache: "no-store",
        signal: AbortSignal.timeout(30_000),
      });
      const result: unknown = await response.json();
      if (!response.ok || !isInvoiceExtraction(result)) {
        setExtractionError({
          message: invoiceErrorMessage(result),
          retryable: !isInvoiceError(result) || result.error.retryable,
        });
      } else {
        setExtraction(result);
      }
    } catch (error) {
      setExtractionError({ message: invoiceErrorMessage(error), retryable: true });
    } finally {
      setExtracting(false);
    }
  }

  return (
    <main className="mx-auto max-w-2xl space-y-6 px-5 py-14 sm:px-8 sm:py-22">
      <header className="border-b border-slate-800 pb-6">
        <Link href="/" className="text-sm font-semibold text-teal-300 hover:underline">Paygate system status</Link>
        <h1 className="mt-3 text-4xl font-semibold tracking-tight">Invoice intake</h1>
      </header>
      <section aria-labelledby="upload-heading" className={panel}>
        <h2 id="upload-heading" className="text-xl font-semibold">Submit an invoice</h2>
        <form className="mt-4 space-y-4" onSubmit={upload}>
          <div className="space-y-2">
            <label htmlFor="invoice-file" className="block text-sm font-medium">Invoice PDF</label>
            <input
              ref={fileInput} id="invoice-file" type="file" accept="application/pdf,.pdf"
              aria-describedby="invoice-file-help" disabled={busy || !!submissionKey} required
              onChange={(event) => {
                setFile(event.currentTarget.files?.[0]);
                setUploadError("");
              }}
              className="block w-full rounded-lg border border-slate-700 text-sm text-slate-300 file:mr-3 file:cursor-pointer file:border-0 file:bg-slate-800 file:px-3 file:py-2 file:text-slate-100 disabled:opacity-70"
            />
            <p id="invoice-file-help" className="text-sm text-slate-400">Choose one synthetic PDF up to 10 MiB.</p>
          </div>
          {uploadError && <p role="alert" className="text-sm text-rose-300">{uploadError}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={button} disabled={!file || busy || uploadComplete}>
              {uploading ? "Uploading…" : submissionKey && !uploadComplete ? "Retry upload" : "Upload invoice"}
            </button>
            {submissionKey && (
              <button type="button" className={secondaryButton} onClick={newSubmission} disabled={busy}>
                New submission
              </button>
            )}
          </div>
        </form>
      </section>
      <section aria-labelledby="lookup-heading" className={panel}>
        <h2 id="lookup-heading" className="text-xl font-semibold">Find a receipt</h2>
        <form className="mt-4 space-y-3" onSubmit={lookup}>
          <label htmlFor="invoice-id" className="block text-sm font-medium">Paygate invoice ID</label>
          <div className="flex flex-wrap gap-2">
            <input
              id="invoice-id" type="text" autoComplete="off" spellCheck={false} required
              value={lookupId} disabled={busy} onChange={(event) => { setLookupId(event.currentTarget.value); setLookupError(""); }}
              className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm"
            />
            <button type="submit" className={button} disabled={busy || !lookupId.trim()}>
              {lookingUp ? "Looking up…" : "Look up receipt"}
            </button>
          </div>
          {lookupError && <p role="alert" className="text-sm text-rose-300">{lookupError}</p>}
        </form>
      </section>
      {receipt && (
        <section aria-labelledby="receipt-heading" className={panel}>
          <h2 id="receipt-heading" className="text-xl font-semibold" role="status">Invoice received</h2>
          <dl className="my-4 space-y-3 text-sm">
            <div>
              <dt className="text-slate-400">Paygate invoice ID</dt>
              <dd className="break-all font-mono">{receipt.invoiceId}</dd>
            </div>
            <div>
              <dt className="text-slate-400">Received at</dt>
              <dd><time dateTime={receipt.receivedAt}>{new Date(receipt.receivedAt).toLocaleString()}</time></dd>
            </div>
          </dl>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} onClick={download} disabled={busy}>
              {downloading ? "Downloading…" : "Download PDF"}
            </button>
            <button type="button" className={button} onClick={extractText} disabled={busy}>
              {extracting ? "Extracting…" : extractionError?.retryable ? "Retry extraction" : "Extract text"}
            </button>
          </div>
          {downloadError && <p role="alert" className="mt-3 text-sm text-rose-300">{downloadError}</p>}
          {extractionError && <p role="alert" className="mt-3 text-sm text-rose-300">{extractionError.message}</p>}
          <div role="status">
            {extraction?.status === "no_text" && <p className="mt-4 text-sm text-slate-300">No text layer found. Paygate can extract text from PDFs with an embedded text layer.</p>}
            {extraction?.status === "extracted" && <h3 id="extracted-text-heading" className="mt-4 text-sm font-semibold">Extracted text</h3>}
          </div>
          {extraction?.status === "extracted" && (
            <pre aria-labelledby="extracted-text-heading" tabIndex={0}
              className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-slate-700 bg-slate-950 p-3 text-sm text-slate-100">
              {extraction.text}
            </pre>
          )}
        </section>
      )}
    </main>
  );
}
