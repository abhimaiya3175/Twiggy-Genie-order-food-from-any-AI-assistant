import assert from "node:assert/strict";
assert.equal(process.env.APP_ENV, "test");
const original = globalThis.fetch;
globalThis.fetch = async (input, options) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname !== "api.open-meteo.com") return original(input, options);
  if (url.searchParams.get("latitude") !== "12.96801")
    throw new DOMException("Unavailable", "TimeoutError");
  return Response.json({
    current: { temperature_2m: 19, rain: 2, weather_code: 61, is_day: 1 },
  });
};
