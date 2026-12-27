import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import {
  preferenceIntent,
  changesFor,
  update_user_preferences,
  describe,
} from "./preferences";
import {
  summarize,
  foodQuestion,
  isAdvice,
  recommendation,
  type Summary,
} from "./advice";
import { orchestrate, type TurnResult, type Route } from "./graph";
import { wantsContext, localContext, contextualPicks } from "./context";
import { combine, discover, focusOn, present, type Focus } from "./discovery";
import { cartRemoval, itemList, removalDish, resolveItems } from "./basket";
import {
  hinglishPicks,
  hinglishStatus,
  isHinglish,
  warnings,
} from "./hinglish";
import { endpoint } from "../../packages/config";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { mint, type Actor } from "../../lib/auth";
import { permission, fingerprint } from "../../lib/commerce";
import { stream } from "../../lib/http";
import { check, tx, pool, Failure } from "../../lib/db";
import {
  inputs,
  outputs,
  norm,
  rules,
  type Result,
  type Tool,
  type Dish,
  type Rules,
} from "../../lib/schema";
import {
  constraints,
  plan,
  quantity,
  normalizeRequest,
  mealNow,
  rankChoices,
} from "./planner";
const input = z.strictObject({
  message: z.string().trim().min(1).max(2000),
  client_turn_id: z.uuid(),
  cart_version: z.int().positive().optional(),
  conversation_id: z.uuid().optional(),
  sessionId: z.uuid().optional(),
  preview_ref: z.uuid().optional(),
});
type State = {
  focus?: Focus;
  summary?: Summary;
  pending?: { id: string; ref: string; challenge?: string; total: number };
  order?: string;
  choices?: Dish[];
  servings?: number;
  choiceVersion?: number;
  choiceTurn?: string;
  budgetQuestion?: number;
  removalVersion?: number;
  offer?: {
    total: number;
    budget: number;
    version: number;
    edit?: z.input<typeof inputs.add_to_cart>;
  };
  replace?: string;
  cancel?: string;
  constraints?: Rules;
};
type Event = { name: string; data: object };
const approved = /^(yes|confirm|haan|yes please|place order)[.!]*$/;
export async function chat(actor: Actor, raw: unknown) {
  const x = input.parse(raw),
    city = actor.effective_city,
    uid = actor.uid,
    id = x.conversation_id || x.sessionId || randomUUID(),
    turn = x.client_turn_id;
  check(
    !x.sessionId || !x.conversation_id || x.sessionId === x.conversation_id,
    "INVALID_INPUT",
    422,
  );
  check(city, "SERVICE_UNAVAILABLE_IN_LOCATION", 403);
  const turnDigest = fingerprint([city, x]);
  const work = await tx(async (db) => {
    await db.query("select id from checkout.users where id=$1 for update", [
      uid,
    ]);
    const prev = (
      await db.query("select * from agent.turns where uid=$1 and id=$2", [
        uid,
        turn,
      ])
    ).rows[0];
    if (prev) {
      check(prev.digest === turnDigest, "KEY_CONFLICT");
      check(prev.events, "TURN_BUSY");
      return { replay: prev.events as Event[] };
    }
    if (!x.conversation_id && !x.sessionId)
      await db.query("insert into agent.chats(id,uid,state) values($1,$2,$3)", [
        id,
        uid,
        { effective_city: city },
      ]);
    const row = (
      await db.query(
        "select *,lease>now() busy from agent.chats where uid=$1 and id=$2 for update",
        [uid, id],
      )
    ).rows[0];
    check(row?.state.effective_city === city, "NOT_FOUND", 404);
    check(!row.busy, "TURN_BUSY");
    const delegated = await mint(db, uid, {
      kind: "delegate",
      parent: actor.id,
      context: id,
      city,
    });
    await db.query(
      "update agent.chats set lease=now()+interval '60 seconds', active=$2 where id=$1",
      [id, delegated.id],
    );
    await db.query(
      "insert into agent.turns(uid,id,chat,digest) values($1,$2,$3,$4)",
      [uid, turn, id, turnDigest],
    );
    const recent = await db.query(
      "select events from agent.turns where uid=$1 and chat=$2 and events is not null order by created desc limit 12",
      [uid, id],
    );
    const history = recent.rows.reverse().map(({ events }) => ({
      user: String(
        events.find((e: Event) => e.name === "prompt")?.data.text ?? "",
      ),
      genie: String(
        events.find((e: Event) => e.name === "reply")?.data.message ?? "",
      ),
    }));
    return { delegated, state: row.state as State, history };
  });
  return stream(async (emit) => {
    if (work.replay) {
      for (const e of work.replay)
        if (e.name !== "prompt") emit(e.name, e.data);
      return;
    }
    const { state, delegated } = work;
    const events: Event[] = [];
    const send = (name: string, data: object) => {
      events.push({ name, data });
      emit(name, data);
    };
    send("conversation", { conversation_id: id, sessionId: id });
    const prompt = x.message.replace(
      /\b(?:bearer\s+\S+|[\w-]{32,}|[\w.+-]+@[\w.-]+)\b/gi,
      "[hidden]",
    );
    events.push({ name: "prompt", data: { text: prompt } });
    const client = new Client({ name: "genie", version: "1.0.0" });
    const deadline = AbortSignal.timeout(45000);
    let calls = 0,
      version = 0;
    let selectedIds: string[] = [];
    const offer = state.offer;
    delete state.offer;
    let prefix = "";
    const call = async <T extends Tool>(
      name: T,
      args: z.input<(typeof inputs)[T]>,
    ): Promise<Result<T>> => {
      check(++calls <= 6 && !deadline.aborted, "LIMIT");
      const params = inputs[name].parse(args);
      if (name === "search_restaurants") Object.assign(params, { city });
      if (name === "get_menu" && "restaurant_id" in params)
        params.filters = { ...params.filters, city };
      await pool.query("update identity.tokens set permit=$1 where id=$2", [
        permission(name, params),
        delegated.id,
      ]);
      const started = performance.now();
      // Summarize only counts and bounded actions. Never serialize tool arguments into activity.
      const inputSummary =
        "action" in params
          ? (params.action ?? "add") + " item operation"
          : name === "view_cart"
            ? "No arguments"
            : name === "search_restaurants"
              ? Object.keys(params).length + " search fields"
              : "Private parameters hidden";
      send("tool", { name, step: calls, inputSummary });
      const result = await client
        .callTool(
          { name, arguments: params },
          { timeout: 8000, signal: deadline },
        )
        .catch((error: unknown) => {
          send("tool_end", {
            name,
            step: calls,
            ok: false,
            ms: Math.round(performance.now() - started),
            outputSummary: "No response",
          });
          throw error;
        });
      const finish = (ok: boolean, outputSummary: string) =>
        send("tool_end", {
          name,
          step: calls,
          ok,
          ms: Math.round(performance.now() - started),
          outputSummary,
        });
      if (result.isError) {
        finish(false, "Request declined");
        const first = (result.content as { text: string }[])[0];
        let data;
        try {
          data = JSON.parse(first.text);
        } catch {
          throw new Failure("TOOL_FAILED");
        }
        if (
          data.code === "BUDGET_EXCEEDED" &&
          (name === "add_to_cart" || name === "preview_order") &&
          Number.isInteger(data.total) &&
          data.total > data.budget &&
          data.total <= 100000
        ) {
          state.offer = {
            total: data.total,
            budget: data.budget,
            version,
            edit:
              name === "add_to_cart"
                ? inputs.add_to_cart.parse(params)
                : undefined,
          };
          send("budget_offer", {
            total: data.total,
            budget: data.budget,
            version,
          });
        }
        if (data.code === "SECOND_CONFIRMATION_REQUIRED" && state.pending) {
          state.pending.challenge = data.challenge_id;
          state.pending.ref = randomUUID();
          send("second", { preview_ref: state.pending.ref, total: data.total });
          throw new Failure("SECOND_CONFIRMATION_REQUIRED");
        }
        throw new Failure(data.code || "TOOL_FAILED");
      }
      const parsed = outputs[name].parse(result.structuredContent) as Result<T>;
      finish(
        true,
        "restaurants" in parsed
          ? parsed.restaurants.length + " restaurants"
          : "dishes" in parsed
            ? parsed.dishes.length + " menu items"
            : "cart" in parsed
              ? parsed.cart.items.length + " lines reviewed"
              : "status" in parsed
                ? parsed.status.replaceAll("_", " ").toLowerCase()
                : parsed.items.length + " cart lines",
      );
      if (name === "view_cart" || name === "add_to_cart") {
        const c = parsed as Result<"view_cart">;
        version = c.version;
        selectedIds = c.items.map((i) => i.dish.dish_id);
        send("cart", outputs.add_to_cart.parse(c));
      }
      return parsed;
    };
    const hi = isHinglish(x.message);
    const normalized = normalizeRequest(x.message);
    const removal = cartRemoval(normalized, state.removalVersion);
    delete state.removalVersion;
    const preview = async (
      version: number,
      extra?: Rules,
      usual?: true,
      order_budget?: number,
    ) => {
      const { confirmation_id, ...p } = await call("preview_order", {
        expected_version: version,
        idempotency_key: turn + ":preview",
        constraints: extra,
        order_budget,
        usual,
      });
      const dishes = p.cart.items.map((i) => i.dish);
      state.focus = focusOn(
        dishes,
        { [p.cart.restaurant_id!]: p.restaurant_name },
        p.cart.constraints,
        dishes.length === 1 ? p.cart.items[0].quantity : 1,
      );
      state.pending = {
        ref: randomUUID(),
        id: confirmation_id,
        total: p.total,
      };
      send("preview", { ...p, preview_ref: state.pending.ref, usual: !!usual });
      if (state.choices && state.choiceTurn && !state.replace) {
        state.choiceVersion = p.cart.version;
        send("menu_active", { turn: state.choiceTurn });
      }
      if (hi) {
        const lines = p.cart.items
          .map((i) => i.quantity + " × " + i.dish.name)
          .join(", ");
        return (
          p.restaurant_name +
          " se " +
          lines +
          ". Total ₹" +
          p.total +
          " · " +
          p.eta_minutes +
          " min. " +
          (p.requires_second_confirmation
            ? "₹2,000 se zyada hai, do baar confirm karna hoga. "
            : "") +
          "Simulated order karein? Haan / Nahi"
        );
      }
      return `${usual ? "Your usual at" : "Review"} ${p.restaurant_name} · ₹${p.total} · ${p.eta_minutes} min.${p.requires_second_confirmation ? " Two approvals required." : ""} Place this simulated order?`;
    };
    const question = state.budgetQuestion;
    delete state.budgetQuestion;
    const answering =
      question !== undefined &&
      /^(?:₹|rs\.?|inr)?\s*[\d,]+(?: rupees)?[.!]?$/i.test(x.message);
    const preference = preferenceIntent(
      answering
        ? "Raise budget to " + x.message
        : hi &&
            /^(?:show my budget|raise (?:my )?budget|remove my budget limit)\b/.test(
              normalized,
            )
          ? normalized
          : x.message,
    );
    const once = /^allow (?:it )?for this order only[.!]*$/.test(
      hi ? normalized : norm(x.message),
    );
    const raise =
      !!offer &&
      preference?.kind === "update" &&
      preference.fields.maxBudget === offer.total &&
      /^(?:raise|increase)\b/i.test(normalized);
    const processTurn = async (route: Route): Promise<TurnResult> => {
      const s = normalized,
        pending = state.pending;
      const c = await call("view_cart", {});
      if (x.cart_version !== undefined)
        check(c.version === x.cart_version, "STALE_CART");
      // Keep private session context in the turn closure, outside graph checkpoints.
      const focus = state.focus;
      const memory = {
        recent: work.history,
        summary: state.summary,
        cartRestaurant: c.restaurant_name,
        budget: c.budget,
        lastViewed: focus?.dishes.map((d) => ({
          name: d.name,
          restaurant: focus.names?.[d.restaurant_id] ?? focus.name,
          price: d.price,
          spice: d.spice_level,
          eta: d.eta_minutes,
        })),
        restrictions: c.constraints,
        preferences: c.preferences,
        cart: c.items.map((i) => ({
          dish: i.dish.name,
          quantity: i.quantity,
          lineTotal: i.line_total,
        })),
        total: c.total,
        restaurant: focus?.name ?? c.restaurant_name,
        dishes: focus?.dishes.map((d) => d.name),
      };
      const cancelling = state.cancel;
      delete state.cancel;
      if (approved.test(norm(x.message))) {
        if (cancelling && !x.preview_ref) {
          const order = await call("cancel_order", {
            order_id: cancelling,
            idempotency_key: turn,
          });
          send("order", order);
          return hi ? hinglishStatus(order) : "Your order was cancelled.";
        }
        if (!pending || x.preview_ref !== pending.ref)
          return hi
            ? "Confirm karne se pehle naya preview maangiye."
            : "Please request a fresh preview before confirming.";
        const order = await call("place_order", {
          confirmation_id: pending.id,
          challenge_id: pending.challenge,
          idempotency_key: turn,
        });
        state.order = order.order_id;
        delete state.pending;
        delete state.choices;
        delete state.constraints;
        send("order", order);
        return hi
          ? hinglishStatus(order) + " Orders mein track karein."
          : "Order placed! Track it in Orders.";
      }
      if (pending) {
        await pool.query(
          "update checkout.previews set void=true where uid=$1 and id=$2 and source=$3 and not used",
          [uid, pending.id, id],
        );
        delete state.pending;
      }
      if (/^(no|stop|never mind|cancel)[.!]*$/.test(s)) {
        if (
          state.choices &&
          state.choiceTurn &&
          state.choiceVersion === c.version
        )
          send("menu_active", { turn: state.choiceTurn });
        return hi
          ? "Checkout rok diya. Aap cart badal sakte hain."
          : "I stopped checkout. Your cart is still editable.";
      }
      const tracking = s.match(
        /^(track|status|cancel)(?: my)?(?: order)?(?: ([a-f0-9-]{36}))?[.!]*$/,
      );
      if (tracking) {
        const order_id = tracking[2] || state.order || c.latest_order_id;
        if (!order_id)
          return hi
            ? "Abhi koi order nahi mila. Orders mein check karein."
            : "Which order? Choose it in your order history.";
        const o = await call("track_order", { order_id });
        send("order", o);
        if (tracking[1] === "cancel" && o.cancellable) {
          state.cancel = o.order_id;
          if (hi)
            return (
              o.restaurant_name +
              " ka ₹" +
              o.total +
              " ka order cancel karein? Haan / Nahi"
            );
          return `Cancel your ₹${o.total} order from ${o.restaurant_name}? Reply yes to cancel.`;
        }
        return hi
          ? hinglishStatus(o)
          : "Order status: " + o.status.replaceAll("_", " ");
      }
      if (once || raise) {
        if (!offer && hi)
          return "Pehle cart ya checkout dobara try karein, taaki total check ho sake.";
        if (!offer)
          return "Please try the add or checkout again so I can check the exact amount.";
        check(
          c.version === offer.version && c.preferences?.budget === offer.budget,
          "STALE_CART",
        );
        let expected = c.version;
        if (raise && preference) {
          const patch = changesFor(preference, c.preferences);
          check(patch, "INVALID_INPUT");
          const saved = await update_user_preferences(
            patch,
            delegated,
            deadline,
          );
          send("preferences", saved);
          prefix = hi
            ? "Budget ₹" + saved.budget + " save ho gaya. "
            : describe(saved, patch.changes) + " ";
          const refreshed = await call("view_cart", {});
          check(refreshed.version === expected + 1, "STALE_CART");
          expected = refreshed.version;
        }
        const amount = once ? offer.total : undefined;
        if (offer.edit) {
          const updated = await call("add_to_cart", {
            ...offer.edit,
            idempotency_key: turn + ":retry",
            expected_version: expected,
            order_budget: amount,
          });
          expected = updated.version;
        }
        const review = await preview(
          expected,
          undefined,
          undefined,
          offer.edit ? undefined : amount,
        );
        if (once && hi)
          prefix =
            "Sirf is order ke liye ₹" +
            offer.total +
            " allow kiye. Saved budget ₹" +
            offer.budget +
            " hi hai. ";
        else if (once)
          prefix =
            "Allowed ₹" +
            offer.total +
            " for this order only. Your saved budget is still ₹" +
            offer.budget +
            ". ";
        return review;
      }
      if (route === "preferences" && preference) {
        check(c.preferences, "SERVICE_UNAVAILABLE");
        if (answering)
          check(question === c.preferences.version, "STALE_PROFILE");
        if (preference.kind === "askBudget") {
          if (c.preferences.budget === 100000)
            return hi
              ? "Budget pehle se maximum ₹1,00,000 hai."
              : "You already have the maximum budget of ₹1,00,000.";
          state.budgetQuestion = c.preferences.version;
          if (hi)
            return (
              "Abhi budget ₹" + c.preferences.budget + " hai. Kitna rakhna hai?"
            );
          return (
            "Your saved budget is ₹" +
            c.preferences.budget +
            ". What higher amount should I save? Try “Raise budget to ₹" +
            Math.min(100000, c.preferences.budget + 200) +
            "”."
          );
        }
        if (preference.kind === "update" && preference.fields.city)
          throw new Failure("AUTOMATIC_LOCATION", 403);
        if (preference.kind === "invalid")
          return "I couldn’t save that change. Try a listed allergen, diet, spice from 0 to 5, whole-rupee budget or chatbot tone.";
        const patch = changesFor(preference, c.preferences);
        if (!patch)
          return hi && /budget/.test(s)
            ? c.preferences.budget === 100000
              ? "Koi personal budget limit nahi hai. App limit ₹1,00,000 hai."
              : "Aapka saved budget ₹" +
                c.preferences.budget +
                " hai. Cart mein abhi ₹" +
                c.total +
                " hai."
            : describe(c.preferences);
        const saved = await update_user_preferences(patch, delegated, deadline);
        delete state.focus;
        delete state.choices;
        delete state.replace;
        delete state.constraints;
        delete state.servings;
        delete state.choiceVersion;
        send("preferences", saved);
        await call("view_cart", {});
        if (hi && patch.changes.budget)
          return saved.budget === 100000
            ? "Personal budget limit hata di. App limit ₹1,00,000 hai."
            : "Aapka budget ₹" + saved.budget + " save ho gaya.";
        return (
          describe(saved, patch.changes) +
          (preference.kind === "reset"
            ? " I kept your delivery location, excluded allergens and any Jain or vegan requirements."
            : "")
        );
      }
      const write = {
        expected_version: c.version,
        idempotency_key: turn + ":edit",
      };
      if (/^(show |view |my )?(my )?cart$/.test(s)) {
        if (hi)
          return c.total
            ? "Cart mein " +
                c.items
                  .map((i) => i.quantity + " × " + i.dish.name)
                  .join(", ") +
                ". Total ₹" +
                c.total +
                "."
            : "Aapka cart khaali hai.";
        return c.total
          ? "Your cart totals ₹" + c.total + "."
          : "Your cart is empty.";
      }
      if (s === "namaste") return "Namaste! Aaj kya khane ka mann hai?";
      if (s === "shukriya") return "Khushi hui! Khana enjoy karein.";
      if (/^(hi|hello|hey|namaste|hey genie)[!.]*$/.test(s))
        return "Hi! I can show local menus, compare dishes or find something that fits your budget. What are you craving?";
      if (/^(thanks|thank you|shukriya)[!.]*$/.test(s))
        return "You’re welcome! Enjoy your meal.";
      if (route === "advice") {
        const answer = foodQuestion(s, focus, memory);
        if (answer) return answer;
      }
      const replacement = s.match(/^replace with (d\d{4})$/)?.[1];
      const card = s.match(/^add (?:(\d+) )?(d\d{4})$/);
      const selection = replacement ?? card?.[2];
      const ordinal = s.match(
        /^(?:add |choose |take )?(?:the )?(first|second|third|1st|2nd|3rd)(?: one| option| dish)?[.!]*$/,
      )?.[1];
      const index = ordinal
        ? ["first", "second", "third", "1st", "2nd", "3rd"].indexOf(ordinal) % 3
        : -1;
      const followup =
        /^(?:make (?:it|that)|set to) (?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)[.!]*$/.test(
          s,
        );
      const selected = ordinal
        ? state.choices?.[index]
        : followup && !c.items.length && state.choices?.length === 1
          ? state.choices[0]
          : state.choices?.find((d) => norm(d.dish_id) === selection);
      if (ordinal && !selected)
        return "Which dish should I add from the current suggestions?";
      if (replacement && (!selected || !state.replace))
        return "Please request fresh replacement options.";
      if (followup && !selected && c.items.length !== 1)
        return "Which dish should I change?";
      const saved = {
        quantity: state.servings,
        constraints: state.constraints,
        version: state.choiceVersion,
        replace: state.replace,
      };
      let list;
      if (route === "request") {
        try {
          list = itemList(s);
        } catch {
          return "Choose between 1 and 20 servings of each dish.";
        }
      }
      if (
        (!selected && !list) ||
        saved.replace ||
        saved.version !== c.version
      ) {
        delete state.choices;
        delete state.servings;
        delete state.constraints;
        delete state.choiceVersion;
        delete state.choiceTurn;
        delete state.replace;
      }
      if (removal?.action === "clear") {
        if (removal.expectedVersion !== undefined)
          check(removal.expectedVersion === c.version, "STALE_CART");
        await call("add_to_cart", { ...write, action: "clear" });
        delete state.choices;
        delete state.focus;
        delete state.constraints;
        return hi ? "Cart khaali kar diya." : "Cart cleared.";
      }
      if (/^(preview( order| cart)?|checkout)$/.test(s))
        return preview(c.version);
      let hard: Rules;
      try {
        hard = rules.parse(constraints(s));
      } catch {
        return hi
          ? "Restrictions clear nahi hain. Allergens, diet, budget aur delivery time dobara bataiye."
          : "I couldn’t safely interpret the restrictions. Can you specify listed allergens, diet, whole rupees and minutes?";
      }
      const edit = (
        params: z.input<typeof inputs.add_to_cart>,
      ): TurnResult => ({
        edit: async () => {
          const updated = await call("add_to_cart", {
            ...write,
            constraints: hard,
            ...params,
          });
          return updated.items.length ? updated.version : null;
        },
      });
      if (removal?.action === "remove") {
        const dish = removalDish(
          c.items.map((i) => i.dish),
          removal.target,
        );
        if (!dish) {
          if (c.items.length) state.removalVersion = c.version;
          return hi
            ? "Cart se kaunsi dish hataun?"
            : "Which cart item should I remove?";
        }
        return edit({
          action: "remove",
          dish_id: dish.dish_id,
          constraints: undefined,
        });
      }
      if (selected) {
        if (saved.version !== c.version)
          return "Your cart or profile changed. Would you like fresh suggestions?";
        if (saved.replace) {
          if (!replacement && !ordinal)
            return "This only fits as a replacement. Which dish should I swap in?";
          return edit({
            action: "replace",
            dish_id: saved.replace,
            replacement_dish_id: selected.dish_id,
            quantity: saved.quantity,
            constraints: saved.constraints,
          });
        }
        return edit({
          dish_id: selected.dish_id,
          quantity: card?.[1]
            ? Number(card[1])
            : followup
              ? quantity(s)
              : saved.quantity,
          constraints: saved.constraints,
        });
      }
      if (route === "request") {
        if (list) {
          const restaurant = c.restaurant_id ?? focus?.restaurant;
          // Preserve explicitly supplied menu restrictions on a typed batch as on a card.
          if (state.choices && saved.constraints)
            hard = combine(saved.constraints, hard);
          const items = await resolveItems(
            list,
            restaurant,
            state.choices ?? focus?.dishes,
            (query) =>
              call("search_restaurants", {
                ...hard,
                query,
                restaurant,
                price_check: true,
                limit: 25,
              }),
          );
          if (!items)
            return "I couldn’t match every dish at one restaurant. Nothing was added. Choose the dishes from one menu or specify the exact names.";
          return edit({ items });
        }
      }
      if (
        route === "request" &&
        /\b(?:swap|replace)\b/.test(s) &&
        !/less spicy/.test(s)
      )
        return "Which dish should I replace, and should I look for a milder option?";
      if (
        route === "request" &&
        (followup || /\b(make (it|that)|swap|replace|less spicy)\b/.test(s))
      ) {
        const target = c.items.filter(
          (i) =>
            norm(i.dish.name)
              .split(" ")
              .some((t) => t.length > 2 && s.split(/[^a-z0-9]+/).includes(t)) ||
            s.includes(norm(i.dish.dish_id)),
        );
        const line =
          target.length === 1
            ? target[0]
            : !target.length &&
                c.items.length === 1 &&
                (followup || /\b(it|that|this|the dish)\b|^less spicy/.test(s))
              ? c.items[0]
              : null;
        if (
          !line ||
          (/^(swap|replace) /.test(s) &&
            !target.length &&
            !/^(swap|replace) (it|that|this|the dish)\b/.test(s))
        )
          return "Which dish should I change?";
        const dish_id = line.dish.dish_id;
        if (/less spicy/.test(s)) {
          if (!line.dish.spice_level)
            return "This is already at the lowest spice level. Would you like another dish?";
          hard.max_spice = Math.min(
            hard.max_spice ?? 5,
            line.dish.spice_level - 1,
          );
          const menu = await call("get_menu", {
            restaurant_id: line.dish.restaurant_id,
            filters: { ...hard, quantity: line.quantity },
          });
          const next = menu.dishes.find(
            (d) =>
              c.total - line.line_total + d.price * line.quantity <= c.budget,
          );
          if (!next)
            return "No milder option fits this cart. Keep your current dish?";
          return edit({
            action: "replace",
            dish_id,
            replacement_dish_id: next.dish_id,
          });
        }
        const n = quantity(s);
        if (!n) return "How many servings would you like?";
        return edit({ action: "set", dish_id, quantity: n });
      }
      if (/\busual\b/.test(s)) {
        if (route === "advice")
          return "Your usual comes from a past delivery that still fits your saved settings. Say “my usual” to review it before confirming.";
        if (c.items.length)
          return "Your cart already has food. Clear it before requesting your usual?";
        return preview(c.version, hard, true);
      }
      const show = (
        items: Dish[],
        restaurants: Record<string, string>,
        constraints: Rules,
        servings: number,
        replace?: string,
      ) => {
        state.focus = focusOn(items, restaurants, constraints, servings);
        state.choices = items;
        state.constraints = constraints;
        state.servings = servings;
        state.choiceVersion = c.version;
        state.choiceTurn = turn;
        state.replace = replace;
        send("choices", {
          items,
          quantity: servings,
          restaurants,
          replacement: !!replace,
        });
      };
      const vegan = c.preferences?.diet === "vegan" || hard.diet === "vegan";
      const discovery = await discover(
        s,
        c,
        focus,
        hard,
        {
          search: (filters) => call("search_restaurants", filters),
          menu: (restaurant_id, filters) =>
            call("get_menu", { restaurant_id, filters }),
          show,
        },
        hi,
      );
      if (discovery) return discovery;
      const local =
        route === "advice" && c.preferences && wantsContext(s)
          ? await localContext(city)
          : undefined;
      const proposal = await plan(prompt, hard, (data) => send("usage", data), {
        ...memory,
        local: local?.details,
      });
      if (proposal?.needsPreferenceClarification)
        return "Which setting should I save? Try “Cap my budget at ₹300” or “Prefer mild spice”.";
      if (!proposal) {
        if (hi) return "Kya khane ka mann hai? Dish ya cuisine bataiye.";
        if (route === "advice")
          return "I can suggest something warm and comforting, compare two dishes or check a local menu. What sounds good?";
        if (
          /\b(?:surprise|anything|whatever|not sure|something nice)\b/.test(s)
        )
          return "Would you prefer something comforting, crunchy or quick?";
        return "What dish or cuisine are you in the mood for?";
      }
      const f = proposal.filters;
      const queryRules = rules.parse(
        Object.fromEntries(Object.entries(f).filter(([k]) => k in rules.shape)),
      );
      if (c.restaurant_id && !f.restaurant) f.restaurant = c.restaurant_id;
      const pricing =
        route === "request" &&
        !proposal.browse &&
        !!f.query &&
        /^(?:add|order)\b/.test(s);
      const result = await call("search_restaurants", {
        ...f,
        price_check: pricing ? true : undefined,
      });
      const choices = rankChoices(
        result.restaurants,
        proposal.preference,
        f.quantity ?? 1,
        Math.min(c.budget, f.max_total ?? c.budget) - c.total,
      );
      if (!choices.length && vegan) {
        if (hi) return "Verified vegan dish nahi mili. Koi aur option dekhein?";
        return "I couldn’t find verified vegan dishes that match. Would you like to review your preferences?";
      }
      if (!choices.length && pricing) {
        const quoted = rankChoices(
          result.restaurants,
          proposal.preference,
          f.quantity ?? 1,
          Math.min(f.max_total ?? 100000, c.constraints?.max_total ?? 100000) -
            c.total,
        )[0];
        if (quoted)
          return edit({
            dish_id: quoted.dish_id,
            quantity: f.quantity,
            constraints: queryRules,
          });
      }
      if (!choices.length && hi)
        return (
          "₹" +
          Math.min(c.budget, f.max_total ?? c.budget) +
          " ke andar aapki diet aur allergen restrictions se match karti dish nahi mili. Kuch aur dekhein?"
        );
      if (!choices.length)
        return `I can’t find an eligible match${f.restaurant ? " at " + f.restaurant : " in your city"}${f.query ? " for " + f.query : ""} within ₹${Math.min(c.budget, f.max_total ?? c.budget)} and your restrictions.${(f.quantity ?? 1) > 5 ? " Totals over ₹2,000 need two approvals." : ""} Would you like another dish?`;
      const d =
        choices.find(
          (d) =>
            !s.includes("light") ||
            !result.restaurants.some(
              (r) =>
                r.restaurant_id === d.restaurant_id && r.cuisine === "Desserts",
            ),
        ) ?? choices[0];
      if (proposal.browse || route === "advice") {
        const meal =
          !local &&
          !proposal.preference &&
          !f.query &&
          !f.cuisine &&
          !f.restaurant &&
          !/breakfast|lunch|dinner|snack/.test(s)
            ? mealNow()
            : undefined;
        if (meal)
          choices.sort(
            (a, b) =>
              b.rating - a.rating ||
              Number(meal.match.test(b.name)) - Number(meal.match.test(a.name)),
          );
        const picks = (local ? contextualPicks(choices, local) : choices).slice(
          0,
          3,
        );
        show(
          picks,
          Object.fromEntries(
            result.restaurants.map((r) => [r.restaurant_id, r.name]),
          ),
          queryRules,
          f.quantity ?? 1,
        );
        if (local)
          return (
            local.heading +
            ". " +
            (hi
              ? hinglishPicks(picks)
              : picks[0].name +
                " is my pick at ₹" +
                picks[0].price +
                " per serving. Would you like to try it?")
          );
        if (hi) return hinglishPicks(picks);
        if (route === "advice" && !meal)
          return recommendation(s, picks, c.preferences?.tone);
        return present(
          picks,
          c.preferences?.tone,
          meal
            ? meal.name + " ideas for this time in India"
            : "Here are my picks",
        );
      }
      return edit({
        dish_id: d.dish_id,
        quantity: f.quantity,
        constraints: queryRules,
      });
    };
    let message;
    try {
      const host = endpoint("gateway");
      const headers = { Authorization: "Bearer " + delegated.token };
      await client.connect(
        new StreamableHTTPClientTransport(new URL("/mcp", host), {
          requestInit: { headers, redirect: "error" },
          fetch: (url, init) =>
            fetch(url, { ...init, redirect: "error", signal: deadline }),
        }),
      );
      const available = await client.listTools();
      check(
        Object.keys(inputs).every((t) =>
          available.tools.some(
            (v) => v.name === t && v.inputSchema && v.outputSchema,
          ),
        ),
        "DISCOVERY",
      );
      const s = normalized;
      const approve = approved.test(norm(x.message)) && !!state.pending;
      if (approve && state.pending?.ref !== x.preview_ref)
        message = hi
          ? "Confirm karne se pehle naya preview maangiye."
          : "Please request a fresh preview before confirming.";
      else
        message = await orchestrate(
          {
            uid,
            conversation: id,
            turn,
            approve,
            ref: x.preview_ref,
            intent:
              once || raise
                ? "request"
                : preference
                  ? "preferences"
                  : /^(track|status)/.test(s)
                    ? "track"
                    : !removal && isAdvice(s)
                      ? "advice"
                      : "request",
          },
          processTurn,
          preview,
          () => ({
            ref: state.pending?.ref ?? null,
            second: !!state.pending?.challenge,
            version,
            selected: state.choices?.map((d) => d.dish_id) ?? selectedIds,
            rules: state.constraints ?? {},
          }),
        );
    } catch (e) {
      const code = e instanceof Failure ? e.code : "TOOL_FAILED";
      send("notice", { code });
      const quote = state.offer as State["offer"];
      if (state.choiceTurn && state.choiceVersion === version && state.choices)
        send("menu_active", { turn: state.choiceTurn });
      message = quote
        ? (quote.edit ? "This would bring your cart to ₹" : "Your cart is ₹") +
          quote.total +
          ", above your ₹" +
          quote.budget +
          " saved budget. " +
          (quote.edit ? "Your cart hasn’t changed. " : "") +
          "Choose a budget option to review the order."
        : code === "AUTOMATIC_LOCATION"
          ? "Your delivery city is detected automatically. You’re currently in " +
            city +
            "."
          : code === "STALE_PROFILE"
            ? "Your settings changed elsewhere. Please check the latest settings before trying again."
            : code === "MEMORY_DISABLED" || code === "NO_ELIGIBLE_USUAL"
              ? "I need memory enabled and a past delivery that fits your preferences. What would you like instead?"
              : code === "SECOND_CONFIRMATION_REQUIRED"
                ? `₹${state.pending?.total} is over ₹2,000. Confirm this total a second time?`
                : `I stopped (${code.replaceAll("_", " ").toLowerCase()}). Check the cart and orders before retrying.`;
    } finally {
      await client.close().catch(() => {});
    }
    if (hi) {
      const notice = events.findLast((e) => e.name === "notice")?.data as
        { code: string } | undefined;
      const quote = state.offer as State["offer"];
      if (quote)
        message =
          (quote.edit
            ? "Isse cart ka total ₹" +
              quote.total +
              " ho jayega. Cart abhi nahi badla. "
            : "Cart ka total ₹" + quote.total + " hai. ") +
          "Saved budget ₹" +
          quote.budget +
          " hai. Budget badhayein ya sirf is order ke liye allow karein?";
      else if (notice?.code === "SECOND_CONFIRMATION_REQUIRED")
        message =
          "Total ₹" +
          state.pending?.total +
          " hai, ₹2,000 se zyada. Dobara confirm karein? Haan / Nahi";
      else if (notice && warnings[notice.code]) message = warnings[notice.code];
      else if (message === "Cart is empty.") message = "Cart khaali ho gaya.";
      else if (message === "Which dish should I change?")
        message = "Kaunsi dish badalni hai?";
    }
    message = prefix + message;
    const last = events.findLast(
      (e) => e.name === "tool_end" && "ok" in e.data && e.data.ok,
    );
    state.summary = summarize(
      state.summary,
      normalizeRequest(prompt),
      state.focus,
      last && "name" in last.data ? String(last.data.name) : undefined,
    );
    const chunks = message.match(/.{1,38}(?:\s|$)|\S+\s*/gu) ?? [message];
    for (const text of chunks) events.push({ name: "delta", data: { text } });
    events.push({ name: "reply", data: { message } });
    await tx(async (db) => {
      check(
        (
          await db.query(
            "update agent.chats set state=$1,lease=null,active=null where id=$2 and active=$3",
            [state, id, delegated.id],
          )
        ).rowCount,
        "TURN_EXPIRED",
      );
      await db.query(
        "update agent.turns set events=$1 where uid=$2 and id=$3",
        [JSON.stringify(events), uid, turn],
      );
      await db.query("delete from identity.tokens where id=$1", [delegated.id]);
    });
    for (const text of chunks) emit("delta", { text });
    emit("reply", { message });
  });
}
