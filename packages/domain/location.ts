import { centres, type Profile } from "../contracts";
import { check, digest } from "../database";
import { geoHeaders, testHeader } from "../sdk/geo-proof";
import { distance } from "./index";

export const unavailable = "SERVICE_UNAVAILABLE_IN_LOCATION";
export const localGeo = () =>
  !process.env.VERCEL &&
  !process.env.RAILWAY_SERVICE_NAME &&
  ["test", "development"].includes(process.env.APP_ENV ?? "");

export function serviceCity(lat: number, lng: number) {
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180
  )
    return;
  // Serve the Udupi area through Bengaluru without adding a public city.
  if (distance(lat, lng, 13.3409, 74.7421) <= 100) return "Bengaluru";
  return (Object.keys(centres) as Profile["city"][]).find((city) => {
    const [a, b] = centres[city];
    return distance(lat, lng, a, b) <= 50;
  });
}

export function isLocationServiceable(lat: number, lng: number) {
  return serviceCity(lat, lng) !== undefined;
}

// Undefined means no observation. Partial or invalid coordinates always deny.
export function requestLocation(headers: Headers) {
  const test = localGeo() ? headers.get(testHeader) : null;
  if (test === null && !geoHeaders.some((key) => headers.has(key))) return;
  const parts =
    test === null
      ? geoHeaders.slice(0, 2).map((key) => headers.get(key))
      : test.split(",");
  if (
    parts.length !== 2 ||
    parts.some((v) => !v || !/^[+-]?\d+(?:\.\d+)?$/.test(v.trim()))
  )
    return { available: false };
  const lat = Number(parts[0]),
    lng = Number(parts[1]);
  const city = serviceCity(lat, lng);
  return { available: !!city, city, lat, lng };
}

export type City = Profile["city"];

// Temporary test access is bound to the existing account's random UUID.
// Never use the email, request body or an unverified client header for this.
const testAccountHash =
  "1865e15b8701d02b8e98246944e6093d0332c7c3853bbdfd00b49c647c3cfbe1";
const testAccessUntil = Date.parse("2027-01-04T17:00:00Z");

function outsideWithCoordinates(location: ReturnType<typeof requestLocation>) {
  return (
    location?.available === false &&
    location.lat !== undefined &&
    Math.abs(location.lat) <= 90 &&
    location.lng !== undefined &&
    Math.abs(location.lng) <= 180
  );
}

export function effectiveCity(
  headers: Headers,
  saved: Pick<Profile, "lat" | "lng">,
  allowSaved = true,
  authenticatedUid?: string,
) {
  const observed = requestLocation(headers);
  if (
    authenticatedUid &&
    outsideWithCoordinates(observed) &&
    Date.now() < testAccessUntil &&
    digest(authenticatedUid) === testAccountHash
  )
    return "Bengaluru";
  if (observed) return observed.city ?? null;
  return localGeo() && allowSaved
    ? (serviceCity(saved.lat, saved.lng) ?? null)
    : null;
}

export function serviceAvailable(
  headers: Headers,
  saved: Pick<Profile, "lat" | "lng">,
) {
  return effectiveCity(headers, saved) !== null;
}

// Use the same city centre for delivery estimates and weather. Never persist
// this projection over the account's saved preferences or address.
export function profileForCity(profile: Profile, city: City | null): Profile {
  check(city, unavailable, 403);
  const [lat, lng] = centres[city];
  // Older accounts used a generated address containing the signup city.
  const address =
    profile.address === "Demo delivery, " + profile.city
      ? "Demo delivery"
      : profile.address;
  return { ...profile, city, lat, lng, address };
}

export function requireService(available: boolean) {
  check(available, unavailable, 403);
}

const publicRoutes = new Set([
  "POST /api/auth/login",
  "POST /api/auth/signup",
  "POST /api/auth/logout",
  "GET /api/profile",
]);

export function checkLocationRoute(
  req: Request,
  verifyAccount?: () => Promise<{ service_available: boolean }>,
) {
  const route = req.method + " " + new URL(req.url).pathname;
  if (publicRoutes.has(route)) return;
  const location = requestLocation(req.headers);
  // Outside requests still fail closed unless identity verifies the account.
  // Public service endpoints, evaluation signup and jobs never use this grant.
  if (
    verifyAccount &&
    outsideWithCoordinates(location) &&
    Date.now() < testAccessUntil &&
    /^(GET|POST|PATCH|DELETE) \/api\/(auth\/tokens|profile|chat|voice|restaurants|cart|orders|groups)(\/|$)|^POST \/mcp$/.test(
      route,
    ) &&
    (req.headers.has("authorization") || req.headers.has("cookie"))
  ) {
    return verifyAccount().then(
      (actor) => requireService(actor.service_available),
      () => requireService(false),
    );
  }
  // Private agent calls carry a short-lived delegate token, verified by identity.
  if (
    !location &&
    (route === "POST /mcp" || route === "PATCH /api/profile") &&
    req.headers.has("authorization")
  )
    return;
  requireService(location?.available ?? localGeo());
}
