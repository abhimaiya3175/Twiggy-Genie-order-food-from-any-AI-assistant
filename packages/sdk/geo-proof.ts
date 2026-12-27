import { createHmac, timingSafeEqual } from "node:crypto";

export const geoHeaders = [
  "x-vercel-ip-latitude",
  "x-vercel-ip-longitude",
  "x-vercel-ip-city",
] as const;
export const proofHeader = "x-twiggy-geo-proof";
export const testHeader = "x-twiggy-test-geo";
// External rewrites can strip or replace provider-reserved headers. Preserve
// the exact input to the signature in application-owned request headers.
export const forwardedGeo = (name: (typeof geoHeaders)[number]) =>
  name.replace("x-vercel-", "x-twiggy-");

// The public gateway must distinguish a Vercel request from a direct caller.
export function geoProof(headers: Headers, secret: string, time = Date.now()) {
  const values = geoHeaders.map((key) => headers.get(key));
  const mac = createHmac("sha256", secret)
    .update(JSON.stringify([time, ...values]))
    .digest("hex");
  return time + "." + mac;
}

export function verifiedGeo(headers: Headers, secret?: string) {
  if (!secret || secret.length < 32) return false;
  const proof = headers.get(proofHeader) ?? "";
  const time = Number(proof.split(".")[0]);
  if (!Number.isSafeInteger(time) || Math.abs(Date.now() - time) > 60_000)
    return false;
  const expected = Buffer.from(geoProof(headers, secret, time));
  const actual = Buffer.from(proof);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
