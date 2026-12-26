import type { SavedPreferences } from "../../../packages/contracts";
import {
  Problem,
  explain,
  money,
  type Turn,
  type Activity,
  type Cart,
  type Order,
  type Preview,
} from "./common";
type Event =
  | { name: "menu_active"; data: { turn: string } }
  | { name: "budget_offer"; data: NonNullable<Turn["budgetOffer"]> }
  | { name: "preferences"; data: SavedPreferences }
  | { name: "prompt"; data: { text: string } }
  | { name: "tool" | "tool_end"; data: Activity }
  | {
      name: "choices";
      data: {
        items: Turn["choices"];
        replacement?: boolean;
        restaurants?: Turn["names"];
        quantity: number;
      };
    }
  | { name: "order"; data: Order }
  | { name: "cart"; data: Cart }
  | { name: "preview"; data: Preview }
  | { name: "second"; data: { preview_ref: string; total: number } }
  | {
      name: "conversation";
      data: { conversation_id: string; sessionId?: string };
    }
  | { name: "delta"; data: { text: string } }
  | { name: "reply"; data: { message: string } }
  | { name: "notice"; data: { code: string } }
  | { name: "failure"; data: unknown };

export type History = { turns: { id: string; events: Event[] | null }[] };
export function fresh(id: string, prompt?: string): Turn {
  return { id, prompt, reply: "", tools: [] };
}
export function apply(turn: Turn, e: Event, prior?: Preview): Turn {
  switch (e.name) {
    case "menu_active":
      return { ...turn, menuTurn: e.data.turn };
    case "budget_offer":
      return { ...turn, budgetOffer: e.data };
    case "prompt":
      return { ...turn, prompt: e.data.text };
    case "tool":
      return { ...turn, tools: [...turn.tools, e.data] };
    case "tool_end":
      return {
        ...turn,
        tools: turn.tools.map((t) =>
          t.step === e.data.step ? { ...t, ...e.data } : t,
        ),
      };
    case "cart":
      return { ...turn, cart: e.data };
    case "order":
      return { ...turn, order: e.data };
    case "preview":
      return { ...turn, preview: e.data };
    case "choices":
      return {
        ...turn,
        choices: e.data.items,
        replacement: e.data.replacement,
        names: e.data.restaurants,
        quantity: e.data.quantity,
      };
    case "second":
      return {
        ...turn,
        preview:
          prior && prior.total === e.data.total
            ? { ...prior, second: true, preview_ref: e.data.preview_ref }
            : undefined,
        tools: turn.tools.map((t) =>
          t.name === "place_order"
            ? {
                ...t,
                approval: true,
                outputSummary: "Second approval required",
              }
            : t,
        ),
      };
    case "notice":
      return { ...turn, notice: e.data.code };
    case "delta":
      return { ...turn, reply: turn.reply + e.data.text };
    case "reply": {
      const code = turn.notice;
      const reply =
        code && e.data.message.startsWith("I stopped (")
          ? explain(code)
          : e.data.message;
      return {
        ...turn,
        complete: true,
        reply: reply.replace(/₹([0-9,]+)/g, (_, n: string) =>
          money(Number(n.replaceAll(",", ""))),
        ),
      };
    }
    case "failure":
      throw new Problem("STREAM_INTERRUPTED");
    default:
      return turn;
  }
}
export function restore(history: History) {
  const turns: Turn[] = [];
  for (const row of history.turns) {
    const prev = turns.at(-1);
    if (!row.events) {
      turns.push({
        ...fresh(row.id),
        reply: "This reply was interrupted. Check the cart and Orders.",
      });
      continue;
    }
    const t = row.events.reduce(
      (v, e) => apply(v, e, prev?.preview),
      fresh(row.id),
    );
    turns.push(t);
  }
  return turns;
}
export async function streamTurn(
  request: object,
  onEvent: (event: Event) => void,
) {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
  if (!response.ok) throw new Problem((await response.json()).code);
  if (!response.body) throw new Problem("STREAM_INTERRUPTED");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    const parts = (buf + value).split(/\r?\n\r?\n/);
    buf = parts.pop()!;
    for (const part of parts) {
      const lines = part.split(/\r?\n/);
      const name = lines
        .find((x) => x.startsWith("event:"))
        ?.slice(6)
        .trim();
      const raw = lines
        .filter((x) => x.startsWith("data:"))
        .map((x) => x.slice(5))
        .join("\n");
      if (name && raw) onEvent({ name, data: JSON.parse(raw) } as Event);
    }
  }
}
