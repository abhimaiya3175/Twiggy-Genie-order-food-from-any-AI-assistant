import "./guard";
import { test, expect } from "@playwright/test";
test("mobile signup, edit cart through MCP, consent and pushed tracking", async ({
  page,
}) => {
  test.setTimeout(155000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const email = crypto.randomUUID() + "@example.org";
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("only-test-123456");
  await page.getByLabel("Delivery address").fill("Test square 1");
  await page.getByLabel("Budget").fill("4000");
  await page.getByRole("button", { name: "Create account" }).click();
  const send = async (s: string) => {
    await page.getByLabel("Message Genie").fill(s);
    await page.getByLabel("Send", { exact: true }).click();
  };
  await send("order D2114");
  const confirm = page.getByRole("button", { name: "Confirm order" });
  await expect(confirm).toBeEnabled({ timeout: 20000 });
  await send("yes, but make it two");
  await expect(
    page.getByText("2 × Mysore", { exact: false }).first(),
  ).toBeVisible();
  await expect(page.getByText("Recent orders")).toHaveCount(0);
  // Observe real server events and rule out the single-order polling fallback.
  const polls: string[] = [];
  page.on("request", (req) => {
    if (/\/api\/orders\/[a-f\d-]+$/.test(req.url())) polls.push(req.url());
  });
  const connected = page.waitForResponse(
    (res) =>
      res.url().endsWith("/events") &&
      res.headers()["content-type"]?.includes("text/event-stream"),
  );
  await confirm.click();
  await connected;
  const badge = page
    .getByRole("log", { name: "Conversation" })
    .locator(".answer .chat-status");
  await expect(badge).toContainText("Placed");
  const bar = page.getByLabel("Open cart and orders");
  await expect(bar).toContainText("Placed");
  await expect(bar).toContainText("Accepted", {
    timeout: 17000,
  });
  for (const status of [
    "Accepted",
    "Preparing",
    "Out for delivery",
    "Delivered",
  ]) {
    await expect(badge).toContainText(status, { timeout: 48000 });
    await expect(badge).toBeVisible();
  }
  expect(polls).toEqual([]);
  await page.getByTitle("Log out").click();
  await page.getByText("Have an account? Log in").click();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("only-test-123456");
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.getByRole("button", { name: "Orders", exact: true }).click();
  await expect(page.locator(".scroll article")).toContainText("Mysore");
  expect(
    await page.evaluate(() => document.body.scrollWidth <= innerWidth),
  ).toBe(true);
});
test("desktop keeps serving counts and restrictions through suggestions and personal token settings", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const password = crypto.randomUUID();
  await page.getByLabel("Email").fill(crypto.randomUUID() + "@example.org");
  await page.getByLabel("Password").fill(password);
  await page.getByLabel("Delivery address").fill("Test corner");
  await page.getByLabel("Budget").fill("4000");
  await page.getByRole("button", { name: "Create account" }).click();
  const send = async (message: string) => {
    await page.getByLabel("Message Genie").fill(message);
    await page.getByLabel("Send", { exact: true }).click();
  };
  await send("order paneer from Sweet Corner 85");
  await expect(page.getByText(/eligible match/)).toBeVisible();
  await expect(page.getByText("Your picks will appear here.")).toBeVisible();
  await send("show me two dosas from Sweet Corner 85 under ₹600, no peanuts");
  await page
    .getByRole("button", { name: /2 × .*Dosa/ })
    .first()
    .click();
  await expect(page.locator("aside .line b").first()).toContainText("2 ×");
  await expect(page.locator("aside")).toContainText("₹599 limit");
  await page.getByRole("button", { name: "Clear cart" }).click();
  await expect(page.getByText("Cart cleared.")).toBeVisible();
  await send("kam teekha dosa ₹500 ke andar, bina moongfali");
  await expect(page.getByText(/Simulated order karein/)).toBeVisible();
  await send("Nahi");
  await expect(page.getByRole("button", { name: "Confirm order" })).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByLabel("Current password").fill(password);
  await page.getByRole("button", { name: "Create token" }).click();
  await expect(page.getByLabel(/Copy now/)).toBeVisible();
  // Isolate clipboard reads and writes from the workstation.
  await page.evaluate(() => {
    let value = "";
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (s: string) => {
          value = s;
        },
        readText: async () => value,
      },
    });
  });
  await page.getByRole("button", { name: "Copy token" }).click();
  await expect(page.getByText("Copied", { exact: true })).toBeVisible();
  expect(
    await page.getByLabel(/Copy now/).evaluate(async (el) => {
      const token = (el as HTMLInputElement).value;
      const copied = (await navigator.clipboard.readText()) === token;
      await navigator.clipboard.writeText("");
      return (
        copied &&
        !JSON.stringify([localStorage, sessionStorage]).includes(token)
      );
    }),
  ).toBe(true);
  await page.getByRole("button", { name: "Revoke" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Revoke" }).click();
  await dialog.getByRole("button", { name: "Revoke token" }).click();
  await expect(page.getByRole("button", { name: "Revoke" })).toHaveCount(0);
  await page.getByRole("button", { name: "Genie chat" }).click();
  await page.setViewportSize({ width: 360, height: 800 });
  expect(
    await page.evaluate(() => document.body.scrollWidth <= innerWidth),
  ).toBe(true);
});
