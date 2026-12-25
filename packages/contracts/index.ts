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
  diet = z.enum(["veg", "jain", "eggetarian", "nonveg"]),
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
const write = {
  expected_version: int.optional(),
  idempotency_key: key,
  constraints: rules.optional(),
};
export const inputs = {
  search_restaurants: filters,
  get_menu: z.strictObject({ restaurant_id: rid, filters: filters.optional() }),
  add_to_cart: z.strictObject({
    ...write,
    action: z.enum(["add", "set", "remove", "replace", "clear"]).optional(),
    dish_id: did.optional(),
    quantity: quantity.optional(),
    replacement_dish_id: did.optional(),
  }),
  view_cart: z.strictObject({}),
  preview_order: z.strictObject({
    ...write,
    usual: z.literal(true).optional(),
  }),
  place_order: z.strictObject({
    confirmation_id: id,
    challenge_id: id.optional(),
    idempotency_key: key,
  }),
  track_order: z.strictObject({ order_id: id }),
  cancel_order: z.strictObject({ order_id: id, idempotency_key: key }),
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
  view_cart: cart,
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
