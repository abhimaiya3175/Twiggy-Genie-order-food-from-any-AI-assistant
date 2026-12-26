import "./guard";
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
async function signup(page: Page) {
  const paths: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/api/")) paths.push(new URL(req.url()).pathname);
  });
  await page.goto("/");
  await page.getByLabel("Email").fill(crypto.randomUUID() + "@example.org");
  await page.getByLabel("Password").fill("only-test-123456");
  await page.getByLabel("Delivery address").fill("Test square 1");
  await page.getByLabel("Budget").fill("4000");
  expect(paths).toHaveLength(0);
  await button(page, "Create account").click();
  await expect(page.getByLabel("Message Genie")).toBeVisible();
  return paths;
}
async function send(page: Page, s: string) {
  const input = page.getByLabel("Message Genie");
  await input.fill(s);
  await input.press("Enter");
  await expect(button(page, "New chat")).toBeEnabled();
}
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
  await expect(page.locator('select[name="city"]')).toHaveValue("Pune");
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
