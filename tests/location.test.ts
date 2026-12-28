import { afterEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "../apps/web/proxy";
import { centres } from "../packages/contracts";
import {
  checkGatewayLocation,
  isLocationServiceable,
  trustProxyLocation,
} from "../apps/gateway/location";
import {
  checkLocationRoute,
  effectiveCity,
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

const outside = { "x-twiggy-test-geo": "14.3409,74.7421" };
const inside = {
  "x-vercel-ip-latitude": "12.96801",
  "x-vercel-ip-longitude": "77.5871",
  "x-vercel-ip-city": "Bengaluru",
};
afterEach(() => vi.unstubAllEnvs());

it("scopes one session, chat, menus, carts, groups and approvals to each detected city", async () => {
  const credentials = {
    email: crypto.randomUUID() + "@example.org",
    password: crypto.randomUUID(),
  };
  let city: keyof typeof centres = "Bengaluru";
  let auth: Record<string, string> = {};
  const call = (path: string, body?: object, method = body ? "POST" : "GET") =>
    fetch(base + "/api/" + path, {
      method,
      headers: {
        origin: base,
        "content-type": "application/json",
        [testHeader]: centres[city].join(","),
        ...auth,
      },
      body: JSON.stringify(body),
    });
  const data = async (path: string, body?: object, method?: string) => {
    const res = await call(path, body, method);
    const json = await res.json();
    expect(res.ok, path + " " + json.code).toBe(true);
    return json.data;
  };
  const signup = await data("auth/signup", {
    ...credentials,
    profile: { diet: "nonveg", allergens: [], budget: 4000, city: "Pune" },
  });
  expect(signup).toMatchObject({
    effective_city: city,
    location_source: "detected",
    profile: { city },
  });
  city = "Mumbai";
  const login = await call("auth/login", credentials);
  expect((await login.json()).data).toMatchObject({
    effective_city: city,
    location_source: "detected",
    profile: { city },
  });
  auth = { cookie: login.headers.get("set-cookie")!.split(";")[0] };
  for (const override of [
    { city: "Delhi" },
    { lat: 13.3409, lng: 74.7421 },
    { effective_city: "Pune" },
  ]) {
    const res = await call(
      "profile",
      { expected_version: 1, ...override },
      "PATCH",
    );
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("AUTOMATIC_LOCATION");
  }
  const patch = {
    address: "Test lane 9",
    budget: 3000,
    remember_usual: true,
    tone: "friendly",
    spice_limit: 5,
    allergens: [],
    diet: "veg",
  };
  expect(
    await data("profile", { expected_version: 1, ...patch }, "PATCH"),
  ).toMatchObject({ ...patch, city, effective_city: city });
  const bearer = (await data("auth/tokens", { password: credentials.password }))
    .token;
  let mumbaiChat = "";
  for (const detected of ["Bengaluru", "Mumbai", "Delhi"] as const) {
    city = detected;
    expect(await data("profile")).toMatchObject({
      ...patch,
      city,
      effective_city: city,
      location_source: "detected",
      service_available: true,
    });
    const { restaurants } = await data("restaurants?limit=25");
    expect(restaurants.length).toBeGreaterThan(0);
    for (const r of restaurants) expect(r.city).toBe(city);
    const menu = await data(
      "restaurants/" + restaurants[0].restaurant_id + "/menu",
    );
    expect(menu.restaurant.city).toBe(city);
    const chat = await call("chat", {
      client_turn_id: crypto.randomUUID(),
      message: "What should I eat right now?",
    });
    const events = Object.fromEntries(
      (await chat.text())
        .trim()
        .split("\n\n")
        .map((block) => {
          const [event, payload] = block.split("\ndata: ");
          return [event.slice(7), JSON.parse(payload)];
        }),
    );
    expect(events.reply.message).toContain("ideas for " + city);
    expect(events.choices.items.length).toBeGreaterThan(0);
    for (const dish of events.choices.items)
      expect(
        restaurants.map((r: { restaurant_id: string }) => r.restaurant_id),
      ).toContain(dish.restaurant_id);
    if (city === "Mumbai") mumbaiChat = events.conversation.conversation_id;
  }
  expect((await call("chat/" + mumbaiChat)).status).toBe(404);
  expect((await call("restaurants?city=Mumbai")).status).toBe(422);
  auth = { authorization: "Bearer " + bearer };
  city = "Bengaluru";
  const invite = await data("groups", { restaurant_id: "R085" });
  const group = { group_invite: invite.group_invite };
  const edit = { dish_id: "D2114", idempotency_key: crypto.randomUUID() };
  expect(await data("cart/items", edit)).toMatchObject({ city, total: 272 });
  const preview = await data("orders/preview", {});
  const confirmation = { confirmation_id: preview.confirmation_id };
  expect(preview.city).toBe(city);
  city = "Mumbai";
  expect(await data("cart")).toMatchObject({ city, items: [], total: 0 });
  expect((await call("restaurants/R085/menu")).status).toBe(404);
  expect((await call("groups", { restaurant_id: "R085" })).status).toBe(404);
  for (const path of ["groups/view", "groups/preview"])
    expect((await call(path, group)).status).toBe(404);
  expect((await call("cart/items", edit)).status).toBe(409);
  expect((await call("cart/items", { dish_id: "D2114" })).status).toBe(409);
  expect((await call("orders", confirmation)).status).toBe(409);
  city = "Bengaluru";
  expect(await data("groups/view", group)).toMatchObject({ city });
  expect(await data("cart")).toMatchObject({ city, total: 272 });
  const order = await data("orders", confirmation);
  expect(order.city).toBe(city);
  city = "Delhi";
  const { restaurants } = await data("restaurants");
  const { restaurant_id, matches } = restaurants[0];
  const localGroup = await data("groups", { restaurant_id });
  expect(localGroup.city).toBe(city);
  expect(localGroup.menu.length).toBeGreaterThan(0);
  const localEdit = { dish_id: matches[0].dish_id };
  auth["x-twiggy-expected-city"] = "Bengaluru";
  const stale = await call("cart/items", localEdit);
  expect(stale.status).toBe(409);
  expect((await stale.json()).code).toBe("CITY_CHANGED");
  delete auth["x-twiggy-expected-city"];
  expect(await data("cart")).toMatchObject({ city, items: [] });
  expect(await data("cart/items", localEdit)).toMatchObject({
    city,
    restaurant_id,
  });
  expect(await data("orders/preview", {})).toMatchObject({
    city,
    masked_destination: "•••, Delhi",
  });
  expect((await data("orders")).orders).toEqual([]);
  expect((await call("orders/" + order.order_id)).status).toBe(404);
  expect((await call("orders/" + order.order_id + "/cancel", {})).status).toBe(
    404,
  );
  city = "Bengaluru";
  expect(await data("cart")).toMatchObject({ city, items: [] });
  expect((await data("orders")).orders).toMatchObject([
    { city, order_id: order.order_id },
  ]);
}, 30000);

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
    "x-vercel-ip-latitude": "14.3409",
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
  expect(isLocationServiceable(NaN, 77)).toBe(false);
  expect(isLocationServiceable(372.96801, 77.5871)).toBe(false);
  expect(serviceAvailable(new Headers(), { lat: 13.3409, lng: 74.7421 })).toBe(
    true,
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

it("maps locations within 100 km of Udupi to Bengaluru", () => {
  const north = (km: number) => 13.3409 + ((km / 6371) * 180) / Math.PI;
  for (const km of [0, 99.999]) {
    const headers = new Headers({ [testHeader]: north(km) + ",74.7421" });
    expect(requestLocation(headers)?.city).toBe("Bengaluru");
  }
  expect(isLocationServiceable(north(100.001), 74.7421)).toBe(false);
});

it("checks identity with the signed location for both cart and orders on workspace load", async () => {
  const clock = vi
    .spyOn(Date, "now")
    .mockReturnValue(Date.parse("2026-12-29T10:00:00Z"));
  const rpc = vi.spyOn(globalThis, "fetch");
  try {
    vi.stubEnv("APP_ENV", "production");
    vi.stubEnv("SERVICE_SECRET", crypto.randomUUID());
    const secret = crypto.randomUUID();
    vi.stubEnv("GEO_PROXY_SECRET", secret);
    const headers = new Headers({
      "x-vercel-ip-latitude": "14.3409",
      "x-vercel-ip-longitude": "74.7421",
      cookie: "twiggy=example",
    });
    headers.set(proofHeader, geoProof(headers, secret));
    expect(trustProxyLocation(headers)).toBe("outside");
    const actor = {
      uid: crypto.randomUUID(),
      id: crypto.randomUUID(),
      kind: "session",
    };
    for (const path of ["cart", "orders?limit=25"]) {
      const request = new Request(base + "/api/" + path, { headers });
      rpc.mockResolvedValueOnce(
        Response.json({
          ...actor,
          service_available: true,
          effective_city: "Bengaluru",
        }),
      );
      await expect(checkGatewayLocation(request)).resolves.toBeUndefined();
      expect(JSON.parse(String(rpc.mock.lastCall?.[1]?.body))).toMatchObject({
        action: "verify",
        audience: "identity",
        args: false,
        headers: {
          cookie: "twiggy=example",
          "x-vercel-ip-latitude": "14.3409",
          "x-vercel-ip-longitude": "74.7421",
        },
      });
      rpc.mockResolvedValueOnce(
        Response.json({
          ...actor,
          service_available: false,
          effective_city: null,
        }),
      );
      await expect(checkGatewayLocation(request)).rejects.toThrow(unavailable);
    }
  } finally {
    rpc.mockRestore();
    clock.mockRestore();
  }
});

it("requires identity verification for temporary access outside the service area", async () => {
  const clock = vi
    .spyOn(Date, "now")
    .mockReturnValue(Date.parse("2026-12-29T10:00:00Z"));
  try {
    vi.stubEnv("APP_ENV", "production");
    const secret = crypto.randomUUID();
    vi.stubEnv("GEO_PROXY_SECRET", secret);
    const headers = new Headers({
      "x-vercel-ip-latitude": "14.3409",
      "x-vercel-ip-longitude": "74.7421",
      cookie: "twiggy=example",
    });
    headers.set(proofHeader, geoProof(headers, secret));
    expect(trustProxyLocation(headers)).toBe("outside");
    const cart = new Request(base + "/api/cart", { headers });
    const saved = { lat: 12.96801, lng: 77.5871 };
    expect(effectiveCity(headers, saved, true, crypto.randomUUID())).toBeNull();
    const approved = vi.fn(async () => ({ service_available: true }));
    await expect(checkLocationRoute(cart, approved)).resolves.toBeUndefined();
    expect(approved).toHaveBeenCalledOnce();
    await expect(
      checkLocationRoute(cart, async () => ({ service_available: false })),
    ).rejects.toThrow(unavailable);
    await expect(
      checkLocationRoute(cart, async () => {
        throw Error("unauthorized");
      }),
    ).rejects.toThrow(unavailable);
    for (const path of [
      "/api/eval/token",
      "/api/health",
      "/api/cron/cleanup",
    ]) {
      expect(() =>
        checkLocationRoute(
          new Request(base + path, {
            method: path.endsWith("token") ? "POST" : "GET",
            headers,
          }),
          approved,
        ),
      ).toThrow(unavailable);
    }
    const invalid = new Headers(headers);
    invalid.delete(proofHeader);
    expect(trustProxyLocation(invalid)).toBe("missing-proof");
    expect(() =>
      checkLocationRoute(
        new Request(base + "/api/cart", { headers: invalid }),
        approved,
      ),
    ).toThrow(unavailable);
    clock.mockReturnValue(Date.parse("2027-01-05T00:00:00Z"));
    expect(() => checkLocationRoute(cart, approved)).toThrow(unavailable);
    expect(approved).toHaveBeenCalledOnce();
  } finally {
    clock.mockRestore();
  }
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
  // About 89 km north of central Udupi.
  const nearby = new Headers({
    "x-vercel-ip-latitude": "14.1409",
    "x-vercel-ip-longitude": "74.7421",
  });
  nearby.set(proofHeader, geoProof(nearby, secret));
  expect(() => check(nearby)).not.toThrow();
  expect(requestLocation(nearby)?.city).toBe("Bengaluru");
  const remote = new Headers({
    "x-vercel-ip-latitude": "14.3409",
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
