import assert from "node:assert/strict";
import test from "node:test";
import { restaurantConfig } from "../../src/restaurant.config.ts";
import { useBrowser } from "./fixture.mjs";

const openPage = useBrowser();
const button = (root, name) => root.getByRole("button", { name, exact: true });
const navigate = (page, name) => button(page.getByRole("navigation"), name).click();
const archive = (page) => page.evaluate(
  (key) => JSON.parse(localStorage.getItem(key)), restaurantConfig.storageKey,
);

async function newBooking(page, name) {
  await button(page, "Nuova prenotazione").click();
  const form = page.getByRole("dialog", { name: "Prenotazione" });
  await form.getByLabel("Nome e cognome").fill(name);
  return form;
}

test("incomplete booking date can be corrected and saved", async (t) => {
  const page = await openPage(t);
  const form = await newBooking(page, "Test campo data");
  const date = form.getByLabel("Data", { exact: true });
  const initialDate = await date.inputValue();
  await date.fill("");
  assert.equal(await form.isVisible(), true);
  assert.equal((await archive(page)).bookings.some(b => b.name === "Test campo data"), false);
  await date.fill(initialDate);
  await button(form, "Aggiungi prenotazione").click();
  await form.waitFor({ state: "hidden" });
  await page.reload();
  await button(page, "Test campo data").waitFor();
});

test("discard confirmation protects a dirty form and saved requests open the proposal", async (t) => {
  const page = await openPage(t);
  await navigate(page, "Prenotazioni");
  const form = await newBooking(page, "Gruppo in attesa");
  const prompts = [];
  page.on("dialog", async (dialog) => {
    prompts.push(dialog.message());
    await dialog.dismiss();
  });
  await button(form, "Chiudi prenotazione").click();
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /scart/i);
  assert.equal(await form.getByLabel("Nome e cognome").inputValue(), "Gruppo in attesa");
  await form.getByLabel("Numero di persone").fill("100");
  await button(form, "Aggiungi prenotazione").click();
  await button(page, "Scarta proposta").waitFor({ timeout: 15000 });
  const [record] = (await archive(page)).bookings.filter(b => b.name === "Gruppo in attesa");
  assert.equal(record.status, "pending");
  assert.equal(record.guests, 100);
  assert.equal(prompts.length, 1);
});

test("a failed booking write keeps the form available to retry", async (t) => {
  const page = await openPage(t);
  const form = await newBooking(page, "Riprova salvataggio");
  await page.evaluate((key) => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (target, value) {
      if (target === key) {
        Storage.prototype.setItem = setItem;
        throw new DOMException("Storage quota reached", "QuotaExceededError");
      }
      setItem.call(this, target, value);
    };
  }, restaurantConfig.storageKey);
  await button(form, "Aggiungi prenotazione").click();
  await form.getByRole("alert").waitFor();
  assert.equal(await form.getByLabel("Nome e cognome").inputValue(), "Riprova salvataggio");
  assert.equal((await archive(page)).bookings.some(b => b.name === "Riprova salvataggio"), false);
  await button(form, "Aggiungi prenotazione").click();
  await form.waitFor({ state: "hidden" });
  assert.equal((await archive(page)).bookings.filter(b => b.name === "Riprova salvataggio").length, 1);
});

test("undo survives calendar navigation and restores the original booking", async (t) => {
  const page = await openPage(t);
  await navigate(page, "Prenotazioni");
  const original = (await archive(page)).bookings.find(b => b.name === "Giulia Bianchi");
  await page.getByRole("button", { name: /19:00 · Giulia Bianchi/ }).first().click();
  await button(page, "Elimina prenotazione").click();
  await button(page, "Annulla eliminazione").waitFor();
  assert.equal((await archive(page)).bookings.some(b => b.id === original.id), false);
  await button(page, "Periodo successivo").click();
  await button(page, "Annulla eliminazione").click();
  const restored = (await archive(page)).bookings.find(b => b.id === original.id);
  assert.deepEqual(restored, original);
});

test("a retired table still has its completed booking in the daily calendar", async (t) => {
  const page = await openPage(t, { legacyDemo: true });
  await navigate(page, "Prenotazioni");
  const card = page.getByRole("button", { name: /19:30 · Sofia Moretti/ });
  await card.click();
  const form = page.getByRole("dialog", { name: "Prenotazione" });
  await form.getByRole("combobox", { name: /^Stato/ }).selectOption("completed");
  await form.getByLabel("Ora effettiva").fill("20:45");
  await button(form, "Salva modifiche").click();
  await form.waitFor({ state: "hidden" });
  await button(page, "Periodo successivo").click();
  await navigate(page, "Impostazioni");
  await button(page, "Rimuovi tavolo T4").click();
  await button(page, "Salva inventario").click();
  assert.equal((await archive(page)).tables.some(table => table.id === "T4"), false);
  await navigate(page, "Prenotazioni");
  await button(page, "Periodo precedente").click();
  await card.waitFor();
  assert.match(await card.textContent(), /T4.*Conclusa/);
});

async function recordMoment(page, guest, status, time) {
  await page.getByLabel("Stato di " + guest).selectOption(status);
  const dialog = page.getByRole("dialog", { name: "Istante del servizio" });
  await dialog.getByLabel("Ora effettiva").fill(time);
  await dialog.getByRole("button", { name: /^Conferma / }).click();
}

test("a late finish retains the next table assignment through reload and blocks early seating", async (t) => {
  const page = await openPage(t, { legacyDemo: true });
  // T6 has back-to-back bookings at 20:00, 21:15 and 22:30 in the demo.
  await recordMoment(page, "Luca Ferrari", "seated", "20:10");
  await recordMoment(page, "Luca Ferrari", "completed", "21:10");
  assert.equal((await archive(page)).bookings.find(b => b.name === "Luca Ferrari").status, "completed");
  await page.reload();
  const next = page.getByLabel("Stato di Matteo Gallo");
  assert.equal(await next.inputValue(), "confirmed");
  await page.getByText(/Tavolo disponibile dalle .*21:25/).first().waitFor();
  await recordMoment(page, "Matteo Gallo", "seated", "21:24");
  const booking = (await archive(page)).bookings.find(b => b.name === "Matteo Gallo");
  assert.equal(booking.status, "confirmed");
  assert.deepEqual(booking.tables, ["T6"]);
  const dialog = page.getByRole("dialog", { name: "Istante del servizio" });
  if (await dialog.isVisible()) await button(dialog, "Annulla").click();
  await recordMoment(page, "Matteo Gallo", "seated", "21:25");
  assert.equal(await next.inputValue(), "seated");
});
