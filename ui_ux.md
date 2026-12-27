# Twiggy Genie — End-to-End UI & UX Architecture (`ui_ux.md`)

> Current frontend specification derived directly from `apps/web/app/*` and `packages/contracts/index.ts`. The web app is a single-route Next.js 16 / React 19 App Router shell (`apps/web/app/page.tsx`) rendering an authenticated multi-view workspace (`Genie chat`, `Explore`, `Cart`, `Orders`, `Settings`) with a responsive desktop sidebar, dedicated Cart + Order summary layout, mobile bottom-sheet drawer, hash-routed group ordering, and optional Gemini voice input.

---

## 1. File & Component Inventory

| File | Responsibility |
|---|---|
| `apps/web/app/layout.tsx` | Loads `@fontsource-variable/dm-sans`, `style.css`, viewport config (`viewportFit: "cover"`, `interactiveWidget: "resizes-content"`), and page metadata. |
| `apps/web/app/icon.svg` | Inline app favicon (`#143D2B` rounded square, `#ddf59b` bowl, white sparkles). |
| `apps/web/app/page.tsx` | Server Component reading only `(await cookies()).has("twiggy")` as a boot hint; passes `hasSession` to `<Workspace />`. Identity service still validates every request. |
| `apps/web/app/workspace.tsx` | Top-level client shell: boot hydration, session/logout/cancel/demo modals, 5-tab `<nav>`, desktop `<aside>`, mobile bottom bar & sheet, `BroadcastChannel` sync, SSE `Watch` workers, and `#group=<token>` invite routing. |
| `apps/web/app/profile.tsx` | Unauthenticated `<Welcome />` split screen (Create Account / Log In), shared `<Fields />` form (diet, budget, spice limit, tone, 7 allergen chips, memory, city, address, collapsible lat/lng pin), `<Settings />`, and `<AccessTokens />` (MCP bearer lifecycle). |
| `apps/web/app/chat.tsx` | `<Chat />` panel: header + live preference summary line, intro hero + 9 quick prompts, conversation log, collapsible `<ToolLog />` (MCP activity), inline budget-option pills, dish/replacement cards, live/past `<Review />`, auto-growing composer, voice recorder UI, and optional TTS toggle. |
| `apps/web/app/menu.tsx` | `<Explore />` restaurant search & single-venue menu browser, shared `<DishCard />` (reused in Explore, Chat picks, and Group menu). |
| `apps/web/app/checkout.tsx` | `<Lines />` / `<CartItems />`, `<Summary />` (Cart view sticky order receipt), `<Countdown />`, `<Review />` (preview + confirmation + second-approval state), `<CartPanel />`, `<OrderCard />`, and `<Orders />`. |
| `apps/web/app/group.tsx` | Hash-invite helper `readInvite()`, `<StartGroup />` launcher (with restaurant chooser modal if cart is empty), and `<GroupPanel />` (shared cart, 5s polling, copyable invite link, per-participant items, host-only group checkout). |
| `apps/web/app/conversation.ts` | Pure SSE stream parser (`streamTurn`), turn event reducer (`apply`), history restoration (`restore`), and TypeScript event union. |
| `apps/web/app/voice.ts` | `useVoice()` hook: 30s / 5 MB `MediaRecorder` capture, `POST /api/voice/transcribe` (Gemini), draft insertion (no auto-send), and live-only `speechSynthesis` (`en-IN`). |
| `apps/web/app/common.tsx` | Shared types, `diets`, `allergenNames`, `statuses`, `money()`, `quantity()`, `<Brand />` logo SVG, error code dictionary (`reasons` / `explain()`), `api()` fetch helper, and native `<Dialog />` modal/sheet wrapper. |
| `apps/web/app/art.tsx` | Decorative `<Feast />` inline SVG used on the Welcome hero and empty Chat intro. |
| `apps/web/app/style.css` | Complete design system, layout grids, container queries, responsive breakpoints, and reduced-motion rules (2,074 lines, vanilla CSS). |

---

## 2. Design System & Visual Tokens (`style.css`)

### 2.1 Color Palette

| Token / Use | Hex / Value | Where Used |
|---|---|---|
| `--green` | `#143d2b` | Primary buttons, headings, brand, hero background, user chat bubble, mobile bar, active cart badge |
| `--ink` | `#192f25` | Body text, chat reply text, receipt values |
| `--muted` | `#59695f` | Secondary text, metadata, captions, placeholders (`#717a74`) |
| `--paper` | `#faf9f6` | App background, secondary surfaces, prompt tiles, group member cards |
| `--edge` | `#e6e3dc` | Card borders, header/divider rules, list separators |
| `--line` | `#c8d0c9` | Input, select, button, and chip borders |
| `--mint` | `#edf6ec` | Badges, empty-state icon discs, quiet button hover, speaker avatar, token reveal box |
| `--ok` | `#1e7a4c` | Veg dot, selected chips, active progress bar, focus ring border, store icon |
| `--bad` | `#b91c1c` | Alerts (`#fee2e2` bg), danger actions, non-veg dot, recording indicator |
| `--gold` | `#b45309` | Warnings (`#fef3c7` bg, `#ebb871` border), second-approval amber CTA |
| `--yellow` | `#fddd85` | Hero brand icon, underlined `today?` accent, footer shield icon |
| Accent tiles | `#ffe3d5` / `#ac4319` (`coral`), `#e0efdc` / `--ok` (`mint`), `#fcefc6` / `#91650e` (`honey`), `#fae3ee` / `#95335f` (`pink`) | Empty-chat quick prompt icon boxes |
| `--shadow` | `0 2px 5px #143d2b05, 0 8px 24px #143d2b04` | `.box` cards (`12px` radius) |

### 2.2 Typography, Sizing & Motion

- **Font:** `"DM Sans Variable", sans-serif` (bundled locally via `@fontsource-variable/dm-sans`, no CDN font fetch).
- **Scale:** Body `15px / 1.48` (`14px` at `<=620px`); `h1`: `clamp(26px, 2.5vw, 36px)` (`clamp(42px, min(4.85vw, 8vh), 92px)` in hero); `h2`: `20px`; `h3`: `17px`; `small`: `13px / 1.5`.
- **Headings:** `font-weight: 740`, `letter-spacing: -0.035em`, `text-wrap: balance`.
- **Numbers:** `.price` uses `white-space: nowrap; flex-shrink: 0; font-variant-numeric: tabular-nums;` so rupee amounts never wrap mid-number across `360px`–`1440px`.
- **Touch targets & inputs:** Buttons/inputs/selects `min-height: 42–44px` (`50px` for `.large`); at `<=620px`, inputs and selects bump to `font-size: 16px` to prevent iOS zoom.
- **Focus & motion:** High-contrast `3px solid #bc6209` (`outline-offset: 3px`) for `:focus-visible`. Spin animation on loaders (`0.9s linear infinite`). All animations and transitions are disabled under `@media (prefers-reduced-motion: reduce)`.

---

## 3. End-to-End Application Shell & Navigation Map

```mermaid
stateDiagram-v2
    [*] --> Loading: hasSession cookie hint = true
    [*] --> Welcome: hasSession cookie hint = false

    Loading --> Workspace: GET profile + cart + orders (200)
    Loading --> Welcome: 401 UNAUTHORIZED

    state "Welcome Split Screen (/)" as Welcome {
        Signup --> Login: "Have an account? Log in"
        Login --> Signup: "New here? Create an account"
    }

    Welcome --> Workspace: POST auth/signup (201) or auth/login (200)

    state "Authenticated Workspace (5-tab header nav)" as Workspace {
        GenieChat: Genie chat (default; kept mounted with hidden)
        Explore: Explore (city restaurants -> single menu)
        Cart: Cart (solo cart + summary OR #group= invite)
        Orders: Orders (Active + Recent orders)
        Settings: Settings (prefs + pin + MCP tokens)

        GenieChat --> Explore
        GenieChat --> Cart
        GenieChat --> Orders
        GenieChat --> Settings
        Explore --> Cart
        Cart --> Orders: Demo / group order placed
        Orders --> GenieChat
        Settings --> GenieChat: Save preferences
    }

    Workspace --> DemoCheckoutDialog: Cart view -> Demo checkout
    Workspace --> MobileSheetDialog: <=960px mobile bar -> Open cart and orders
    Workspace --> CancelDialog: Cancel order button
    Workspace --> LogoutDialog: Log out (when cart count > 0)
    Workspace --> Loading: Log out confirmed (reload)
```

### 3.1 Top Header Bar (`.head-inner`, `max-width: 1490px`, `min-height: 78px`)
- **Left:** `<Brand />` SVG cloche/sparkles mark + `"Twiggy Genie"` wordmark.
- **Center (`<nav aria-label="Main">`):** 5 tab buttons (`aria-current="page"` on active):
  1. **Genie chat** (`Sparkles`) — chat view is kept mounted via `hidden={view !== "Genie chat"}` so scroll, draft text, and voice state survive tab switches.
  2. **Explore** (`Compass`)
  3. **Cart** (`ShoppingBag`) + pill badge `.cart-count` showing total unit count (`aria-label="<n> items"`).
  4. **Orders** (`ReceiptText`)
  5. **Settings** (`Settings2`)
- **Right:** City chip button (`MapPin` + city + `ChevronRight`, opens `Settings`) and icon-only **Log out** button (`LogOut`; logs out immediately if cart is empty, opens `Log out?` confirmation dialog if `count > 0`).

### 3.2 Main Grid Layout (`.layout`, `max-width: 1490px`, `height: 100dvh`)
- **Standard views (`Genie chat`, `Explore`, `Orders`, `Settings`):**
  - 2-column CSS grid: `minmax(0, 1fr) clamp(324px, 27vw, 404px)` (`gap: 24px`).
  - Left column (`.primary-view`): dismissible error alert banner (`.alert`), then active view.
  - Right column (`<aside aria-label="Cart and orders">`): `<CartPanel />` + live **Active orders** stack (hidden on `Orders` view unless inside mobile drawer).
- **Cart view (`.layout.cart-view`):**
  - Single-column full-width container (`.cart-page`, `max-width: 760px`).
  - **When personal cart has items and no active `#group=` invite (`>=920px`):** switches to `.cart-page.with-summary` (`max-width: 1080px`, `grid-template-columns: minmax(0, 1fr) clamp(310px, 30vw, 360px)`) placing the sticky **Order summary** receipt card in column 2 alongside editable cart lines in column 1 and active orders below column 1.

---

## 4. Screen-by-Screen Layout & Interaction Details

### 4.1 Loading Screen
- Centered `<Brand />` filling `min-height: 100dvh`. Shown only when SSR cookie hint `twiggy` is present while `boot()` verifies the session. Zero blind `401` fetches for unauthenticated visitors.

### 4.2 Unauthenticated Welcome Screen (`Welcome`, `profile.tsx`)
- **Desktop grid:** `47%` sticky full-height forest-green hero (`--green`) with concentric ring pseudo-elements (`::before`/`::after`) | `53%` centered white card form (`max-width: 552px`).
- **Hero panel:** White `<Brand />` with `--yellow` icon, headline *"What are you craving today?"* (curved yellow underline on `today?`), subtitle, `<Feast />` SVG, footer (`Simulated orders only · 6 cities · 120 restaurants`).
- **Form panel:** Toggles between **Create your account** (default) and **Welcome back** (Log in):
  - `Email` (`autoComplete="email"`), `Password` with show/hide toggle (`Eye` / `EyeOff`, `minLength={10}`).
  - Signup additionally renders **Location** (`City` dropdown, `Delivery address`, collapsible `Delivery pin` `<details>` with `Latitude`/`Longitude` defaulted to selected city centre and validated within 50 km) and **Food preferences** (`Diet` dropdown including `Vegan` with catalogue disclaimer warning, `Budget (₹)`, 7 selectable allergen pill chips: `Peanut`, `Tree nut`, `Dairy`, `Soy`, `Egg`, `Shellfish`, `Gluten`, and `Remember my usual from past deliveries` checkbox).
  - Inline `[role="alert"]` banner on failure, primary `.large` CTA with spinner while busy, underlined toggle button at bottom.

### 4.3 Genie Chat (`Chat`, `chat.tsx`)
Three stacked flex regions inside `.chat.box` (`overflow: hidden`):

1. **Chat Header (`.chat-header`):**
   - Top row: `Genie chat` heading + `New chat` button (clears state & removes `sessionStorage["twiggy-thread:<cart_id>"]`).
   - Profile summary strip (`.profile-line`): `city · diet · [Spice ≤ X/5] · Avoid <allergens> | No exclusions · ₹<budget> budget | No personal budget cap · Edit` link button (opens `Settings`).
2. **Scrollable Conversation Log (`.messages`, `role="log"`, `aria-live="polite"`):**
   - **Empty state (`.intro`):** `<Feast />` SVG, *"What are you craving?"*, subtitle, and 2-column grid of **9 quick-prompt buttons**:
     - `Browse menus` (`honey`), `Suggest for right now` (`mint`, uses IST time + OpenWeather/Open-Meteo weather context), `Suggest something light` (`mint`), `Track my order` (`coral`), `Show my preferences` (`pink`), `Something spicy under ₹300` (`coral`), `Show me dosas` (`honey`), `A light Jain lunch` (`mint`), `Dessert under ₹150` (`pink`).
   - **Active thread:** Optional `"Restored Genie replies · Recent conversation"` notice; system notices (e.g., `"Order cancelled · <venue>"`); user bubbles (`.mine`, right-aligned `--green`, automatically replacing raw `Dxxxx` codes with dish names); Genie speaker badge + indented `.answer` block containing:
     - **Collapsible `<ToolLog />` (`<details className="activity">`):** Summary shows call count and total ms / status (`Running`, `Interrupted`, `Approval needed`, `Check needed`). Expanded rows show friendly tool title, status (`Approval 1 of 2` in amber for high-value challenges), raw MCP tool name in `<code>`, and bounded `Input`/`Output` summaries (raw parameters never serialized).
     - Reply text (`<p>`, rupee values normalized via `en-IN` `money()`).
     - **Inline budget-resolution pills (`.budget-options`):** Shown on latest turn matching `cart.version` when adding exceeds personal budget — `Raise budget to ₹<total>` and `Allow for this order only`.
     - **Linked order status badge (`.chat-status`)** reflecting live updates from `orders`.
     - **Dish & replacement cards (`.picks`):** Interactive `<DishCard inChat />` with venue name, diet dot (`Veg` / `Egg` / `Non-veg`), `Jain` label, spice level, ETA, allergens, serving stepper (`1–20`), `Add to cart` / `Replace dish` button, and live `In cart: <count>` indicator. Automatically disables choices from outdated turns or other restaurants. Menu scroll position is pinned when adding items from a chat menu.
     - **Order preview card (`<Review />`):** Rendered inline when `preview_ref` is live; collapsed inside `<details> Past preview · <venue> · ₹<total>` once superseded or expired.
   - Live working status line (`LoaderCircle.spin` + `"Genie is working…"`).
3. **Composer Dock (`.compose-area`):**
   - Optional `.voice-error` alert or `.voice-state` status banner (`Waiting for microphone access…`, `Recording · 0:XX / 0:30` with red `.record-light`, `Transcribing with Gemini…`).
   - Rounded `.composer` box: auto-growing `<textarea>` (`rows={1}`, `maxHeight: min(132px, 20dvh)`, `Enter` sends, `Shift+Enter` newline, read-only while dictating), **Mic button** (30s / 5 MB capture via `MediaRecorder` in `audio/webm;codecs=opus` or `audio/mp4` at 64 kbps → `POST /api/voice/transcribe`, inserts transcript into draft for review—never auto-sends), and circular primary **Send** button (`ArrowUp` / spinner).
   - Footer (`.voice-footer`): `Simulation only · Checks listed allergens only` + optional `Speak replies` checkbox (visible only when `speechSynthesis` is supported; speaks live-observed completed turns in `en-IN`, never replays restored history).

### 4.4 Explore (`Explore`, `menu.tsx`)
- **Two-step state inside one tab** (preserving search filters & restoring focus when returning):
  1. **Restaurant List:** Heading `Explore <city>`, filter bar (`.filters`: debounced 250ms search input, `Veg only` toggle button, `Price per dish` select: `Any price` / `₹150` / `₹250` / `₹400`, `Spice level` select: `Any spice` / `No spice` / `Mild · 0–2` / `Hot · 4–5`), and list of `.venue-option.box` cards (`Store` icon disc, venue name, cuisine, star rating, earliest ETA `From X min`, `Open`/`Closed` badge, `View menu` chevron).
  2. **Single Restaurant Menu:** Sticky `.menu-heading` with `Back to restaurants` focus-restoring button, venue heading + details, independent `menuFilters` bar + `Clear filters` button, cross-contact disclaimer, closed-venue or different-restaurant warning, and `<DishCard />` list (`Add` button + `<n> in cart` label). Fetch debounced `150ms` via `GET /api/restaurants/:id/menu`.

### 4.5 Cart, Order Summary & Preview (`checkout.tsx`)
- **Cart Card (`.basket.box`, `container-type: inline-size`):**
  - Header (`.basket-heading`): `Your cart`, item count badge, and `<StartGroup />` (`Start group order` or `View group order` when an invite hash is active). Collapses to single column at `@container (max-width: 405px)`.
  - Venue row (`.basket-venue`): restaurant name (`Store` icon) + `Clear cart` button.
  - Active cart-preference pills (`.limits`): temporary `this order only` cap, `₹X limit`, diet, `Within X min`, spice range, allergen exclusions.
  - **Cart line items (`.line`):** Dish name, quantity × unit price (`en-IN`), Veg/Egg/Non-veg, Spice `X/5`, allergens, requested spice range, line total (`.price`), `− qty +` stepper (`1–20`), and trash `Remove` icon. Expands to 3-column inline grid (`minmax(0,1fr) auto 76px`) at `@container (min-width: 510px)`.
  - **Empty state:** Circular mint icon, `Your cart is empty`, CTA `Explore restaurants`.
  - **Issues & recovery:** Friendly `role="alert"` messages (for `BUDGET_EXCEEDED`, computes exact overage + renders `View budget options in chat` CTA alongside `Edit preferences`).
  - **Primary CTA:** On non-Cart views, `Review order` / `View confirmation` / amber `Second approval pending`. On Cart view with items, `<Summary />` renders `Subtotal`, `Demo delivery: Free`, `Estimated delivery`, `Total`, `Demo checkout` CTA (opens `Demo checkout` modal), and simulation note.
- **Order Preview (`<Review />`):** Shows `Order preview` or `Your usual · <venue>`, masked destination + ETA, line items, total, optional high-value warning (`.warning`, `.review.double` amber border above ₹2,000), live ticking 5-minute `<Countdown />`, `Keep editing` button, and side-by-side `Confirm order` / `Confirm again` primary CTA.

### 4.6 Group Orders (`group.tsx`)
- **Invite mechanism:** Stored strictly in URL fragment `#group=<token>` (never sent in request paths, referrers, or server logs). Opening a `#group=` link switches directly to the `Cart` tab.
- **Starting a group (`<StartGroup />`):** Uses current cart's restaurant, or opens `Choose a group restaurant` modal if cart is empty (personal cart always stays separate).
- **Shared cart (`<GroupPanel />`):**
  - Polls `POST /api/groups/view` every `5000ms` while visible and idle; stops on expiry or placement.
  - Displays role badge (`Host` / `Guest`), restaurant name, host-only copyable `Invite link` (`Copy link` / `Copied`), expiry timestamp, and clear notice that delivery goes to the host and host budget applies to the full total.
  - Per-participant cards (`.group-member`): `You` / `You · Host` / `Host` / `Guest <4-char-id>`, editable `<Lines />` only on the caller's own card.
  - Shared menu section (`Add your dishes`) filtered by the logged-in user's own saved preferences.
  - Host-only `Review group order` button opening `Group checkout` `<Dialog />` (`POST /api/groups/preview` → `POST /api/groups/orders`, supporting `SECOND_CONFIRMATION_REQUIRED` challenge state).

### 4.7 Orders (`Orders` & `OrderCard`, `checkout.tsx`)
- Grouped into **Active orders** (`PLACED`, `ACCEPTED`, `PREPARING`, `OUT_FOR_DELIVERY`) and **Recent orders** (`DELIVERED`, `CANCELLED`).
- Each `<OrderCard />` shows restaurant name, Indian-formatted total, localized `en-IN` timestamp, summarized item list, status badge (`.cancelled` muted grey for cancelled), HTML `<progress max={5} value={history.length} />` bar when active, collapsible `Order timeline` (`<details>`), and `Cancel order` danger button when `cancellable` (`<25s`).
- Clicking `Cancel order` opens an accessible `<Dialog />` (no native `window.confirm()`) and appends a cancellation notice directly into the chat thread.

### 4.8 Settings & MCP Tokens (`Settings`, `profile.tsx`)
- Three separated `.box.stack` cards:
  1. **Dietary and ordering preferences:** Diet (`veg`/`vegan`/`jain`/`eggetarian`/`nonveg`), `Budget (₹)`, `Maximum spice level` (`0–5`), `Chatbot tone` (`concise` / `friendly` / `foodie`), 7 allergen toggle chips, `Remember my usual from past deliveries` checkbox.
  2. **Location and delivery pin:** City, Delivery address, collapsible lat/lng pin (50 km rule).
  3. **MCP and assistant connections (`<AccessTokens />`):** Displays `<origin>/mcp` Streamable HTTP guidance, password-reauthenticated `Create token` form, `.token-reveal` mint box with read-only input + one-click **Copy token** button (`Copied` live feedback), active token list (`Token · <8-char>`, expiry date, `Revoke` button), and `Revoke token?` confirmation modal.
- Saving preferences (`PATCH /api/profile` with `expected_version`) invalidates active previews, broadcasts refresh across tabs, refreshes cart, and returns to `Genie chat`.

### 4.9 Native Dialogs & Bottom Sheets (`<Dialog />`)
Uses native `<dialog>.showModal()` with `#09281c80` blurred backdrop (`backdrop-filter: blur(3px)`), Escape/backdrop close, and `.sheet` bottom-sheet presentation for the mobile drawer:
1. `Demo checkout` (Cart tab checkout modal)
2. `Cart and orders` (mobile bottom sheet)
3. `Cancel order?`
4. `Log out?` (only when personal cart is non-empty)
5. `Choose a group restaurant`
6. `Group checkout`
7. `Revoke token?`

---

## 5. Responsive Breakpoint Matrix

| Breakpoint | Layout Adaptations |
|---|---|
| `> 1150px` | Full desktop: 2-col Welcome (`47% / 53%`), 2-col Workspace (`1fr + 324–404px` sidebar), single-row header, 2-col Cart + sticky Summary (`>=920px`). |
| `961px–1150px` | Tighter horizontal padding (`20px`), compact nav buttons (`14px`), quick-prompt trailing arrows hidden; `<=1080px` further narrows nav gaps. |
| `<= 960px` | Welcome stacks vertically (hero hides footer, `<Feast />` floats right); header becomes 2-row grid (Row 1: Brand / City / Logout; Row 2: full-width 5-tab `<nav>`); right `<aside>` hides and sticky `.mobile-bar` appears at bottom whenever cart, active order, preview, or temporary limit exists (opens `.sheet` dialog). |
| `<= 620px` | Body `14px`, inputs/selects `16px`; Welcome hero hides subtitle; address grid stacks 1-col; header brand shrinks (`19px`), city chevron hides; nav tabs stack icon above label (`12px`) with floating `.cart-count` pill; `.chat` goes full-bleed (no border/radius); chat answers drop `38px` left indent; `.picks .dish-add` switches to horizontal row; Explore venue `View menu` text hides and filters wrap (`search` full width). |
| `<= 385px` | Nav labels `11px`, `.cart-count` flush right. |
| `max-height: 600px` & `max-width: 960px` | Ultra-compact landscape mode: hides brand, city chip, composer disclaimer, chat header `h2`, and nav icons; `.menu-heading` stops being sticky; `.mobile-bar` shrinks to `38px`. |
| Container queries | `.basket-heading` stacks at `<=405px`; `.line:has(.line-controls)` expands to 3-column inline grid at `>=510px`. |

---

## 6. Real-Time Sync, Persistence & Error UX

- **Zero unauthenticated boot errors:** `apps/web/app/page.tsx` reads cookie presence server-side; `Workspace` skips `GET /api/profile`, `/cart`, `/orders` when signed out.
- **Conversation persistence:** Active `conversation_id` saved in `sessionStorage["twiggy-thread:<cart_id>"]` (never `localStorage`, no tokens). On reload, `GET /api/chat/:id` restores recent turns and re-attaches live previews/choices only if `cart.version` matches and preview is unexpired.
- **Cross-tab synchronization:** `BroadcastChannel("twiggy-cart")` triggers immediate sync on edits, checkouts, profile saves, and logouts, supplemented by `focus`, `online`, and `15s` visible polling.
- **Live order tracking (`Watch`):** Opens `EventSource("/api/orders/:id/events")` for up to 3 concurrent active orders (`pollOnly={i >= 3}`). After 3 consecutive SSE errors, closes SSE and falls back to `5s` visible polling + `online` refetch.
- **Human-readable errors (`common.tsx`):** Every backend error code maps to an actionable sentence (covering auth, 50 km pin, city/cart guard, 4 diets, 7 allergens, spice conflict, ETA, budget, closure, staleness, cancellation cutoff, rate limiting, group invites, and stream interruption) displayed in dismissible `[role="alert"]` banners—never raw enum strings.
- **Targeted state updates (no redundant refreshes):** Chat SSE updates `cart`, `order`, `preferences`, `preview`, `choices`, and `tools` incrementally; trailing REST refetches run only when needed (e.g., `placed`, `STALE_CART`, `STALE_PROFILE`, or failure recovery).

---

## 7. Accessibility & Safety Guardrails Reflected in UI

- Semantic landmarks (`<header>`, `<nav aria-label="Main">`, `<aside aria-label="Cart and orders">`, `<main>`, `<article>`, `<section aria-label="...">`, `<fieldset>`/`<legend>`).
- Live regions: `role="log" aria-live="polite"` on chat messages, `aria-live="polite"` on serving steppers/quantities/copy feedback, `role="status"` on loading/order status/voice states, `aria-live="off"` on countdown timer to avoid per-second screen-reader chatter, and `role="alert"` on errors.
- Explicit keyboard UX: `Enter` sends / `Shift+Enter` newline in composer (IME-safe via `!e.nativeEvent.isComposing`), Escape closes native `<dialog>` modals, focus moves into opened restaurant menus and restores back to the triggering venue button on return.
- Safety disclosures built into the UI: simulation-only footer, cross-contact unavailability notes in Explore/Settings/Group, vegan catalogue warning, explicit two-step confirmation UI above ₹2,000, voice transcript review before sending, and fragment-only (`#group=`) invite links.

---

## 8. Exact Spatial Wireframes (Copy-Paste Ready for Other Chats)

### 8.1 Welcome / Auth Split Screen (`> 960px` Desktop)

```text
+----------------------------------+------------------------------------------+
| .hero (47%, sticky, 100dvh)      | .auth (53%, grid place-items: center)    |
| bg: #143d2b, ring ::before/after | bg: #faf9f6, pad: 34px clamp(32,5vw,100) |
|                                  |                                          |
| [Icon 42px] Twiggy Genie         |   +----------------------------------+   |
|                                  |   | .auth form (max-w: 552px, #fff)  |   |
|                                  |   | Create your account / Welcome bk |   |
| What are you                     |   | [ Email                        ] |   |
| craving today?  <-- curved       |   | [ Password              [Eye]  ] |   |
|                     yellow line  |   |   (position: abs, r:2px, t:1px)  |   |
| Tell Genie your tastes...        |   |                                  |   |
|                                  |   | (Signup only — .address 1fr 2fr) |   |
|        (  Feast SVG  )           |   | [City v] [ Delivery address    ] |   |
|        max-height: 42%           |   | v Delivery pin · City centre     |   |
|                                  |   |   [Latitude    ] [Longitude    ] |   |
|                                  |   | (.pair 1fr 1fr)                  |   |
| [Shield] Simulated orders only   |   | [Diet v        ] [Budget (₹)   ] |   |
|   · 6 cities · 120 restaurants   |   | Allergens (.chips flex-wrap):    |   |
|                                  |   | (Peanut)(Tree nut)(Dairy)(Soy)   |   |
|                                  |   | (Egg)(Shellfish)(Gluten)         |   |
|                                  |   | [x] Remember my usual            |   |
|                                  |   | [     Create account  ->       ] |   |
|                                  |   |   Have an account? Log in        |   |
|                                  |   +----------------------------------+   |
+----------------------------------+------------------------------------------+
```
*At `<= 960px`: stacks to `1fr` (`.hero` on top, `.hero-foot` hidden, `<Feast />` floated `position: absolute; right: 12%; top: 14%; width: 34%`). At `<= 620px`: `.hero p` hidden, `.address` stacks to `1fr`, `<Feast />` moves to `right: 1%; top: 18%; width: 37%`.*

### 8.2 Authenticated Workspace — Desktop `Genie chat` (`> 960px`)

```text
+-----------------------------------------------------------------------------+
| header (#fff, border-b #e6e3dc) -> .head-inner (max-w 1490px, h >= 78px)    |
| [Brand]      [Genie chat] [Explore] [Cart (0)] [Orders] [Settings] [Pin City >] [Logout] |
| (left)       (<--------- nav, margin: auto (centered) ---------->) (right-aligned pair)  |
+-----------------------------------------------------------------------------+
| .layout (grid: minmax(0,1fr) clamp(324px,27vw,404px), gap 24px, pad 26px)   |
| +----------------------------------------------+ +------------------------+ |
| | .primary-view -> .chat.box (flex column)     | | aside (overflow: auto) | |
| | +------------------------------------------+ | | +--------------------+ | |
| | | .chat-header (border-b #e6e3dc)          | | | | .basket.box        | | |
| | | [Sparkles] Genie chat      [+ New chat]  | | | | [Bag] Your cart [2]| | |
| | | [Pin] City · Diet · Avoid · ₹X  Edit     | | | | [Users Start group]| | |
| | +------------------------------------------+ | | | ------------------ | | |
| | | .messages (flex:1, overflow:auto)        | | | | [Store] Venue  Clr | | |
| | |                                          | | | | Cart preferences:  | | |
| | | Empty state (.intro, centered):          | | | | [₹X limit] [Veg]   | | |
| | |        ( Feast SVG )                     | | | | ------------------ | | |
| | |     What are you craving?                | | | | 2x Dish       ₹544 | | |
| | |  .prompts (grid: 1fr 1fr, gap 12px)      | | | |   meta / allergens | | |
| | |  [Browse menus       >] [Right now    >] | | | | [- 2 +]  [Trash]   | | |
| | |  [Something light    >] [Track order  >] | | | | ------------------ | | |
| | |  [My preferences     >] [Spicy <₹300  >] | | | | Total         ₹544 | | |
| | |  [Show me dosas      >] [Jain lunch   >] | | | | [ Review order ->] | | |
| | |  [Dessert <₹150      >] (empty cell R5)  | | | +--------------------+ | |
| | |                                          | | |                        | |
| | | Active thread:                           | | | (if active orders>0 &  | |
| | |                     [ User bubble .mine ]| | |  view !== "Orders")    | |
| | | [Icon] Genie                             | | | +--------------------+ | |
| | |   > MCP activity · N calls · XX ms       | | | | Active orders      | | |
| | |   Reply paragraph (max-w 700px)          | | | | .order.box card(s) | | |
| | |   (.picks -> DishCard list)              | | | | [progress 1..5]    | | |
| | |   (.review.box -> Preview + Countdown    | | | | > Order timeline   | | |
| | |     [Keep editing] [Confirm order] )     | | | | [ Cancel order ]   | | |
| | +------------------------------------------+ | | +--------------------+ | |
| | | .compose-area (#fff)                     | | +------------------------+ |
| | | [optional .voice-state / .voice-error]   | |                            |
| | | +--------------------------------------+ | |                            |
| | | | [textarea flex:1       ] [Mic] [Up]  | | |                            |
| | | +--------------------------------------+ | |                            |
| | | [Shield] Simulation only..  [ ] Speak    | |                            |
| | +------------------------------------------+ |                            |
| +----------------------------------------------+                            |
+-----------------------------------------------------------------------------+
```

### 8.3 Desktop `Cart` View with Items & No Group Invite (`>= 920px`)

```text
+-----------------------------------------------------------------------------+
| header (same 1-row .head-inner; Cart tab has aria-current="page")           |
+-----------------------------------------------------------------------------+
| .layout.cart-view (1fr) -> .cart-page.with-summary (max-w 1080px)           |
| grid: minmax(0, 1fr) clamp(310px, 30vw, 360px), gap: 20px, align-items:start|
| +----------------------------------------------+ +------------------------+ |
| | Col 1: .basket.box (@container >= 510px)     | | Col 2 (sticky top: 0): | |
| | [Bag] Your cart [2 items]  [Start group ord] | | .cart-summary.box      | |
| | -------------------------------------------- | | [Receipt] Order summary| |
| | [Store] Sweet Corner 85           Clear cart | | Subtotal          ₹544 | |
| | .line (grid: 1fr auto 76px, single row!)     | | Demo delivery     Free | |
| | 2x Masala Dosa     [- 2 +] [Trash]     ₹544  | | Est. delivery   17 min | |
| | -------------------------------------------- | | ---------------------- | |
| | (below Col 1: .live Active orders if any)    | | Total             ₹544 | |
| +----------------------------------------------+ | [  Demo checkout ->  ] | |
|                                                  | [Shield] Simulation..  | |
|                                                  +------------------------+ |
+-----------------------------------------------------------------------------+
```
*Clicking `Demo checkout` opens native `<dialog>` titled `Demo checkout` containing `<Review />` with live countdown + `Keep editing` / `Confirm order` (or `Confirm again` above ₹2,000).*

### 8.4 `Explore` View (List State → Single-Venue Menu State)

```text
LIST STATE (default):                       MENU STATE (after clicking venue):
+---------------------------------------+   +---------------------------------------+
| Explore <city>                        |   | .menu-heading (sticky top:-3px, z:1)  |
| Choose a restaurant to see its menu.  |   | [<- Back to restaurants]              |
|                                       |   | Venue Name                            |
| .filters (flex-wrap, gap 8px)         |   | Cuisine · ★4.5 · From 17 min · [Open] |
| [Search dish/venue...][Veg][₹v][Sp v] |   | ------------------------------------- |
|                                       |   | .filters (independent menuFilters)    |
| .venue-list (grid gap 12px)           |   | [Search this menu...][Veg][₹v][Sp v]  |
| [Store] Venue A (★/ETA/Open) View >   |   | Cross-contact note     [Clear filters]|
| [Store] Venue B (★/ETA/Open) View >   |   | .venue-card.box: Available dishes [N] |
| ...                                   |   | DishCard: name/traits/allerg  ₹  [+Add]|
+---------------------------------------+   +---------------------------------------+
```

### 8.5 `Group order` View (`Cart` tab when `#group=<token>` hash is present)

```text
+-----------------------------------------------------------------------------+
| .cart-page (single column max-w 760px; sticky Summary hidden)               |
| +-------------------------------------------------------------------------+ |
| | .box.stack.group                                                        | |
| | [<- Back to personal cart]                                              |
| | [Users Group order · Host/Guest]                                        | |
| | Restaurant Name                                                         | |
| | [Invite link (readOnly input)               ] [Copy link / Copied]      | |
| | Invite expires ... · delivery goes to host · host budget applies        | |
| | +---------------------------------------------------------------------+ | |
| | | .group-member: You · Host (editable Lines: [- q +] [Trash]  ₹sub)   | | |
| | +---------------------------------------------------------------------+ | |
| | | .group-member: Guest xxxx (read-only Lines)                         | | |
| | +---------------------------------------------------------------------+ | |
| | Group total                                                      ₹total | |
| | [                Review group order (host only)                       ] | |
| +-------------------------------------------------------------------------+ |
| | .box.group: Add your dishes (filtered by viewer's saved preferences)    | |
| | DishCard list (+ Add, count in group)                                   | |
| +-------------------------------------------------------------------------+ |
+-----------------------------------------------------------------------------+
```

### 8.6 Mobile Layout (`<= 960px` & `<= 620px`)

```text
+----------------------------------+    +----------------------------------+
| header (2-row CSS grid!)         |    | .sheet <dialog> (bottom sheet)   |
| Row 1: [Brand]  [City] [Logout]  |    | max-w 720px, radius 16 16 0 0    |
| Row 2: [Chat][Expl][Cart*][Ord][S]|   | +------------------------------+ |
|        (*abs badge top:0 right:3)|    | | Cart and orders (sticky) [X] | |
+----------------------------------+    | +------------------------------+ |
| .layout (flex, 100%, aside GONE) |    | [Optional dismissible error]     |
| +------------------------------+ |    | <CartPanel />                    |
| | Full-bleed .chat (no border  | |    |   .basket-heading stacked 1fr    |
| | or radius at <=620px)        | |    |   .line: controls on row 2       |
| | - .chat-header compact       | |    | [Active orders if any]           |
| | - .messages (answer pad: 0)  | |    +----------------------------------+
| | - .picks .dish-add horizontal| |
| |   [₹price] [- 1 +] [Add btn] | |    (Tapping .mobile-bar opens .sheet;
| | - .review .actions: 50% / 50%| |     hidden on the Cart tab itself.)
| | - .composer [input][Mic][Up] | |
| +------------------------------+ |
| [Bag] 2 items · ₹544   View cart ^   <-- .mobile-bar (green, 45-50px h)
+----------------------------------+
```
*Landscape phones (`max-height: 600px` and `max-width: 960px`): header shrinks to single horizontal flex row (`Brand`, `City`, composer disclaimer, chat `h2`, and nav icons hidden); `.mobile-bar` shrinks to `38px`; `.menu-heading` becomes non-sticky.*

---

## 9. Complete Button & Control Placement Reference

| Control / Button | Parent Container | Position / Alignment | Exact Style / Behavior |
|---|---|---|---|
| **Brand logo** (`Twiggy Genie`) | `.head-inner` / `.hero` | Left of header / top-left of hero | Non-interactive `<span>`, `25px` (`28px` hero, `19px` `<=620px`) |
| **5 Main nav tabs** (`Genie chat`, `Explore`, `Cart [N]`, `Orders`, `Settings`) | `header nav` | Centered via `margin: auto` (desktop); full-width Row 2 equal `flex: 1` buttons (`<=960px`); stacked icon-over-label (`<=620px`) | Transparent borderless buttons; active `[aria-current="page"]` uses `#e6f1e7` fill + `#d2e6d6` border |
| **Cart count pill** (`.cart-count`) | Inside `Cart` nav button | Inline right of `"Cart"` (desktop); `position: absolute; top: 0; right: 3px` (`<=620px`, `right: 0` `<=385px`) | `--green` pill, white text, `20px` (`17px` `<=620px`) |
| **City button** (`[Pin] Bengaluru [>]`) | `.head-inner` | Right group, left of Logout | `--paper` fill, `#e6e3dc` border, opens `Settings`; trailing chevron hidden at `<=620px` |
| **Log out button** (`LogOut` icon) | `.head-inner` | Far top-right corner | `.quiet.icon` (`42×42`, `34px` `<=620px`); opens `Log out?` dialog only if cart count > 0 |
| **New chat** (`[+ New chat]`) | `.chat-header .row` | Right of `"Genie chat"` heading | Compact (`min-height: 36px`), clears thread & `sessionStorage` |
| **Edit** (preferences link) | `.profile-line` | End of preference summary strip | `.quiet`, underlined, `30px` min-height, opens `Settings` |
| **9 Quick prompts** | `.intro .prompts` | Centered 2-column grid (`1fr 1fr`, row 5 has 1 left item) | `--paper` bg, `min-height: 68px`, trailing `ArrowUpRight` hidden `<=1150px` |
| **Budget offer pills** | `.budget-options` | Below Genie reply (`flex-wrap`, left-aligned) | Rounded `999px` pill buttons (`#f3fbf2` fill, `--ok` border) |
| **Dish serving stepper & Add/Replace** | `.dish .dish-add` | Right column stacked (`align-items: flex-end`); horizontal full-width row at `<=620px` | Price top/left (`nowrap`), `[- 1 +]` (`inChat && !replacement` only), `#f3fbf2` Add button |
| **Keep editing / Confirm order** | `.review footer .actions` | Bottom-right of preview card (countdown left); `50%/50%` full-width row at `<=620px` | `Keep editing` outline + `Confirm order`/`Confirm again` primary `--green` |
| **Mic / Voice button** | `.composer` | Bottom-right inside composer, left of Send | `42×42` `.icon.mic` (`--paper`, flips `#fee2e2`/`--bad` when recording) |
| **Send button** (`ArrowUp` / spinner) | `.composer` | Far bottom-right inside composer | `42×42` `.primary.icon` (`--green`), disabled if empty/busy/dictating |
| **Speak replies checkbox** | `.voice-footer` | Bottom-right below composer (left has shield disclaimer) | Rendered only if `window.speechSynthesis` supported |
| **Start / View group order** | `.basket-heading` | Top-right of Cart card heading (stacks full-width at `@container <=405px`) | `.group-action` (`#eff7ef` fill, `#b8d3be` border) |
| **Clear cart** | `.basket-venue` | Right edge opposite venue name (`margin-left: auto`) | `.quiet.clear-cart`, red tint on hover |
| **Cart item `− qty +` & Trash** | `.line-controls` | Row 2 spanning full width (`<510px` container); inline Col 2 (`>=510px` container) | `40×40` stepper buttons + transparent `Trash2` icon button |
| **Review order / View confirmation / Second approval pending** | `.basket` | Bottom full-width button (`.primary.wide`) on non-Cart views | Turns amber (`.amber.primary`) when `preview.second` is true |
| **Demo checkout** | `.cart-summary` | Bottom of sticky right-hand summary card (`Cart` view only) | `.primary.wide`, opens `Demo checkout` dialog |
| **Mobile bar** (`.mobile-bar`) | Bottom of `.workspace` | Full-width bar below `.layout` (`<=960px`, hidden on `Cart` tab) | `--green` fill, white text, `[Icon] N items · ₹X  [Status] [^]`, opens `.sheet` |
| **Back to restaurants / Clear filters** | `.menu-heading` / row below `.filters` | Sticky top-left of menu / right edge of disclaimer row | Focus moves into `Back` on open, restores to venue card on return |
| **Copy link / Copy token** | `.invite` / `.token-reveal` | Right of read-only input (`flex-wrap`) | Shows `Check` + `"Copied"` feedback |
| **Revoke / Cancel order** | Token row / `.order` card | Right edge / bottom of order card | `.danger` red-bordered button; opens confirmation `<Dialog />` |

---

## 10. CSS Grid, Positioning, Scrolling & Layering Cheat Sheet

| Selector | Layout Mode | Key Sizing / Positioning | Scroll / Overflow / Z-Index |
|---|---|---|---|
| `.welcome` | Grid `47% 53%` (`1fr` `<=960px`) | `min-height: 100dvh` | `.hero`: `position: sticky; top: 0; height: 100dvh; overflow: hidden; isolation: isolate` (`z-index: -1` rings) |
| `.workspace` | Flex column | `height: 100dvh` | `overflow: hidden` (internal panes scroll independently) |
| `.layout` | Grid `minmax(0,1fr) clamp(324px,27vw,404px)` | `grid-template-rows: minmax(0,1fr); flex: 1; min-height: 0` | Children scroll via `.messages`, `.scroll`, `aside` |
| `.messages`, `.scroll`, `aside` | Scroll containers | `min-height: 0; scrollbar-width: thin` | `overflow: auto; overscroll-behavior: contain` (`.messages` sets `overflow-anchor: none`) |
| `.cart-page.with-summary` (`>=920px`) | Grid `minmax(0,1fr) clamp(310px,30vw,360px)` | `max-width: 1080px; gap: 20px; align-items: start` | `.cart-summary`: `position: sticky; top: 0` |
| `.basket`, `.cart-items` | Container context | `container-type: inline-size` | Drives `@container <=405px` & `>=510px` |
| `.line` | Grid `minmax(0,1fr) max-content` | `>=510px` with controls: `minmax(0,1fr) auto 76px` | `.price` pinned right (`grid-column: -2`) |
| `.menu-heading` | Block | `position: sticky; top: -3px` (`static` when `max-height <=600px`) | `z-index: 1`, top shadow mask hides scroll bleed |
| `.password button` | Icon button | `position: absolute; right: 2px; top: 1px` | Input reserves `padding-right: 45px` |
| `.search svg` | Icon | `position: absolute; top: 13px; left: 12px` | Input reserves `padding-left: 38px` |
| `dialog` / `dialog.sheet` | Native top-layer modal | `width: min(440px, 94%); max-height: 92dvh` (`sheet`: `min(100%, 720px)` anchored bottom) | `::backdrop`: `#09281c80` + `blur(3px)`; sheet header `position: sticky; top: 0; z-index: 1` |
| `.cart-count` (`<=620px`) | Floating badge | `position: absolute; top: 0; right: 3px` (`0` `<=385px`) | Inside `nav button { position: relative }` |

---

## 11. Component DOM Skeleton

```text
<Layout>                                   (DM Sans Variable, viewportFit: cover)
  <Home (SSR)>                             (reads twiggy cookie existence hint only)
    <Workspace hasSession>
      ├── [!checked]                       <main.loading><Brand /></main>
      ├── [!account || !cart]              <Welcome> (.hero | .auth > form > <Password />, <Fields />)
      └── [authenticated]                  <main.workspace>
            ├── <Watch /> × activeOrders   (first 3 SSE EventSource, 4+ 5s poll)
            ├── <header><div.head-inner>   (<Brand />, <nav> 5 tabs, .city, Logout)
            ├── <div.layout[.cart-view]>
            │     ├── <div.primary-view>
            │     │     ├── [error && !drawer]  div.alert[role="alert"]
            │     │     ├── div.chat-slot[hidden=...]  <Chat />
            │     │     │     ├── .chat-header (heading + New chat + .profile-line)
            │     │     │     ├── .messages (.intro + 9 prompts | .response turns -> <ToolLog />, .budget-options, .picks/<DishCard inChat />, <Review />)
            │     │     │     └── .compose-area (voice status/error, .composer textarea+Mic+Send, .voice-footer)
            │     │     └── [view !== "Genie chat"] div.scroll
            │     │           ├── Explore  -> <Explore /> (filters + .venue-list | sticky .menu-heading + <Menu />/<DishCard />)
            │     │           ├── Cart     -> <GroupPanel /> (if #group=) | <CartPanel /> + <Summary />
            │     │           ├── Orders   -> <Orders /> (Active + Recent <OrderCard />)
            │     │           └── Settings -> <Settings /> (<Fields profile /> + <AccessTokens />)
            │     └── [view !== "Cart"]    <aside> (<CartPanel /> + Active orders)
            ├── [demo && preview]          <Dialog "Demo checkout"><Review /></Dialog>
            ├── [<=960px && bar visible]   button.mobile-bar
            ├── [drawer]                   <Dialog sheet "Cart and orders"> (<CartPanel /> + Active orders)
            ├── [cancel]                   <Dialog "Cancel order?" />
            └── [logout]                   <Dialog "Log out?" />
```

