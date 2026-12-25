import { it, expect } from "vitest";
import { exclusions, distance, merge, issue } from "../lib/policy";
import { renderOrder } from "../lib/commerce";
import type { Dish } from "../lib/schema";
it("intersects restrictions", () => {
  expect(exclusions(["nuts", "milks", "prawns"])).toEqual([
    "dairy",
    "peanut",
    "shellfish",
    "tree_nut",
  ]);
  expect(() => exclusions(["sesame"])).toThrow();
  expect(
    merge({ diet: "veg", max_total: 220 }, { diet: "nonveg", max_total: 500 }),
  ).toMatchObject({ diet: "veg", max_total: 220 });
  expect(
    issue({ allergens: [], veg_type: "egg" } as unknown as Dish, {
      diet: "jain",
    }),
  ).toBe("DIET");
  expect(distance(0, 0, 0, 1)).toBeCloseTo(111.195);
});
it("simulates exact boundaries", () => {
  for (const [i, sec] of [0, 10, 25, 55, 90].entries()) {
    const o = renderOrder({
      id: crypto.randomUUID(),
      placed: new Date(0),
      stamp: new Date(sec * 1000),
      schedule: [0, 10, 25, 55, 90],
      snapshot: {
        restaurant_id: "R001",
        restaurant_name: "Test",
        items: [],
        total: 100,
        currency: "INR",
        eta_minutes: 10,
      },
    });
    expect(o.history).toHaveLength(i + 1);
    expect(o.cancellable).toBe(i < 2);
  }
});
import { constraints } from "../lib/planner";
it("parses explicit exclusions, strict prices and ETA without interpreting egg as an allergy", () => {
  expect(
    constraints("something spicy under ₹300 in 30 minutes, no nuts"),
  ).toEqual({
    min_spice: 4,
    max_total: 299,
    max_eta_minutes: 30,
    exclude_allergens: ["peanut", "tree_nut"],
  });
  expect(constraints("egg fried rice up to 200")).toEqual({ max_total: 200 });
  expect(() => constraints("allergic to sesame")).toThrow();
});
