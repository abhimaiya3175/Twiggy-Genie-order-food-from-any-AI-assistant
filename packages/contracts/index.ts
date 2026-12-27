import { z } from "zod";
export const centres = {
  Bengaluru: [12.96801, 77.5871],
  Mumbai: [19.05897, 72.87822],
  Delhi: [28.62248, 77.21457],
  Hyderabad: [17.38923, 78.48036],
  Chennai: [13.06893, 80.27467],
  Pune: [18.51159, 73.87447],
};
export const norm = (s: string) =>
  s.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
export const canonical = (s: string) =>
  Object.keys(centres).find((c) => norm(c) === norm(s)) ??
  (norm(s) === "bangalore" ? "Bengaluru" : s);
const city = z.enum(Object.keys(centres) as (keyof typeof centres)[]),
  diet = z.enum(["vegan", "veg", "jain", "eggetarian", "nonveg"]),
  int = z.int().positive(),
  money = int.max(100000),
  rating = z.number().min(0).max(5),
  spice = z.int().min(0).max(5),
  quantity = int.max(20),
  rid = z.string().regex(/^R\d{3}$/),
  did = z.string().regex(/^D\d{4}$/),
  str = z.string().trim().min(1).max(100),
  allergens = z.array(str).max(16),
  id = z.uuid(),
  time = z.iso.datetime(),
  key = z
    .string()
    .regex(/^[\w.:-]{8,128}$/)
    .optional();
export const basic = z.strictObject({
  diet,
  city: z.string().transform(canonical).pipe(city),
  budget: money.default(500),
  allergens,
  spice_limit: spice.optional(),
  tone: z.enum(["concise", "friendly", "foodie"]).optional(),
});
export const savedPreferences = basic.extend({ version: int });
export type SavedPreferences = z.infer<typeof savedPreferences>;
export const preferencePatch = z.strictObject({
  expected_version: int,
  changes: basic
    .extend({ budget: money })
    .partial()
    .refine((x) => Object.keys(x).length > 0),
});
export const profile = basic.extend({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  address: z.string().trim().min(5).max(300),
  remember_usual: z.boolean().default(false),
});
export type Profile = z.infer<typeof profile>;
export const rules = z
  .strictObject({
    diet,
    exclude_allergens: allergens,
    max_total: money,
    max_eta_minutes: int.max(240),
    min_spice: spice,
    max_spice: spice,
  })
  .partial();
export type Rules = z.infer<typeof rules>;
export const filters = rules.extend(
  z
    .object({
      query: str,
      restaurant: str,
      city: str,
      cuisine: str,
      veg: z.boolean(),
      min_rating: rating,
      min_dish_rating: rating,
      min_price: money,
      max_price: money,
      quantity,
      limit: int.max(25),
      offset: z.int().min(0).max(3000),
    })
    .partial().shape,
);
export type Filters = z.infer<typeof filters>;
export const invite = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const groupInvite = invite
  .optional()
  .describe(
    "Shared cart invite. Only its owner may review or confirm the group order.",
  );
export const groupCreate = z.strictObject({ restaurant_id: rid });
export const groupView = z.strictObject({ group_invite: invite });
export const groupEdit = groupView.extend({
  expected_version: int,
  participant_user_id: id,
  dish_id: did,
  quantity: z.int().min(0).max(20),
});
const write = {
  order_budget: money
    .optional()
    .describe(
      "Chat only. Exact approved total for this cart, checked against the current version.",
    ),
  expected_version: int
    .optional()
    .describe("Latest cart version from view_cart"),
  idempotency_key: key,
  constraints: rules.optional(),
};
export const inputs = {
  search_restaurants: filters
    .extend({
      price_check: z
        .literal(true)
        .optional()
        .describe(
          "Chat only. Price lookup for an explicitly requested dish before checking the full cart total.",
        ),
    })
    .describe(
      "Filter open restaurants by city, venue, dish, diet, allergens, spice, INR total for the quantity and ETA in minutes.",
    ),
  get_menu: z.strictObject({
    restaurant_id: rid.describe("Restaurant ID from search_restaurants"),
    filters: filters
      .optional()
      .describe(
        "Apply eligibility filters to this menu. Up to 25 dishes per page.",
      ),
  }),
  add_to_cart: z.strictObject({
    ...write,
    items: z
      .array(z.strictObject({ dish_id: did, quantity }))
      .min(1)
      .max(20)
      .optional()
      .describe(
        "Add these servings together in one transaction instead of a single dish_id.",
      ),
    action: z
      .enum(["add", "set", "remove", "replace", "clear"])
      .optional()
      .describe(
        "Default add. Set uses an absolute quantity, replace needs replacement_dish_id, clear takes no dish.",
      ),
    dish_id: did.optional(),
    quantity: quantity.optional(),
    replacement_dish_id: did.optional(),
  }),
  view_cart: z
    .strictObject({})
    .describe("Read current cart and version. No arguments."),
  preview_order: z.strictObject({
    ...write,
    group_invite: groupInvite,
    usual: z
      .literal(true)
      .optional()
      .describe("Preview an opted-in usual order with an empty cart"),
  }),
  place_order: z.strictObject({
    group_invite: groupInvite,
    confirmation_id: id.describe(
      "Unexpired preview ID, only after user consent",
    ),
    challenge_id: id
      .optional()
      .describe("Required on second approval above INR 2000"),
    idempotency_key: key,
  }),
  track_order: z.strictObject({
    order_id: id.describe("Owned order ID from place_order"),
  }),
  cancel_order: z.strictObject({
    order_id: id.describe("Owned, cancellable order ID after confirmation"),
    idempotency_key: key,
  }),
};
export type Tool = keyof typeof inputs;
export const restaurantSchema = z.object({
  restaurant_id: rid,
  name: str,
  city,
  cuisine: str,
  rating,
  is_open: z.boolean(),
  open_hours: z.string().regex(/^\d\d:\d\d-\d\d:\d\d$/),
  price_band: int.max(4),
  lat: profile.shape.lat,
  lng: profile.shape.lng,
});
const restaurant = restaurantSchema.omit({ lat: true, lng: true });
export const dishSchema = z.object({
  dish_id: did,
  restaurant_id: rid,
  name: str,
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  vegan_verified: z.boolean().optional(),
  spice_level: spice,
  allergens: z.array(
    z.enum([
      "peanut",
      "tree_nut",
      "dairy",
      "soy",
      "egg",
      "shellfish",
      "gluten",
    ]),
  ),
  price: money,
  prep_minutes: int,
  rating,
  eta_minutes: int,
});
export type Dish = z.infer<typeof dishSchema>;
const items = z.array(
    z.object({
      dish: dishSchema,
      quantity,
      line_total: int,
      min_spice: spice.optional(),
      max_spice: spice.optional(),
    }),
  ),
  currency = z.literal("INR");
const cart = z.object({
  city,
  cart_id: id,
  version: int,
  restaurant_id: rid.nullable(),
  restaurant_name: str.optional(),
  constraints: rules.optional(),
  items,
  total: z.int().nonnegative(),
  currency,
  eta_minutes: int.nullable(),
  budget: money,
  order_budget: money.optional(),
  issues: z.array(str),
  can_preview: z.boolean(),
});
const status = z.enum([
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
]);
const order = z.object({
  city,
  order_id: id,
  restaurant_id: rid,
  restaurant_name: str,
  items,
  total: money,
  currency,
  eta_minutes: int,
  status,
  placed_at: time,
  history: z.array(z.object({ seq: int, status, effective_at: time })),
  cancellable: z.boolean(),
  replayed: z.boolean(),
});
const pagination = { next_offset: z.int().nullable(), reason: str.nullable() };
export const outputs = {
  search_restaurants: z.object({
    ...pagination,
    restaurants: z.array(restaurant.extend({ matches: z.array(dishSchema) })),
  }),
  get_menu: z.object({
    ...pagination,
    restaurant,
    dishes: z.array(dishSchema),
    orderable: z.boolean(),
  }),
  view_cart: cart.extend({
    preferences: savedPreferences.optional(),
    latest_order_id: id.optional(),
  }),
  add_to_cart: cart,
  preview_order: z.object({
    confirmation_id: id,
    expires_at: time,
    cart,
    restaurant_name: str,
    city,
    masked_destination: str,
    total: money,
    eta_minutes: int,
    requires_second_confirmation: z.boolean(),
  }),
  place_order: order,
  cancel_order: order,
  track_order: order,
};
export type Result<T extends Tool> = z.infer<(typeof outputs)[T]>;
