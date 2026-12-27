import { it, expect } from "vitest";
import { exclusions, distance, merge, issue } from "../lib/policy";
import { renderOrder } from "../lib/commerce";
import type { Dish } from "../lib/schema";
import { cartRemoval } from "../apps/agent/basket";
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
        city: "Bengaluru",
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
import {
  constraints,
  normalizeRequest,
  mealNow,
  quantity,
} from "../lib/planner";
it("requires an explicit whole-cart request to clear without a pending removal", () => {
  for (const message of [
    "Clear cart",
    "Empty my cart!",
    "Can you remove all the dishes from my cart?",
    "Delete all items",
    "Mera cart khali kar do",
  ])
    expect(cartRemoval(normalizeRequest(message))).toEqual({ action: "clear" });
  for (const message of [
    "all dishes",
    "show all items in my cart",
    "don't remove everything from my cart",
    "remove everything except the dosa",
    "remove all dosas",
    "remove my budget limit",
  ])
    expect(cartRemoval(normalizeRequest(message))?.action).not.toBe("clear");
});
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
it("keeps the tightest price and time limits and rejects unsupported exclusions", () => {
  expect(
    constraints(
      "within 30 minutes, under 25 minutes, budget ₹1,200, under ₹350, no milk or nuts",
    ),
  ).toEqual({
    max_eta_minutes: 24,
    max_total: 349,
    exclude_allergens: ["dairy", "peanut", "tree_nut"],
  });
  expect(() => constraints("order pizza except sesame")).toThrow();
  expect(() => constraints("order dosa under 300 and ₹100")).toThrow();
});
it("applies each diet and every listed allergen independently", () => {
  const allowed = {
    jain: ["jain"],
    veg: ["jain", "veg"],
    eggetarian: ["jain", "veg", "egg"],
    nonveg: ["jain", "veg", "egg", "nonveg"],
  };
  for (const [diet, types] of Object.entries(allowed)) {
    for (const kind of ["jain", "veg", "egg", "nonveg"]) {
      const d = {
        veg_type: kind === "jain" ? "veg" : kind,
        jain_friendly: kind === "jain",
        allergens: [],
      } as unknown as Dish;
      expect(issue(d, { diet: diet as keyof typeof allowed })).toBe(
        types.includes(kind) ? undefined : "DIET",
      );
    }
  }
  for (const allergen of [
    "peanut",
    "tree_nut",
    "dairy",
    "egg",
    "gluten",
    "shellfish",
    "soy",
  ]) {
    expect(
      issue({ allergens: [allergen] } as Dish, {
        exclude_allergens: [allergen],
      }),
    ).toBe("ALLERGEN");
  }
});
it("understands supported Hinglish without treating a qualified yes as approval", () => {
  const prompt = normalizeRequest(
    "Do plate kam teekha dosa ₹700 ke andar, bina moongfali",
  );
  expect(quantity(prompt)).toBe(2);
  expect(constraints(prompt)).toMatchObject({
    max_spice: 2,
    max_total: 700,
    exclude_allergens: ["peanut"],
  });
  expect(normalizeRequest("Haan, par do kar do")).toBe("make it two");
  expect(() => constraints(normalizeRequest("dosa bina til"))).toThrow();
  expect(constraints("dosa, no peanuts, milk, eggs").exclude_allergens).toEqual(
    ["dairy", "egg", "peanut"],
  );
});
it("uses India time at all four meal boundaries", () => {
  for (const [hour, meal] of [
    [5, "Breakfast"],
    [11, "Lunch"],
    [16, "Snack"],
    [19, "Dinner"],
  ] as const)
    expect(
      mealNow(
        new Date(
          "2026-12-25T" + String(hour).padStart(2, "0") + ":00:00+05:30",
        ),
      ).name,
    ).toBe(meal);
});
