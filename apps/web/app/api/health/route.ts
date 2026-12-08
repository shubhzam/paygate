import { isHealthResponse } from "@paygate/shared";

const headers = { "Cache-Control": "no-store" };

export async function GET() {
  try {
    const baseUrl = process.env.PAYGATE_API_URL ?? "http://127.0.0.1:3001";
    const upstream = await fetch(new URL("/health", baseUrl), {
      cache: "no-store",
      signal: AbortSignal.timeout(2_000),
      redirect: "error",
    });
    const body: unknown = await upstream.json();
    if (isHealthResponse(body) && upstream.status === (body.status === "healthy" ? 200 : 503)) {
      return Response.json(body, { status: upstream.status, headers });
    }
  } catch {
    // The status page uses the same response for an invalid or missing API reply.
  }

  return Response.json({ error: "API_UNREACHABLE" }, { status: 502, headers });
}
