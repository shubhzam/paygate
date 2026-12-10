"use client";

import Link from "next/link";
import { useState } from "react";
import { Provider } from "react-redux";

import { isHealthResponse, type DependencyStatus } from "@paygate/shared";

import { makeStore, useHealthQuery } from "./health-api";

export default function Page() {
  const [store] = useState(makeStore);
  return (
    <Provider store={store}>
      <StatusPage />
    </Provider>
  );
}

function StatusPage() {
  const { data, error, isFetching, isLoading, refetch } = useHealthQuery();
  const failure = error && "status" in error && error.status === 503 ? error.data : undefined;
  const health = error ? (isHealthResponse(failure) ? failure : undefined) : data;
  const headline = isLoading ? "Checking connection" : statusHeadline(health?.status);

  return (
    <main className="mx-auto max-w-2xl px-5 py-14 sm:px-8 sm:py-22">
      <header className="mb-9 border-b border-slate-800 pb-6">
        <p className="mb-3 text-sm font-semibold tracking-wide text-teal-300">Paygate</p>
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h1 className="text-4xl font-semibold tracking-tight">System status</h1>
          <Link href="/invoices" className="text-sm font-medium text-teal-300 hover:underline">Invoice intake</Link>
        </div>
      </header>
      <section aria-labelledby="current-status" className="rounded-2xl border border-slate-700 bg-slate-900 p-5 sm:p-7">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <h2 id="current-status" role="status" className="text-xl font-semibold">{headline}</h2>
          <button
            className="cursor-pointer rounded-lg border border-teal-700 px-4 py-2 text-sm font-medium text-teal-200 hover:bg-teal-950 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-teal-200 disabled:opacity-50"
            type="button"
            disabled={isFetching}
            onClick={() => void refetch()}
          >
            {isFetching ? "Checking…" : "Refresh"}
          </button>
        </div>
        <dl className="divide-y divide-slate-700 border-y border-slate-700">
          <Dependency name="PostgreSQL" status={health?.checks.postgres} />
          <Dependency name="Redis" status={health?.checks.redis} />
        </dl>
      </section>
    </main>
  );
}

function statusHeadline(status?: "healthy" | "degraded") {
  if (status === "healthy") return "All systems operational";
  if (status === "degraded") return "Dependency degraded";
  return "API unreachable";
}

function Dependency({ name, status }: { name: string; status?: DependencyStatus }) {
  const label = status === "up" ? "Up" : status === "down" ? "Down" : "Unknown";
  const color = status === "up" ? "text-teal-300" : status === "down" ? "text-rose-300" : "text-slate-300";

  return (
    <div className="flex items-center justify-between py-4">
      <dt className="text-slate-200">{name}</dt>
      <dd className={`font-mono text-sm ${color}`}>{label}</dd>
    </div>
  );
}
