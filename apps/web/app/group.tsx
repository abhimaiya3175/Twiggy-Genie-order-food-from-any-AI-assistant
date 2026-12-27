import { useState, useEffect, useRef } from "react";
import { Users, Copy, Check, ArrowLeft } from "lucide-react";
import type { SharedCart } from "../../cart/groups";
import type { Result, Dish } from "../../../packages/contracts";
import {
  api,
  Dialog,
  money,
  problem,
  Problem,
  workspaceHeaders,
  type Preview,
  type Cart,
  type Order,
} from "./common";
import { Lines, Review } from "./checkout";
import { DishCard } from "./menu";

// The invite stays out of request paths, referrers, and server access logs.
export function readInvite() {
  return new URLSearchParams(location.hash.slice(1)).get("group") ?? "";
}
export function StartGroup({
  cart,
  share,
  busy,
}: {
  cart: Cart;
  share: (token: string) => void;
  busy: boolean;
}) {
  const [venues, setVenues] =
    useState<Result<"search_restaurants">["restaurants"]>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  async function start(restaurant_id?: string | null) {
    setError("");
    setLoading(true);
    try {
      if (!restaurant_id) {
        const data = await api<Result<"search_restaurants">>(
          "restaurants?limit=25&city=" + encodeURIComponent(cart.city),
        );
        setVenues(data.restaurants);
      } else {
        const result = await api<{ group_invite: string }>("groups", {
          restaurant_id,
        });
        share(result.group_invite);
      }
    } catch (e) {
      setError(problem(e));
    } finally {
      setLoading(false);
    }
  }
  return (
    <>
      <button
        className="group-action"
        title="Start a separate shared cart. Your personal items stay here."
        disabled={busy || loading}
        aria-busy={loading}
        onClick={() => void start(cart.restaurant_id)}
      >
        <Users /> Start group order
      </button>
      {!venues && error && <p role="alert">{error}</p>}
      {venues && (
        <Dialog
          title="Choose a group restaurant"
          close={() => setVenues(undefined)}
        >
          <h2>Choose a group restaurant</h2>
          <p>
            Showing restaurants in {cart.city}. Your personal cart stays
            separate. Your saved budget applies to the full group order.
          </p>
          <button disabled={loading} onClick={() => setVenues(undefined)}>
            Cancel
          </button>
          {error && <p role="alert">{error}</p>}
          {!venues.length && (
            <p>No restaurants match your settings right now.</p>
          )}
          <div className="stack">
            {venues.map((r) => (
              <button
                key={r.restaurant_id}
                disabled={loading}
                onClick={() => void start(r.restaurant_id)}
              >
                {r.name} · {r.cuisine}
              </button>
            ))}
          </div>
        </Dialog>
      )}
    </>
  );
}

type GroupReview = Preview & { challenge_id?: string };
export function GroupPanel({
  invite,
  leave,
  placed,
}: {
  invite: string;
  leave: () => void;
  placed: (o: Order) => void;
}) {
  const [group, setGroup] = useState<SharedCart>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [review, setReview] = useState<GroupReview>();
  const [expired, setExpired] = useState(false);
  const writing = useRef(false);
  const warning = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) warning.current?.scrollIntoView({ block: "nearest" });
  }, [error]);
  const link = location.origin + location.pathname + "#group=" + invite;
  const expiry = group?.expires_at;
  useEffect(() => {
    if (!expiry) return;
    const timer = setTimeout(
      () => {
        setExpired(true);
        setReview(undefined);
      },
      Math.max(0, Date.parse(expiry) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [expiry]);
  useEffect(() => {
    if (expired || group?.placed) return;
    const ctrl = new AbortController();
    let timer: number;
    async function refresh() {
      try {
        if (document.hidden || writing.current) return;
        const data = await api<SharedCart>(
          "groups/view",
          { group_invite: invite },
          "POST",
          ctrl.signal,
        );
        if (ctrl.signal.aborted || writing.current) return;
        setGroup((prev) =>
          prev && (prev.version > data.version || prev.placed) ? prev : data,
        );
        if (
          review &&
          (data.version !== review.cart.version || !data.can_preview)
        ) {
          setReview(undefined);
          setError(
            "The group changed. Review the latest items before confirming.",
          );
        }
      } catch (e) {
        if (ctrl.signal.aborted) return;
        if (
          e instanceof Problem &&
          ["INVITE_EXPIRED", "INVALID_INVITE", "INVALID_INPUT"].includes(e.code)
        ) {
          setExpired(true);
          setReview(undefined);
        }
        setError(problem(e));
      } finally {
        if (!ctrl.signal.aborted) timer = window.setTimeout(refresh, 5000);
      }
    }
    void refresh();
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [invite, expired, review, group?.placed]);
  useEffect(() => {
    if (!review) return;
    const timer = setTimeout(
      () => {
        setReview(undefined);
        setError("Preview expired. Review your order again.");
      },
      Math.max(0, Date.parse(review.expires_at) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [review]);

  async function run(work: () => Promise<void>) {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(problem(e));
      setReview(undefined);
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }
  function edit(d: Dish, quantity: number) {
    if (!group) return;
    void run(async () => {
      setGroup(
        await api<SharedCart>("groups/items", {
          group_invite: invite,
          expected_version: group.version,
          participant_user_id: group.participant_user_id,
          dish_id: d.dish_id,
          quantity,
        }),
      );
    });
  }
  async function preview() {
    const data = await api<Result<"preview_order">>("groups/preview", {
      group_invite: invite,
      expected_version: group?.version,
    });
    setReview({ ...data, preview_ref: data.confirmation_id });
  }
  async function confirm() {
    if (!review) return;
    const res = await fetch("/api/groups/orders", {
      method: "POST",
      headers: workspaceHeaders(),
      body: JSON.stringify({
        group_invite: invite,
        confirmation_id: review.preview_ref,
        challenge_id: review.challenge_id,
        idempotency_key: crypto.randomUUID(),
      }),
    });
    const data = await res.json();
    if (res.status === 409 && data.code === "SECOND_CONFIRMATION_REQUIRED") {
      setReview({ ...review, second: true, challenge_id: data.challenge_id });
    } else if (!res.ok) throw new Problem(data.code);
    else placed(data.data);
  }
  const host = group?.owner_user_id === group?.participant_user_id;
  const mine = group?.participants.find(
    (p) => p.participant_user_id === group.participant_user_id,
  );
  return (
    <>
      <section className="box stack group" aria-label="Group order">
        <button className="quiet" onClick={leave} disabled={busy}>
          <ArrowLeft /> Back to personal cart
        </button>
        {error && (
          <p ref={warning} role="alert" className="warning">
            {error}
          </p>
        )}
        {expired ? (
          <p>This invite is no longer active. Ask the host for a new link.</p>
        ) : !group ? (
          <p role="status">Opening group cart…</p>
        ) : (
          <>
            <div>
              <span className="badge">
                <Users /> Group order · {host ? "Host" : "Guest"}
              </span>
              <h2>
                {group.restaurant_name} · {group.city}
              </h2>
            </div>
            {group.placed ? (
              <p role="status">
                Group order placed. The host can track delivery in Orders.
              </p>
            ) : (
              <>
                {host && (
                  <div className="invite">
                    <label>
                      Invite link
                      <input
                        readOnly
                        value={link}
                        onFocus={(e) => e.target.select()}
                      />
                    </label>
                    <button
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(link);
                          setCopied(true);
                        } catch {
                          setError(
                            "Select the invite link to copy it manually.",
                          );
                        }
                      }}
                    >
                      {copied ? <Check /> : <Copy />}
                      {copied ? "Copied" : "Copy link"}
                    </button>
                  </div>
                )}
                <small>
                  Invite expires{" "}
                  {new Date(group.expires_at).toLocaleString("en-IN", {
                    day: "numeric",
                    month: "short",
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                  . Anyone signed in with this link can see the dishes and add
                  their own. Delivery goes to the host.
                  {host &&
                    " Your personal cart stays separate. Your saved budget applies to the group total."}
                </small>
              </>
            )}
            {group.participants.map((p) => {
              const own = p.participant_user_id === group.participant_user_id;
              const owner = p.participant_user_id === group.owner_user_id;
              const name = owner
                ? "Host"
                : "Guest " + p.participant_user_id.slice(0, 4);
              return (
                <section
                  key={p.participant_user_id}
                  className="group-member"
                  aria-label={own ? "Your group items" : name}
                >
                  <h3>{own ? "You" + (owner ? " · Host" : "") : name}</h3>
                  {p.items.length ? (
                    <Lines
                      busy={busy}
                      cart={{
                        items: p.items,
                        total: p.subtotal,
                      }}
                      edit={own && !group.placed ? edit : undefined}
                    />
                  ) : (
                    <small>No dishes yet</small>
                  )}
                </section>
              );
            })}
            <div className="row total">
              <b>Group total</b>
              <strong className="price">{money(group.total)}</strong>
            </div>
            {!group.placed && (
              <>
                {!host ? (
                  <p>Only the host can check out.</p>
                ) : (
                  !!group.total &&
                  !group.can_preview && (
                    <p className="warning">
                      Check each person’s items and saved limits before
                      checkout.
                    </p>
                  )
                )}
                <button
                  className="primary"
                  disabled={busy || !host || !group.can_preview}
                  onClick={() => void run(preview)}
                >
                  Review group order
                </button>
              </>
            )}
          </>
        )}
      </section>
      {group && !expired && !group.placed && (
        <section className="box group" aria-label="Group menu">
          <h2>Add your dishes</h2>
          <p>
            Filtered by your saved preferences. Check listed allergens for each
            dish.
          </p>
          {!group.menu.length && <p>No eligible dishes available.</p>}
          {group.menu.map((d) => {
            const q =
              mine?.items.find((l) => l.dish.dish_id === d.dish_id)?.quantity ??
              0;
            return (
              <DishCard
                key={d.dish_id}
                dish={d}
                restaurant={group.restaurant_name}
                disabled={busy || q >= 20}
                count={q}
                add={(n) => edit(d, q + n)}
              />
            );
          })}
        </section>
      )}
      {review && (
        <Dialog
          title="Group checkout"
          close={() => {
            if (!busy) setReview(undefined);
          }}
        >
          <h2>Group checkout</h2>
          <p>
            Simulated order for everyone. No payment or delivery. Each person’s
            dietary checks apply to their own dishes.
          </p>
          <Review
            preview={review}
            busy={busy}
            send={(answer) =>
              answer === "Yes" ? void run(confirm) : setReview(undefined)
            }
          />
        </Dialog>
      )}
    </>
  );
}
