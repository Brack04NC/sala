import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { after, before } from "node:test";
import { chromium } from "playwright-core";
import { preview } from "vite";

// Run after npm run build. Set CHROMIUM_PATH to use a locally installed browser.
export function useBrowser() {
  let server, browser;
  before(async () => {
    server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
    const executablePath = process.env.CHROMIUM_PATH ||
      (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined);
    browser = await chromium.launch({ executablePath });
  });
  after(async () => {
    try {
      await browser?.close();
    } finally {
      await server?.close();
    }
  });
  return async (t, { initScript, viewport } = {}) => {
    const context = await browser.newContext({ viewport });
    const errors = [];
    t.after(async () => {
      await context.close();
      assert.deepEqual(errors, [], "Uncaught browser errors");
    });
    if (initScript) await context.addInitScript(initScript);
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(server.resolvedUrls.local[0]);
    await page.getByRole("button", { name: "Nuova prenotazione", exact: true }).waitFor();
    return page;
  };
}
