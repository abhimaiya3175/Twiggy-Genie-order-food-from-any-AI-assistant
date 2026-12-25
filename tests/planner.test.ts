import { it, expect, vi, afterEach } from "vitest";
import { plan } from "../lib/planner";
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
