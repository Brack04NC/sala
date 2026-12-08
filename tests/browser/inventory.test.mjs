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

test("inventory draft can be saved after abandoning a conflicting settings draft", async (t) => {
  const page = await openPage(t, { legacyDemo: true });
  await navigate(page, "Impostazioni");
  await button(page, "Seleziona tavolo T1").click();
  const zone = page.getByLabel("Preferenza di posizione del tavolo");
  assert.equal(await zone.inputValue(), "window");
  await zone.selectOption("inner");
  await button(page, "Applica alla bozza").click();
  await page.getByLabel("Durata predefinita (min)").fill("135");
  const save = button(page, "Salva inventario");
  await save.click();
  await page.getByText(/Salva o scarta prima le altre bozze/).waitFor();
  assert.equal((await archive(page)).tables.find(t => t.id === "T1").zone, "window");
  await button(page, "Scarta impostazioni").click();
  await save.click();
  await page.getByText("Inventario tavoli salvato.", { exact: true }).waitFor();
  assert.equal((await archive(page)).tables.find(t => t.id === "T1").zone, "inner");
});

test("inventory keeps the footprint of a rotated table with a booking", async (t) => {
  const page = await openPage(t, { legacyDemo: true });
  const table = async () => (await archive(page)).tables.find((t) => t.id === "T6");
  const zone = page.getByLabel("Preferenza di posizione del tavolo");
  const editPositionPreference = async (value) => {
    await button(page, "Seleziona tavolo T6").click();
    await zone.selectOption(value);
    await button(page, "Applica alla bozza").click();
    await button(page, "Salva inventario").click();
    await page.getByText("Inventario tavoli salvato.", { exact: true }).waitFor();
  };

  await navigate(page, "Impostazioni");
  await editPositionPreference("window");
  assert.deepEqual((await table()).specification, { seats: 4, width: 100, height: 70 });

  await navigate(page, "Sala");
  await page.getByRole("button", { name: /^T6, 4 posti,/ }).click();
  await button(page, "Ruota").click();
  await page.getByText(/Rotazione aggiornata/).waitFor();
  const rotated = await table();
  assert.deepEqual([rotated.w, rotated.h, rotated.rotation], [70, 100, 90]);
  const bookings = (await archive(page)).bookings;

  await navigate(page, "Impostazioni");
  await editPositionPreference("inner");
  assert.deepEqual(await table(), { ...rotated, zone: "inner" });
  assert.deepEqual((await archive(page)).bookings, bookings);
});

test("a failed floor plan write keeps the draft available for retry", async (t) => {
  const page = await openPage(t);
  await navigate(page, "Impostazioni");
  const editor = page.getByRole("region", { name: "Disegnatore della sala" });
  const width = editor.getByLabel("Larghezza sala");
  await width.fill("7.5");
  await width.press("Tab");
  const save = button(editor, "Salva planimetria");

  await page.evaluate((key) => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (target, value) {
      if (target === key) {
        Storage.prototype.setItem = write;
        throw new DOMException("Quota esaurita", "QuotaExceededError");
      }
      write.call(this, target, value);
    };
  }, restaurantConfig.storageKey);

  await save.click();
  await editor.getByText(/Salvataggio non riuscito.*Quota esaurita/).waitFor();
  await editor.getByText("Bozza da salvare", { exact: true }).waitFor();
  assert.equal(await width.inputValue(), "7.5");
  assert.equal((await archive(page)).room.w, 700);

  await save.click();
  await editor.getByText("Planimetria salvata", { exact: true }).waitFor();
  assert.equal((await archive(page)).room.w, 750);
  await page.reload();
  await navigate(page, "Impostazioni");
  assert.equal(await width.inputValue(), "7.5");
});
