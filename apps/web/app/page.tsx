"use client";
import { useState, useEffect, useRef } from "react";
import {
  Sparkles,
  ArrowUp,
  ShoppingBag,
  MapPin,
  Settings2,
  LogOut,
  ArrowRight,
  ChevronRight,
  Check,
  Clock3,
  Plus,
  Minus,
} from "lucide-react";
import {
  centres,
  type Profile,
  type Result,
  type Dish,
} from "../../../packages/contracts";
import { Feast } from "./art";
type Account = Profile & { version: number };
type Cart = Result<"view_cart">;
type Order = Result<"track_order">;
type Preview = Omit<Result<"preview_order">, "confirmation_id"> & {
  preview_ref: string;
};
type Message = {
  from?: boolean;
  text: string;
  trace?: boolean;
  choices?: Dish[];
  servings?: number;
  turn?: string;
  step?: number;
  pending?: boolean;
  failed?: boolean;
  preview?: Preview;
};
async function api(
  path: string,
  data?: object,
  method = data ? "POST" : "GET",
) {
  const res = await fetch("/api/" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (res.status === 204) return;
  const result = await res.json();
  if (!res.ok)
    throw Error(
      (result.code || "Request failed").replaceAll("_", " ").toLowerCase(),
    );
  return result.data;
}
function Brand() {
  return (
    <strong className="brand">
      <span>
        <Sparkles size={22} />
      </span>
      Twiggy <em>Genie</em>
    </strong>
  );
}
function Fields({ profile: p }: { profile?: Account }) {
  const [city, set] = useState(p?.city || "Bengaluru");
  const [lat, lng] = centres[city];
  return (
    <>
      <div className="pair">
        <label>
          City
          <select
            name="city"
            defaultValue={city}
            onChange={(e) => set(e.target.value as Account["city"])}
          >
            {Object.keys(centres).map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label>
          Diet
          <select name="diet" defaultValue={p?.diet}>
            <option value="veg">Vegetarian</option>
            <option value="jain">Jain</option>
            <option value="eggetarian">Eggetarian</option>
            <option value="nonveg">Non-vegetarian</option>
          </select>
        </label>
      </div>
      <label>
        Delivery address
        <input
          name="address"
          defaultValue={p?.address}
          placeholder="Street and neighbourhood"
          minLength={5}
          required
        />
      </label>
      <details>
        <summary>
          <MapPin size={14} /> Delivery pin ·{" "}
          {city === p?.city ? "Saved location" : "City centre"} · Edit
        </summary>
        <div className="pair" key={city}>
          <label>
            Latitude
            <input
              type="number"
              name="lat"
              step="any"
              required
              defaultValue={p?.city === city ? p.lat : lat}
            />
          </label>
          <label>
            Longitude
            <input
              type="number"
              name="lng"
              step="any"
              required
              defaultValue={p?.city === city ? p.lng : lng}
            />
          </label>
        </div>
        <small>Within 50 km of the city centre. ETA uses this pin.</small>
      </details>
      <div className="pair">
        <label>
          Allergens
          <input
            name="allergens"
            defaultValue={p?.allergens.join(", ")}
            placeholder="Peanut, milk…"
          />
        </label>
        <label>
          Budget (₹)
          <input
            type="number"
            name="budget"
            min="1"
            max="100000"
            required
            defaultValue={p?.budget ?? 500}
          />
        </label>
      </div>
      <label className="inline">
        <input
          type="checkbox"
          name="remember_usual"
          defaultChecked={p?.remember_usual}
        />{" "}
        Remember my usual from past deliveries
      </label>
    </>
  );
}
function Lines({
  cart,
  edit,
}: {
  cart: Cart;
  edit?: (d: Dish, n: number) => void;
}) {
  return (
    <>
      {cart.items.map(({ dish: d, quantity: q, line_total: t }) => (
        <div key={d.dish_id} className="line">
          <div>
            <b>
              {q} × {d.name}
            </b>
            <small>
              ₹{d.price} each · {d.veg_type} · Spice {d.spice_level}/5
            </small>
            <small>
              {d.allergens.length
                ? "Contains " + d.allergens.join(", ")
                : "No listed allergens"}
            </small>
            {edit && (
              <div className="stepper">
                <button aria-label="Decrease" onClick={() => edit(d, q - 1)}>
                  <Minus size={14} />
                </button>
                {q}
                <button aria-label="Increase" onClick={() => edit(d, q + 1)}>
                  <Plus size={14} />
                </button>
              </div>
            )}
          </div>
          <b>₹{t}</b>
        </div>
      ))}
      <div className="row">
        <b>Total</b>
        <strong>₹{cart.total}</strong>
      </div>
      {cart.issues.join(", ")}
    </>
  );
}
function AccessTokens() {
  const [tokens, setTokens] = useState<{ id: string; expires_at: string }[]>(
    [],
  );
  const [issued, setIssued] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  async function update(id?: string, password?: string) {
    setBusy(true);
    setProblem("");
    setIssued("");
    try {
      if (id) await api("auth/tokens/" + id, undefined, "DELETE");
      if (password) setIssued((await api("auth/tokens", { password })).token);
      setTokens(await api("auth/tokens"));
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "Could not load tokens");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void Promise.resolve().then(() => update());
  }, []);
  return (
    <form
      className="tokens"
      onSubmit={(e) => {
        e.preventDefault();
        const password = String(new FormData(e.currentTarget).get("password"));
        e.currentTarget.reset();
        void update(undefined, password);
      }}
    >
      <h2>Connect an assistant</h2>
      <small>
        Use a personal bearer token with {location.origin}/mcp. It gives the
        assistant access to your cart and simulated orders.
      </small>
      <label>
        Current password
        <input
          type="password"
          name="password"
          autoComplete="current-password"
          required
        />
      </label>
      <button disabled={busy} className="primary">
        Create token
      </button>
      {issued && (
        <label>
          Copy now. This token is shown once.
          <input readOnly value={issued} onFocus={(e) => e.target.select()} />
        </label>
      )}
      {tokens.map((t) => (
        <div className="row" key={t.id}>
          <small>
            {t.id.slice(0, 8)} · Expires{" "}
            {new Date(t.expires_at).toLocaleDateString()}
          </small>
          <button
            type="button"
            disabled={busy}
            onClick={() => void update(t.id)}
          >
            Revoke
          </button>
        </div>
      ))}
      {problem && <p role="alert">{problem}</p>}
    </form>
  );
}
const prompts = [
  "Something spicy under ₹300",
  "Show me dosas",
  "A light Jain lunch",
  "Dessert under ₹150",
];
export default function Home() {
  const [account, setAccount] = useState<Account>(),
    [login, setLogin] = useState(false),
    [settings, setSettings] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [messages, setMessages] = useState<Message[]>([]),
    [cart, setCart] = useState<Cart>(),
    [orders, setOrders] = useState<Order[]>([]),
    [text, setText] = useState(""),
    [approval, setApproval] = useState<string>(),
    [expires, setExpires] = useState<number>(),
    [choiceTurn, setChoiceTurn] = useState<string>(),
    [chat, setChat] = useState<string>(),
    [menu, setMenu] = useState<Dish[]>([]),
    [checked, setChecked] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const activeCart = cart?.cart_id;
  const revision = cart?.version;
  useEffect(() => {
    if (!approval || !expires) return;
    const timer = setTimeout(
      () => {
        setApproval(undefined);
        setError("That preview expired. Review your cart for a new total.");
      },
      Math.max(0, expires - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [approval, expires]);
  useEffect(() => {
    if (!activeCart) return;
    let closed = false;
    const bus = new BroadcastChannel("twiggy-cart");
    channel.current = bus;
    async function sync() {
      if (document.hidden || busy || closed) return;
      try {
        const c: Cart = await api("cart");
        if (closed) return;
        if (activeCart !== c.cart_id) return location.reload();
        if (c.version > (revision ?? 0)) {
          setApproval(undefined);
          setChoiceTurn(undefined);
          setMenu([]);
          await refresh();
        }
      } catch (e) {
        if (e instanceof Error && e.message === "unauthorized")
          location.reload();
      }
    }
    bus.onmessage = sync;
    const timer = setInterval(sync, 15000);
    window.addEventListener("focus", sync);
    return () => {
      closed = true;
      bus.close();
      channel.current = null;
      clearInterval(timer);
      window.removeEventListener("focus", sync);
    };
  }, [activeCart, revision, busy]);
  function append(m: Message) {
    setMessages((v) => [...v, m]);
  }
  async function refresh() {
    const [p, c, o] = await Promise.all([
      api("profile"),
      api("cart"),
      api("orders"),
    ]);
    setAccount(p);
    setCart((old) =>
      old && old.cart_id === c.cart_id && old.version > c.version ? old : c,
    );
    setOrders(o.orders);
  }
  useEffect(() => {
    void Promise.resolve()
      .then(refresh)
      .catch(() => {})
      .finally(() => setChecked(true));
  }, []);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "nearest" });
  }, [messages]);
  const current = orders.find(
    (o) => !["DELIVERED", "CANCELLED"].includes(o.status),
  )?.order_id;
  useEffect(() => {
    if (!current) return;
    const es = new EventSource("/api/orders/" + current + "/events");
    let failures = 0,
      last = 0,
      closed = false;
    let poll: ReturnType<typeof setInterval> | undefined;
    function show(item: Order) {
      const seq = item.history.at(-1)?.seq ?? 0;
      if (closed || seq <= last) return;
      last = seq;
      setOrders((old) => old.map((o) => (o.order_id === current ? item : o)));
      const text =
        item.restaurant_name + " · " + item.status.replaceAll("_", " ");
      setMessages((old) =>
        old.at(-1)?.text === text ? old : [...old, { text, trace: true }],
      );
    }
    es.addEventListener("order", (e) => {
      failures = 0;
      show(JSON.parse(e.data));
    });
    es.onerror = () => {
      if (++failures < 3 || poll) return;
      es.close();
      poll = setInterval(() => {
        if (!document.hidden)
          void api("orders/" + current)
            .then(show)
            .catch(() => {});
      }, 5000);
    };
    return () => {
      closed = true;
      es.close();
      clearInterval(poll);
    };
  }, [current]);
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please try again");
    } finally {
      setBusy(false);
    }
  }
  function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    void run(async () => {
      const profile = {
        city: f.city,
        diet: f.diet,
        address: f.address,
        lat: +f.lat,
        lng: +f.lng,
        allergens: String(f.allergens || "")
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean),
        budget: +f.budget,
        remember_usual: !!f.remember_usual,
      };
      if (account)
        await api(
          "profile",
          { ...profile, expected_version: account.version },
          "PATCH",
        );
      else
        await api(login ? "auth/login" : "auth/signup", {
          email: f.email,
          password: f.password,
          ...(login ? {} : { profile }),
        });
      setSettings(false);
      setApproval(undefined);
      setMenu([]);
      await refresh();
    });
  }
  function send(message: string) {
    if (!message.trim() || busy) return;
    setText("");
    const turn = crypto.randomUUID();
    setChoiceTurn(undefined);
    append({ from: true, text: message });
    void run(async () => {
      setApproval(undefined);
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversation_id: chat,
          message,
          client_turn_id: turn,
          preview_ref: approval,
        }),
      });
      if (!res.ok) throw Error((await res.json()).code);
      const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "",
        complete = false;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += value;
        const parts = buf.split("\n\n");
        buf = parts.pop()!;
        for (const part of parts) {
          const [event, raw] = part.split("\ndata: "),
            d = JSON.parse(raw);
          switch (event.slice(7)) {
            case "conversation":
              setChat(d.conversation_id);
              break;
            case "tool":
              append({
                trace: true,
                turn,
                step: d.step,
                pending: true,
                text: d.name.replaceAll("_", " "),
              });
              break;
            case "tool_end":
              setMessages((old) =>
                old.map((m) =>
                  m.turn === turn && m.step === d.step
                    ? {
                        ...m,
                        pending: false,
                        failed: !d.ok,
                        text: m.text + " · " + d.ms + " ms",
                      }
                    : m,
                ),
              );
              break;
            case "cart":
              setCart(d);
              break;
            case "choices":
              setChoiceTurn(turn);
              append({
                text: "Top matches",
                choices: d.items,
                servings: d.quantity,
                turn,
              });
              break;
            case "preview":
              setApproval(d.preview_ref);
              setExpires(Date.parse(d.expires_at));
              append({
                text: d.usual
                  ? "Your usual · " + d.restaurant_name
                  : d.restaurant_name,
                preview: d,
              });
              break;
            case "second":
              setApproval(d.preview_ref);
              break;
            case "delta":
            case "reply":
              {
                const final = event === "event: reply";
                if (final) complete = true;
                setMessages((old) => {
                  const last = old.at(-1);
                  const partial =
                    last?.turn === turn && !last.trace && !last.choices;
                  const next = {
                    turn,
                    text: final
                      ? d.message
                      : (partial ? last.text : "") + d.text,
                  };
                  return [...(partial ? old.slice(0, -1) : old), next];
                });
              }
              break;
            case "failure":
              throw Error("Connection lost. Check your order history.");
          }
        }
      }
      await refresh();
      channel.current?.postMessage("refresh");
      if (!complete)
        throw Error(
          "Reply interrupted. Check your cart and recent orders before retrying.",
        );
    });
  }
  function edit(d: Dish, n: number, add = false) {
    void run(async () => {
      setApproval(undefined);
      setChoiceTurn(undefined);
      setCart(
        await api("cart/items", {
          action: add ? "add" : n ? "set" : "remove",
          dish_id: d.dish_id,
          quantity: n || undefined,
          expected_version: cart?.version,
          idempotency_key: crypto.randomUUID(),
        }),
      );
      channel.current?.postMessage("refresh");
    });
  }
  const form = (
    <form onSubmit={save}>
      <h2>
        {account
          ? "Your preferences"
          : login
            ? "Welcome back"
            : "Create your account"}
      </h2>
      {!account && (
        <>
          <label>
            Email
            <input
              type="email"
              autoComplete="email"
              name="email"
              required
              placeholder="you@example.com"
            />
          </label>
          <label>
            Password
            <input
              type="password"
              name="password"
              autoComplete={login ? "current-password" : "new-password"}
              minLength={10}
              required
              placeholder="At least 10 characters"
            />
          </label>
        </>
      )}
      {(account || !login) && <Fields profile={account} />}
      <button disabled={busy} className="primary">
        {account ? "Save preferences" : login ? "Log in" : "Create account"}
        <ArrowRight size={18} />
      </button>
      <button
        type="button"
        onClick={() => {
          setError("");
          if (account) setSettings(false);
          else setLogin(!login);
        }}
      >
        {account
          ? "Back to chat"
          : login
            ? "New here? Create an account"
            : "Have an account? Log in"}
      </button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
  if (!checked)
    return (
      <main>
        <Brand />
      </main>
    );
  if (!account)
    return (
      <main className="welcome">
        <section className="hero">
          <Brand />
          <div>
            <small>YOUR PERSONAL FOOD ASSISTANT</small>
            <h1>
              What are you
              <br />
              craving<span> today?</span>
            </h1>
            <p>
              Tell Genie your tastes, time and budget.
              <br />
              Review every dish before you order.
            </p>
          </div>
          <Feast />
          <small>6 cities · 120 restaurants · Simulated orders only</small>
        </section>
        <section className="auth">{form}</section>
      </main>
    );
  return (
    <main>
      <header>
        <Brand />
        <div className="row">
          <button onClick={() => setSettings(!settings)}>
            <Settings2 size={17} />
            {account.city}
          </button>
          <button
            title="Log out"
            onClick={() =>
              run(async () => {
                await api("auth/logout", {});
                location.reload();
              })
            }
          >
            <LogOut size={18} />
          </button>
        </div>
      </header>
      {settings ? (
        <section className="auth settings">
          {form}
          <AccessTokens />
        </section>
      ) : (
        <div className="workspace">
          <section className="chat">
            <div className="thread" aria-live="polite">
              {!messages.length && (
                <section className="intro">
                  <Sparkles size={35} />
                  <h1>What sounds good?</h1>
                  <p>
                    Try a craving, a cuisine or a dish. I’ll check the menu
                    against your profile.
                  </p>
                  <div className="prompts">
                    {prompts.map((q) => (
                      <button disabled={busy} key={q} onClick={() => send(q)}>
                        {q}
                        <ChevronRight size={16} />
                      </button>
                    ))}
                  </div>
                </section>
              )}
              {messages.map((m, i) => (
                <div
                  key={i}
                  className={m.from ? "mine" : m.trace ? "trace" : "bubble"}
                >
                  {m.trace &&
                    (m.pending ? (
                      <Clock3 size={13} />
                    ) : m.failed ? (
                      "Stopped · "
                    ) : (
                      <Check size={13} />
                    ))}{" "}
                  {m.text}
                  {m.preview && (
                    <>
                      <Lines cart={m.preview.cart} />
                      <small>
                        {m.preview.masked_destination} · {m.preview.eta_minutes}{" "}
                        min · Expires{" "}
                        {new Date(m.preview.expires_at).toLocaleTimeString()}
                      </small>
                    </>
                  )}
                  {m.choices?.map((d) => (
                    <button
                      key={d.dish_id}
                      disabled={busy || choiceTurn !== m.turn}
                      onClick={() => send("Add " + d.dish_id)}
                    >
                      <span>
                        {m.servings ?? 1} × {d.name} · ₹
                        {d.price * (m.servings ?? 1)} · {d.eta_minutes} min
                        <small>
                          {d.dish_id} · Spice {d.spice_level}/5 ·{" "}
                          {d.allergens.join(", ") || "No listed allergens"}
                        </small>
                      </span>
                      <Plus size={14} />
                    </button>
                  ))}
                </div>
              ))}
              {busy && <small>Checking…</small>}
              <div ref={bottom} />
            </div>
            {error && <p role="alert">{error}</p>}
            {approval && (
              <div className="row">
                <button
                  disabled={busy}
                  className="primary"
                  onClick={() => send("Yes")}
                >
                  Confirm order
                </button>
                <button disabled={busy} onClick={() => send("No")}>
                  No, keep editing
                </button>
              </div>
            )}
            <form
              className="composer"
              onSubmit={(e) => {
                e.preventDefault();
                send(text);
              }}
            >
              <input
                aria-label="Message Genie"
                placeholder="Ask Genie for a meal…"
                value={text}
                onChange={(e) => setText(e.target.value)}
                maxLength={2000}
              />
              <button
                className="primary"
                disabled={busy || !text.trim()}
                aria-label="Send"
              >
                <ArrowUp />
              </button>
            </form>
            <small>Simulation only · Checks listed allergens only</small>
          </section>
          <aside>
            <section>
              <div className="row">
                <h2>
                  <ShoppingBag /> Your cart
                </h2>
                <b>{cart?.items.length}</b>
              </div>
              <small>
                {account.diet.toUpperCase()} · ₹{cart?.budget} limit ·{" "}
                {account.allergens.join(", ") || "No exclusions"}
              </small>
              {cart?.items.length ? (
                <>
                  <Lines cart={cart} edit={busy ? undefined : edit} />
                  <button
                    className="primary"
                    disabled={!cart.can_preview || busy}
                    onClick={() => send("Preview")}
                  >
                    Review order <ArrowRight size={18} />
                  </button>
                  <button disabled={busy} onClick={() => send("Clear cart")}>
                    Clear cart
                  </button>
                </>
              ) : (
                <p>Your picks will appear here.</p>
              )}
            </section>
            <section>
              <button
                onClick={() =>
                  run(async () => {
                    if (menu.length) {
                      setMenu([]);
                      return;
                    }
                    const r = await api("restaurants?limit=25");
                    setMenu(
                      r.restaurants.flatMap(
                        (
                          v: Result<"search_restaurants">["restaurants"][number],
                        ) => v.matches,
                      ),
                    );
                  })
                }
              >
                {menu.length ? "Close menu" : "Browse local picks"}
                <ChevronRight size={16} />
              </button>
              {menu.map((d) => (
                <button
                  disabled={busy}
                  key={d.dish_id}
                  onClick={() => edit(d, 1, true)}
                >
                  {d.name} · ₹{d.price} <Plus size={15} />
                </button>
              ))}
            </section>
            {orders.length > 0 && (
              <section>
                <h2>
                  <Clock3 /> Recent orders
                </h2>
                {orders.map((o) => (
                  <article key={o.order_id}>
                    <strong>
                      {o.restaurant_name} · ₹{o.total}
                    </strong>
                    <small>
                      {o.items
                        .map((i) => i.quantity + " × " + i.dish.name)
                        .join(", ")}
                    </small>
                    <b>{o.status.replaceAll("_", " ")}</b>
                    {o.cancellable && (
                      <button
                        onClick={() =>
                          run(async () => {
                            if (confirm("Cancel this order?")) {
                              await api("orders/" + o.order_id + "/cancel", {});
                              await refresh();
                            }
                          })
                        }
                      >
                        Cancel order
                      </button>
                    )}
                  </article>
                ))}
              </section>
            )}
          </aside>
        </div>
      )}
    </main>
  );
}
