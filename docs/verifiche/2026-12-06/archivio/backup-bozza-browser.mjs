import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, preview } from "vite";
import { chromium } from "playwright-core";
import { restaurantConfig } from "../../../../src/restaurant.config.ts";
import { backupText } from "../../../../src/storage.ts";

// Eseguire dalla radice del repository.
const scratch = await mkdtemp(join(tmpdir(), "sala-audit-storage-"));
let server;
let browser;
try {
  const outDir = join(scratch, "dist");
  await build({
    logLevel: "silent",
    cacheDir: join(scratch, "cache"),
    build: { outDir },
  });
  server = await preview({
    logLevel: "silent",
    build: { outDir },
    preview: { host: "127.0.0.1", port: 0 },
  });
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium" });
  const context = await browser.newContext();
  const page = await context.newPage();
  const key = restaurantConfig.storageKey;
  page.setDefaultTimeout(7500);
  await page.goto(server.resolvedUrls.local[0]);
  await page
    .getByRole("button", { name: "Nuova prenotazione", exact: true })
    .waitFor();
  const state = () => page.evaluate((id) => JSON.parse(localStorage.getItem(id)), key);
  const old = await state();
  await page.getByRole("button", { name: "Impostazioni", exact: true }).click();
  await page.getByLabel("Durata predefinita (min)").fill("105");
  const incoming = { ...old, revision: 1000, bookings: [], history: [] };
  const nav = new Promise((resolve, reject) =>
    page.once("dialog", async (dialog) => {
      try {
        assert.equal(dialog.type(), "beforeunload");
        await dialog.dismiss();
        resolve(dialog.type());
      } catch (error) {
        reject(error);
      }
    }),
  );
  await page.getByLabel("Importa backup completo").setInputFiles({
    name: "fixture.json",
    mimeType: "application/json",
    buffer: Buffer.from(backupText(incoming)),
  });
  await page.getByRole("button", { name: "Conferma ripristino" }).click();
  const afterImport = await state();
  console.log({
    navigationDialog: await nav,
    importedRevision: afterImport.revision,
    importedBookings: afterImport.bookings.length,
  });
  assert.equal(afterImport.revision, 1000);
  assert.equal(afterImport.bookings.length, 0);
  await page.getByRole("button", { name: "Salva impostazioni" }).click();
  const overwritten = await state();
  const recovery = await page.evaluate(
    (id) => JSON.parse(localStorage.getItem(id + ":recovery")),
    key,
  );
  assert.equal(overwritten.settings.duration, 105);
  assert.ok(old.bookings.length > 0);
  assert.deepEqual(overwritten.bookings.map((b) => b.id), old.bookings.map((b) => b.id));
  console.log({
    persistedAfterDraftSave: overwritten.bookings.length,
    recoveryBookings: recovery.bookings.length,
    originalBookings: old.bookings.length,
  });
} finally {
  await browser?.close();
  await server?.close();
  await rm(scratch, { recursive: true, force: true });
}
