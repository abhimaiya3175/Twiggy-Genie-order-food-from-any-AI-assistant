import { useState, useEffect, useLayoutEffect, useRef } from "react";
import {
  Sparkles,
  CloudSun,
  ArrowUp,
  Plus,
  Flame,
  Leaf,
  IceCreamBowl,
  BookOpen,
  Clock3,
  Utensils,
  ChevronDown,
  ShieldCheck,
  MapPin,
  SlidersHorizontal,
  LoaderCircle,
  Activity as Pulse,
  ArrowUpRight,
  Mic,
  Square,
  X,
} from "lucide-react";
import type { Tool } from "../../../packages/contracts";
import {
  type Account,
  type Cart,
  type Order,
  statuses,
  type Turn,
  type Send,
  type Activity,
  type Preview,
  diets,
  named,
  money,
} from "./common";
import { Review } from "./checkout";
import { DishCard } from "./menu";
import { Feast } from "./art";
import { useVoice } from "./voice";

const prompts = [
  ["Browse menus", BookOpen, "honey"],
  ["Suggest for right now", CloudSun, "mint"],
  ["Suggest something light", Leaf, "mint"],
  ["Track my order", Clock3, "coral"],
  ["Show my preferences", SlidersHorizontal, "pink"],
  ["Something spicy under ₹300", Flame, "coral"],
  ["Show me dosas", Utensils, "honey"],
  ["A light Jain lunch", Leaf, "mint"],
  ["Dessert under ₹150", IceCreamBowl, "pink"],
] as const;
const tools: Record<Tool, string> = {
  view_cart: "Check cart",
  get_menu: "Read menu",
  search_restaurants: "Search restaurants",
  add_to_cart: "Update cart",
  preview_order: "Review order",
  place_order: "Place order",
  track_order: "Track order",
  cancel_order: "Cancel order",
};
function ToolLog({
  steps,
  finished,
}: {
  steps: Activity[];
  finished: boolean;
}) {
  if (!steps.length) return null;
  const pending = steps.some((s) => s.ok === undefined);
  const approval = steps.some((s) => s.approval);
  const failed = steps.some((s) => s.ok === false && !s.approval);
  return (
    <details className="activity">
      <summary>
        <Pulse /> MCP activity · {steps.length}{" "}
        {steps.length === 1 ? "call" : "calls"} ·{" "}
        {pending
          ? finished
            ? "Interrupted"
            : "Running"
          : approval
            ? "Approval needed"
            : failed
              ? "Check needed"
              : steps.reduce((n, s) => n + (s.ms ?? 0), 0) + " ms"}{" "}
        <ChevronDown />
      </summary>
      {steps.map((s) => (
        <div key={s.step}>
          <div className="row">
            <b>{tools[s.name]}</b>
            <span className={s.approval ? "warning" : ""}>
              {s.approval
                ? "Approval 1 of 2"
                : s.ok === undefined
                  ? finished
                    ? "Interrupted"
                    : "Running"
                  : s.ok
                    ? "Success"
                    : "Unsuccessful"}
              {s.ms !== undefined ? " · " + s.ms + " ms" : ""}
            </span>
          </div>
          <code>{s.name}</code>
          <small>Input · {s.inputSummary ?? "Details hidden"}</small>
          <small>
            Output ·{" "}
            {s.outputSummary ??
              (s.ok === undefined ? "No result recorded" : "Details hidden")}
          </small>
        </div>
      ))}
    </details>
  );
}

export function Chat({
  active,
  cart,
  orders,
  account,
  turns,
  preview,
  choice,
  busy,
  streaming,
  send,
  start,
  settings,
  restored,
  jump,
}: {
  active: boolean;
  cart: Cart;
  orders: Order[];
  account: Account;
  turns: Turn[];
  preview?: Preview;
  choice?: string;
  busy: boolean;
  streaming: boolean;
  send: Send;
  start: () => void;
  settings: () => void;
  restored: boolean;
  jump: number;
}) {
  const area = useRef<HTMLDivElement>(null),
    composer = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  const voice = useVoice(active, turns.at(-1), (transcript) => {
    // The composer remains read-only during capture, so its draft cannot race the transcript.
    const next = [text.trimEnd(), transcript].filter(Boolean).join(" ");
    if (next.length > 2000) throw new Error("Draft too long");
    setText(next);
    composer.current?.focus();
  });
  const recording = voice.phase === "recording";
  const dictating = voice.phase !== "idle";
  const menuScroll = useRef<{ top: number; turn: string; jump: number } | null>(
    null,
  );
  useLayoutEffect(() => {
    const el = composer.current;
    // Older browsers need a visible textarea to measure wrapped lines.
    if (!active || !el || CSS.supports("field-sizing", "content")) return;
    const resize = () => {
      el.style.height = "auto";
      el.style.height = el.scrollHeight + "px";
    };
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [active, text]);
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    function revealLatest() {
      if (!el?.clientHeight) return;
      if (!turns.length) {
        el.scrollTop = 0;
        return;
      }
      const pinned = menuScroll.current;
      const latest = turns.at(-1);
      if (
        pinned &&
        pinned.jump === jump &&
        (streaming || latest?.menuTurn === pinned.turn) &&
        !latest?.notice &&
        !latest?.budgetOffer
      ) {
        el.scrollTop = pinned.top;
        return;
      }
      menuScroll.current = null;
      // Start a menu at the reply heading, including wrapped text and its tool log.
      const target = el.querySelector(
        ".response:last-child:has(.picks) .speaker",
      );
      if (target)
        el.scrollTop =
          target.getBoundingClientRect().top -
          el.getBoundingClientRect().top +
          el.scrollTop -
          8;
      else el.scrollTop = el.scrollHeight;
    }
    revealLatest();
    // The drawer bar, virtual keyboard and growing composer all resize this pane.
    const observer = new ResizeObserver(revealLatest);
    observer.observe(el);
    return () => observer.disconnect();
  }, [turns, jump, preview, streaming]);
  const submit = () => {
    if (!text.trim() || busy || dictating) return;
    send(text.trim());
    setText("");
  };
  return (
    <div className="chat">
      <div className="chat-header">
        <div className="row">
          <h2>
            <Sparkles />
            Genie chat
          </h2>
          <button
            disabled={busy || dictating}
            onClick={() => {
              setText("");
              start();
              composer.current?.focus();
            }}
          >
            <Plus />
            New chat
          </button>
        </div>
        <div className="profile-line">
          <MapPin />
          {account.effective_city}
          <i />
          {diets[account.diet]}
          {(account.spice_limit ?? 5) < 5 && (
            <span>Spice ≤ {account.spice_limit}/5</span>
          )}
          <i />
          {account.allergens.length
            ? "Avoid " + account.allergens.map(named).join(", ")
            : "No exclusions"}
          <i />
          <span className="price">
            {account.budget === 100000
              ? "No personal budget cap"
              : money(account.budget) + " budget"}
          </span>
          <button
            className="quiet"
            aria-label="Edit preferences"
            onClick={settings}
          >
            <SlidersHorizontal />
            Edit
          </button>
        </div>
      </div>
      <div
        className="messages"
        tabIndex={0}
        role="log"
        aria-live="polite"
        aria-label="Conversation"
        ref={area}
      >
        {!turns.length ? (
          <div className="intro">
            <Feast />
            <h1>What are you craving?</h1>
            <p>Tell me what sounds good, or try a suggestion.</p>
            <div className="prompts">
              {prompts.map(([q, Icon, color]) => (
                <button key={q} disabled={busy} onClick={() => send(q)}>
                  <span className={color}>
                    <Icon />
                  </span>
                  {q}
                  <ArrowUpRight />
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            {restored && (
              <small className="notice">
                Restored Genie replies · Recent conversation
              </small>
            )}
            {turns.map((t) => {
              const linkedOrder =
                t.order && orders.find((o) => o.order_id === t.order?.order_id);
              const live =
                preview && preview.preview_ref === t.preview?.preview_ref;
              if (t.system)
                return (
                  <small key={t.id} className="notice">
                    {t.reply}
                  </small>
                );
              return (
                <div className="response" key={t.id}>
                  {t.prompt && (
                    <div className="mine">
                      {t.prompt.replace(
                        /\bD\d{4}\b/gi,
                        (code) =>
                          (t.preview?.cart.items ?? t.cart?.items)?.find(
                            (i) => i.dish.dish_id === code.toUpperCase(),
                          )?.dish.name ?? code,
                      )}
                    </div>
                  )}
                  <div className="speaker">
                    <span>
                      <Sparkles />
                    </span>
                    Genie
                  </div>
                  <div className="answer">
                    <ToolLog
                      steps={t.tools}
                      finished={!!t.complete || !streaming}
                    />
                    {t.reply && <p>{t.reply}</p>}
                    {t.budgetOffer &&
                      t === turns.at(-1) &&
                      t.budgetOffer.version === cart.version && (
                        <div
                          className="budget-options"
                          role="group"
                          aria-label="Budget options"
                        >
                          <button
                            disabled={busy}
                            onClick={() =>
                              send(
                                "Raise budget to " +
                                  money(t.budgetOffer!.total),
                              )
                            }
                          >
                            Raise budget to {money(t.budgetOffer.total)}
                          </button>
                          <button
                            disabled={busy}
                            onClick={() => send("Allow for this order only")}
                          >
                            Allow for this order only
                          </button>
                        </div>
                      )}
                    {linkedOrder && (
                      <span className="badge chat-status">
                        {linkedOrder.restaurant_name} ·{" "}
                        {statuses[linkedOrder.status]}
                      </span>
                    )}
                    {t.choices && (
                      <div className="picks">
                        {t.choices.map((d) => (
                          <DishCard
                            key={d.dish_id}
                            dish={d}
                            inChat
                            replacement={t.replacement}
                            restaurant={t.names?.[d.restaurant_id]}
                            disabled={
                              busy ||
                              choice !== t.id ||
                              (!!cart.restaurant_id &&
                                cart.restaurant_id !== d.restaurant_id)
                            }
                            count={
                              cart.items.find(
                                (line) => line.dish.dish_id === d.dish_id,
                              )?.quantity
                            }
                            servings={t.quantity || 1}
                            add={(n) => {
                              if (!t.replacement && area.current)
                                menuScroll.current = {
                                  top: area.current.scrollTop,
                                  turn: t.id,
                                  jump,
                                };
                              send(
                                (t.replacement
                                  ? "Replace with "
                                  : "Add " + n + " ") + d.dish_id,
                                (t.replacement ? "Replace with " : "Add ") +
                                  n +
                                  " × " +
                                  d.name,
                              );
                            }}
                          />
                        ))}
                      </div>
                    )}
                    {t.preview &&
                      (live ? (
                        <Review preview={preview} busy={busy} send={send} />
                      ) : (
                        <details>
                          <summary>
                            Past preview · {t.preview.restaurant_name} ·{" "}
                            <span className="price">
                              {money(t.preview.total)}
                            </span>
                          </summary>
                          <Review preview={t.preview} busy={busy} />
                        </details>
                      ))}
                  </div>
                </div>
              );
            })}
          </>
        )}
        {streaming && (
          <small role="status">
            <LoaderCircle className="spin" />
            Genie is working…
          </small>
        )}
      </div>
      <div className="compose-area">
        {voice.error && (
          <p className="voice-error" role="alert">
            {voice.error}
          </p>
        )}
        {dictating && (
          <div className="voice-state" role="status">
            {recording ? (
              <>
                <span className="record-light" />
                Recording · 0:{String(voice.elapsed).padStart(2, "0")} / 0:30
              </>
            ) : voice.phase === "permission" ? (
              "Waiting for microphone access…"
            ) : (
              "Transcribing with Gemini…"
            )}
          </div>
        )}
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <textarea
            ref={composer}
            aria-label="Message Genie"
            placeholder="Ask Genie for a meal…"
            rows={1}
            maxLength={2000}
            readOnly={dictating}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <button
            type="button"
            className={"icon mic" + (recording ? " recording" : "")}
            disabled={busy && !dictating}
            title="Record up to 30 seconds. Audio goes to Gemini for transcription. Review before sending."
            aria-label={
              recording
                ? "Stop recording"
                : dictating
                  ? "Cancel voice input"
                  : "Record voice message"
            }
            onClick={() => void voice.record()}
          >
            {recording ? (
              <Square fill="currentColor" />
            ) : dictating ? (
              <X />
            ) : (
              <Mic />
            )}
          </button>
          <button
            disabled={!text.trim() || busy || dictating}
            className="primary icon"
            aria-label="Send"
          >
            {streaming ? <LoaderCircle className="spin" /> : <ArrowUp />}
          </button>
        </form>
        <div className="voice-footer">
          <small>
            <ShieldCheck />
            Simulation only · Checks listed allergens only
          </small>
          {voice.available && (
            <label>
              <input
                type="checkbox"
                checked={voice.speak}
                onChange={(e) => voice.setSpeak(e.currentTarget.checked)}
              />
              Speak replies
            </label>
          )}
        </div>
      </div>
    </div>
  );
}
