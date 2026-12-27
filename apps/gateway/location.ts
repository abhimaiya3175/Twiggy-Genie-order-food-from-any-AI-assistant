import {
  geoHeaders,
  testHeader,
  verifiedGeo,
} from "../../packages/sdk/geo-proof";
import { localGeo } from "../../packages/domain/location";
export { isLocationServiceable } from "../../packages/domain/location";

export function trustProxyLocation(headers: Headers) {
  if (localGeo()) return;
  headers.delete(testHeader);
  if (!verifiedGeo(headers, process.env.GEO_PROXY_SECRET))
    for (const key of geoHeaders) headers.delete(key);
}
