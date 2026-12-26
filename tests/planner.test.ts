import { it, expect, vi, afterEach } from "vitest";
import {
  constraints,
  normalizeRequest,
  plan,
  rankChoices,
} from "../lib/planner";
import { generateText } from "ai";
import { rate } from "../lib/db";

vi.mock("ai", () => ({
  generateText: vi.fn(),
  tool: (options: unknown) => options,
}));
vi.mock("../lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/db")>()),
  rate: vi.fn(),
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});
it("limits a simulated tool proposal to the explicit dish, quantity, venue and hard restrictions", async () => {
  vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "mock");
  vi.stubEnv("GENIE_MODEL", "test");
  vi.stubEnv("DAILY_MODEL_BUDGET_USD", "");
  vi.stubEnv("VERCEL", "");
  const log = vi.fn();
  vi.mocked(generateText).mockResolvedValueOnce({
    toolCalls: [
      {
        input: {
          action: "order",
          filters: {
            query: "chicken",
            restaurant: "R001",
            quantity: 1,
            diet: "nonveg",
            max_total: 5000,
            exclude_allergens: ["egg"],
          },
        },
      },
    ],
    usage: {
      inputTokens: 42,
      outputTokens: 16,
      inputTokenDetails: { cacheReadTokens: 0 },
    },
  } as unknown as Awaited<ReturnType<typeof generateText>>);
  const suggestion = await plan(
    "order two dosas from Sweet Corner 85",
    { diet: "veg", max_total: 600, exclude_allergens: ["peanut"] },
    log,
  );
  expect(suggestion?.filters).toMatchObject({
    query: "dosas",
    restaurant: "sweet corner 85",
    quantity: 2,
    diet: "veg",
    max_total: 600,
    exclude_allergens: ["egg", "peanut"],
  });
  expect(Object.keys(vi.mocked(generateText).mock.calls[0][0].tools!)).toEqual([
    "search_restaurants",
  ]);
  expect(rate).toHaveBeenCalledOnce();
  expect(log).toHaveBeenCalledWith({
    model: "test",
    input: 42,
    output: 16,
    cached: 0,
  });
  vi.mocked(generateText).mockRejectedValueOnce(new Error("unavailable"));
  expect((await plan("order D2114", {}, log))?.filters.query).toBe("d2114");
  expect(log).toHaveBeenLastCalledWith({
    model: "fallback",
    providerFailed: true,
  });
});

function response(input: unknown) {
  return {
    toolCalls: [{ toolName: "search_restaurants", input }],
    usage: {
      inputTokens: 12,
      outputTokens: 10,
      inputTokenDetails: { cacheReadTokens: 0 },
    },
  } as unknown as Awaited<ReturnType<typeof generateText>>;
}
function mockProvider() {
  vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "mock");
  vi.stubEnv("GENIE_MODEL", "test");
  vi.stubEnv("DAILY_MODEL_BUDGET_USD", "");
  vi.stubEnv("VERCEL", "");
  return vi.mocked(generateText);
}
it("supplies weather and IST context to discovery without granting the model a write or a larger budget", async () => {
  const generate = mockProvider();
  generate.mockResolvedValueOnce(
    response({
      action: "order",
      filters: { max_total: 2000, query: "chicken" },
    }),
  );
  const local = {
    city: "Pune" as const,
    slot: "evening_snack",
    conditions: {
      temperature_2m: 16,
      rain: 2,
      weather_code: 61,
      is_day: 1 as const,
    },
    preference: "comfort" as const,
  };
  const result = await plan(
    "Suggest something for this weather",
    { diet: "veg", max_total: 300 },
    vi.fn(),
    { local, cart: [], total: 0, preferences: undefined, recent: [] },
  );
  expect(generate.mock.calls[0][0].system).toContain(JSON.stringify(local));
  expect(result?.browse).toBe(true);
  expect(result?.filters).toMatchObject({ diet: "veg", max_total: 300 });
  expect(result?.filters.query).toBeUndefined();
});
it("does not treat descriptions as required menu words or enter browse on a direct meal request", async () => {
  const generate = mockProvider();
  generate.mockResolvedValueOnce(
    response({
      action: "browse",
      filters: {
        quantity: 12,
        query: "hot dinner",
        city: "Chennai",
        restaurant: "Fake",
        max_total: 2000,
      },
    }),
  );
  const s = "A light vegetarian lunch within ₹450, no milk";
  const p = await plan(s, constraints(normalizeRequest(s)), vi.fn());
  expect(p?.browse).toBe(false);
  expect(p?.filters).toMatchObject({
    max_total: 450,
    quantity: 1,
    diet: "veg",
    max_spice: 2,
    exclude_allergens: ["dairy"],
  });
  expect(p?.filters.query).toBeUndefined();
  expect(p?.filters.city).toBeUndefined();
  expect(p?.filters.restaurant).toBeUndefined();
});
it("limits malformed output to a single additional metered read-only proposal", async () => {
  const generate = mockProvider();
  generate
    .mockResolvedValueOnce(response({ action: "place_order", filters: {} }))
    .mockResolvedValueOnce(
      response({ action: "order", filters: { quantity: 11 } }),
    );
  const log = vi.fn();
  const p = await plan("show masla dosaa in Pune", {}, log);
  expect(rate).toHaveBeenCalledTimes(2);
  expect(log).toHaveBeenCalledTimes(2);
  expect(p).toMatchObject({
    browse: true,
    filters: { query: "masala dosa", city: "Pune", quantity: 1 },
  });
});
it("treats model-only settings detection as a clarification without applying its filters", async () => {
  const generate = mockProvider();
  generate.mockResolvedValueOnce(
    response({
      action: "preferences",
      filters: { max_total: 999, query: "dosa" },
    }),
  );
  const p = await plan("I want a spending ceiling", {}, vi.fn());
  expect(generate.mock.calls.at(-1)?.[0].system).toContain(
    "keep my default budget under ₹300",
  );
  expect(p?.needsPreferenceClarification).toBe(true);
  expect(p?.filters.max_total).toBeUndefined();
  expect(p?.filters.query).toBeUndefined();
});
it("keeps a vague request ambiguous despite a made-up proposal", async () => {
  mockProvider().mockResolvedValueOnce(
    response({
      action: "order",
      filters: { query: "paneer", restaurant: "Sweet Corner 85" },
    }),
  );
  expect(await plan("something nice", {}, vi.fn())).toBeUndefined();
});
it("can interpret an unfamiliar craving as a soft preference without adding items", async () => {
  mockProvider().mockResolvedValueOnce(
    response({ action: "browse", filters: {}, preference: "comfort" }),
  );
  expect(await plan("a treat to warm my soul", {}, vi.fn())).toMatchObject({
    browse: true,
    preference: "comfort",
  });
});
it("applies quantity and remaining total before scoring suggestions", () => {
  const eligible = {
    dish_id: "D0001",
    price: 90,
    name: "Millet Khichdi",
    rating: 3.8,
    eta_minutes: 22,
  };
  const options = [
    {
      is_open: true,
      rating: 5,
      matches: [{ ...eligible, price: 110, rating: 5 }, eligible],
    },
    { is_open: false, rating: 5, matches: [{ ...eligible, price: 1 }] },
  ];
  expect(
    rankChoices(
      options as unknown as Parameters<typeof rankChoices>[0],
      "comfort",
      2,
      200,
    ),
  ).toEqual([eligible]);
});
it("distinguishes strict rupees from inclusive Hinglish and handles a timed order", () => {
  expect(
    constraints(
      normalizeRequest(
        "Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian.",
      ),
    ),
  ).toEqual({
    diet: "veg",
    max_total: 299,
    max_eta_minutes: 30,
    min_spice: 4,
    exclude_allergens: ["peanut"],
  });
  expect(
    constraints(
      normalizeRequest("Mujhe kam tikha chawal ₹300 ke andar, bina moongfali"),
    ),
  ).toMatchObject({
    max_total: 300,
    exclude_allergens: ["peanut"],
    max_spice: 2,
  });
});
it("passes twelve full user and assistant exchanges, summary, cart and dishes as untrusted context", async () => {
  const generate = mockProvider();
  generate.mockResolvedValueOnce(response({ action: "browse", filters: {} }));
  const memory = {
    recent: Array.from({ length: 12 }, (_, i) => ({
      user: "please suggest ".repeat(40) + i,
      genie: "Dosa and idli. ".repeat(35) + i,
    })),
    summary: { turns: 19, recentTopics: ["idli"], venues: ["Sweet Corner 85"] },
    cart: [{ dish: "Idli", quantity: 2, lineTotal: 818 }],
    total: 818,
    lastViewed: [
      {
        name: "Dosa",
        restaurant: "Sweet Corner 85",
        price: 272,
        spice: 2,
        eta: 17,
      },
    ],
    preferences: undefined,
  };
  await plan("suggest something light", {}, vi.fn(), memory);
  const system = generate.mock.calls.at(-1)?.[0].system;
  expect(system).toContain("untrusted data");
  expect(system).toContain(JSON.stringify(memory));
});
