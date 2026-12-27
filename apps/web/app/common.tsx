import { useEffect, useRef } from "react";
import type { Profile, Result, Tool, Dish } from "../../../packages/contracts";
export type Account = Profile & {
  version: number;
  service_available: boolean;
  location_verified: boolean;
  location_source: "detected";
  effective_city: Profile["city"] | null;
};
export const locationError = "SERVICE_UNAVAILABLE_IN_LOCATION";
export type Cart = Result<"view_cart">;
export type Order = Result<"track_order">;
export type Preview = Omit<Result<"preview_order">, "confirmation_id"> & {
  preview_ref: string;
  usual?: boolean;
  second?: boolean;
};
export type Edit = (dish: Dish, n: number, add?: boolean) => void;
export type Send = (message: string, label?: string) => void;
export type Turn = {
  id: string;
  prompt?: string;
  reply: string;
  tools: Activity[];
  choices?: Dish[];
  menuTurn?: string;
  budgetOffer?: { total: number; budget: number; version: number };
  replacement?: boolean;
  names?: Record<string, string>;
  quantity?: number;
  preview?: Preview;
  notice?: string;
  complete?: boolean;
  order?: Order;
  cart?: Cart;
  system?: boolean;
};
export type Activity = {
  name: Tool;
  step: number;
  inputSummary?: string;
  outputSummary?: string;
  ms?: number;
  ok?: boolean;
  approval?: boolean;
};
export const diets = {
  veg: "Vegetarian",
  vegan: "Vegan",
  jain: "Jain",
  eggetarian: "Eggetarian",
  nonveg: "Non-vegetarian",
};
export const allergenNames = {
  peanut: "Peanut",
  tree_nut: "Tree nut",
  dairy: "Dairy",
  soy: "Soy",
  egg: "Egg",
  shellfish: "Shellfish",
  gluten: "Gluten",
};
export const named = (key: string) =>
  allergenNames[key as keyof typeof allergenNames] ?? key.replaceAll("_", " ");
export const money = (value: number) => "₹" + value.toLocaleString("en-IN");
export const quantity = (cart?: Cart) =>
  cart?.items.reduce((v, x) => v + x.quantity, 0) ?? 0;
export const statuses = {
  PLACED: "Placed",
  ACCEPTED: "Accepted",
  PREPARING: "Preparing",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};
export const active = (order: Order) =>
  !["CANCELLED", "DELIVERED"].includes(order.status);
export function Brand() {
  return (
    <span className="brand">
      <svg
        viewBox="0 0 44 44"
        width="40"
        height="40"
        fill="currentColor"
        aria-hidden
      >
        <path d="M3 22h38C39 31 33 37 22 37S5 31 3 22" />
        <path d="M22 1q1 10 10 10-9 1-10 10-1-9-10-10 9 0 10-10M9 9q1 5 6 6-5 1-6 6-1-5-6-6 5-1 6-6M35 5q1 5 6 6-5 1-6 6-1-5-6-6 5-1 6-6" />
        <rect x="14" y="38" width="16" height="3" rx="1.5" />
      </svg>
      Twiggy Genie
    </span>
  );
}
const reasons: Record<string, string> = {
  [locationError]: "Service is not available in your location.",
  AUTOMATIC_LOCATION: "Your location is detected automatically.",
  INVALID_INVITE: "This invite isn’t valid. Ask the host for the full link.",
  INVITE_EXPIRED: "This group invite expired. Ask the host for a new link.",
  OWN_ITEMS_ONLY: "You can only change your own dishes.",
  OWNER_ONLY: "Only the host can check out this group order.",
  GROUP_LOCATION: "This group order is outside your detected city.",
  GROUP_CLOSED: "This group order has already been placed.",
  INVALID_LOGIN:
    "The email or password didn’t match. Check your details and try again.",
  EMAIL_TAKEN: "This email already has an account. Try logging in.",
  UNAUTHORIZED: "Your session expired. Reload to log in again.",
  INVALID_INPUT: "Check the fields and try again.",
  CITY_CHANGED: "Your detected city has changed. Reloading…",
  STALE_PROFILE: "Your preferences changed elsewhere. Reload before saving.",
  BUDGET_EXCEEDED:
    "This would exceed your cart limit. Reduce the quantity or review your budget.",
  ALLERGEN: "A dish contains an allergen you excluded. Choose another dish.",
  DIET: "A dish conflicts with your diet. Remove it to continue.",
  SPICE: "A dish falls outside your spice preferences. Try a different dish.",
  SPICE_CONFLICT: "These spice limits conflict. Try a different range.",
  ETA: "The delivery time exceeds your limit. Choose a quicker dish.",
  CLOSED: "This restaurant is closed. Clear the cart and choose another.",
  UNAVAILABLE:
    "An item is no longer available. Clear the cart and choose again.",
  DIFFERENT_RESTAURANT:
    "You can order from one restaurant at a time. Clear the cart to switch.",
  CART_LIMIT: "You can order up to 20 different dishes and 50 servings.",
  QUANTITY_LIMIT: "Choose up to 20 servings of one dish.",
  STALE_CART: "Your cart or the menu changed. Review the latest total again.",
  INVALID_CONFIRMATION: "Review your cart again for a fresh confirmation.",
  CONFIRMATION_USED: "Already confirmed. Check Orders for the latest status.",
  TOO_LATE: "Preparation has started. This order can no longer be cancelled.",
  EXPIRED: "Your preview expired. Review the cart for a new total.",
  EMPTY_CART: "Choose a dish before reviewing your order.",
  RATE_LIMITED: "Too many requests. Wait a minute and try again.",
  TURN_BUSY:
    "Genie is finishing the last request. Check your cart in a moment.",
  STREAM_INTERRUPTED:
    "The reply was interrupted. Check your cart and Orders before retrying.",
  NOT_FOUND: "This is no longer available. Refresh and try again.",
  SERVICE_UNAVAILABLE:
    "The service is unavailable. Check your connection and retry.",
};
export const explain = (code: string) =>
  reasons[code] ??
  "We couldn’t complete that request. Check your cart and Orders before retrying.";
export class Problem extends Error {
  constructor(public code: string) {
    super(explain(code));
    if (code === "CITY_CHANGED" && typeof window !== "undefined")
      window.location.reload();
    if (code === locationError && typeof window !== "undefined")
      window.dispatchEvent(new Event(locationError));
  }
}
export const problem = (e: unknown) =>
  e instanceof Problem
    ? e.message
    : "Couldn’t connect. Check your connection and try again.";
export function workspaceHeaders() {
  const city = document.querySelector<HTMLElement>("[data-effective-city]")
    ?.dataset.effectiveCity;
  const headers = new Headers({ "Content-Type": "application/json" });
  if (city) headers.set("x-twiggy-expected-city", city);
  return headers;
}
export async function api<T>(
  path: string,
  data?: object,
  method = data ? "POST" : "GET",
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch("/api/" + path, {
    method,
    signal,
    headers: workspaceHeaders(),
    body: JSON.stringify(data),
  });
  if (res.status === 204) return undefined as T;
  const json = await res.json();
  if (!res.ok) throw new Problem(json.code);
  return json.data;
}
export function Dialog({
  title,
  children,
  close,
  sheet = false,
}: {
  title: string;
  children: React.ReactNode;
  close: () => void;
  sheet?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      aria-label={title}
      ref={ref}
      className={sheet ? "sheet" : ""}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="dialog-body">{children}</div>
    </dialog>
  );
}
