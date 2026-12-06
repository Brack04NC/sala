import assert from "node:assert/strict";
import test from "node:test";
import { restaurantConfig } from "../../src/restaurant.config.ts";
import { useBrowser } from "./fixture.mjs";

const openPage = useBrowser();
const key = restaurantConfig.storageKey;
const button = (root, name) => root.getByRole("button", { name, exact: true });
const archive = (page) => page.evaluate((name) => JSON.parse(localStorage.getItem(name)), key);
const localDate = () => new Intl.DateTimeFormat("sv-SE", {
  timeZone: restaurantConfig.timeZone,
  year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date());

function initializeRoom() {
  const date = localDate();
  const state = {
    schema: 1,
    revision: 0,
    demoOccupancyVersion: 1,
    layoutDate: date,
    layoutTime: 1170,
    tables: [240, 560, 880].map((x, i) => ({
      id: `T${i + 1}`, x, y: 430, w: 80, h: 80, seats: 4,
      seatProfile: "square4", rotation: 0, zone: "any", locked: false,
    })),
    assemblies: [],
    bookings: [],
    settings: { name: "Collaudo Sala", duration: 90, reset: 15, clearance: 25,
      tableModule: 80, guestPassage: 60, serviceAisle: 80 },
    room: { w: 1250, h: 850, elements: [{ id: "entry", kind: "door", label: "Ingresso",
      side: "south", x: 550, y: 825, w: 160, h: 25, accessDepth: 100 }] },
  };
  return { content: `if (!localStorage.getItem(${JSON.stringify(key)})) localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(JSON.stringify(state))});` };
}

async function newGroup(page, name, guests) {
  await button(page, "Nuova prenotazione").click();
  const form = page.getByRole("dialog", { name: "Prenotazione", exact: true });
  await form.getByLabel("Nome e cognome").fill(name);
  await form.getByLabel("Numero di persone").fill(String(guests));
  return form;
}

test("table attachment is reversible, persists once, and appears from each member", async (t) => {
  const page = await openPage(t, { initScript: initializeRoom(), viewport: { width: 900, height: 900 } });
  const form = await newGroup(page, "Tavolata di prova", 8);
  await button(form, "Aggiungi tavolo").click();
  const editor = page.getByRole("dialog", { name: "Componi i tavoli" });
  await button(editor, "Usa come base").click();
  await button(editor, "Aggiungi tavolo").click();
  await editor.getByText("6 / 8", { exact: true }).waitFor();
  const confirm = editor.getByRole("button", { name: /^Conferma/ });
  assert.equal(await confirm.isDisabled(), true);
  const slide = editor.getByRole("slider", { name: /Scostamento sul bordo/ });
  await slide.press("End");
  assert.equal(await slide.inputValue(), "79");
  await button(editor, "Annulla modifica").click();
  assert.equal(await slide.inputValue(), "0");
  const activeTable = editor.getByRole("button", { name: "Seleziona tavolo aggiunto T2" });
  await activeTable.scrollIntoViewIfNeeded();
  const { start, end } = await activeTable.evaluate((table) => {
    const surface = table.querySelector(".assembly-table-top");
    const { x, y, width, height } = surface.getBBox();
    const matrix = surface.getScreenCTM();
    const screen = (offset) => {
      const point = new DOMPoint(x + width / 2, y + height / 2 + offset).matrixTransform(matrix);
      return { x: point.x, y: point.y };
    };
    return { start: screen(0), end: screen(20) };
  });
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 4 });
  await page.mouse.up();
  const draggedOffset = Number(await slide.inputValue());
  assert.ok(Math.abs(draggedOffset - 20) <= 1, `offset after pointer drag: ${draggedOffset} cm`);
  await button(editor, "Annulla modifica").click();
  assert.equal(await slide.inputValue(), "0");
  await button(editor, "Aggiungi tavolo").click();
  await editor.getByText("8 / 8", { exact: true }).waitFor();
  assert.equal((await archive(page)).bookings.length, 0);
  await confirm.click();
  await editor.waitFor({ state: "hidden" });
  const saved = await archive(page);
  assert.equal(saved.bookings.length, 1);
  assert.deepEqual([...saved.bookings[0].tables].sort(), ["T1", "T2", "T3"]);
  assert.equal(saved.assemblies[0].capacity, 8);
  await page.reload();
  const inspector = page.locator(".inspector");
  for (const id of ["T1", "T3"]) {
    await page.getByRole("button", { name: new RegExp(`^${id},`) }).click();
    await button(inspector, "Tavolata di prova").waitFor();
    assert.equal(await button(inspector, "Tavolata di prova").count(), 1);
  }
});

test("a suggested layout can be confirmed for a different date without saving the draft first", async (t) => {
  const page = await openPage(t, { initScript: initializeRoom() });
  const form = await newGroup(page, "Proposta in un altro giorno", 6);
  const date = new Date(`${localDate()}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  await form.getByLabel("Data", { exact: true }).fill(date.toISOString().slice(0, 10));
  await button(form, "Trova disposizioni").click();
  const editor = page.getByRole("dialog", { name: "Componi i tavoli" });
  const confirm = editor.getByRole("button", { name: /^Conferma/ });
  await confirm.waitFor({ timeout: 15000 });
  assert.equal((await archive(page)).bookings.length, 0);
  await confirm.click();
  await editor.waitFor({ state: "hidden" });
  const [booked] = (await archive(page)).bookings;
  assert.equal(booked.status, "confirmed");
  assert.equal(booked.date, date.toISOString().slice(0, 10));
  assert.equal(booked.tables.length, 2);

  await button(page, "Giorno precedente").click();
  const [table] = booked.tables;
  await page.getByRole("button", { name: new RegExp(`^${table},`) }).click();
  const agenda = page.getByRole("region", { name: `Agenda del tavolo ${table}` });
  assert.equal(await button(agenda, booked.name).count(), 0);
  await button(agenda, "Prossime").click();
  await button(agenda, booked.name).waitFor();
  await button(agenda, "Storico").click();
  const record = agenda.locator("summary").filter({ hasText: booked.name });
  assert.equal(await record.count(), 1);
  await record.click();
  await agenda.getByText("6 posti effettivi", { exact: false }).waitFor();
});

test("the assembly editor can add and attach a table in a touch viewport", async (t) => {
  const page = await openPage(t, {
    initScript: initializeRoom(), viewport: { width: 390, height: 844 }, hasTouch: true,
  });
  const form = await newGroup(page, "Tavolata touch", 6);
  await button(form, "Aggiungi tavolo").tap();
  const editor = page.getByRole("dialog", { name: "Componi i tavoli" });
  await button(editor, "Usa come base").tap();
  await button(editor, "Aggiungi tavolo").tap();
  await button(editor, "Sopra").tap();
  await editor.getByText("6 / 6", { exact: true }).waitFor();
  assert.equal(await button(editor, "Sopra").getAttribute("aria-pressed"), "true");
  const bounds = await editor.locator(".assembly-editor").boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 391);
  await editor.getByRole("button", { name: /^Conferma/ }).tap();
  await editor.waitFor({ state: "hidden" });
  assert.equal((await archive(page)).bookings[0].name, "Tavolata touch");
});
