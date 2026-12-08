import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { restaurantConfig } from "../../src/restaurant.config.ts";
import { useBrowser } from "./fixture.mjs";

const openPage = useBrowser();
const key = restaurantConfig.storageKey;
const archive = (page, name = key) => page.evaluate((id) => JSON.parse(localStorage.getItem(id)), name);

test("the fresh demo draws the full room and saves its nineteen tables", async (t) => {
  const page = await openPage(t, { viewport: { width: 390, height: 844 } });
  await page.getByLabel("Planimetria interattiva sala di 7 per 10 metri").waitFor();
  assert.equal((await archive(page)).tables.length, 19);
  assert.equal(await page.locator(".floor-table").count(), 19);
  await page.getByRole("button", { name: "Composizione Tavolata a L, 49 posti, 45 prenotati" }).waitFor();
  await page.getByText("45/49 COPERTI", { exact: true }).waitFor();
  const agenda = page.locator(".inspector");
  for (const id of ["T1", "T6", "T9"]) {
    await page.getByRole("button", { name: new RegExp(`^${id},`) }).click();
    assert.equal(await agenda.getByRole("button", { name: "Giulia Bianchi", exact: true }).count(), 1);
  }
  await page.getByRole("button", { name: /^T19,/ }).click();
  await page.getByRole("heading", { name: "Tavolo T19" }).waitFor();
  assert.equal(await agenda.getByRole("button", { name: "Luca Ferrari", exact: true }).count(), 1);
  await page.reload();
  await page.getByLabel("Planimetria interattiva sala di 7 per 10 metri").waitFor();
  assert.equal(await page.locator(".floor-table").count(), 19);
});

test("startup reports a persistence error only after the first write fails", async (t) => {
  const observePersistenceAlerts = `
    window.salaPersistenceAlerts = [];
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.nodeType !== Node.ELEMENT_NODE) continue;
          const alert = node.matches('.persistence-error')
            ? node
            : node.querySelector('.persistence-error');
          if (alert) window.salaPersistenceAlerts.push(alert.textContent);
        }
      }
    }).observe(document, { childList: true, subtree: true });
  `;
  const failFirstArchiveWrite = `
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (target, value) {
      if (target === ${JSON.stringify(key)}) {
        Storage.prototype.setItem = write;
        throw new DOMException('Quota iniziale esaurita', 'QuotaExceededError');
      }
      write.call(this, target, value);
    };
  `;
  const healthy = await openPage(t, { initScript: observePersistenceAlerts });
  await healthy.waitForFunction((storageKey) => localStorage.getItem(storageKey) !== null, key);
  assert.deepEqual(await healthy.evaluate(() => window.salaPersistenceAlerts), []);

  const failed = await openPage(t, { initScript: observePersistenceAlerts + failFirstArchiveWrite });
  const alert = failed.getByText(/Le modifiche non risultano salvate.*Quota iniziale esaurita/);
  await alert.waitFor();
  assert.equal(await archive(failed), null);
  assert.match((await failed.evaluate(() => window.salaPersistenceAlerts))[0], /Quota iniziale esaurita/);
  await failed.getByRole("button", { name: "Riprova salvataggio", exact: true }).click();
  await alert.waitFor({ state: "hidden" });
  assert.equal((await archive(failed)).tables.length, 19);
});

test("loading the previous demo preserves it until an explicit reset", async (t) => {
  const page = await openPage(t, { legacyDemo: true });
  assert.equal((await archive(page)).tables.length, 12);
  await page.getByRole("navigation").getByRole("button", { name: "Impostazioni" }).click();
  await page.getByRole("button", { name: "Ripristina dati demo", exact: true }).click();
  await page.getByRole("dialog", { name: "Ripristino dati demo" })
    .getByRole("button", { name: "Ripristina demo", exact: true }).click();
  assert.equal((await archive(page)).tables.length, 19);
  assert.equal((await archive(page, `${key}:recovery`)).tables.length, 12);
});

test("restoring a backup clears the old drafts without reloading the document", async (t) => {
  const page = await openPage(t);
  const settings = () => page.getByRole("navigation").getByRole("button", { name: "Impostazioni" }).click();
  const duration = page.getByLabel("Durata predefinita (min)");
  const original = await archive(page);
  const incoming = { ...original, bookings: [], history: [] };
  const upload = () => page.getByLabel("Importa backup completo").setInputFiles({
    name: "Sala-backup-demo.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({
      format: "risto-sala-backup",
      version: 1,
      clientId: restaurantConfig.id,
      exportedAt: new Date().toISOString(),
      payload: incoming,
    })),
  });
  const modal = page.getByRole("dialog", { name: "Conferma importazione backup" });

  await settings();
  await duration.fill("135");
  await upload();
  await modal.getByRole("button", { name: "Annulla", exact: true }).click();
  assert.equal(await duration.inputValue(), "135");
  assert.deepEqual(await archive(page), original);

  const dialogs = [], navigations = [];
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.type());
    void dialog.dismiss();
  });
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) navigations.push(frame.url());
  });
  await upload();
  await modal.getByRole("button", { name: "Conferma ripristino", exact: true }).click();
  await page.getByLabel("Planimetria interattiva sala di 7 per 10 metri").waitFor();
  assert.deepEqual((await archive(page)).bookings, []);
  assert.deepEqual((await archive(page, `${key}:recovery`)).bookings, original.bookings);

  await settings();
  assert.equal(await duration.inputValue(), String(original.settings.duration));
  await duration.fill("105");
  await page.getByRole("button", { name: "Salva impostazioni", exact: true }).click();
  assert.equal((await archive(page)).settings.duration, 105);
  assert.deepEqual((await archive(page)).bookings, []);
  assert.deepEqual(dialogs, []);
  assert.deepEqual(navigations, []);
});

test("the recovery download preserves an unreadable copy as its original text", async (t) => {
  const page = await openPage(t);
  const invalid = '{"note":"sintetica è"\r\n';
  await page.evaluate(({ key, value }) => localStorage.setItem(`${key}:recovery`, value), {
    key,
    value: invalid,
  });
  await page.getByRole("navigation").getByRole("button", { name: "Impostazioni" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Esporta copia precedente", exact: true }).click();
  const file = await download;
  assert.equal(file.suggestedFilename(), "Sala-copia-precedente-originale.txt");
  assert.equal(await readFile(await file.path(), "utf8"), invalid);
});
