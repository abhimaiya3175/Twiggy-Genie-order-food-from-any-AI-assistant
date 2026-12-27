import "./guard";
import { setTimeout as delay } from "node:timers/promises";
import { test, expect, type Page } from "@playwright/test";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const screen = (page: Page, width: number) =>
  page.setViewportSize({
    width,
    height: width === 360 ? 800 : width === 390 ? 844 : 900,
  });
const widths = [1440, 1024, 800, 390, 360];
async function geometry(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const issues: string[] = [];
        if (document.documentElement.scrollWidth > innerWidth)
          issues.push("page");
        for (const el of document.querySelectorAll<HTMLElement>(
          ".price,.line,button,.composer,.panel,.chat,.dish,nav,.scroll,.messages",
        )) {
          if (!el.clientWidth) continue;
          const rect = el.getBoundingClientRect();
          if (
            rect.left < -1 ||
            rect.right > innerWidth + 1 ||
            el.scrollWidth > el.clientWidth + 2
          )
            issues.push(el.className);
          if (
            el.matches(".price") &&
            getComputedStyle(el).whiteSpace !== "nowrap"
          )
            issues.push("price wraps");
        }
        return issues;
      }),
    )
    .toEqual([]);
}
async function signup(page: Page, url = "/") {
  const paths: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/api/")) paths.push(new URL(req.url()).pathname);
  });
  await page.goto(url);
  await page.getByLabel("Email").fill(crypto.randomUUID() + "@example.org");
  await page.getByLabel("Password").fill("only-test-123456");
  await page.getByLabel("Delivery address").fill("Test square 1");
  await page.getByLabel("Budget").fill("4000");
  if (url.includes("#group="))
    await page.getByText("Peanut", { exact: true }).click();
  expect(paths).toHaveLength(0);
  const signupResponse = page.waitForResponse("**/api/auth/signup");
  await button(page, "Create account").click();
  const response = await signupResponse;
  // All browser contexts share the same loopback signup quota.
  if (response.status() === 429) {
    const wait = Number(response.headers()["retry-after"]) * 1000;
    expect(wait).toBeGreaterThan(0);
    test.setTimeout(test.info().timeout + wait);
    await delay(wait);
    await button(page, "Create account").click();
  }
  await expect(
    url.includes("#group=")
      ? page.getByRole("region", { name: "Group order" })
      : page.getByLabel("Message Genie"),
  ).toBeVisible();
  return paths;
}
async function send(page: Page, s: string) {
  const input = page.getByLabel("Message Genie");
  await input.fill(s);
  await input.press("Enter");
  await expect(button(page, "New chat")).toBeEnabled();
}
async function mockVoice(page: Page, mp4 = false) {
  await page.addInitScript((fallback) => {
    const info = () => document.documentElement.dataset;
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        async getUserMedia(options: MediaStreamConstraints) {
          info().constraints = JSON.stringify(options);
          if (info().mode === "denied")
            throw new DOMException("denied", "NotAllowedError");
          return {
            getTracks: () => [
              {
                stop() {
                  info().released = "yes";
                },
              },
            ],
          };
        },
      },
    });
    Object.defineProperty(window, "MediaRecorder", {
      configurable: true,
      value: class {
        static isTypeSupported(type: string) {
          return !fallback || type === "audio/mp4";
        }
        state = "inactive";
        onstop?: () => void;
        ondataavailable?: (event: { data: Blob }) => void;
        constructor(_stream: unknown, options: MediaRecorderOptions) {
          info().format = options.mimeType;
        }
        start() {
          this.state = "recording";
        }
        stop() {
          this.state = "inactive";
          this.ondataavailable?.({
            data: new Blob(info().mode === "empty" ? [] : ["audio"]),
          });
          this.onstop?.();
        }
      },
    });
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: fallback
        ? undefined
        : {
            cancel() {
              info().cancels = String(Number(info().cancels || 0) + 1);
            },
            speak(utterance: SpeechSynthesisUtterance) {
              info().spoken = utterance.text;
            },
          },
    });
  }, mp4);
}

test("voice inserts an editable draft, speaks Hinglish replies and waits for explicit checkout", async ({
  page,
}) => {
  await screen(page, 390);
  await mockVoice(page);
  const transcripts = ["D2114", "yes"];
  await page.route("**/api/voice/transcribe", async (route) => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().postDataJSON()).toEqual({
      audio: "YXVkaW8=",
      mediaType: "audio/webm;codecs=opus",
    });
    await route.fulfill({ json: { transcript: transcripts.shift() } });
  });
  const paths = await signup(page);
  const input = page.getByLabel("Message Genie");
  const root = page.locator("html");
  const speak = page.getByLabel("Speak replies");
  await expect(speak).not.toBeChecked();
  await speak.check();
  const record = button(page, "Record voice message");
  await record.click();
  await expect(page.locator(".voice-state")).toContainText("Recording");
  await expect(button(page, "Send")).toBeDisabled();
  await geometry(page);
  await button(page, "Stop recording").click();
  await expect(input).toHaveValue("D2114");
  await expect(root).toHaveAttribute("data-released", "yes");
  expect(JSON.parse((await root.getAttribute("data-constraints"))!)).toEqual({
    audio: { echoCancellation: true, noiseSuppression: true },
  });
  expect(paths.filter((p) => p === "/api/chat")).toHaveLength(0);
  await input.press("End");
  await input.pressSequentially(" add karo");
  await input.press("Enter");
  await expect(button(page, "Confirm order")).toBeEnabled();
  await expect(root).toHaveAttribute("data-spoken", /Mysore.*₹272.*Haan/);
  await record.click();
  await button(page, "Stop recording").click();
  await expect(input).toHaveValue("yes");
  expect(paths.filter((p) => p === "/api/chat")).toHaveLength(1);
  await expect(page.locator(".chat-status")).toHaveCount(0);
  await expect(button(page, "Confirm order")).toBeEnabled();
  const cancels = Number(await root.getAttribute("data-cancels"));
  await button(page, "Send").click();
  await expect(page.locator(".chat-status")).toContainText("Placed");
  expect(Number(await root.getAttribute("data-cancels"))).toBeGreaterThan(
    cancels,
  );
  await speak.uncheck();
});
test("mic denial, empty recording and MP4 auto-stop failure preserve the draft", async ({
  page,
}) => {
  await screen(page, 360);
  await mockVoice(page, true);
  await page.clock.install();
  let calls = 0;
  await page.route("**/api/voice/transcribe", async (route) => {
    calls++;
    expect(route.request().postDataJSON().mediaType).toBe("audio/mp4");
    await route.fulfill({
      status: 502,
      json: { code: "TRANSCRIPTION_FAILED" },
    });
  });
  const paths = await signup(page);
  await expect(page.getByLabel("Speak replies")).toHaveCount(0);
  const input = page.getByLabel("Message Genie");
  await input.fill("keep this");
  const record = button(page, "Record voice message");
  const error = page.locator(".voice-error");
  await page.evaluate(() => (document.documentElement.dataset.mode = "denied"));
  await record.click();
  await expect(error).toContainText("Microphone access denied");
  await page.evaluate(() => (document.documentElement.dataset.mode = "empty"));
  await record.click();
  await button(page, "Stop recording").click();
  await expect(error).toContainText("No audio");
  expect(calls).toBe(0);
  await page.evaluate(() => (document.documentElement.dataset.mode = "normal"));
  await record.click();
  await expect(button(page, "Stop recording")).toBeVisible();
  await page.clock.fastForward(5000);
  await expect(page.locator(".voice-state")).toContainText(/0:0[56]/);
  await page.clock.fastForward(25000);
  await expect(error).toContainText("transcribe");
  expect(calls).toBe(1);
  await expect(input).toHaveValue("keep this");
  expect(paths).not.toContain("/api/chat");
  await geometry(page);
});
test("invite opens through signup, friends can edit their own dishes and only the host confirms", async ({
  page,
  browser,
}) => {
  await screen(page, 390);
  await signup(page);
  await send(page, "order D2114");
  const tab = page.locator("nav button").filter({ hasText: "Cart" });
  await tab.click();
  await button(page, "Start group order").click();
  const link = page.getByLabel("Invite link");
  await expect(link).toBeVisible();
  const url = await link.inputValue();
  expect(url).toContain("#group=");
  await page.context().grantPermissions(["clipboard-write", "clipboard-read"]);
  await button(page, "Copy link").click();
  await expect(button(page, "Copied")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);
  await expect(page.getByText(/Invite expires/)).toBeVisible();
  const add = (p: Page) =>
    p
      .getByRole("region", { name: "Group menu" })
      .getByRole("button", { name: /Add 1 × Masala Dosa from/ })
      .first();
  await add(page).click();
  await expect(button(page, "Review group order")).toBeEnabled();
  const guest = await browser.newPage({
    viewport: { width: 360, height: 800 },
  });
  try {
    await guest.clock.install();
    await signup(guest, url);
    await expect(guest.getByRole("region", { name: "Host" })).toContainText(
      "Masala Dosa",
    );
    await expect(
      guest.getByRole("region", { name: "Host" }).getByRole("button"),
    ).toHaveCount(0);
    await expect(button(guest, "Review group order")).toBeDisabled();
    await expect(guest.getByLabel("Invite link")).toHaveCount(0);
    await expect(
      guest.getByRole("region", { name: "Group menu" }),
    ).not.toContainText("Chettinad Chicken");
    await expect(
      guest.getByRole("region", { name: "Group menu" }),
    ).not.toContainText("Lemon Rice");
    const denied = await guest.evaluate(async () => {
      const group_invite = new URLSearchParams(location.hash.slice(1)).get(
        "group",
      );
      const call = (path: string, fields: object = {}) =>
        fetch("/api/groups/" + path, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ group_invite, ...fields }),
        });
      const { data } = await (await call("view")).json();
      const change = (participant_user_id: string, dish_id: string) =>
        call("items", {
          participant_user_id,
          dish_id,
          quantity: 2,
          expected_version: data.version,
        });
      return [
        (await change(data.owner_user_id, "D2101")).status,
        (await call("preview")).status,
        (await (await change(data.participant_user_id, "D2103")).json()).code,
        (await (await change(data.participant_user_id, "D2121")).json()).code,
      ];
    });
    expect(denied).toEqual([403, 403, "ALLERGEN", "DIET"]);
    await add(guest).click();
    const mine = guest.getByRole("region", { name: "Your group items" });
    await mine.getByRole("button", { name: /Increase/ }).click();
    await expect(mine).toContainText("2 ×");
    await geometry(guest);
    await mine.getByRole("button", { name: /Remove/ }).click();
    await expect(mine).toContainText("No dishes yet");
    await add(guest).click();
    await expect(mine).toContainText("1 ×");
    await page.bringToFront();
    await expect(page.locator(".group-member")).toHaveCount(2, {
      timeout: 12000,
    });
    await geometry(page);
    await button(page, "Review group order").click();
    const modal = page.getByRole("dialog", { name: "Group checkout" });
    await expect(modal).toContainText("2 ×");
    await modal.getByRole("button", { name: "Confirm order" }).click();
    await expect(page.locator("nav [aria-current]")).toHaveText("Orders");
    await expect(page.locator(".scroll article progress")).toBeVisible();
    await expect(tab).toContainText("1");
    await guest.bringToFront();
    await expect(guest.getByText(/Group order placed/)).toBeVisible({
      timeout: 12000,
    });
    await guest.clock.fastForward(2 * 60 * 60 * 1000 + 1000);
    await expect(guest.getByText(/invite is no longer active/)).toBeVisible();
    // Opening an invite mounts chat while it is hidden.
    await button(guest, "Genie chat").click();
    const draft = guest.getByLabel("Message Genie");
    await expect(draft).toBeVisible();
    expect(
      await draft.evaluate((el) => el.scrollHeight - el.clientHeight),
    ).toBe(0);
  } finally {
    await guest.close();
  }
});
test("right now starter uses the city forecast and falls back to IST when unavailable", async ({
  page,
}) => {
  await screen(page, 360);
  await signup(page);
  await button(page, "Suggest for right now").click();
  const answer = page.locator(".answer").last();
  await expect(answer).toContainText("ideas for Bengaluru");
  await expect(answer.locator(".dish").first()).toBeVisible();
  if (process.env.TWIGGY_WEATHER_FIXTURE) {
    await expect(answer).toContainText("19°C and rainy (OpenWeather)");
    await page.setExtraHTTPHeaders({
      "x-twiggy-test-geo": "28.62248,77.21457",
    });
    await page.reload();
    await send(page, "Suggest something for this weather");
    await expect(answer).toContainText("Delhi · 33°C (Open-Meteo)");
    await expect(answer.locator(".dish").first()).toBeVisible();
  }
  await page.setExtraHTTPHeaders({ "x-twiggy-test-geo": "19.05897,72.87822" });
  await page.reload();
  await send(page, "What should I eat right now?");
  await expect(answer).toContainText("ideas for Mumbai");
  if (process.env.TWIGGY_WEATHER_FIXTURE)
    await expect(answer).toContainText("Mumbai · IST");
  await expect(answer.locator(".dish").first()).toBeVisible();
  await expect(page.locator("nav .cart-count")).toHaveText("0");
  await geometry(page);
});
test("responsive preview stays visible, approval survives refresh, cancellation is explicit", async ({
  page,
}) => {
  await screen(page, 1440);
  const paths = await signup(page);
  const textarea = page.getByLabel("Message Genie");
  await textarea.fill("test");
  const height = (await textarea.boundingBox())!.height;
  await textarea.press("Shift+Enter");
  await textarea.press("a");
  await expect
    .poll(async () => (await textarea.boundingBox())!.height)
    .toBeGreaterThan(height);
  await textarea.fill("Show me a few vegetarian dinner options for two");
  await screen(page, 360);
  await expect
    .poll(() => textarea.evaluate((el) => el.scrollHeight - el.clientHeight))
    .toBe(0);
  await screen(page, 1440);
  await expect
    .poll(async () => (await textarea.boundingBox())!.height)
    .toBe(height);
  await send(page, "order 8 D2114");
  const confirm = button(page, "Confirm order");
  await expect(confirm).toBeEnabled();
  expect(paths.filter((p) => p === "/api/profile")).toHaveLength(1);
  await expect(page.locator(".review:visible")).toContainText("₹2,176");
  for (const width of widths) {
    await screen(page, width);
    await geometry(page);
    await expect(confirm).toBeInViewport({ ratio: 1 });
    await expect(textarea).toBeInViewport({ ratio: 1 });
    await expect(page.locator("aside")).toBeVisible({ visible: width > 960 });
  }
  await confirm.focus();
  await page.keyboard.press("Enter");
  const again = button(page, "Confirm again");
  await expect(again).toBeEnabled();
  await expect(page.locator(".review.double .warning")).toContainText(
    "Second confirmation",
  );
  await expect(page.locator(".activity").last()).toContainText(
    "Approval 1 of 2",
  );
  await page.locator(".activity summary").last().click();
  const details = await page.locator(".activity").last().innerText();
  expect(details).toContain("place_order");
  expect(details).toContain("ms");
  expect(details).not.toMatch(
    /bearer|confirmation_id|challenge_id|Test square|[a-f0-9]{8}-[a-f0-9]{4}-/i,
  );
  await page.reload();
  await expect(page.getByText(/Restored Genie replies/)).toBeVisible();
  await expect(again).toBeInViewport({ ratio: 1 });
  await button(page, "Orders").click();
  await expect(page.getByText("No orders yet")).toBeVisible();
  await button(page, "Genie chat").click();
  await again.click();
  await expect(page.getByLabel("Open cart and orders")).toContainText("Placed");
  await button(page, "Orders").click();
  await button(page, "Cancel order").click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await button(page, "Cancel order").click();
  await button(page, "Yes, cancel order").click();
  await expect(page.locator(".scroll article .badge")).toHaveText("Cancelled");
  await button(page, "Genie chat").click();
  await expect(page.getByText(/Order cancelled ·/)).toBeVisible();
  await button(page, "New chat").click();
  await page.reload();
  await expect(page.getByText("What are you craving?")).toBeVisible();
});
test("search, drawer editing, changing constraints, keyboard, cross-tab invalidation and language", async ({
  page,
  context,
}) => {
  await screen(page, 360);
  await signup(page);
  await button(page, "Explore").click();
  await page.getByRole("searchbox").fill("mysore masala dosa");
  await button(page, "Veg only").click();
  await page.getByLabel("Price per dish").selectOption("400");
  await page.getByLabel("Spice level").selectOption("hot");
  const venue = button(page, "View menu for Sweet Corner 85");
  await expect(venue).toBeVisible();
  await expect(page.locator(".explore .dish")).toHaveCount(0);
  await geometry(page);
  await venue.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Sweet Corner 85" }),
  ).toBeVisible();
  const add = page
    .locator(".dish")
    .filter({ hasText: "₹272" })
    .getByRole("button", {
      name: /Add 1 × Mysore Masala Dosa.*Sweet Corner 85/,
    })
    .first();
  await expect(add).toBeEnabled();
  await geometry(page);
  await add.click();
  const bar = page.getByLabel("Open cart and orders");
  await expect(bar).toContainText("₹272");
  await bar.click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toContainText("Sweet Corner 85");
  await expect(
    sheet.getByRole("button", { name: "Start group order" }),
  ).toBeInViewport();
  await sheet.getByRole("button", { name: /Increase/ }).click();
  await expect(sheet).toContainText("₹544");
  await geometry(page);
  await sheet.getByRole("button", { name: /Decrease/ }).click();
  await expect(sheet).toContainText("₹272");
  await sheet.getByRole("button", { name: "Review order" }).click();
  await expect(button(page, "Confirm order")).toBeEnabled();
  const other = await context.newPage();
  await screen(other, 1440);
  await other.goto("/");
  await other.getByRole("button", { name: /Increase/ }).click();
  await expect(bar).toContainText("₹544");
  await expect(button(page, "Confirm order")).toHaveCount(0);
  await other.close();
  await button(page, "Settings").click();
  await page.getByLabel("Budget").fill("200");
  await page.getByText("Peanut", { exact: true }).click();
  await button(page, "Save preferences").click();
  await expect(page.locator(".profile-line")).toContainText("Peanut");
  await bar.click();
  await expect(sheet).toContainText("₹344 over");
  await expect(
    sheet.getByRole("button", { name: "Review order" }),
  ).toBeDisabled();
  await sheet.getByRole("button", { name: "Clear cart" }).click();
  await expect(page.getByText("Cart cleared.")).toBeVisible();
  await button(page, "Edit preferences").click();
  await page.getByLabel("Budget").fill("4000");
  await button(page, "Save preferences").click();
  await expect(page.locator(".profile-line")).toContainText("₹4,000");
  await send(page, "kam teekha dosa ₹500 ke andar, bina moongfali");
  await expect(page.getByText(/Simulated order karein/)).toBeVisible();
  await button(page, "Keep editing").click();
  await expect(page.getByText(/I stopped checkout/)).toBeVisible();
  await send(page, "Preview");
  await expect(page.locator(".answer").last()).toContainText(
    "Place this simulated order?",
  );
});

test("chat clears all lines and the cart button still works when chat is down", async ({
  page,
}) => {
  await screen(page, 1440);
  const paths = await signup(page);
  const tab = page.locator("nav button").filter({ hasText: "Cart" });
  await send(page, "Add 2 D2114 and 1 D2102");
  await expect(tab).toContainText("3");
  await send(page, "remove everything from my cart");
  await expect(tab).toContainText("0");
  await expect(page.locator("aside")).toContainText("Your cart is empty");
  await expect(button(page, "Confirm order")).toHaveCount(0);

  await send(page, "Add D2114");
  await expect(tab).toContainText("1");
  await send(page, "clear cart");
  await expect(tab).toContainText("0");
  await send(page, "Add D2114");
  await expect(tab).toContainText("1");
  await tab.click();
  await page.route("**/api/chat", (route) => route.abort());
  paths.length = 0;
  await button(page, "Clear cart").click();
  await expect(page.locator(".cart-page")).toContainText("Your cart is empty");
  expect(paths).toContain("/api/cart/items");
  expect(paths).not.toContain("/api/chat");
  await page.reload();
  await expect(tab).toContainText("0");
  await expect(button(page, "Confirm order")).toHaveCount(0);
});

test("a failed chat request restores the cart without placing an order", async ({
  page,
}) => {
  await screen(page, 390);
  await signup(page);
  await send(page, "order D2114");
  await expect(button(page, "Confirm order")).toBeEnabled();
  await expect(page.locator(".mine").last()).toContainText(
    "Mysore Masala Dosa",
  );
  await page.route("**/api/chat", (route) => route.abort(), { times: 1 });
  await button(page, "Confirm order").click();
  await expect(page.getByText(/reply was interrupted/i)).toBeVisible();
  await expect(button(page, "Confirm order")).toHaveCount(0);
  await button(page, "Orders").click();
  await expect(page.getByText("No orders yet")).toBeVisible();
  await page.getByLabel("Open cart and orders").click();
  await expect(page.getByRole("dialog")).toContainText("₹272");
  await button(page, "Review order").click();
  await expect(button(page, "Confirm order")).toBeEnabled();
  await button(page, "Keep editing").click();
  await expect(page.getByText(/I stopped checkout/)).toBeVisible();
});

test("Explore opens one restaurant at a time and restores the restaurant search", async ({
  page,
}) => {
  await screen(page, 1440);
  const paths = await signup(page);
  await button(page, "Explore").click();
  const restaurants = page.getByRole("button", { name: /^View menu for / });
  await expect(restaurants.nth(1)).toBeVisible();
  await expect(page.locator(".explore .dish")).toHaveCount(0);
  expect(paths.filter((path) => path.endsWith("/menu"))).toHaveLength(0);
  const names = await restaurants.evaluateAll((cards) =>
    cards.slice(0, 2).map((card) => card.querySelector("strong")!.textContent!),
  );
  for (const name of names) {
    const select = button(page, "View menu for " + name);
    await select.click();
    const menu = page.getByRole("region", { name: name + " menu" });
    await expect(menu.locator(".dish").first()).toBeVisible();
    const labels = await menu
      .getByRole("button")
      .evaluateAll((buttons) =>
        buttons.map((b) => b.getAttribute("aria-label")),
      );
    expect(labels.length).toBeGreaterThan(0);
    expect(labels.every((label) => label?.endsWith(" from " + name))).toBe(
      true,
    );
    await geometry(page);
    await button(page, "Back to restaurants").click();
    await expect(select).toBeFocused();
    await expect(page.locator(".explore .dish")).toHaveCount(0);
  }
  await page.getByRole("searchbox").fill("Sweet Corner 85");
  await expect(restaurants).toHaveCount(1);
  await button(page, "View menu for Sweet Corner 85").click();
  await expect(page.getByRole("searchbox")).toHaveValue("");
  await expect(page.locator(".explore .dish").first()).toBeVisible();
  await page.getByRole("searchbox").fill("mysore masala dosa");
  await expect(page.locator(".explore .dish").first()).toContainText(
    "Mysore Masala Dosa",
  );
  await button(page, "Back to restaurants").click();
  await expect(page.getByRole("searchbox")).toHaveValue("Sweet Corner 85");
});
test("chat menu survives reload and cart checkout requires separate demo approvals", async ({
  page,
}) => {
  await screen(page, 360);
  await signup(page);
  await button(page, "Settings").click();
  await page.getByLabel("Maximum spice level").selectOption("4");
  await page.getByLabel("Chatbot tone").selectOption("foodie");
  await button(page, "Save preferences").click();
  await send(page, "Show the menu for Sweet Corner 85");
  const picks = page.locator(".picks .dish");
  await expect(picks.first()).toBeVisible();
  await expect(page.locator(".activity")).toContainText("get_menu");
  await expect(page.locator(".answer")).toContainText("My pick");
  await geometry(page);
  await page.reload();
  await expect(page.locator(".mine")).toContainText(
    "Show the menu for Sweet Corner 85",
  );
  await picks
    .first()
    .getByRole("button", { name: /Add to cart/ })
    .click();
  const tab = page.locator("nav button").filter({ hasText: "Cart" });
  await expect(tab).toContainText("1");
  await tab.click();
  await page.getByRole("button", { name: /Increase/ }).click();
  await expect(tab).toContainText("2");
  await expect(page.locator(".receipt")).toContainText("Estimated delivery");
  await geometry(page);
  await button(page, "Demo checkout").click();
  const dialog = page.getByRole("dialog", { name: "Demo checkout" });
  await expect(dialog).toContainText("No payment");
  await dialog.getByText("Keep editing").click();
  await expect(dialog).not.toBeVisible();
  await button(page, "Genie chat").click();
  await send(page, "make it eight");
  await expect(page.locator(".review:visible")).toContainText(
    "two separate approvals",
  );
  await tab.click();
  await button(page, "Demo checkout").click();
  await dialog.getByRole("button", { name: "Confirm order" }).click();
  await dialog.getByRole("button", { name: "Confirm again" }).click();
  await expect(page.locator("nav [aria-current]")).toHaveText("Orders");
  await expect(page.locator(".scroll article progress")).toBeVisible();
  await expect(tab).toContainText("0");
});
test("mobile menu keeps its place across increments and different dishes, then supports one-order and saved budgets", async ({
  page,
}) => {
  await screen(page, 360);
  await signup(page);
  await send(page, "Set my budget to ₹800");
  await send(page, "Show the menu for Sweet Corner 85");
  const dishes = page.locator(".picks .dish");
  const first = dishes.first(),
    second = dishes.nth(1);
  const add = (dish: typeof first) =>
    dish.getByRole("button", { name: /Add to cart/ });
  await first.getByRole("button", { name: /More servings/ }).click();
  await expect(add(first)).toHaveAccessibleName(/2 ×/);
  await geometry(page);
  await add(first).click();
  await expect(first).toContainText("In cart: 2");
  await expect(add(second)).toBeEnabled();
  await expect(first).toBeInViewport();
  await add(second).click();
  await expect(button(page, "Raise budget to ₹954")).toBeVisible();
  await button(page, "Allow for this order only").click();
  await expect(second).toContainText("In cart: 1");
  await expect(page.locator(".profile-line")).toContainText("₹800 budget");
  await expect(page.locator(".review:visible")).toContainText("₹954");
  await page.reload();
  await expect(add(second)).toBeEnabled();
  await add(second).click();
  await button(page, "Raise budget to ₹1,226").click();
  await expect(second).toContainText("In cart: 2");
  await expect(page.locator(".profile-line")).toContainText("₹1,226 budget");
  await button(page, "Settings").click();
  await expect(page.getByLabel("Budget")).toHaveValue("1226");
  await geometry(page);
});
test("a named multi-item prompt edits both lines together and a lowered budget can be resolved at checkout", async ({
  page,
}) => {
  await screen(page, 1440);
  await signup(page);
  await send(page, "Show the menu for Sweet Corner 85");
  await send(page, "Add 2 Masala Dosa and 1 Medu Vada");
  await expect(page.locator("aside .line")).toHaveCount(2);
  await expect(page.locator("aside")).toContainText("2 × Masala Dosa");
  await expect(page.locator("aside")).toContainText("1 × Medu Vada");
  await expect(button(page, "Start group order")).toBeInViewport();
  await page.locator("nav button").filter({ hasText: "Cart" }).click();
  for (const width of widths) {
    await screen(page, width);
    await geometry(page);
    await expect(button(page, "Start group order")).toBeInViewport({
      ratio: 1,
    });
    const basket = page.locator(".cart-page .basket");
    const [first, second] = await basket.locator(".line").evaluateAll((lines) =>
      lines.map((line) => {
        const price = line
          .querySelector("strong.price")!
          .getBoundingClientRect();
        const controls = line
          .querySelector(".line-controls")!
          .getBoundingClientRect();
        return {
          right: price.right,
          left: controls.left,
          width: controls.width,
        };
      }),
    );
    expect(first).toEqual(second);
    const items = (await basket.boundingBox())!;
    const summary = (await page.locator(".cart-summary").boundingBox())!;
    if (width >= 1024) {
      expect(summary.y).toBeCloseTo(items.y);
      expect(summary.x).toBeGreaterThan(items.x + items.width);
    } else {
      expect(summary.x).toBeCloseTo(items.x);
      expect(summary.width).toBeCloseTo(items.width);
      expect(summary.y).toBeGreaterThan(items.y + items.height);
    }
  }
  await screen(page, 1440);
  await button(page, "Genie chat").click();
  await send(page, "Set my default budget to ₹299");
  await button(page, "View budget options in chat").click();
  await button(page, "Allow for this order only").click();
  await expect(page.locator("aside")).toContainText("this order only");
  await expect(button(page, "Confirm order")).toBeEnabled();
  await expect(page.locator(".profile-line")).toContainText("₹299 budget");
  await geometry(page);
});
test("cart increments over budget open the same chat choices and retry only after consent", async ({
  page,
}) => {
  await screen(page, 390);
  await signup(page);
  await send(page, "Set my budget to ₹299");
  await send(page, "order D2114");
  const cart = page.locator("nav button").filter({ hasText: "Cart" });
  await cart.click();
  await page.getByRole("button", { name: /Increase/ }).click();
  await expect(button(page, "Raise budget to ₹544")).toBeVisible();
  await expect(cart).toContainText("1");
  await button(page, "Allow for this order only").click();
  await expect(cart).toContainText("2");
  await expect(page.locator(".profile-line")).toContainText("₹299 budget");
  await expect(page.locator(".review:visible")).toContainText("₹544");
});
test("chat updates sync immediately with Settings and the same thread survives refresh", async ({
  page,
}) => {
  await screen(page, 390);
  await signup(page);
  for (const label of [
    "Browse menus",
    "Suggest something light",
    "Track my order",
    "Show my preferences",
  ]) {
    await expect(button(page, label)).toBeVisible();
  }
  await send(page, "set my default budget to ₹300");
  await expect(page.locator(".profile-line")).toContainText("₹300 budget");
  await send(page, "remember I'm allergic to peanuts");
  await send(page, "set my spice preference to mild");
  await send(page, "be concise");
  await send(page, "set my city to Pune");
  await send(page, "something under ₹200 right now");
  await button(page, "Settings").click();
  await expect(page.getByLabel("Budget")).toHaveValue("300");
  await expect(page.getByLabel("Maximum spice level")).toHaveValue("2");
  await expect(page.getByLabel("Chatbot tone")).toHaveValue("concise");
  await expect(page.locator('select[name="city"]')).toHaveCount(0);
  await expect(page.locator(".detected-city")).toContainText("Bengaluru");
  await expect(page.locator('input[value="peanut"]')).toBeChecked();
  await page.getByLabel("Budget").fill("700");
  await button(page, "Save preferences").click();
  await send(page, "Show my preferences");
  await expect(page.locator(".answer").last()).toContainText("₹700");
  await page.reload();
  await expect(page.locator(".mine").first()).toHaveText(
    "set my default budget to ₹300",
  );
  await expect(page.locator(".answer").last()).toContainText("₹700");
  await send(page, "clear my budget limit");
  await expect(page.locator(".profile-line")).toContainText(
    "No personal budget cap",
  );
  await send(page, "reset my preferences");
  await expect(page.locator(".profile-line")).toContainText("₹500 budget");
  await expect(page.locator(".profile-line")).toContainText("Peanut");
  await geometry(page);
});
