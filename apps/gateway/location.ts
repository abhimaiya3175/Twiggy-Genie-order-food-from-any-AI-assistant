import {
  forwardedGeo,
  geoHeaders,
  proofHeader,
  testHeader,
  verifiedGeo,
} from "../../packages/sdk/geo-proof";
import { authenticate } from "../../packages/sdk";
import {
  checkLocationRoute,
  localGeo,
  requestLocation,
} from "../../packages/domain/location";
export { isLocationServiceable } from "../../packages/domain/location";

// Run after trustProxyLocation. An out-of-area request needs the same
// account decision from identity that GET /api/profile uses.
export function checkGatewayLocation(request: Request) {
  return checkLocationRoute(request, () =>
    authenticate(request, new URL(request.url).pathname === "/mcp"),
  );
}

export function trustProxyLocation(headers: Headers) {
  if (localGeo()) return "local";
  headers.delete(testHeader);
  // Accept the original signed headers during the rolling proxy deployment.
  if (geoHeaders.some((name) => headers.has(forwardedGeo(name)))) {
    for (const name of geoHeaders) {
      const value = headers.get(forwardedGeo(name));
      if (value === null) headers.delete(name);
      else headers.set(name, value);
      headers.delete(forwardedGeo(name));
    }
  }
  const secret = process.env.GEO_PROXY_SECRET;
  if (!verifiedGeo(headers, secret)) {
    for (const key of geoHeaders) headers.delete(key);
    if (!secret || secret.length < 32) return "gateway-unconfigured";
    return headers.has(proofHeader) ? "invalid-proof" : "missing-proof";
  }
  const location = requestLocation(headers);
  if (location?.lat === undefined) return "missing-coordinates";
  return location.available ? "available" : "outside";
}
