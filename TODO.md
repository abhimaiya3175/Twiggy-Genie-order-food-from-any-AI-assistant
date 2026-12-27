# Twiggy Genie checklist

Reviewed on 27 December 2026 against commit `93b63b6`, the local bonus and tracking changes, and the [project brief](problemstatement.md). Checked items have implementation or test evidence in the repository. Open items include remaining work and live checks.

## Do first

- [ ] **Verify the deployed build.** Record the Vercel and Railway revisions. Check gateway and core readiness, the agent, the broker and the seeded catalogue. Follow the [deployment guide](DEPLOYMENT.md).
- [ ] **Repeat the hosted evaluation.** Run the [smoke check](scripts/smoke.ts), [MCP Inspector](scripts/inspector.mjs) and all 40 intents against the same public URL. Use a fresh `TWIGGY_EVAL_RUN` name to preserve old results. Require model usage and matching pricing.
- [ ] **Investigate hosted failures.** Compare the [15 previously failed cases](reports/cases.jsonl) with the new run. Check model fallback, missing usage and latency. Add a regression test for each reproducible defect.
- [ ] **Publish current results.** Link the dated run and deployed revision from the [README](README.md#measured-sample-results). Keep blocked fixtures in the denominator and separate them from failures.

## Architecture and required contract

- [x] Commerce API covers restaurants, menus, carts, orders and simulated status changes. The [seed script](scripts/db.ts) uses the supplied 120 restaurants and 3,000 dishes.
- [x] [Remote MCP server](apps/gateway/mcp.ts) exposes Streamable HTTP at `/mcp` with per-user bearer authentication.
- [x] [Genie web app](apps/web/app/workspace.tsx) has chat, visible MCP activity and a synchronized cart. The [agent](apps/agent/chat.ts) calls the same MCP tools as external clients.
- [x] [POST /api/eval/token](apps/identity/api.ts) creates a fresh user from diet, allergens, city and budget and returns `{"token":"..."}`. The supported evaluation diets are `veg`, `jain`, `eggetarian` and `nonveg`.

All eight tools have [typed input and output schemas](packages/contracts/index.ts) and an [official SDK integration test](tests/contract.test.ts).

| Tool | Implemented behavior |
| --- | --- |
| `search_restaurants` | Search eligible restaurants and dishes |
| `get_menu` | Fetch one restaurant’s menu and availability |
| `add_to_cart` | Add quantities or a batch, update, replace, remove and clear |
| `view_cart` | Return items, totals, restrictions and cart version |
| `preview_order` | Validate the cart and issue a five-minute confirmation ID |
| `place_order` | Require the current user’s valid confirmation and any second approval |
| `track_order` | Return the current status and history |
| `cancel_order` | Cancel an eligible order before preparation |

## Mandatory features

### M1 · Authentication and profile

- [x] [Sign up, log in and restore sessions](tests/browser.spec.ts). Save address, city, diet, allergens and default budget.
- [x] [Isolate users](tests/integration.test.ts) across carts, previews, orders, cancellation and event streams.

### M2 · Commerce API

- [x] [Filter by cuisine, diet, price, rating and ETA](packages/domain/index.ts). ETA includes preparation and distance-based travel.
- [x] Support restaurant menus, cart edits and [closed-restaurant enforcement](tests/controls.test.ts).
- [x] [Simulate the lifecycle](apps/cart/checkout.ts) from `PLACED` through `ACCEPTED`, `PREPARING` and `OUT_FOR_DELIVERY` to `DELIVERED`.

### M3 · MCP server

- [x] Discover all eight tools with MCP Inspector and exercise them with the authenticated SDK client.
- [x] Reject missing, expired, stale, reused and foreign confirmation IDs. Prevent duplicate placement on retries.

### M4 · Genie agent

- [x] [Order and edit in natural language](tests/discovery.test.ts), including multiple dishes, quantity changes, milder swaps and budget adjustments.
- [x] Ask a clarifying question when the target is ambiguous. Show an itemized preview and require a separate explicit approval before placement.

### M5 · Code-level guardrails

- [x] Enforce diet and listed allergen exclusions during cart edits and checkout. Reject the entire batch if any item fails.
- [x] Require a second approval above ₹2,000. A budget exception never counts as order confirmation.
- [x] [Test all eight injected descriptions](tests/controls.test.ts) and exclude restaurant instructions from tool results.

### M6 · Evaluations

- [x] [Run all 40 sample intents](scripts/eval.ts), exceeding the required 25. Report success, violations, calls, latency and estimated cost in the README.

| Saved run | Passed | Blocked | Failed | Violations | Mean calls | Mean chat latency | Model cost |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Local Gemini](reports/configured/summary.md) | 34/40 | 6 | 0 | 0 | 3.125 | 977 ms | $0.009767 |
| [Hosted Gemini and fallback](reports/summary.md) | 19/40 | 6 | 15 | 0 | 1.925 | 15,318 ms | Unknown |

Both reports predate the reviewed revision. Cases 5, 6, 15, 20, 29 and 34 have [documented dataset or budget conflicts](README.md#measured-sample-results). The 15 hosted failures are public sample cases. The competition’s 15 hidden tasks are separate and unmeasured.

## Good-to-have features

- [x] **G1** · Stream tool activity with timings and show an expandable [chat trace](apps/web/app/chat.tsx).
- [ ] **G1** · Stream reply text as it becomes available. The agent currently assembles the full reply before sending text chunks. Test that the browser receives useful text before completion.
- [x] **G2** · Offer an opt-in “my usual” from recent completed deliveries, rechecking current restrictions before preview.
- [x] **G3** · Push live order updates into chat over [SSE](apps/gateway/api.ts) with polling recovery.
- [x] **G3** · [Verify the chat reply badge](tests/browser.spec.ts) follows each SSE state through delivery without polling. [Check the complete event history](tests/recovery.test.ts).

## Bonus features

- [x] **Contextual suggestions** · [Rank eligible picks](apps/agent/context.ts) using five IST slots and city weather. [Test the 15-minute cache, optional OpenWeather, Open-Meteo fallback and time-only suggestions](tests/context.test.ts).
- [x] **Hinglish** · [Test natural replies](tests/discovery.test.ts) for discovery, menu browsing, cart edits, budget questions, overrides, checkout and tracking.
- [x] **Voice ordering** · [Record and review voice drafts](tests/redesign.spec.ts), keep checkout approvals explicit and optionally speak new replies. [Test Gemini request formatting, limits and errors](tests/voice.test.ts).
- [ ] **Live voice check** · Test WebM and MP4 with real microphones and the deployed Gemini model. Check transcribed names, quantities, ₹ amounts and allergen exclusions before sending.
- [x] **Group orders** · [Test two-hour invite links, participant edits, individual dietary restrictions and host-only checkout](tests/groups.test.ts). [Verify the shared cart in two browser sessions](tests/redesign.spec.ts).
- [ ] **Hosted group and weather checks** · Apply [migration 003 and the updated grants](DEPLOYMENT.md#neon), then check invite sharing and live city forecasts on the deployed build.
- [ ] **Live demonstration** · Show a working bonus feature on the public deployment. Start with time-of-day suggestions.
