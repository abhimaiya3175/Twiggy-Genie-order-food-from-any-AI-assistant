import { NextResponse, type NextRequest } from "next/server";
import {
  geoProof,
  proofHeader,
  testHeader,
} from "../../packages/sdk/geo-proof";

export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.delete(proofHeader);
  if (
    process.env.VERCEL ||
    !["test", "development"].includes(process.env.APP_ENV ?? "")
  )
    headers.delete(testHeader);
  const secret = process.env.GEO_PROXY_SECRET;
  if (process.env.VERCEL && secret && secret.length >= 32)
    headers.set(proofHeader, geoProof(headers, secret));
  // Forward request headers to the existing API and MCP rewrites only.
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ["/api/:path*", "/mcp"] };
