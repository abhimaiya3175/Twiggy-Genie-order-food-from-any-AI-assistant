import { useState, useEffect, useRef } from "react";
import {
  Plus,
  Minus,
  Star,
  Search,
  Clock3,
  Store,
  ChevronRight,
  ArrowLeft,
  Flame,
  Leaf,
  Check,
} from "lucide-react";
import type { Dish, Result } from "../../../packages/contracts";
import { api, problem, money, named, type Cart, type Edit } from "./common";
export function DishCard({
  dish: d,
  restaurant,
  servings: initial = 1,
  inChat = false,
  replacement = false,
  disabled,
  add,
  count,
}: {
  dish: Dish;
  restaurant?: string;
  servings?: number;
  inChat?: boolean;
  replacement?: boolean;
  disabled: boolean;
  add: (servings: number) => void;
  count?: number;
}) {
  const [servings, setServings] = useState(initial);
  return (
    <div className="dish">
      <div>
        <small className="venue">{restaurant}</small>
        <h3>{d.name}</h3>
        <div className="traits">
          <span className={"diet " + d.veg_type}>
            {d.veg_type === "veg"
              ? "Veg"
              : d.veg_type === "egg"
                ? "Egg"
                : "Non-veg"}
          </span>
          {d.jain_friendly && <span>Jain</span>}
          <span>
            <Flame />
            {d.spice_level}/5 spice
          </span>
          <span>
            <Clock3 />
            {d.eta_minutes} min
          </span>
        </div>
        <small>
          {d.allergens.length
            ? "Contains " + d.allergens.map(named).join(", ")
            : "No allergens listed"}
        </small>
      </div>
      <div className="dish-add">
        <strong className="price">{money(d.price * servings)}</strong>
        {inChat && !replacement && (
          <div
            className="stepper"
            role="group"
            aria-label={"Servings of " + d.name}
          >
            <button
              disabled={disabled || servings <= 1}
              aria-label={"Fewer servings of " + d.name}
              onClick={() => setServings((n) => n - 1)}
            >
              <Minus />
            </button>
            <span aria-live="polite">{servings}</span>
            <button
              disabled={disabled || servings >= 20}
              aria-label={"More servings of " + d.name}
              onClick={() => setServings((n) => n + 1)}
            >
              <Plus />
            </button>
          </div>
        )}
        <button
          disabled={disabled}
          aria-label={
            (replacement
              ? "Replace with "
              : inChat
                ? "Add to cart · "
                : "Add ") +
            servings +
            " × " +
            d.name +
            " from " +
            restaurant
          }
          onClick={() => add(servings)}
        >
          {!replacement && <Plus />}
          {replacement
            ? "Replace dish"
            : inChat
              ? servings > 1
                ? "Add " + servings + " to cart"
                : "Add to cart"
              : servings > 1
                ? servings + " ×"
                : "Add"}
        </button>
        {!!count && (
          <small className="cart-quantity" aria-live="polite">
            {inChat ? "In cart: " + count : count + " in cart"}
          </small>
        )}
      </div>
    </div>
  );
}
type Venue = Result<"search_restaurants">["restaurants"][number];
function VenueDetails({ venue: r }: { venue: Venue }) {
  const eta = Math.min(...r.matches.map((d) => d.eta_minutes));
  return (
    <span className="traits">
      <span>{r.cuisine}</span>
      <span>
        <Star aria-hidden />
        {r.rating.toFixed(1)}
      </span>
      {Number.isFinite(eta) && (
        <span>
          <Clock3 aria-hidden />
          From {eta} min
        </span>
      )}
      <span className="badge">{r.is_open ? "Open" : "Closed"}</span>
    </span>
  );
}

function Menu({
  venue,
  params,
  busy,
  cart,
  edit,
}: {
  venue: Venue;
  params: string;
  busy: boolean;
  cart: Cart;
  edit: Edit;
}) {
  const [menu, setMenu] = useState<Result<"get_menu">>();
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const other =
    !!cart.restaurant_id && cart.restaurant_id !== venue.restaurant_id;
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api<Result<"get_menu">>(
        "restaurants/" + venue.restaurant_id + "/menu?" + params,
        undefined,
        "GET",
        controller.signal,
      )
        .then(setMenu)
        .catch((e) => {
          if (!controller.signal.aborted) setError(problem(e));
        });
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [venue.restaurant_id, params, attempt]);
  if (error)
    return (
      <div className="stack">
        <p role="alert">{error}</p>
        <button
          onClick={() => {
            setError("");
            retry((x) => x + 1);
          }}
        >
          Retry menu
        </button>
      </div>
    );
  if (!menu) return <p role="status">Loading menu…</p>;
  if (!menu.orderable)
    return (
      <p className="warning">
        This restaurant is closed. Choose another restaurant.
      </p>
    );
  if (!menu.dishes.length)
    return (
      <p role="status">
        No available dishes match your filters at {venue.name}.
      </p>
    );
  return (
    <section className="box venue-card" aria-label={venue.name + " menu"}>
      <h2>
        Available dishes <span className="badge">{menu.dishes.length}</span>
      </h2>
      {other && (
        <p className="warning">
          Your cart has items from{" "}
          {cart.restaurant_name ?? "another restaurant"}. Clear it before adding
          food from {venue.name}.
        </p>
      )}
      {menu.dishes.map((d) => (
        <DishCard
          key={d.dish_id}
          dish={d}
          restaurant={menu.restaurant.name}
          disabled={busy || other}
          count={cart.items.find((x) => x.dish.dish_id === d.dish_id)?.quantity}
          add={() => edit(d, 1, true)}
        />
      ))}
    </section>
  );
}
const defaults = { query: "", spice: "", veg: false, budget: "" };
function parameters({ query, veg, budget, spice }: typeof defaults) {
  const params = new URLSearchParams({ limit: "25" });
  if (query.trim()) params.set("query", query.trim());
  if (veg) params.set("veg", "true");
  if (budget) params.set("max_price", budget);
  if (spice)
    params.set(
      spice === "hot" ? "min_spice" : "max_spice",
      spice === "hot" ? "4" : spice,
    );
  return params.toString();
}
export function Explore({
  cart,
  busy,
  edit,
  city,
}: {
  cart: Cart;
  busy: boolean;
  edit: Edit;
  city: string;
}) {
  const [selected, select] = useState<Venue>();
  const [search, setSearch] = useState(defaults);
  const [menuFilters, setMenuFilters] = useState(defaults);
  const filters = selected ? menuFilters : search;
  function update(change: Partial<typeof defaults>) {
    const set = selected ? setMenuFilters : setSearch;
    set((old) => ({ ...old, ...change }));
  }
  const previous = useRef<HTMLButtonElement | null>(null);
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (selected) {
      back.current?.focus({ preventScroll: true });
      back.current?.closest(".scroll")?.scrollTo(0, 0);
    } else if (previous.current) {
      previous.current.focus();
      previous.current.scrollIntoView({ block: "nearest" });
      previous.current = null;
    }
  }, [selected]);
  const key = parameters(search);
  const menuKey = parameters(menuFilters);
  const [results, setResults] = useState<{
    key: string;
    items?: Venue[];
    error?: string;
  }>();
  useEffect(() => {
    const c = new AbortController();
    const t = setTimeout(
      () =>
        api<Result<"search_restaurants">>(
          "restaurants?" + key,
          undefined,
          "GET",
          c.signal,
        )
          .then((r) => setResults({ key, items: r.restaurants }))
          .catch((e) => {
            if (!c.signal.aborted) setResults({ key, error: problem(e) });
          }),
      250,
    );
    return () => {
      clearTimeout(t);
      c.abort();
    };
  }, [key]);
  return (
    <div className="stack explore">
      {selected ? (
        <div className="menu-heading">
          <button
            ref={back}
            className="quiet"
            onClick={() => select(undefined)}
          >
            <ArrowLeft />
            Back to restaurants
          </button>
          <h1>{selected.name}</h1>
          <VenueDetails venue={selected} />
        </div>
      ) : (
        <div>
          <h1>Explore {city}</h1>
          <p>Choose a restaurant to see its menu.</p>
        </div>
      )}
      <div className="filters">
        <label className="search">
          <Search />
          <input
            type="search"
            aria-label={
              selected
                ? "Search this menu"
                : "Search dishes or exact restaurant name"
            }
            maxLength={100}
            placeholder={
              selected ? "Search this menu" : "Dish or exact restaurant name"
            }
            value={filters.query}
            onChange={(e) => update({ query: e.target.value })}
          />
        </label>
        <button
          aria-pressed={filters.veg}
          onClick={() => update({ veg: !filters.veg })}
        >
          {filters.veg ? <Check /> : <Leaf />}Veg only
        </button>
        <select
          aria-label="Price per dish"
          value={filters.budget}
          onChange={(e) => update({ budget: e.target.value })}
        >
          <option value="">Any price</option>
          {[150, 250, 400].map((n) => (
            <option value={n} key={n}>
              Up to {money(n)}
            </option>
          ))}
        </select>
        <select
          aria-label="Spice level"
          value={filters.spice}
          onChange={(e) => update({ spice: e.target.value })}
        >
          <option value="">Any spice</option>
          <option value="0">No spice</option>
          <option value="2">Mild · 0–2</option>
          <option value="hot">Hot · 4–5</option>
        </select>
      </div>
      {selected ? (
        <>
          <div className="row">
            <small>
              Menu follows your preferences and cart limits. Cross-contact
              information is unavailable.
            </small>
            {(filters.query ||
              filters.veg ||
              filters.budget ||
              filters.spice) && (
              <button
                className="reset-menu"
                onClick={() => setMenuFilters(defaults)}
              >
                Clear filters
              </button>
            )}
          </div>
          <Menu
            key={selected.restaurant_id + menuKey}
            venue={selected}
            params={menuKey}
            busy={busy}
            cart={cart}
            edit={edit}
          />
        </>
      ) : null}
      <div className="venue-list" hidden={!!selected}>
        {results?.key !== key ? (
          <p role="status">Finding restaurants…</p>
        ) : results.error ? (
          <p role="alert">{results.error}</p>
        ) : results.items?.length ? (
          results.items.map((r) => (
            <button
              key={r.restaurant_id}
              className="box venue-option"
              aria-label={"View menu for " + r.name}
              onClick={(e) => {
                previous.current = e.currentTarget;
                const q = search.query.trim();
                const matchedVenue = [r.name, r.restaurant_id].some(
                  (x) => x.toLowerCase() === q.toLowerCase(),
                );
                setMenuFilters({ ...search, query: matchedVenue ? "" : q });
                select(r);
              }}
            >
              <span className="store-icon">
                <Store />
              </span>
              <span className="venue-info">
                <strong>{r.name}</strong>
                <VenueDetails venue={r} />
              </span>
              <span className="view-menu">
                <span>View menu</span>
                <ChevronRight />
              </span>
            </button>
          ))
        ) : (
          <p role="status">
            No matches. Try another dish or broaden your filters.
          </p>
        )}
      </div>
    </div>
  );
}
