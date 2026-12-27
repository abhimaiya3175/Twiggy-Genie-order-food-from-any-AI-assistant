import "./guard";
import { expect, test } from "@playwright/test";

test("all five views use the detected city after a move", async ({ page }) => {
  await page.setExtraHTTPHeaders({ "x-twiggy-test-geo": "12.96801,77.5871" });
  await page.goto("/");
  await page.getByLabel("Email").fill(crypto.randomUUID() + "@example.org");
  await page.getByLabel("Password").fill(crypto.randomUUID());
  await page.getByRole("button", { name: "Create account" }).click();
  const badge = page.locator("header .city");
  await expect(badge).toHaveText("Bengaluru");
  await page.setExtraHTTPHeaders({ "x-twiggy-test-geo": "19.05897,72.87822" });
  await page.reload();
  await expect(badge).toHaveText("Mumbai");
  await expect(page.locator("button.city, .city button")).toHaveCount(0);
  await expect(page.locator(".profile-line")).toContainText("Mumbai");
  const tab = (name: RegExp) =>
    page.getByRole("navigation").getByRole("button", { name }).click();
  await tab(/^Explore/);
  await expect(
    page.getByRole("heading", { name: "Explore Mumbai" }),
  ).toBeVisible();
  await expect(page.locator(".venue-option").first()).toBeVisible();
  await tab(/^Cart/);
  await expect(page.locator(".cart-page .basket-heading")).toContainText(
    "Mumbai",
  );
  await page.getByRole("button", { name: "Start group order" }).click();
  await expect(page.getByRole("dialog")).toContainText("restaurants in Mumbai");
  await page.keyboard.press("Escape");
  await tab(/^Orders/);
  await expect(page.locator(".orders h1")).toHaveText("Orders in Mumbai");
  await tab(/^Settings/);
  await expect(page.locator(".detected-city strong")).toHaveText("Mumbai");
  await expect(
    page.getByText("Detected automatically from your location"),
  ).toBeVisible();
  await expect(
    page.locator('[name="city"],[name="lat"],[name="lng"]'),
  ).toHaveCount(0);
  const address = page.getByLabel("Delivery address");
  await expect(address).toBeEditable();
  await expect(address).not.toHaveValue(/Bengaluru/);
  await page.setExtraHTTPHeaders({ "x-twiggy-test-geo": "28.62248,77.21457" });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(badge).toHaveText("Delhi");
  await expect(page.locator(".profile-line")).toContainText("Delhi");
});

test("an out-of-area session can only read the service notice or log out", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ "x-twiggy-test-geo": "13.3409,74.7421" });
  const paths: string[] = [];
  page.on("request", (req) => {
    const path = new URL(req.url()).pathname;
    if (path.startsWith("/api/")) paths.push(req.method() + " " + path);
  });
  const email = crypto.randomUUID() + "@example.org";
  const password = crypto.randomUUID();
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const credentials = async () => {
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
  };
  const verifyLock = async () => {
    await expect(
      page.getByRole("heading", {
        name: "Service is not available in your location",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByText(
        "Twiggy Genie is currently available only in Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, and Pune.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(page.locator("header .brand")).toHaveText("Twiggy Genie");
    await expect(
      page.locator(
        "nav, aside, .mobile-bar, .city, input, textarea, select, form, a",
      ),
    ).toHaveCount(0);
    await expect(page.getByRole("button")).toHaveText(["Log out", "Log out"]);
    await expect(page.locator(".location-body .primary")).toBeInViewport();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  };
  await page.goto("/#group=" + crypto.randomUUID());
  await credentials();
  await expect(
    page.locator('[name="address"], [name="city"], [name="lat"], [name="lng"]'),
  ).toHaveCount(0);
  await button("Create account").click();
  await verifyLock();
  await page.locator("header button").click();
  await expect(button("Create account")).toBeVisible();
  await page.setViewportSize({ width: 360, height: 800 });
  await page.getByText("Have an account? Log in").click();
  await credentials();
  await button("Log in").click();
  await verifyLock();
  await page.setExtraHTTPHeaders({ "x-vercel-ip-city": "Bengaluru" });
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "We couldn’t verify your location" }),
  ).toBeVisible();
  await expect(
    page.locator("nav, aside, .mobile-bar, input, textarea, select"),
  ).toHaveCount(0);
  await page.setExtraHTTPHeaders({ "x-twiggy-test-geo": "13.3409,74.7421" });
  await page.reload();
  await verifyLock();
  await page.locator(".location-body .primary").click();
  await expect(button("Create account")).toBeVisible();
  expect(paths).toEqual([
    "POST /api/auth/signup",
    "POST /api/auth/logout",
    "POST /api/auth/login",
    "GET /api/profile",
    "GET /api/profile",
    "POST /api/auth/logout",
  ]);
  expect(
    (await page.context().cookies()).some((c) => c.name === "twiggy"),
  ).toBe(false);
});

test("moving outside the area locks an active workspace on the next API call", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Email").fill(crypto.randomUUID() + "@example.org");
  await page.getByLabel("Password").fill(crypto.randomUUID());
  await page.getByLabel("Delivery address").fill("Test street");
  await page.getByRole("button", { name: "Create account" }).click();
  const input = page.getByLabel("Message Genie");
  await expect(input).toBeVisible();
  await page.setExtraHTTPHeaders({ "x-twiggy-test-geo": "13.3409,74.7421" });
  await input.fill("show cart");
  await input.press("Enter");
  await expect(page.locator(".location-gate")).toBeVisible();
  await expect(page.locator("nav, aside, textarea")).toHaveCount(0);
});
