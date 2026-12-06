import assert from "node:assert/strict";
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
