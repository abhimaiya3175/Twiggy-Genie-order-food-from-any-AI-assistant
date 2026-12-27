"use client";
import { useEffect, useState, useRef, useCallback } from "react";
import {
  LogOut,
  MapPin,
  MapPinOff,
  Sparkles,
  Compass,
  ReceiptText,
  Settings2,
  ShoppingBag,
  Users,
  ChevronRight,
  Clock3,
  X,
  ChevronUp,
} from "lucide-react";
import {
  Brand,
  Dialog,
  Problem,
  locationError,
  api,
  problem,
  explain,
  active,
  money,
  quantity,
  statuses,
  type Cart,
  type Account,
  type Order,
  type Preview,
  type Turn,
  type Edit,
  type Send,
} from "./common";
import { centres } from "../../../packages/contracts";
import { Chat } from "./chat";
import { Welcome, Settings } from "./profile";
import { CartPanel, OrderCard, Orders, Review } from "./checkout";
import { Explore } from "./menu";
import { GroupPanel, StartGroup, readInvite } from "./group";
import {
  type History,
  apply,
  fresh,
  streamTurn,
  restore,
} from "./conversation";
const views = [
  ["Genie chat", Sparkles],
  ["Explore", Compass],
  ["Cart", ShoppingBag],
  ["Orders", ReceiptText],
  ["Settings", Settings2],
] as const;
type View = (typeof views)[number][0];
const recent = () => api<{ orders: Order[] }>("orders?limit=25");
function thread(id: string, value?: string | null) {
  try {
    const key = "twiggy-thread:" + id;
    if (value === null) sessionStorage.removeItem(key);
    else if (value) sessionStorage.setItem(key, value);
    else return sessionStorage.getItem(key) ?? undefined;
  } catch {
    /* In private browsing, continue in memory. */
  }
}
function Watch({
  id,
  update,
  pollOnly,
}: {
  id: string;
  update: (order: Order) => void;
  pollOnly: boolean;
}) {
  useEffect(() => {
    let failures = 0,
      closed = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    const poll = () => {
      if (!document.hidden)
        void api<Order>("orders/" + id)
          .then((o) => {
            if (!closed) update(o);
          })
          .catch(() => {});
    };
    const source = pollOnly
      ? null
      : new EventSource("/api/orders/" + id + "/events");
    if (source) {
      source.addEventListener("order", (e) => {
        failures = 0;
        if (!closed) update(JSON.parse(e.data));
      });
      source.onerror = () => {
        if (++failures < 3 || timer) return;
        source.close();
        poll();
        timer = setInterval(poll, 5000);
      };
    } else timer = setInterval(poll, 5000);
    window.addEventListener("online", poll);
    return () => {
      closed = true;
      source?.close();
      clearInterval(timer);
      window.removeEventListener("online", poll);
    };
  }, [id, update, pollOnly]);
  return null;
}

export default function Workspace({
  hasSession,
  automaticLocation,
}: {
  hasSession: boolean;
  automaticLocation: boolean;
}) {
  const [checked, setChecked] = useState(!hasSession),
    [outside, setOutside] = useState<"outside" | "unverified">(),
    [account, setAccount] = useState<Account>(),
    [cart, setCart] = useState<Cart>(),
    [orders, setOrders] = useState<Order[]>([]);
  const [view, setView] = useState<View>("Genie chat"),
    [invite, setInvite] = useState(""),
    [drawer, setDrawer] = useState(false),
    [demo, setDemo] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [clearing, setClearing] = useState(false),
    [streaming, setStreaming] = useState(false);
  const [chat, setChat] = useState<string>(),
    [turns, setTurns] = useState<Turn[]>([]),
    [preview, setPreview] = useState<Preview>(),
    [choice, setChoice] = useState<string>(),
    [restored, setRestored] = useState(false),
    [jump, setJump] = useState(0);
  const [cancel, setCancel] = useState<Order>(),
    [logout, setLogout] = useState(false);
  const channel = useRef<BroadcastChannel | null>(null),
    locked = useRef(false);
  const cartId = cart?.cart_id,
    version = cart?.version;
  const pending = orders.filter(active);
  const updateOrder = useCallback((o: Order) => {
    setOrders((old) => {
      const before = old.find((x) => x.order_id === o.order_id);
      if (
        before &&
        (!active(before) || before.history.length >= o.history.length)
      )
        return old;
      return [o, ...old.filter((x) => x.order_id !== o.order_id)].sort((a, b) =>
        b.placed_at.localeCompare(a.placed_at),
      );
    });
  }, []);
  function invalidate() {
    setDemo(false);
    setPreview(undefined);
    setChoice(undefined);
  }
  function open(next: View) {
    setDrawer(false);
    setView(next);
    setError("");
  }
  function newChat() {
    invalidate();
    setChat(undefined);
    setTurns([]);
    setRestored(false);
    setError("");
    if (cartId) thread(cartId, null);
  }
  function share(token: string) {
    history.replaceState(
      null,
      "",
      location.pathname + location.search + (token ? "#group=" + token : ""),
    );
    setInvite(token);
  }
  useEffect(() => {
    function changed() {
      const token = readInvite();
      setInvite(token);
      if (token) open("Cart");
    }
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, []);
  async function boot(signal?: AbortSignal) {
    const profile = await api<Account>("profile", undefined, "GET", signal);
    if (signal?.aborted) return;
    if (!profile.service_available) {
      setOutside(
        profile.location_verified === false ? "unverified" : "outside",
      );
      return;
    }
    const [c, o] = await Promise.all([api<Cart>("cart"), recent()]);
    if (signal?.aborted) return;
    const id = thread(c.cart_id);
    if (id) {
      try {
        const history = await api<History>(
          "chat/" + encodeURIComponent(id),
          undefined,
          "GET",
          signal,
        );
        if (signal?.aborted) return;
        const saved = restore(history),
          last = saved.at(-1);
        setChat(id);
        setTurns(saved);
        setRestored(true);
        if (
          last?.complete &&
          last.preview?.cart.version === c.version &&
          Date.parse(last.preview.expires_at) > Date.now()
        )
          setPreview(last.preview);
        if (last?.cart?.version === c.version)
          setChoice(last.choices ? last.id : last.menuTurn);
      } catch (e) {
        if (signal?.aborted) return;
        if (e instanceof Problem && e.code === "NOT_FOUND")
          thread(c.cart_id, null);
        else if (e instanceof Problem && e.code === locationError) return;
        else setError("Couldn’t restore Genie’s replies. Reload to try again.");
      }
    }
    setAccount(profile);
    setCart(c);
    setOrders(o.orders);
    const token = readInvite();
    if (token) {
      setInvite(token);
      setView("Cart");
    }
  }
  useEffect(() => {
    function lockLocation() {
      setOutside("outside");
      setPreview(undefined);
      setError("");
    }
    window.addEventListener(locationError, lockLocation);
    return () => window.removeEventListener(locationError, lockLocation);
  }, []);
  useEffect(() => {
    if (!hasSession) return;
    const ctrl = new AbortController();
    void Promise.resolve()
      .then(() => boot(ctrl.signal))
      .catch((e) => {
        if (
          !ctrl.signal.aborted &&
          (!(e instanceof Problem) ||
            !["UNAUTHORIZED", locationError].includes(e.code))
        )
          setError(problem(e));
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setChecked(true);
      });
    return () => ctrl.abort();
  }, [hasSession]);
  useEffect(() => {
    if (!preview) return;
    const timer = setTimeout(
      () => {
        setPreview(undefined);
        setError(explain("EXPIRED"));
      },
      Math.max(0, Date.parse(preview.expires_at) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [preview]);
  useEffect(() => {
    if (!cartId || outside) return;
    const bus =
      typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel("twiggy-cart")
        : null;
    channel.current = bus;
    let closed = false;
    async function sync(force = false) {
      if (closed || locked.current || (!force && document.hidden)) return;
      try {
        const c = await api<Cart>("cart");
        if (closed || locked.current) return;
        if (c.cart_id !== cartId) return location.reload();
        if (force || c.version !== (version ?? 0)) {
          const [profile, o] = await Promise.all([
            api<Account>("profile"),
            recent(),
          ]);
          if (closed || locked.current) return;
          if (!profile.service_available) {
            setOutside(
              profile.location_verified === false ? "unverified" : "outside",
            );
            return;
          }
          invalidate();
          setCart(c);
          setAccount(profile);
          setOrders(o.orders);
        } else setCart(c);
      } catch (e) {
        if (!closed && e instanceof Problem && e.code === "UNAUTHORIZED")
          location.reload();
      }
    }
    if (bus) bus.onmessage = () => void sync(true);
    const focus = () => void sync();
    const timer = setInterval(focus, 15000);
    window.addEventListener("focus", focus);
    window.addEventListener("online", focus);
    return () => {
      closed = true;
      bus?.close();
      channel.current = null;
      clearInterval(timer);
      window.removeEventListener("focus", focus);
      window.removeEventListener("online", focus);
    };
  }, [cartId, version, outside]);
  async function run(task: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (e) {
      if (e instanceof Problem && e.code === locationError) return;
      setError(problem(e));
      if (cartId && !outside) {
        invalidate();
        await Promise.allSettled([
          api<Cart>("cart").then((c) => {
            if (c.cart_id === cartId) setCart(c);
            else location.reload();
          }),
          recent().then((o) => setOrders(o.orders)),
          api<Account>("profile").then(setAccount),
        ]);
      }
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  function save(data: FormData, login: boolean) {
    const f = Object.fromEntries(data);
    void run(async () => {
      const profile = {
        ...(f.city ? { city: f.city, lat: +f.lat, lng: +f.lng } : {}),
        diet: f.diet,
        budget: +f.budget,
        address: f.address,
        allergens: data.getAll("allergens"),
        remember_usual: !!f.remember_usual,
        ...(account
          ? { spice_limit: Number(f.spice_limit), tone: f.tone }
          : {}),
      };
      if (account) {
        const p = await api<Account>(
          "profile",
          { ...profile, expected_version: account.version },
          "PATCH",
        );
        invalidate();
        setAccount(p);
        channel.current?.postMessage("refresh");
        setCart(await api<Cart>("cart"));
        open("Genie chat");
      } else {
        const auth = await api<
          Pick<Account, "service_available" | "location_verified">
        >(login ? "auth/login" : "auth/signup", {
          email: f.email,
          password: f.password,
          ...(login ? {} : { profile }),
        });
        if (!auth.service_available) {
          setOutside(
            auth.location_verified === false ? "unverified" : "outside",
          );
          return;
        }
        await boot();
      }
    });
  }
  const send: Send = (message, label) => submit(message, label, false);
  const demoSend: Send = (message, label) => submit(message, label, true);
  function submit(message: string, label: string | undefined, inCart: boolean) {
    if (!message.trim() || !cartId || locked.current) return;
    if (!inCart) open("Genie chat");
    const id = crypto.randomUUID();
    let turn = fresh(id, label ?? message);
    const incoming = turn;
    setTurns((old) => [...old, incoming]);
    void run(async () => {
      // Keep the modal locked until the server finishes the previous decision.
      const deciding = inCart && demo;
      if (!deciding) invalidate();
      setStreaming(true);
      try {
        await streamTurn(
          {
            conversation_id: chat,
            sessionId: chat,
            client_turn_id: id,
            cart_version: /^add \d+ d\d{4}$/i.test(message)
              ? version
              : undefined,
            message,
            preview_ref: preview?.preview_ref,
          },
          (e) => {
            if (e.name === "conversation") {
              const sessionId = e.data.sessionId ?? e.data.conversation_id;
              setChat(sessionId);
              thread(cartId, sessionId);
            }
            if (e.name === "preferences") {
              const saved = e.data;
              setAccount((previous) => {
                if (!previous || previous.version > saved.version)
                  return previous;
                const [lat, lng] = centres[saved.city];
                return {
                  ...previous,
                  ...saved,
                  ...(previous.city === saved.city ? {} : { lat, lng }),
                };
              });
              channel.current?.postMessage("refresh");
            }
            if (e.name === "cart") setCart(e.data);
            if (e.name === "order") updateOrder(e.data);
            turn = apply(turn, e, preview);
            const next = turn;
            setTurns((old) => old.map((t) => (t.id === id ? next : t)));
          },
        );
        if (!turn.complete) throw new Problem("STREAM_INTERRUPTED");
        if (deciding) invalidate();
        if (turn.preview) {
          setPreview(turn.preview);
          if (inCart) setDemo(true);
          if (!turn.preview.usual) setCart(turn.preview.cart);
        }
        if (turn.choices) setChoice(id);
        if (turn.menuTurn) setChoice(turn.menuTurn);
        if (turn.budgetOffer) open("Genie chat");
        const placed =
          turn.order &&
          turn.tools.some((t) => t.name === "place_order" && t.ok);
        if (inCart && placed) open("Orders");
        if (inCart && turn.notice && !turn.preview && !turn.budgetOffer)
          setError(explain(turn.notice));
        if (turn.notice === "STALE_PROFILE")
          setAccount(await api<Account>("profile"));
        if (
          placed ||
          turn.notice === "STALE_CART" ||
          turn.notice === "STALE_PROFILE"
        )
          setCart(await api<Cart>("cart"));
        if (
          placed ||
          turn.preview ||
          turn.order ||
          (turn.cart && turn.cart.version !== version)
        )
          channel.current?.postMessage("refresh");
      } catch (e) {
        if (e instanceof Problem) throw e;
        throw new Problem("STREAM_INTERRUPTED");
      } finally {
        setStreaming(false);
      }
    });
  }
  function updateCart(
    change:
      | { action: "clear" }
      | {
          action: "add" | "set" | "remove";
          dish_id: string;
          quantity?: number;
        },
  ) {
    void run(async () => {
      const clearing = change.action === "clear";
      const id = crypto.randomUUID();
      if (clearing) setClearing(true);
      try {
        invalidate();
        const updated = await api<Cart>("cart/items", {
          ...change,
          expected_version: version,
          idempotency_key: id,
        });
        setCart(updated);
        channel.current?.postMessage("refresh");
        if (clearing) {
          setDrawer(false);
          setTurns((old) => [
            ...old,
            { ...fresh(id), system: true, reply: "Cart cleared." },
          ]);
        }
      } finally {
        if (clearing) setClearing(false);
      }
    });
  }
  const edit: Edit = (dish, n, add = false) => {
    const current =
      cart?.items.find((line) => line.dish.dish_id === dish.dish_id)
        ?.quantity ?? 0;
    const extra = add ? n : n - current;
    // Hand off only predicted overages. The server re-prices and validates the edit.
    if (
      cart &&
      extra > 0 &&
      cart.total + extra * dish.price > cart.budget &&
      cart.total + extra * dish.price <= (cart.constraints?.max_total ?? 100000)
    ) {
      send(
        "Add " + extra + " " + dish.dish_id,
        "Add " + extra + " × " + dish.name,
      );
      return;
    }
    updateCart({
      action: add ? "add" : n ? "set" : "remove",
      dish_id: dish.dish_id,
      quantity: n || undefined,
    });
  };
  const signOut = () =>
    void run(async () => {
      setLogout(false);
      await api("auth/logout", {});
      share("");
      if (cartId) thread(cartId, null);
      channel.current?.postMessage("logout");
      location.reload();
    });
  if (outside || account?.service_available === false)
    return (
      <main className="location-gate">
        <header>
          <Brand />
          <button className="quiet" disabled={busy} onClick={signOut}>
            <LogOut /> Log out
          </button>
        </header>
        <div className="location-body">
          <section aria-labelledby="location-title">
            <span className="location-icon">
              <MapPinOff />
            </span>
            <h1 id="location-title">
              {outside === "unverified"
                ? "We couldn’t verify your location"
                : "Service is not available in your location"}
            </h1>
            <p>
              {outside === "unverified"
                ? "Your account is signed in. Reload the page to check your location again."
                : "Twiggy Genie is currently available only in Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, and Pune."}
            </p>
            {error && <p role="alert">{error}</p>}
            <button className="primary" disabled={busy} onClick={signOut}>
              Log out
            </button>
          </section>
        </div>
      </main>
    );
  if (!checked)
    return (
      <main className="loading">
        <Brand />
      </main>
    );
  if (!account || !cart)
    return (
      <Welcome
        automaticLocation={automaticLocation}
        busy={busy}
        save={save}
        error={error}
        reset={() => setError("")}
      />
    );
  const submitCancel = () =>
    void run(async () => {
      if (!cancel) return;
      setCancel(undefined);
      const o = await api<Order>("orders/" + cancel.order_id + "/cancel", {
        idempotency_key: crypto.randomUUID(),
      });
      updateOrder(o);
      if (o.status === "CANCELLED") {
        const id = crypto.randomUUID();
        setTurns((old) => [
          ...old,
          {
            ...fresh(id),
            system: true,
            reply: "Order cancelled · " + o.restaurant_name,
          },
        ]);
        channel.current?.postMessage("refresh");
      }
    });
  const actions = { cancel: setCancel, busy };
  const split = view === "Genie chat" || view === "Explore";
  const panel = (
    <CartPanel
      cart={cart}
      clearing={clearing}
      clearCart={() => updateCart({ action: "clear" })}
      groupAction={
        invite ? (
          <button className="group-action" onClick={() => open("Cart")}>
            <Users />
            View group order
          </button>
        ) : (
          <StartGroup
            cart={cart}
            busy={busy}
            share={(token) => {
              share(token);
              open("Cart");
            }}
          />
        )
      }
      edit={edit}
      busy={busy}
      send={view === "Cart" ? demoSend : send}
      checkout={
        view === "Cart"
          ? () => {
              if (
                preview?.second &&
                !preview.usual &&
                preview.cart.version === cart.version
              )
                setDemo(true);
              else demoSend("Preview", "Demo checkout");
            }
          : undefined
      }
      preview={preview}
      review={() => {
        open("Genie chat");
        setJump((j) => j + 1);
      }}
      settings={() => open("Settings")}
      explore={() => open("Explore")}
    >
      {!!pending.length && (view !== "Orders" || drawer) && (
        <section className="stack live">
          <h2>
            <Clock3 />
            Active orders
          </h2>
          {pending.map((o) => (
            <OrderCard key={o.order_id} order={o} {...actions} />
          ))}
        </section>
      )}
    </CartPanel>
  );
  // The cleared cart is empty immediately after checkout. Keep the order total visible.
  const count = quantity(cart);
  const barSource = count ? cart : (preview?.cart ?? pending[0] ?? cart);
  const countShown = barSource.items.reduce((n, i) => n + i.quantity, 0);
  const notice = error && (
    <div className="alert row" role="alert">
      {error}
      <button
        aria-label="Dismiss"
        className="icon quiet"
        onClick={() => setError("")}
      >
        <X />
      </button>
    </div>
  );
  return (
    <main className="workspace">
      {pending.map((o, i) => (
        <Watch
          id={o.order_id}
          key={o.order_id}
          update={updateOrder}
          pollOnly={i >= 3}
        />
      ))}
      <header>
        <div className="head-inner">
          <Brand />
          <nav aria-label="Main">
            {views.map(([name, Icon]) => (
              <button
                key={name}
                aria-current={name === view ? "page" : undefined}
                onClick={() => open(name)}
              >
                <Icon />
                {name}
                {name === "Cart" && (
                  <span className="cart-count" aria-label={count + " items"}>
                    {count}
                  </span>
                )}
              </button>
            ))}
          </nav>
          <div className="head-actions">
            <button className="city" onClick={() => open("Settings")}>
              <MapPin />
              {account.city}
              <ChevronRight />
            </button>
            <button
              title="Log out"
              aria-label="Log out"
              className="quiet icon"
              disabled={busy}
              onClick={() => (count ? setLogout(true) : signOut())}
            >
              <LogOut />
            </button>
          </div>
        </div>
      </header>
      <div className={split ? "layout split" : "layout"}>
        <div className="primary-view">
          {!drawer && notice}
          <div className="chat-slot" hidden={view !== "Genie chat"}>
            <Chat
              active={view === "Genie chat" && !drawer && !logout}
              cart={cart}
              orders={orders}
              account={account}
              turns={turns}
              preview={preview}
              choice={choice}
              busy={busy}
              streaming={streaming}
              send={send}
              start={newChat}
              settings={() => open("Settings")}
              restored={restored}
              jump={jump}
            />
          </div>
          {view !== "Genie chat" && (
            <div className="scroll" key={view}>
              {view === "Explore" ? (
                <Explore
                  cart={cart}
                  edit={edit}
                  busy={busy}
                  city={account.city}
                />
              ) : view === "Cart" ? (
                <div
                  className={
                    "stack cart-page" +
                    (!invite && count ? " with-summary" : "")
                  }
                >
                  {invite ? (
                    <GroupPanel
                      key={invite}
                      invite={invite}
                      leave={() => share("")}
                      placed={(order) => {
                        updateOrder(order);
                        share("");
                        open("Orders");
                        channel.current?.postMessage("refresh");
                      }}
                    />
                  ) : (
                    panel
                  )}
                </div>
              ) : view === "Orders" ? (
                <Orders orders={orders} {...actions} />
              ) : (
                <Settings busy={busy} profile={account} save={save} />
              )}
            </div>
          )}
        </div>
        {split && (
          <aside aria-label="Cart and orders" className="stack">
            {panel}
          </aside>
        )}
      </div>
      {demo && preview && (
        <Dialog
          title="Demo checkout"
          close={() => {
            if (!busy) demoSend("No", "Keep editing");
          }}
        >
          <h2>Demo checkout</h2>
          <p>
            This is a simulated order. No payment will be taken and no food will
            be delivered.
          </p>
          <Review preview={preview} busy={busy} send={demoSend} />
        </Dialog>
      )}
      {view !== "Cart" &&
        (count > 0 ||
          pending.length > 0 ||
          preview ||
          cart.constraints?.max_total) && (
          <button
            className="mobile-bar"
            aria-label="Open cart and orders"
            onClick={() => setDrawer(true)}
          >
            {barSource === pending[0] ? <Clock3 /> : <ShoppingBag />}
            <span>
              {countShown} {countShown === 1 ? "item" : "items"} ·{" "}
              <span className="price">{money(barSource.total)}</span>
            </span>
            <span>
              {preview?.second
                ? "Second approval"
                : preview
                  ? "Confirm in chat"
                  : pending.length
                    ? statuses[pending[0].status]
                    : "View cart"}
            </span>
            <ChevronUp />
          </button>
        )}
      {drawer && (
        <Dialog title="Cart and orders" sheet close={() => setDrawer(false)}>
          <div className="row">
            <h2>Cart and orders</h2>
            <button
              className="icon"
              aria-label="Close cart"
              onClick={() => setDrawer(false)}
            >
              <X />
            </button>
          </div>
          {notice}
          {panel}
        </Dialog>
      )}
      {cancel && (
        <Dialog title="Cancel order?" close={() => setCancel(undefined)}>
          <h2>Cancel order?</h2>
          <p>
            Cancel your {money(cancel.total)} order from{" "}
            {cancel.restaurant_name}? This can’t be undone.
          </p>
          <div className="actions">
            <button onClick={() => setCancel(undefined)}>Keep order</button>
            <button className="danger" disabled={busy} onClick={submitCancel}>
              Yes, cancel order
            </button>
          </div>
        </Dialog>
      )}
      {logout && (
        <Dialog title="Log out?" close={() => setLogout(false)}>
          <h2>Log out?</h2>
          <p>Your cart will be here when you log back in.</p>
          <div className="actions">
            <button onClick={() => setLogout(false)}>Stay</button>
            <button onClick={signOut}>Log out</button>
          </div>
        </Dialog>
      )}
    </main>
  );
}
