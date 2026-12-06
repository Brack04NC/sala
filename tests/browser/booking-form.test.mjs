import assert from "node:assert/strict";
import test from "node:test";
import { restaurantConfig } from "../../src/restaurant.config.ts";
import { useBrowser } from "./fixture.mjs";

const openPage = useBrowser();

test("invalid civil times leave the booking editable until corrected", async (t) => {
  const page = await openPage(t);
  await page.getByRole("button", { name: "Nuova prenotazione", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Prenotazione" });
  const date = form.getByLabel("Data", { exact: true });
  const time = form.getByLabel("Orario", { exact: true });
  const tables = form.getByRole("combobox", { name: "Assegnazione tavolo" });

  await form.getByLabel("Nome e cognome").fill("Prenotazione DST");
  await date.fill("2026-03-29");
  await time.fill("02:30");
  await form.getByText(/l’ora 02:30 .* non esiste/i).waitFor();
  assert.equal(await tables.isDisabled(), true);
  await date.fill("2026-10-25");
  await form.getByText(/l’ora 02:30 .* è ripetuta/i).waitFor();
  assert.equal(await tables.isDisabled(), true);
  await time.fill("03:30");
  assert.equal(await tables.isEnabled(), true);
  assert.equal(await form.getByLabel("Nome e cognome").inputValue(), "Prenotazione DST");
  await form.getByRole("button", { name: "Aggiungi prenotazione" }).click();
  await form.waitFor({ state: "hidden" });
});

test("the booking form lists the compositions from the draft's time slot", async (t) => {
  const page = await openPage(t, { legacyDemo: true });
  await page.getByRole("button", { name: "Ottimizza sala" }).click();
  await page.getByRole("button", { name: "Approva disposizione" }).click();
  await page.getByRole("button", { name: "Conferma allestimento" }).click();
  const group = await page.evaluate((key) => {
    const { assemblies } = JSON.parse(localStorage.getItem(key));
    return assemblies[0];
  }, restaurantConfig.storageKey);
  assert.ok(group);

  await page.getByRole("button", { name: "Nuova prenotazione", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Prenotazione" });
  const time = form.getByLabel("Orario", { exact: true });
  const tables = form.getByRole("combobox", { name: "Assegnazione tavolo" });
  const hasGroup = () => tables.evaluate(
    (select, ids) => Array.from(select.options).some((option) => option.value === ids),
    group.tableIds.join(","),
  );
  assert.equal(await hasGroup(), true);
  await time.fill("18:30");
  assert.equal(await hasGroup(), false);
  await time.fill("20:30");
  assert.equal(await hasGroup(), true);
});
