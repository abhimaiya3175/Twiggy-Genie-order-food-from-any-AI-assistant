import { useState, useEffect } from "react";
import {
  ShieldCheck,
  Clock3,
  MapPin,
  Minus,
  Plus,
  Trash2,
  ShoppingBag,
  ArrowRight,
  Check,
  ChevronDown,
  ReceiptText,
  Store,
  Utensils,
} from "lucide-react";
import {
  active,
  diets,
  explain,
  money,
  named,
  quantity,
  statuses,
  type Order,
  type Cart,
  type Edit,
  type Send,
  type Preview,
} from "./common";
function spice(x: { min_spice?: number; max_spice?: number }) {
  return (x.min_spice ?? 0) > 0 || (x.max_spice ?? 5) < 5
    ? "Spice " + (x.min_spice ?? 0) + "–" + (x.max_spice ?? 5)
    : null;
}
type LinesProps = {
  cart: Pick<Cart, "items" | "total">;
  edit?: Edit;
  busy: boolean;
};
function CartItems({ cart, edit, busy }: LinesProps) {
  return (
    <div className="cart-items">
      {cart.items.map((line) => {
        const { dish: d, quantity: q, line_total: t } = line;
        return (
          <div key={d.dish_id} className="line">
            <div className="line-description">
              <b>
                <span className="price">{q} ×</span> {d.name}
              </b>
              <small className="line-meta">
                <span className="price">{money(d.price)} each</span>
                <span>
                  {d.veg_type === "veg"
                    ? "Veg"
                    : d.veg_type === "egg"
                      ? "Egg"
                      : "Non-veg"}
                </span>
                <span>Spice {d.spice_level}/5</span>
              </small>
              <small>
                {d.allergens.length
                  ? "Contains " + d.allergens.map(named).join(", ")
                  : "No allergens listed"}
              </small>
              {spice(line) && (
                <small>Requested {spice(line)?.toLowerCase()}</small>
              )}
            </div>
            {edit && (
              <div
                className="line-controls"
                role="group"
                aria-label={"Quantity of " + d.name}
              >
                <div className="stepper">
                  <button
                    disabled={busy || q === 1}
                    aria-label={"Decrease " + d.name}
                    onClick={() => edit(d, q - 1)}
                  >
                    <Minus />
                  </button>
                  <span>{q}</span>
                  <button
                    disabled={busy || q >= 20}
                    aria-label={"Increase " + d.name}
                    onClick={() => edit(d, q + 1)}
                  >
                    <Plus />
                  </button>
                </div>
                <button
                  className="icon remove-line"
                  disabled={busy}
                  aria-label={"Remove " + d.name}
                  title={"Remove " + d.name}
                  onClick={() => edit(d, 0)}
                >
                  <Trash2 />
                </button>
              </div>
            )}
            <strong className="price">{money(t)}</strong>
          </div>
        );
      })}
    </div>
  );
}
function Total({ amount }: { amount: number }) {
  return (
    <div className="total row">
      <b>Total</b>
      <strong className="price">{money(amount)}</strong>
    </div>
  );
}
export function Lines(props: LinesProps) {
  return (
    <>
      <CartItems {...props} />
      <Total amount={props.cart.total} />
    </>
  );
}
function Receipt({ cart }: { cart: Cart }) {
  return (
    <>
      <div className="receipt">
        <div className="row">
          <span>Subtotal</span>
          <span className="price">{money(cart.total)}</span>
        </div>
        <div className="row">
          <span>Demo delivery</span>
          <span>Free</span>
        </div>
        {cart.eta_minutes != null && (
          <div className="row">
            <span>Estimated delivery · {cart.city}</span>
            <b className="price">{cart.eta_minutes} min</b>
          </div>
        )}
      </div>
      <Total amount={cart.total} />
    </>
  );
}
function Summary({
  cart,
  busy,
  checkout,
}: {
  cart: Cart;
  busy: boolean;
  checkout: () => void;
}) {
  return (
    <section className="box cart-summary" aria-label="Order summary">
      <h2>
        <ReceiptText />
        Order summary
      </h2>
      <Receipt cart={cart} />
      <button
        className="primary wide"
        disabled={busy || !cart.can_preview}
        onClick={checkout}
      >
        Demo checkout <ArrowRight />
      </button>
      <small>
        <ShieldCheck />
        Simulation only · No payment
      </small>
    </section>
  );
}
function Countdown({ expiry }: { expiry: string }) {
  const remaining = () =>
    Math.max(0, Math.ceil((Date.parse(expiry) - Date.now()) / 1000));
  const [seconds, setSeconds] = useState(remaining);
  useEffect(() => {
    const t = setInterval(
      () =>
        setSeconds(
          Math.max(0, Math.ceil((Date.parse(expiry) - Date.now()) / 1000)),
        ),
      1000,
    );
    return () => clearInterval(t);
  }, [expiry]);
  return (
    <small className="price" aria-live="off">
      <Clock3 /> Expires in {Math.floor(seconds / 60)}:
      {String(seconds % 60).padStart(2, "0")}
    </small>
  );
}
export function Review({
  preview: p,
  busy,
  send,
}: {
  preview: Preview;
  busy: boolean;
  send?: Send;
}) {
  return (
    <section
      className={"review box" + (p.second ? " double" : "")}
      aria-label="Order preview"
    >
      <h3>
        {p.usual ? "Your usual" : "Order preview"} · {p.restaurant_name}
      </h3>
      <div className="traits">
        <span>
          <MapPin />
          {p.masked_destination}
        </span>
        <span>
          <Clock3 />
          {p.eta_minutes} min
        </span>
      </div>
      <Lines cart={p.cart} busy={busy} />
      {send ? (
        <>
          {p.requires_second_confirmation && (
            <p className="warning">
              <ShieldCheck />
              {p.second
                ? "Second confirmation required. Approve " +
                  money(p.total) +
                  " again to place this order."
                : "Orders above ₹2,000 need two separate approvals."}
            </p>
          )}
          <footer>
            <Countdown expiry={p.expires_at} />
            <div className="actions">
              <button
                disabled={busy}
                onClick={() => send("No", "Keep editing")}
              >
                Keep editing
              </button>
              <button
                disabled={busy}
                className="primary"
                onClick={() =>
                  send("Yes", p.second ? "Confirm again" : "Confirm order")
                }
              >
                {p.second ? "Confirm again" : "Confirm order"}
              </button>
            </div>
          </footer>
        </>
      ) : (
        <small>Past preview · No longer active</small>
      )}
    </section>
  );
}
export function CartPanel({
  cart,
  busy,
  clearing,
  clearCart,
  edit,
  send,
  preview,
  review,
  settings,
  explore,
  checkout,
  groupAction,
  children,
}: {
  cart: Cart;
  busy: boolean;
  clearing: boolean;
  clearCart: () => void;
  edit: Edit;
  send: Send;
  preview?: Preview;
  review: () => void;
  settings: () => void;
  explore: () => void;
  checkout?: () => void;
  groupAction: React.ReactNode;
  children: React.ReactNode;
}) {
  const r = cart.constraints;
  const rules = [
    cart.order_budget ? money(cart.order_budget) + " this order only" : null,
    r?.max_total ? money(r.max_total) + " limit" : null,
    r?.diet ? diets[r.diet] : null,
    r?.max_eta_minutes ? "Within " + r.max_eta_minutes + " min" : null,
    r && spice(r),
    ...(r?.exclude_allergens?.map((k) => "No " + named(k).toLowerCase()) ?? []),
  ].filter(Boolean);
  const count = quantity(cart);
  return (
    <>
      <section className="box basket">
        <div className="basket-heading">
          <div className="row">
            <h2>
              <ShoppingBag />
              <span>
                Your cart <small>{cart.city}</small>
              </span>
            </h2>
            <span className="badge">
              {count} <span>{count === 1 ? "item" : "items"}</span>
            </span>
          </div>
          {groupAction}
        </div>
        <div className="basket-body">
          {(!!count || !!rules.length) && (
            <div className="basket-venue row">
              {cart.restaurant_name && (
                <p className="restaurant">
                  <Store />
                  {cart.restaurant_name}
                </p>
              )}
              <button
                className="quiet clear-cart"
                disabled={busy}
                onClick={clearCart}
              >
                {clearing ? "Clearing…" : "Clear cart"}
              </button>
            </div>
          )}
          {rules.length > 0 && (
            <div className="limits">
              <small>Cart preferences</small>
              <div className="traits">
                {rules.map((x) => (
                  <span className="badge" key={x}>
                    {x}
                  </span>
                ))}
              </div>
            </div>
          )}
          {count ? (
            <CartItems cart={cart} edit={edit} busy={busy} />
          ) : (
            <div className="empty">
              <span>
                <ShoppingBag />
              </span>
              <strong>Your cart is empty</strong>
              <p>Your picks will appear here.</p>
              <button className="primary" onClick={explore}>
                Explore restaurants <ArrowRight />
              </button>
            </div>
          )}
          {cart.issues.map((code) => (
            <p role="alert" key={code}>
              {code === "BUDGET_EXCEEDED"
                ? money(cart.total - cart.budget) +
                  " over your " +
                  money(cart.budget) +
                  " limit. Reduce the quantity or review your budget."
                : explain(code)}
            </p>
          ))}
          {cart.issues.length === 1 &&
            cart.issues[0] === "BUDGET_EXCEEDED" &&
            cart.total <= (r?.max_total ?? 100000) && (
              <button
                disabled={busy}
                onClick={() => send("Preview", "Review budget options")}
              >
                View budget options in chat
              </button>
            )}
          {!!cart.issues.length && (
            <button onClick={settings}>Edit preferences</button>
          )}
          {!checkout && children}
        </div>
        {!checkout && (!!count || preview) && (
          <div className="basket-footer">
            {!!count && <Receipt cart={cart} />}
            <button
              className={"primary wide" + (preview?.second ? " amber" : "")}
              disabled={busy || (!preview && !cart.can_preview)}
              onClick={preview ? review : () => send("Preview", "Review order")}
            >
              {preview?.second
                ? "Second approval pending"
                : preview
                  ? "View confirmation"
                  : "Review order"}
              <ArrowRight />
            </button>
          </div>
        )}
      </section>
      {checkout && !!count && (
        <Summary cart={cart} busy={busy} checkout={checkout} />
      )}
      {checkout && children}
    </>
  );
}
export type OrderActions = { cancel: (o: Order) => void; busy: boolean };
const stages = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;
function OrderProgress({ status }: Pick<Order, "status">) {
  const step = stages.findIndex((s) => s === status);
  return (
    <div className="order-track">
      <progress
        aria-label="Order progress"
        aria-valuetext={
          statuses[status] + ", step " + (step + 1) + " of " + stages.length
        }
        max={stages.length - 1}
        value={step}
      />
      <ol aria-hidden="true">
        {stages.map((s, i) => (
          <li
            key={s}
            className={i < step ? "complete" : i === step ? "current" : ""}
          >
            <span>{i < step && <Check />}</span>
            {statuses[s]}
          </li>
        ))}
      </ol>
    </div>
  );
}
export function OrderCard({
  order: o,
  cancel,
  busy,
}: { order: Order } & OrderActions) {
  return (
    <article className={active(o) ? "box order" : "box order past"}>
      <div className="row">
        <strong>{o.restaurant_name}</strong>
        <strong className="price">{money(o.total)}</strong>
      </div>
      <small>
        {o.city} ·{" "}
        {new Date(o.placed_at).toLocaleString("en-IN", {
          day: "numeric",
          month: "short",
          hour: "numeric",
          minute: "2-digit",
        })}
      </small>
      <p>{o.items.map((i) => i.quantity + " × " + i.dish.name).join(", ")}</p>
      <span
        role="status"
        className={"badge " + (o.status === "CANCELLED" ? "cancelled" : "")}
      >
        {active(o) ? <Clock3 /> : o.status === "DELIVERED" ? <Check /> : null}
        {statuses[o.status]}
      </span>
      {active(o) && <OrderProgress status={o.status} />}
      <div className="order-actions">
        <details>
          <summary>
            Order timeline <ChevronDown />
          </summary>
          {o.history.map((x) => (
            <small className="row" key={x.seq}>
              {statuses[x.status]}
              <time>
                {new Date(x.effective_at).toLocaleTimeString("en-IN")}
              </time>
            </small>
          ))}
        </details>
        {o.cancellable && (
          <button className="danger" disabled={busy} onClick={() => cancel(o)}>
            Cancel order
          </button>
        )}
      </div>
    </article>
  );
}
export function Orders({
  city,
  orders,
  ...actions
}: { city: string; orders: Order[] } & OrderActions) {
  const current = orders.filter(active),
    recent = orders.filter((o) => !active(o));
  return (
    <div className="stack orders">
      <h1>Orders in {city}</h1>
      {!orders.length && (
        <div className="box empty">
          <span>
            <Utensils />
          </span>
          <h2>No orders yet</h2>
          <p>Confirmed orders will appear here.</p>
        </div>
      )}
      {!!orders.length && (
        <div className="order-columns">
          <section className="stack">
            <h2>
              <Clock3 />
              Active orders
            </h2>
            {!current.length && <p className="box">No active orders.</p>}
            {current.map((o) => (
              <OrderCard key={o.order_id} order={o} {...actions} />
            ))}
          </section>
          <section className="stack">
            <h2>
              <ReceiptText />
              Recent orders
            </h2>
            {!recent.length && <p className="box">No past orders yet.</p>}
            {recent.map((o) => (
              <OrderCard key={o.order_id} order={o} {...actions} />
            ))}
          </section>
        </div>
      )}
    </div>
  );
}
