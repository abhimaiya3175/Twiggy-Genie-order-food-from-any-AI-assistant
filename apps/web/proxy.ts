import { NextResponse, type NextRequest } from "next/server";
import {
  forwardedGeo,
  geoHeaders,
  geoProof,
  proofHeader,
  testHeader,
} from "../../packages/sdk/geo-proof";

export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.delete(proofHeader);
  for (const name of geoHeaders) headers.delete(forwardedGeo(name));
  if (
    process.env.VERCEL ||
    !["test", "development"].includes(process.env.APP_ENV ?? "")
  )
    headers.delete(testHeader);
  const secret = process.env.GEO_PROXY_SECRET;
  if (process.env.VERCEL && secret && secret.length >= 32) {
    for (const name of geoHeaders) {
      const value = headers.get(name);
      if (value !== null) headers.set(forwardedGeo(name), value);
    }
    headers.set(proofHeader, geoProof(headers, secret));
  }
  // Forward request headers to the existing API and MCP rewrites only.
  const response = NextResponse.next({ request: { headers } });
  if (request.nextUrl.pathname === "/api/health")
    response.headers.set(
      "x-twiggy-geo-proxy",
      headers.has(proofHeader) ? "signed" : "unsigned",
    );
  return response;
}

export const config = { matcher: ["/api/:path*", "/mcp"] };
