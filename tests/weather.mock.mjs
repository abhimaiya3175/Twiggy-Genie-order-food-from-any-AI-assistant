import assert from "node:assert/strict";
assert.equal(process.env.APP_ENV, "test");
process.env.OPENWEATHER_API_KEY = "test-weather-fixture";
const original = globalThis.fetch;
globalThis.fetch = async (input, options) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname === "api.openweathermap.org") {
    if (url.searchParams.get("lat") !== "12.96801")
      return new Response(null, { status: 401 });
    return Response.json({
      main: { temp: 19, feels_like: 18 },
      weather: [{ main: "Rain", description: "moderate rain" }],
      rain: { "1h": 2 },
    });
  }
  if (url.hostname !== "api.open-meteo.com") return original(input, options);
  if (url.searchParams.get("latitude") !== "28.62248")
    throw new DOMException("Unavailable", "TimeoutError");
  return Response.json({
    current: { temperature_2m: 33, rain: 0, weather_code: 1, is_day: 1 },
  });
};
