import assert from "node:assert/strict";
import test from "node:test";
import { useBrowser } from "./fixture.mjs";

const openPage = useBrowser();
const button = (root, name) => root.getByRole("button", { name, exact: typeof name === "string" });

test("the day calendar navigates free slots by keyboard and deduplicates bookings", async (t) => {
  const page = await openPage(t);
  const navigation = page.getByRole("navigation");
  await button(navigation, "Prenotazioni").click();
  assert.equal(await button(navigation, "Prenotazioni").getAttribute("aria-current"), "page");
  const calendar = page.getByRole("region", { name: "Calendario giornaliero" });
  const slots = calendar.locator(".time-slot-buttons button");
  assert.equal(await slots.locator("visible=true").count() > 0, true);
  assert.equal(await calendar.locator(".time-slot-buttons button[tabindex='0']").count(), 1);
  assert.equal(await button(calendar, /^19:00 · Giulia Bianchi/).count(), 1);
  assert.equal(await calendar.locator(".calendar-event").filter({ hasText: "Giulia Bianchi" }).count(), 9);
  const busy = button(calendar, "Non disponibile T1 alle 19:00");
  const reset = button(calendar, "Non disponibile T1 alle 20:30");
  assert.equal(await busy.isDisabled(), true);
  assert.equal(await reset.isDisabled(), true);

  const firstSlot = button(calendar, "Prenota T1 alle 18:00");
  await firstSlot.focus();
  await page.keyboard.press("ArrowRight");
  assert.equal(await button(calendar, "Prenota T1 alle 18:30").getAttribute("tabindex"), "0");
  await page.keyboard.press("ArrowRight");
  const afterBusy = button(calendar, "Prenota T1 alle 21:00");
  assert.equal(await afterBusy.evaluate((b) => document.activeElement === b), true);
  await page.keyboard.press("ArrowDown");
  const nextRow = button(calendar, "Prenota T2 alle 21:00");
  assert.equal(await nextRow.evaluate((b) => document.activeElement === b), true);
  await page.keyboard.press("Enter");
  const form = page.getByRole("dialog", { name: "Prenotazione", exact: true });
  assert.equal(await form.getByLabel("Orario", { exact: true }).inputValue(), "21:00");
  await page.keyboard.press("Escape");
  await form.waitFor({ state: "hidden" });
  assert.equal(await nextRow.evaluate((b) => document.activeElement === b), true);

  await page.getByRole("textbox", { name: "Cerca nel calendario" }).fill("Nessuna corrispondenza");
  assert.equal(await button(calendar, /^19:00 · Giulia Bianchi/).count(), 0);
  assert.equal(await busy.isDisabled(), true);
  assert.equal(await reset.isDisabled(), true);
});

test("the comparison and its parent dialog return focus to their openers", async (t) => {
  const page = await openPage(t);
  await button(page, "Mostra sala alle 18:00").click();
  const booking = button(page, "Giulia Bianchi");
  await booking.press("Enter");
  const form = page.getByRole("dialog", { name: "Prenotazione", exact: true });
  const trigger = button(form, "Trova disposizioni");
  await trigger.press("Enter");
  const comparison = page.getByRole("dialog", { name: "Componi i tavoli" });
  await comparison.getByRole("radio", { name: /Proposta 1/ }).waitFor();
  await page.keyboard.press("Escape");
  await comparison.waitFor({ state: "hidden" });
  assert.equal(await trigger.evaluate((b) => document.activeElement === b), true);
  await page.keyboard.press("Escape");
  await form.waitFor({ state: "hidden" });
  assert.equal(await booking.evaluate((b) => document.activeElement === b), true);
});

test("the guide remains visible and keyboard operable on a narrow phone", async (t) => {
  const page = await openPage(t, { viewport: { width: 320, height: 844 }, hasTouch: true });
  const guide = button(page, "Guida");
  await guide.waitFor();
  await guide.press("Enter");
  const close = button(page, "Chiudi guida");
  await close.waitFor();
  await page.keyboard.press("Escape");
  await close.waitFor({ state: "hidden" });
  assert.equal(await guide.evaluate((b) => document.activeElement === b), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
});
