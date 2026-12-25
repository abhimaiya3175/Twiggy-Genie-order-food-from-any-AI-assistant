import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";
export default defineConfig({
  testMatch: "**/*.spec.ts",
  workers: 1,
  timeout: 75000,
  use: {
    baseURL: "http://127.0.0.1:3000",
    launchOptions: {
      executablePath: [
        process.env.CHROMIUM_PATH,
        "/usr/bin/chromium",
        "C:/Program Files/Google/Chrome/Application/chrome.exe",
      ].find((path) => path && existsSync(path)),
    },
  },
});
