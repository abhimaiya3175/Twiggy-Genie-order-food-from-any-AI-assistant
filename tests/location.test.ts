import { afterEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "../apps/web/proxy";
import { centres } from "../packages/contracts";
import {
  isLocationServiceable,
  trustProxyLocation,
} from "../apps/gateway/location";
import {
  checkLocationRoute,
  requestLocation,
  serviceAvailable,
  unavailable,
} from "../packages/domain/location";
import {
  forwardedGeo,
  geoHeaders,
  geoProof,
  proofHeader,
  testHeader,
  verifiedGeo,
} from "../packages/sdk/geo-proof";
import { base } from "./client";

const outside = { "x-twiggy-test-geo": "13.3409,74.7421" };
const inside = {
  "x-vercel-ip-latitude": "12.96801",
  "x-vercel-ip-longitude": "77.5871",
  "x-vercel-ip-city": "Bengaluru",
};
afterEach(() => vi.unstubAllEnvs());

it("forwards all three automatic headers with fresh proof and strips client overrides on Vercel", () => {
  const secret = crypto.randomUUID();
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("GEO_PROXY_SECRET", secret);
  const req = new NextRequest(base + "/api/cart", {
    headers: {
      ...inside,
      ...outside,
      [proofHeader]: "client-supplied",
      "x-twiggy-ip-latitude": "0",
    },
  });
  const response = proxy(req);
  const forwarded = new Headers();
  for (const name of [
    ...geoHeaders,
    ...geoHeaders.map(forwardedGeo),
    proofHeader,
    testHeader,
  ]) {
    const value = response.headers.get("x-middleware-request-" + name);
    if (value !== null) forwarded.set(name, value);
  }
  expect(forwarded.has(testHeader)).toBe(false);
  for (const name of geoHeaders) expect(forwarded.get(name)).toBe(inside[name]);
  expect(verifiedGeo(forwarded, secret)).toBe(true);
  expect(response.headers.has(proofHeader)).toBe(false);
  // External rewrites may remove provider headers or replace them with the proxy location.
  for (const name of geoHeaders) forwarded.delete(name);
  forwarded.set("x-vercel-ip-city", "Singapore");
  expect(trustProxyLocation(forwarded)).toBe("available");
  expect(requestLocation(forwarded)?.city).toBe("Bengaluru");
  for (const name of geoHeaders) expect(forwarded.get(name)).toBe(inside[name]);
});

it("distinguishes unverified requests from a verified out-of-area location", () => {
  vi.stubEnv("APP_ENV", "production");
  const secret = crypto.randomUUID();
  vi.stubEnv("GEO_PROXY_SECRET", undefined);
  expect(trustProxyLocation(new Headers(inside))).toBe("gateway-unconfigured");
  vi.stubEnv("GEO_PROXY_SECRET", secret);
  expect(trustProxyLocation(new Headers(inside))).toBe("missing-proof");
  const missing = new Headers();
  missing.set(proofHeader, geoProof(missing, secret));
  expect(trustProxyLocation(missing)).toBe("missing-coordinates");
  const distant = new Headers({
    "x-vercel-ip-latitude": "13.3409",
    "x-vercel-ip-longitude": "74.7421",
  });
  distant.set(proofHeader, geoProof(distant, secret));
  const tampered = new Headers(distant);
  for (const name of geoHeaders) tampered.set(forwardedGeo(name), inside[name]);
  expect(trustProxyLocation(tampered)).toBe("invalid-proof");
  expect(requestLocation(tampered)).toBeUndefined();
  expect(trustProxyLocation(distant)).toBe("outside");
});

it("checks the 50 km radius at every centre and rejects invalid coordinates", () => {
  for (const [lat, lng] of Object.values(centres)) {
    expect(isLocationServiceable(lat, lng)).toBe(true);
    expect(
      isLocationServiceable(lat + ((50 / 6371) * 180) / Math.PI, lng),
    ).toBe(true);
    expect(
      isLocationServiceable(lat + ((49.999 / 6371) * 180) / Math.PI, lng),
    ).toBe(true);
    expect(
      isLocationServiceable(lat + ((50.001 / 6371) * 180) / Math.PI, lng),
    ).toBe(false);
  }
  expect(isLocationServiceable(13.3409, 74.7421)).toBe(false);
  expect(isLocationServiceable(NaN, 77)).toBe(false);
  expect(isLocationServiceable(372.96801, 77.5871)).toBe(false);
  expect(serviceAvailable(new Headers(), { lat: 13.3409, lng: 74.7421 })).toBe(
    false,
  );
  expect(serviceAvailable(new Headers(), { lat: 12.96801, lng: 77.5871 })).toBe(
    true,
  );
  for (const coordinates of ["", "12.96801,", "bad", "12.96801,77.5871,0"])
    expect(
      requestLocation(new Headers({ "x-twiggy-test-geo": coordinates }))
        ?.available,
    ).toBe(false);
});

it("requires signed Vercel coordinates on hosted requests and ignores test overrides", () => {
  const secret = crypto.randomUUID();
  vi.stubEnv("GEO_PROXY_SECRET", secret);
  vi.stubEnv("APP_ENV", "production");
  const check = (headers: Headers) => {
    trustProxyLocation(headers);
    checkLocationRoute(new Request(base + "/api/cart", { headers }));
  };
  const valid = new Headers({ ...inside, ...outside });
  valid.set(proofHeader, geoProof(valid, secret));
  expect(() => check(new Headers(valid))).not.toThrow();
  expect(() => check(new Headers(inside))).toThrow(unavailable);
  expect(() => check(new Headers())).toThrow(unavailable);
  const expired = new Headers(inside);
  expired.set(proofHeader, geoProof(expired, secret, Date.now() - 120000));
  expect(() => check(expired)).toThrow(unavailable);
  const remote = new Headers({
    "x-vercel-ip-latitude": "13.3409",
    "x-vercel-ip-longitude": "74.7421",
    "x-vercel-ip-city": "Bengaluru",
    "x-twiggy-test-geo": "12.96801,77.5871",
  });
  remote.set(proofHeader, geoProof(remote, secret));
  expect(() => check(new Headers(remote))).toThrow(unavailable);
  remote.set("x-vercel-ip-latitude", inside["x-vercel-ip-latitude"]);
  remote.set("x-vercel-ip-longitude", inside["x-vercel-ip-longitude"]);
  expect(() => check(remote)).toThrow(unavailable);
});

it("allows only signup, login, profile read and logout outside the service area", async () => {
  const credentials = {
    email: crypto.randomUUID() + "@example.org",
    password: crypto.randomUUID(),
  };
  let cookie = "";
  const call = (
    path: string,
    method = "GET",
    body?: object,
    geo: Record<string, string> = outside,
  ) =>
    fetch(base + path, {
      method,
      headers: {
        origin: base,
        "content-type": "application/json",
        cookie,
        ...geo,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  const signup = await call("/api/auth/signup", "POST", {
    ...credentials,
    profile: {
      city: "Bengaluru",
      lat: 12.96801,
      lng: 77.5871,
      address: "Test address",
      diet: "veg",
      allergens: [],
    },
  });
  expect(signup.status).toBe(201);
  expect((await signup.json()).data.service_available).toBe(false);
  cookie = signup.headers.get("set-cookie")!.split(";")[0];
  expect((await call("/api/auth/logout", "POST", {})).status).toBe(204);
  const login = await call("/api/auth/login", "POST", credentials);
  expect(login.status).toBe(200);
  expect((await login.json()).data.service_available).toBe(false);
  cookie = login.headers.get("set-cookie")!.split(";")[0];
  const profile = await call("/api/profile");
  expect(profile.status).toBe(200);
  expect((await profile.json()).data.service_available).toBe(false);
  const denied = async (r: Response) => {
    expect(r.status, r.url).toBe(403);
    expect((await r.json()).code, r.url).toBe(unavailable);
  };
  await denied(
    await call("/api/profile", "PATCH", {
      expected_version: 1,
      city: "Delhi",
      lat: 28.62248,
      lng: 77.21457,
      service_available: true,
    }),
  );
  for (const path of [
    "chat",
    "voice/transcribe",
    "auth/tokens",
    "cart/items",
    "orders",
    "orders/preview",
    "groups",
    "groups/view",
    "groups/items",
    "groups/preview",
    "groups/orders",
    "eval/token",
  ])
    await denied(await call("/api/" + path, "POST", {}));
  for (const path of [
    "chat/" + crypto.randomUUID(),
    "auth/tokens",
    "restaurants",
    "restaurants/R085/menu",
    "cart",
    "orders",
    "orders/" + crypto.randomUUID() + "/events",
    "health",
  ])
    await denied(await call("/api/" + path));
  await denied(await call("/mcp", "POST", {}));
  await denied(await call("/api/cart", "GET", undefined, {}));
  await denied(
    await call("/api/cart", "GET", undefined, { ...inside, ...outside }),
  );
  await denied(
    await call("/api/cart", "GET", undefined, {
      "x-vercel-ip-city": "Bengaluru",
    }),
  );
  expect((await call("/api/auth/logout", "POST", {})).status).toBe(204);
  expect((await call("/api/profile")).status).toBe(401);

  const allowed = await call("/api/auth/login", "POST", credentials, inside);
  expect((await allowed.json()).data.service_available).toBe(true);
  cookie = allowed.headers.get("set-cookie")!.split(";")[0];
  expect((await call("/api/cart", "GET", undefined, inside)).status).toBe(200);
  const token = await call(
    "/api/auth/tokens",
    "POST",
    { password: credentials.password },
    inside,
  );
  const bearer = (await token.json()).data.token;
  cookie = "";
  const headers = { authorization: "Bearer " + bearer, ...outside };
  await denied(await call("/api/cart", "GET", undefined, headers));
  await denied(await call("/mcp", "POST", {}, headers));
}, 30000);
