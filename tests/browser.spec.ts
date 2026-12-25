import "./guard";
import { test, expect } from "@playwright/test";
test("mobile signup, edit cart through MCP, consent and pushed tracking", async ({
  page,
}) => {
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
  await confirm.click();
  await expect(page.locator("article b")).toHaveText("PLACED");
  await expect(page.locator("article b")).toHaveText("ACCEPTED", {
    timeout: 17000,
  });
  await page.getByTitle("Log out").click();
  await page.getByText("Have an account? Log in").click();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("only-test-123456");
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await expect(page.getByText("Recent orders")).toBeVisible();
  expect(
    await page.evaluate(() => document.body.scrollWidth <= innerWidth),
  ).toBe(true);
});
