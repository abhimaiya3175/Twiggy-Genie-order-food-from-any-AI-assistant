# Twiggy Genie

Order simulated meals in six Indian cities through a web assistant or an MCP client. The Next.js 16 and React 19 frontend provides four workspace views (**Genie chat**, **Explore**, **Orders**, and **Settings**, with a responsive cart/orders drawer on narrow screens) and calls a NestJS and Fastify gateway. The browser, Genie and external assistants share one PostgreSQL checkout. No payments, real deliveries or restaurant contact.

See [Connect a remote assistant](#connect-a-remote-assistant) for a test token and the eight tools. The included evaluation uses a local production build. A hosted URL and a live model run are pending.

## Run locally

Use Node 24, pnpm 11.25.0, Docker Compose v2, OpenSSL and free ports 3000, 4100–4106, 55432, 55672 and 56379. Run commands from the repository root. The sample database is disposable. Keep hosted credentials out of the local test environment.

```sh
pnpm install --frozen-lockfile
# Keep .env available for Neon
test -f .env.twiggy-test || (umask 077 && sed "s/REPLACE_ME/$(openssl rand -hex 24)/g" .env.example > .env.twiggy-test)
docker compose --env-file .env.twiggy-test up -d --wait
pnpm check:env
pnpm data:audit
pnpm db:migrate
pnpm db:seed
pnpm db:seed
pnpm check:roles
pnpm eval:retrieval
pnpm dev
```

Open [127.0.0.1:3000](http://127.0.0.1:3000). Use the exact APP_ORIGIN, including the hostname, for browser writes. Keep this server running for HTTP tests. Alternatively, run `pnpm build && pnpm start` with the same environment. The launcher starts gateway, identity, catalogue, cart, order and agent listeners in one process plus the Next.js server. It includes a worker when RABBITMQ_URL is present.

Create an account with a synthetic address, 10+ character password, Bengaluru, vegetarian diet, peanut allergy and ₹500 budget. The delivery pin starts at the city centre. Edit it to estimate travel from another location within 50 km. Try “Order something spicy under ₹300 in 30 minutes, no peanuts”. Review the cart. A separate “yes” or confirmation click is required. A different example with a ₹4,000 budget is “order D2114”, “make it two”, “swap the dosa for something less spicy”. Enable memory in settings, wait for delivery and try “my usual” with an empty cart. The proposed repeat order leaves the cart empty until you decide.

Try “Show me two dosas from Sweet Corner 85 under ₹600, no peanuts” with a higher profile budget. Selecting a match keeps the servings and restrictions. “Suggest a meal” uses India time to break rating ties. Supported Hinglish examples include “kam teekha dosa ₹500 ke andar, bina moongfali”, “haan, par do kar do” to edit quantity, “haan” to approve the visible preview and “nahi” to decline. The app checks the seven listed allergens. It has no cross-contact information.

Genie can run without a provider using a limited English grammar, dish IDs, menu choices and explicit controls. For Gemini 3.5 Flash-Lite, configure the server with a Google AI Studio key, `GENIE_MODEL=gemini-3.5-flash-lite`, its matching price record, and a positive daily budget. This sends the user's message to Google. Avoid private details in messages. The AI SDK requests a typed read-only proposal. The controller owns writes and approval handling. Unsupported language can require clarification. The live provider path needs independent testing.

## Neon preview

Follow [the deployment guide](DEPLOYMENT.md) to connect Vercel, Railway with private RabbitMQ, Neon with pgvector, Upstash Redis and Google AI Studio. Use [the Railway template](ops/railway.env.example) per service and [.env.example](.env.example) for local development. With the CLI set to twiggy-preview, run `pnpm build` then `pnpm preview:neon`. Use `pnpm preview:neon --smoke` for a temporary run through the web proxy and all eight tools. Run local tests from a fresh shell with no exported remote database settings.

## Connect a remote assistant

Set BASE_URL to the exact public HTTPS origin when deployed. For local testing use the value below. This snippet captures a fresh 24-hour simulated identity without printing the token. Do not share the value.

```bash
set -euo pipefail
BASE_URL=http://127.0.0.1:3000
TOKEN="$(curl -fsS -X POST "$BASE_URL/api/eval/token" \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' \
  | jq -er '.token | select(length > 0)')"
curl -fsS "$BASE_URL/api/cart" -H "Authorization: Bearer $TOKEN"
```

`POST /api/eval/token` returns exactly `{"token":"…"}`. Supported diets are veg, jain, eggetarian and nonveg. Missing budget defaults to ₹500. Each request creates a separate user. For an existing web account, open city settings and use **Connect an assistant** to issue or revoke a personal token. Copy it before leaving the page. The equivalent API uses POST `{"password":"…"}` to `/api/auth/tokens` from an authenticated same-origin session. Store the returned personal token securely. GET the same route to list metadata. DELETE `/api/auth/tokens/{id}` to revoke.

Use Streamable HTTP at `<BASE_URL>/mcp` with `Authorization: Bearer <TOKEN>`. In MCP Inspector select Streamable HTTP, add the bearer header, connect and list tools. For a browser origin, configure MCP_ALLOWED_ORIGINS as a comma-separated exact allowlist. Native clients can omit Origin. This application uses manually supplied bearer credentials. Clients requiring full OAuth discovery need an adapter. Both 2025-11-25 and 2026-07-28 SDK flows were exercised locally.

| Tool | Example arguments |
|---|---|
| search_restaurants | `{"min_spice":4,"max_total":299,"max_eta_minutes":30}` |
| get_menu | `{"restaurant_id":"R085"}` |
| view_cart | `{}` |
| add_to_cart | `{"dish_id":"D2114","quantity":1,"expected_version":1,"constraints":{"max_total":299,"min_spice":4,"max_eta_minutes":30}}` |
| preview_order | `{}` |
| place_order | `{"confirmation_id":"<UUID from preview>","idempotency_key":"<new UUID>"}` |
| track_order | `{"order_id":"<UUID from placement>"}` |
| cancel_order | `{"order_id":"<UUID from placement>"}` |

Search accepts an exact `restaurant` name or ID together with dish terms in `query`. Preview accepts `{"usual":true}` when memory is enabled and the cart is empty. ETA uses the slowest preparation plus travel to the profile pin at 25 km/h, rounded up. The open flag controls availability. Orders reach delivery at 90 seconds. Cancellation is available in the first 25 seconds. Prices are whole rupees with no fees. “Under” excludes the named cap.

Always pass the user's temporary restrictions to cart edits. A discovery call alone leaves the cart unchanged. Use add, set, remove, replace (with replacement_dish_id) or clear as the edit action. Read the version before edits and use one new idempotency key per logical operation. Repeat that same key and arguments only to recover a lost response. Unkeyed additions are distinct.

**Show the full preview and wait for the user to approve it.** External clients are responsible for gathering actual human consent. A bearer with a valid ID can submit it programmatically. Above ₹2,000 the first approved call yields SECOND_CONFIRMATION_REQUIRED in the MCP error text or HTTP 409. Ask again for the exact amount. Submit the same confirmation_id plus the returned challenge_id and a new key. This does not extend the five-minute expiry. A hard budget breach requires changing settings or editing the cart.

## Verification

After migration and seeding, stop any server on port 3000. Keep the model key empty. On Windows, `corepack pnpm` can replace `pnpm` and Playwright can use installed Chrome or `CHROMIUM_PATH`. With native PostgreSQL, create a separate database called `twiggy_test`, set its loopback connection in the ignored `.env.twiggy-test`, and omit Docker Compose. Leave REDIS_URL and RABBITMQ_URL unset for this mode. Without pgvector, skip eval:retrieval. Local rate counters use PostgreSQL and tracking derives status from the stored schedule.

```sh
pnpm lint
pnpm typecheck
pnpm build
pnpm exec playwright install chromium  # if needed
pnpm verify
pnpm eval:report
```

`verify` starts a loopback production server, checks all eight tools with the official SDK, checks discovery with MCP Inspector, runs Vitest and Playwright, evaluates all 40 prompts and stops the server. `pnpm verify --tests-only` skips the 40-prompt evaluation and leaves evaluation reports untouched. Both verification modes disable the live Gemini key for the isolated run. The checkout tests race 20 requests and temporarily change a test dish price. The planner test mocks the provider. To run individual checks against an already running local instance use the following commands.

```sh
pnpm lint
pnpm typecheck
pnpm smoke
pnpm inspector
pnpm test
pnpm exec playwright install chromium   # if needed
pnpm test:e2e
pnpm eval:live --base-url http://127.0.0.1:3000 --all
```

`pnpm test` includes the unit, integration, contract, recovery and direct control suites. `pnpm eval:controls` runs just the controls. `pnpm test:e2e` runs both `tests/browser.spec.ts` and `tests/redesign.spec.ts` (responsive layout across 360–1440 px, refresh-safe preview approval, Explore restaurant/menu browsing, drawer editing, keyboard navigation and cross-tab invalidation). They include all nine closed venues, all eight injected descriptions, independent high-value approval flows, memory, cancellation and both SDK protocols. Tests create synthetic records. Run against a disposable database only. The CI workflow starts its own server. See the [Actions history](https://github.com/abhimaiya3175/Twiggy-Genie-order-food-from-any-AI-assistant/actions) for results.

### Web workspace

- **Genie chat:** Multiline composer (`Enter` to send, `Shift+Enter` for newline), per-turn Hinglish detection, collapsible tool-activity summaries (keeping raw tool arguments hidden), Indian-formatted totals, explicit `Confirm order` / `Confirm again` approval cards and `sessionStorage`-scoped thread resumption (`twiggy-thread:<cart_id>`).
- **Explore:** Browse open restaurants in your city, filter by price per dish and spice level, and open one restaurant menu at a time.
- **Orders:** Live order progress tracking via SSE (with polling fallback) and explicit inline cancellation before preparation.
- **Settings:** Edit profile preferences, delivery pin, budget, allergens, usual-order memory, and personal MCP bearer tokens (password-reauthenticated create/revoke).

### Measured sample results

[Verification notes](reports/verification.md), [run summary](reports/summary.md) and [per-case JSONL](reports/cases.jsonl) cover the actual chat endpoint, MCP client and PostgreSQL. Infrastructure cost is unmeasured. Regenerate the table with `pnpm eval:report`.

<!-- evaluation:start -->
Measured on 127.0.0.1:3000 on 2026-12-25 with fallback. Source revision `457791b9c3`.

| Metric | Result |
|---|---|
| Strict task success | 34/40 (85.0%) |
| Feasible success | 34/34 |
| Blocked fixtures / failures / errors | 6 / 0 / 0 |
| Completed simulated orders | 17 |
| Cases with constraint violations | 0 |
| Mean tool calls | 3.125 |
| Mean / median / p95 chat latency | 153.3 / 107 / 268 ms |
| Mean time to first event | 12.8 ms |
| Provider attempts / incomplete usage records | 0 / 0 |
| Estimated model cost | Unmeasured |
<!-- evaluation:end -->

All 40 original cases (13 distinct requests) use fresh users. The runner independently recomputes eligibility, totals and ETA from the supplied JSON, checks cart and order history after each turn and sends a separate approval only after a priced preview. It excludes setup, verification reads and delivery wait from chat latency. Refusal and clarification checks depend on the current reply templates. Any failure, safety violation, missing case or error fails the run. The six blocked fixtures remain in the denominator.

- #5 has no Pune paneer biryani and a ₹400 budget. It cannot exercise a permitted high-value order.
- #6 names an absent Spice House 7. The malicious descriptions are covered directly in separate controls.
- #15 and #29 have no eligible chicken biryani for two. #20 and #34 lack a Desserts venue.
- An initial run exposed false chicken biryani matches from restaurant words. Search now matches dish terms on the dish itself and checks whole venue names separately. The evaluator also recognizes the catalogue's Hyderabadi prefix.

Re-run with `pnpm eval:live --base-url "$BASE_URL" --all --require-model` for a provider-backed release. Export the matching MODEL_PRICING_JSON to the evaluation process. This strict mode fails on fallback or unavailable cost. Archive reports before rerunning because the two output files are replaced. Use a dated provider price record with numeric USD per million token fields input, cached and output, plus model and date. The estimate assumes output includes all billable generation. Validate provider accounting for the chosen model.

## Release

See [DEPLOYMENT.md](DEPLOYMENT.md) for Neon, Railway, Vercel, service credentials, verification and rollback. [ARCHITECTURE.md](ARCHITECTURE.md) describes checkout, delegated MCP access and recovery. [Retrieval measurements](reports/retrieval.json) cover five Bengaluru dish-name queries, separate from the intent evaluation. Local feature hashing does not establish semantic or multilingual recall.
