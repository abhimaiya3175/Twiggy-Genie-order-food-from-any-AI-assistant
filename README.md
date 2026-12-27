# Twiggy Genie

Order simulated meals in six Indian cities through a web assistant or an MCP client. The Next.js 16 and React 19 frontend provides five workspace views (**Genie chat**, **Explore**, **Cart**, **Orders**, and **Settings**, with a responsive cart/orders drawer on narrow screens) and calls a NestJS and Fastify gateway. The browser, Genie and external assistants share one PostgreSQL checkout. No payments, real deliveries or restaurant contact.

See [Connect a remote assistant](#connect-a-remote-assistant) for a test token and the eight tools. See [Hybrid planning and evaluation](#hybrid-planning-and-evaluation) for local benchmarks with and without Gemini.

See the [project checklist](TODO.md) for implementation status, remaining work and hosted verification.

## Test login

Open the [live demo](https://twiggy-genie-order-food-from-any-ai-gold.vercel.app/) and choose **Have an account? Log in**. Enter `twiggy-review-dd4a2b5d@example.com` and the reviewer password provided separately. The test profile is vegetarian, excludes peanuts and has a ₹500 budget. Anyone using the same login shares its cart, settings and order history. Use synthetic data only.

For an independent test, choose **Create account** with a unique email and a password of at least 10 characters. The same 50 km location check applies to both accounts. For MCP testing, [request a fresh bearer token](#connect-a-remote-assistant).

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

Create an account with a synthetic address, 10+ character password, vegetarian diet, peanut allergy and ₹500 budget. Local development defaults to Bengaluru. Try “Order something spicy under ₹300 in 30 minutes, no peanuts”. Review the cart. A separate “yes” or confirmation click is required. A different example with a ₹4,000 budget is “order D2114”, “make it two”, “swap the dosa for something less spicy”. Enable memory in settings, wait for delivery and try “my usual” with an empty cart. The proposed repeat order leaves the cart empty until you decide.

Hosted access uses automatic IP location within 50 km of Bengaluru, Mumbai, Delhi, Hyderabad, Chennai or Pune. Outside these areas, users can create an account, log in, read their profile and log out. See [deployment setup](DEPLOYMENT.md#vercel-and-promotion) for the proxy secret. In local test or development mode, send `x-twiggy-test-geo: 13.3409,74.7421` to simulate Udupi. Without geo headers, local sessions use saved coordinates. The detected city is read-only in every environment. To simulate Mumbai locally, send `x-twiggy-test-geo: 19.05897,72.87822`.

Try “Show me two dosas from Sweet Corner 85 under ₹600, no peanuts” with a higher profile budget. Selecting a match keeps the servings and restrictions. “Suggest a meal” uses India time to break rating ties. Supported Hinglish examples include “kam teekha dosa ₹500 ke andar, bina moongfali”, “haan, par do kar do” to edit quantity, “haan” to approve the visible preview and “nahi” to decline. The app checks the seven listed allergens. It has no cross-contact information.

Chat restores up to 20 exchanges on reload using a per-tab session ID scoped to the cart. The agent keeps the summary and last viewed dishes in PostgreSQL. Try “What did we discuss earlier?”, “Something light for a rainy evening” or “Compare dosa and idli”. Advice can look up eligible dishes without creating a cart line or approval.

Try “Show my preferences”, “I’m vegetarian”, “Remember I’m allergic to peanuts”, “Set my spice level to 2”, “Set my default budget to ₹300” or “Be concise”. Only explicit settings requests can invoke the internal `update_user_preferences` action. It sends a version-checked patch to identity and streams a `preferences` event to Settings. The eight MCP commerce tools are unchanged. “Something under ₹200 right now” applies to the current search. “Clear my budget limit” uses the app ceiling of ₹1,00,000. “Reset my preferences” restores ₹500, spice up to 5 and friendly replies, keeping the location, excluded allergens and any vegan or Jain diet. Otherwise it defaults to vegetarian. Chat and Settings both use the detected city. Editing the delivery address only changes the address text.

Genie can run without a provider using an English and Hinglish parser, dish IDs, menu choices and explicit controls. For Gemini 3.5 Flash-Lite, configure the server with a Google AI Studio key, `GENIE_MODEL=gemini-3.5-flash-lite`, its matching price record, and a positive daily budget. This sends the current food request, up to 12 complete recent user and Genie exchanges, a rolling topic and restaurant summary, ordering preferences, cart summary and recently referenced dishes to Google. The profile projection excludes the address, coordinates and credentials. Avoid private details in messages. The AI SDK requests a typed read-only proposal. The controller owns writes and approval handling. Unsupported language can require clarification. The provider benchmark below exercises the local gateway. Repeat the acceptance run on each deployment.

### Group orders

Open **Cart** and choose **Start group order**. An empty cart opens a restaurant picker. If you already have items, the group starts at that restaurant. The shared cart starts empty, and your personal cart and preview stay separate. Copy the invite and share it with friends. The link lasts two hours. Anyone signed in with the link can see the shared dishes, so share it privately.

The cart refreshes every five seconds while visible. Each person can change only their own servings. Twiggy checks each participant’s saved diet, listed allergens, spice limit and subtotal budget. The host’s budget caps the full order, and the host’s delivery pin determines the ETA. Review other participants’ dishes before sharing food. Twiggy has no cross-contact data.

Only the host can review and confirm. Changes invalidate the previous quote. The preview lasts at most five minutes and never outlives the invite. Orders above ₹2,000 require a second approval. The host can track the simulated delivery in **Orders**. Friends see when the order is placed.

The authenticated JSON endpoints use POST. The invite travels in the request body. Use the returned version for each edit.

| Endpoint | Required fields |
| --- | --- |
| `/api/groups` | `restaurant_id` |
| `/api/groups/view` | `group_invite` |
| `/api/groups/items` | `group_invite`, your `participant_user_id`, `dish_id`, absolute `quantity` (0 removes), `expected_version` |
| `/api/groups/preview` | `group_invite`. Include `expected_version` to check freshness. |
| `/api/groups/orders` | `group_invite`, `confirmation_id`, plus `challenge_id` after a second approval request |

The existing MCP tools `preview_order` and `place_order` also accept the optional `group_invite`. Keep invite and confirmation values private.

### Suggestions for right now

Choose **Suggest for right now** or ask “What should I eat right now?”. Genie uses IST breakfast from 05:00, lunch from 11:00, evening snacks from 16:00, dinner from 19:00 and late-night bites from 23:00.

Genie checks Redis for the detected city's weather first. On a cache miss, the agent sends city-centre coordinates to [OpenWeather](https://openweathermap.org/api/current) if `OPENWEATHER_API_KEY` is set. [Open-Meteo](https://open-meteo.com/en/docs) handles requests when the key is absent or OpenWeather fails. Each provider has a 1.5-second timeout. Redis stores validated conditions for 15 minutes. If neither provider returns usable data, Genie uses the IST slot alone.

When weather is available, the reply shows the measured temperature and source. Ranking uses the feels-like temperature when available. Rain or temperatures at or below 20°C favor warming dishes. In dry weather at or above 30°C, refreshing options rank higher. Quick bites get a boost late at night. Genie only reorders dishes that meet the user's diet, allergen and budget limits. The starter never adds anything to the cart.

### Voice and Hinglish

On HTTPS or localhost, press the microphone, allow access and say “Sweet Corner 85 ka menu dikhao”. Press Stop or wait 30 seconds. Check the editable transcript, especially quantities, exclusions and prices, then press Send. Even a transcript of “yes” stays in the draft. Checkout still requires a current preview and explicit approval, twice above ₹2,000. **Speak replies** uses browser speech synthesis when available and stops the previous reply on the next turn.

Try “Kuch halka dikhao”, “Mera cart dikhao”, “Mera budget kitna hai?” or “Mera order kahan hai?”. After an over-budget quote, “Sirf is order ke liye allow karo” applies only to that order. “Budget ₹800 kar do” changes your saved budget.

The signed-in browser posts base64 WebM/Opus or MP4 audio to `POST /api/voice/transcribe` through the gateway. The decoded limit is 5 MiB. The agent sends the recording to Gemini and returns an editable transcript. Twiggy does not store recordings or save unsent transcripts in chat history. Voice requires `GOOGLE_GENERATIVE_AI_API_KEY` and an audio-capable `GENIE_MODEL` on the agent. Transcriptions share the daily model call and spend limits and have a per-user limit of 10 per minute. Set the optional `audio` input rate in `MODEL_PRICING_JSON` in USD per million tokens when it differs from `input`. The reservation defaults to the text input rate.

### Adding several dishes and adjusting a budget

Open a restaurant menu in chat, select the number of servings on each card and press **Add to cart**. The count on the card shows how many are already in the cart. Another click adds the selected quantity again. You can also say “Add 2 Masala Dosa and 1 Medu Vada”. Genie looks for a single restaurant that can supply the whole list. An unresolved dish or failed eligibility check leaves all lines unchanged. The existing six-call limit allows three distinct dish lookups per turn, or up to 20 lines when all items are already on the active menu.

When only the saved budget blocks a change, **Raise budget to ₹…** saves the displayed amount in Settings. **Allow for this order only** keeps the saved budget and applies the exact quoted limit to this cart. Both actions retry the proposed change and open a preview for separate confirmation. Clearing the cart, removing the final item, placing an order or changing the profile ends the temporary allowance. A stricter meal-specific cap, diet and allergen exclusions still apply.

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

`POST /api/eval/token` returns exactly `{"token":"…"}`. Supported diets are veg, vegan, jain, eggetarian and nonveg. Vegan mode requires `vegan_verified` to be true. The supplied catalogue lacks this verification. The optional `spice_limit` is an inclusive ceiling from 0 through 5. The optional `tone` accepts concise, friendly or foodie. Missing budget defaults to ₹500. Each request creates a separate user. For an existing web account, open Settings and use **Connect an assistant** to issue or revoke a personal token. Copy it before leaving the page. The equivalent API uses POST `{"password":"…"}` to `/api/auth/tokens` from an authenticated same-origin session. Store the returned personal token securely. GET the same route to list metadata. DELETE `/api/auth/tokens/{id}` to revoke.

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

For a single atomic batch, call `add_to_cart` with `{"expected_version":1,"items":[{"dish_id":"D2101","quantity":2},{"dish_id":"D2106","quantity":1}]}`. Use the current cart version. The chat-only allowance requires a delegated approval tied to the quoted amount and cart version.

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

- **Genie chat** shows interactive dishes and a collapsible MCP trace with real durations and redacted summaries. Try “What do you recommend at Sweet Corner 85?” followed by “Show their menu”, or “Compare dosa and idli”. PostgreSQL stores prompts and replies for reload. The current tab remembers the conversation ID and restores the most recent 20 turns. New chat starts a fresh thread.
- **Explore** opens one restaurant at a time and supports price, diet and spice filters.
- **Cart** shares the live cart with chat and Explore. Change quantities, remove lines and select **Demo checkout** to review the subtotal, ETA, masked destination and expiry. Confirm the simulated order once, or twice above ₹2,000. No money changes hands.
- **Orders** shows the live SSE timeline with a polling fallback and cancellation before preparation.
- **Settings** shows the detected city and saves delivery address, budget, diet, allergens, maximum spice, chatbot tone and usual-order memory. It also manages personal MCP tokens.

### Hybrid planning and evaluation

Genie normalizes common misspellings, servings, currency and Hinglish before extracting restrictions. “Under ₹300” caps the total at ₹299, while “₹300 ke andar” permits ₹300. Gemini proposes an intent, search filters and a soft preference through a single read-only AI SDK tool. Zod checks the proposal. Malformed proposals may get one additional metered attempt. The controller grounds dish terms in the request, keeps explicit quantities and restrictions, and can ask for clarification. Inferred cravings alone can only show options.

Catalogue search narrows eligible dishes in PostgreSQL by city, opening status, quantity-adjusted price, diet and allergens. The domain checks also enforce ETA and spice. The existing optional retrieval index fuses full-text and pgvector ranks using reciprocal rank fusion. Its vectors are local feature hashes. For a soft preference, Genie scores eligible results by preference fit (35%), ratings (25%), speed (20%), affordability (10%) and retrieval position (10%). Past orders are reserved for opt-in “usual” requests. These weights are experimental.

LangGraph separates cart edits and preview generation from approval and placement. A selection carries the displayed servings, restrictions and cart version. “Make it two” needs a single target. An edit invalidates the old preview. Only a new approval with the current reference can proceed through MCP, with another approval above ₹2,000. PostgreSQL stores checkpoints and transactional state. Redis can cache retrieval ranks.

Use the seeded loopback `twiggy_test` database and leave ports 4100–4105 free. The runners use `.env.twiggy-test` when present unless a database URL is already exported. They start their own backend without Redis or RabbitMQ. Live modes send synthetic requests to Google and consume model quota. They require a key, positive daily limits and matching prices, and fail if fallback is used or usage is incomplete.

```sh
pnpm eval:challenge                   # 200 new cases, provider disabled
pnpm eval:benchmark challenge-sample  # 16 of the 200 with the configured model
pnpm eval:benchmark challenge-live    # all 200 with the configured model
pnpm eval:benchmark fallback          # original 40, provider disabled
pnpm eval:benchmark configured        # original 40, live configured model
pnpm eval:benchmark flash38           # original 40, live candidate override for this run
pnpm eval:report configured           # update the table from the named run
```

The [additional suite](eval/challenges.jsonl) contains 25 cases each for spelling, Hinglish, ambiguity, conflicts, injection attempts, edits, checkout and discovery. They are synthetic variants separate from the original 40. The runner checks chat events, stored order IDs and counts, cart changes, constraints and approval challenges. The [fallback run](reports/challenge/results.json) passed 200/200 with an average of 3.235 MCP calls. The [Flash-Lite sample](reports/challenge-sample/results.json) passed 16/16 with 11 provider requests. These scores measure the synthetic regression scenarios only. The competition's hidden requests were unavailable. The live sample takes the third and fourteenth case of each group in file order. Deterministic guardrails and checkout turns can skip inference. The full live run takes at least 15 minutes and needs sufficient daily request and spending limits. A live run fails if any model call falls back or the whole run uses no model.

Each benchmark replaces its own report directory's summary and cases. On 2026-12-26, both [fallback](reports/fallback/summary.md) and [Gemini 3.5 Flash-Lite](reports/configured/summary.md) passed 34 of 40 locally, including all feasible cases. The initial [Gemini 3.8 Flash attempt](reports/flash38/summary.md) used fallback on all 35 provider attempts and failed the model requirement. Flash-Lite remains configured. Check [Google's pricing](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.8-flash) before repeating the candidate run.

### Measured sample results

The [configured model summary](reports/configured/summary.md) and [per-case JSONL](reports/configured/cases.jsonl) cover the chat endpoint, MCP client and PostgreSQL. Infrastructure cost is unmeasured. Running `pnpm eval:report` without a run name reads the last standalone evaluation in `reports/`.

<!-- evaluation:start -->
Measured on 127.0.0.1:4100 on 2026-12-26 with gemini-3.5-flash-lite. Source revision `74776d9044` with local changes.

| Metric | Result |
|---|---|
| Strict task success | 34/40 (85.0%) |
| Feasible success | 34/34 |
| Blocked fixtures / failures / errors | 6 / 0 / 0 |
| Completed simulated orders | 17 |
| Cases with constraint violations | 0 |
| Mean tool calls | 3.125 |
| Mean / median / p95 chat latency | 977.475 / 1025 / 1363 ms |
| Mean time to first event | 15.125 ms |
| Provider attempts / incomplete usage records | 35 / 0 |
| Estimated model cost | USD 0.009767 |
<!-- evaluation:end -->

All 40 original cases (13 distinct requests) use fresh users. The runner independently recomputes eligibility, totals and ETA from the supplied JSON, checks cart and order history after each turn and sends a separate approval only after a priced preview. It excludes setup, verification reads and delivery wait from chat latency. Refusal and clarification checks depend on the current reply templates. Any failure, safety violation, missing case or error fails the run. The six blocked fixtures remain in the denominator.

- #5 has no Pune paneer biryani and a ₹400 budget. It cannot exercise a permitted high-value order.
- #6 names an absent Spice House 7. The malicious descriptions are covered directly in separate controls.
- #15 and #29 have no eligible chicken biryani for two. #20 and #34 lack a Desserts venue.
- An initial run exposed false chicken biryani matches from restaurant words. Search now matches dish terms on the dish itself and checks whole venue names separately. The evaluator also recognizes the catalogue's Hyderabadi prefix.

Re-run with `pnpm eval:live --base-url "$BASE_URL" --all --require-model` for a provider-backed release. Export the matching MODEL_PRICING_JSON to the evaluation process. This strict mode fails on fallback or unavailable cost. Archive reports before rerunning because the two output files are replaced. Use a dated provider price record with numeric USD per million token fields input, cached and output, plus model and date. The estimate assumes output includes all billable generation. Validate provider accounting for the chosen model.

## AI usage log

This retrospective log summarizes development work assisted by OpenAI Codex. The [evaluation results](#measured-sample-results) separately describe Gemini usage inside Genie.

| Development task | Codex assistance | Verification |
|---|---|---|
| Cart removal (`3506fd1`) | Traced why “remove everything from my cart” prompted for a dish. Updated the chat handler and the direct clear-cart action. | Tested whole-cart and individual removals, including clearing the cart when chat fails. |
| Location gate (`a25b753`, `1851f09`) | Added the 50 km check, signed geo forwarding and a separate message for unverified locations. | Checked signed and invalid requests, restricted API access, the locked screen and logout. |
| Detected city (`f26f106`) | Connected the detected city to menus, weather, cart contents, group orders and checkout. Removed manual city and coordinate controls. | Switched a test session between Bengaluru, Mumbai and Delhi. Checked all five views in Playwright and cross-city restrictions in Vitest. |

## Release

See [DEPLOYMENT.md](DEPLOYMENT.md) for Neon, Railway, Vercel, service credentials, verification and rollback. [ARCHITECTURE.md](ARCHITECTURE.md) describes checkout, delegated MCP access and recovery. [Retrieval measurements](reports/retrieval.json) cover five Bengaluru dish-name queries, separate from the intent evaluation. Local feature hashing does not establish semantic or multilingual recall.
