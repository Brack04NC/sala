import assert from "node:assert/strict";
import test from "node:test";
import { restaurantConfig } from "../../src/restaurant.config.ts";
import { legacyDemoDate } from "../fixtures/legacy-demo.ts";
import { useBrowser } from "./fixture.mjs";

const openPage = useBrowser();
const button = (root, name) => root.getByRole("button", { name, exact: true });
const archive = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), restaurantConfig.storageKey);

function openTestRoom(t, { guests = [], mobile = false, onlyLockedTable = false } = {}) {
  const date = legacyDemoDate();
  const state = {
    schema: 1, revision: 0, demoOccupancyVersion: 1, layoutDate: date, layoutTime: 1170,
    tables: [
      { id: "Q1", x: 200, y: 200 }, { id: "Q2", x: 600, y: 180 },
      { id: "R1", x: 280, y: 620 }, { id: "R2", x: 740, y: 560 },
    ].filter((table) => !onlyLockedTable || table.id === "Q1").map((table) => ({
      ...table, h: 80, w: table.id.startsWith("R") ? 160 : 80,
      seats: table.id.startsWith("R") ? 6 : 4,
      seatProfile: table.id.startsWith("R") ? "rectangle6" : "square4",
      rotation: 0, locked: onlyLockedTable, zone: "any",
    })),
    assemblies: [],
    bookings: guests.map((count, i) => ({
      id: "request-" + i, name: "Gruppo " + (i + 1), guests: count, date, time: "19:30",
      duration: 90, reset: 15, status: "pending", tables: [], zone: "any", notes: "",
    })),
    settings: { name: "Collaudo alternative", duration: 90, reset: 15, clearance: 25,
      tableModule: 80, guestPassage: 60, serviceAisle: 80 },
    room: { w: 1250, h: 900, elements: [{ id: "entrance", kind: "door", label: "Ingresso",
      side: "south", x: 535, y: 875, w: 180, h: 25, accessDepth: 100 }] },
  };
  const initScript = { content: `if (!localStorage.getItem(${JSON.stringify(restaurantConfig.storageKey)})) localStorage.setItem(${JSON.stringify(restaurantConfig.storageKey)}, ${JSON.stringify(JSON.stringify(state))});` };
  return openPage(t, { initScript, viewport: mobile ? { width: 390, height: 844 } : { width: 1000, height: 900 }, hasTouch: mobile });
}

function previewTables(editor) {
  return editor.locator(".assembly-table").evaluateAll((tables) => tables.map((table) => {
    const surface = table.querySelector(".assembly-table-top");
    return {
      id: table.querySelector("text").textContent,
      x: Number(surface.getAttribute("x")), y: Number(surface.getAttribute("y")),
      member: table.matches(".base, .movable"),
    };
  }));
}

test("a mobile booking can compare alternatives, retain an edit and commit the chosen layout once", async (t) => {
  const page = await openTestRoom(t, { mobile: true });
  const initial = await archive(page);
  await button(page, "Nuova prenotazione").tap();
  const form = page.getByRole("dialog", { name: "Prenotazione", exact: true });
  await form.getByLabel("Nome e cognome").fill("Confronto disposizioni");
  await form.getByLabel("Numero di persone").fill("4");
  await button(form, "Trova disposizioni").tap();

  const editor = page.getByRole("dialog", { name: "Componi i tavoli" });
  const reference = editor.getByRole("radio", { name: /Disposizione attuale/i });
  const first = editor.getByRole("radio", { name: /Proposta 1/i });
  const second = editor.getByRole("radio", { name: /Proposta 2/i });
  const confirm = editor.getByRole("button", { name: /^Conferma/ });
  await second.waitFor({ timeout: 20000 });
  assert.ok(await editor.getByRole("radio").count() <= 4);
  assert.match(await first.textContent(), /posti per 4 ospiti/);
  assert.match(await first.textContent(), /tavoli liberi/);
  const map = editor.getByRole("group", { name: /^Planimetria della sala/ });
  const viewBox = await map.getAttribute("viewBox");
  const picker = editor.getByRole("radiogroup");
  assert.ok(await picker.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await reference.tap();
  assert.equal(await confirm.isEnabled(), false);
  await first.tap();
  const firstTables = await previewTables(editor);
  await first.focus();
  await first.press("ArrowRight");
  assert.equal(await second.getAttribute("aria-checked"), "true");
  const secondTables = await previewTables(editor);
  assert.notDeepEqual(firstTables, secondTables);

  await button(editor, "Aggiungi tavolo").tap();
  await button(editor, "Sotto").tap();
  const edited = await previewTables(editor);
  const editedMembers = edited.filter(t => t.member);
  assert.ok(editedMembers.length > secondTables.filter(t => t.member).length);
  const editedCard = await second.innerText();
  const editedSummary = await editor.locator(".assembly-summary-values").innerText();
  const mapSeats = editor.locator(".assembly-table.base .assembly-chair, .assembly-table.movable .assembly-chair");
  const editedSeats = await mapSeats.count();
  const guestPassage = editedSummary.match(/Ospiti (\d+) cm/);
  const servicePassage = editedSummary.match(/Servizio (\d+) cm/);
  assert.match(editedSummary, new RegExp(`${editedSeats} / 4 posti utilizzabili`));
  assert.ok(guestPassage, editedSummary);
  assert.ok(servicePassage, editedSummary);
  assert.match(editedCard, /Proposta 2 · Linea/);
  assert.match(editedCard, /Bozza modificata/);
  for (const { id } of editedMembers) assert.match(editedCard, new RegExp(`\\b${id}\\b`));
  assert.match(editedCard, new RegExp(`${editedSeats} posti per 4 ospiti`));
  assert.match(editedCard, new RegExp(`Passaggio ospiti ${guestPassage[1]} cm`));
  assert.match(editedCard, new RegExp(`Corsia di servizio ${servicePassage[1]} cm`));
  assert.match(editedCard, /Spazio utilizzabile [\d,]+ m²/);
  assert.match(await map.locator(".layout-passage-markers").getAttribute("aria-label"),
    new RegExp(`Ospiti, passaggio di ${guestPassage[1]} centimetri.*Servizio, passaggio di ${servicePassage[1]} centimetri`));
  const zone = map.locator(".layout-usable-space rect").first();
  const area = Number(await zone.getAttribute("width")) * Number(await zone.getAttribute("height")) / 10000;
  assert.ok(area > 0);
  assert.ok(editedCard.includes(`Spazio utilizzabile ${area.toLocaleString("it-IT", { maximumFractionDigits: 1 })} m²`));
  assert.ok(await confirm.isEnabled());
  await first.tap();
  assert.deepEqual(await previewTables(editor), firstTables);
  assert.equal(await second.innerText(), editedCard);
  await second.tap();
  assert.deepEqual(await previewTables(editor), edited);
  assert.equal(await editor.locator(".assembly-summary-values").innerText(), editedSummary);
  assert.equal(await map.getAttribute("viewBox"), viewBox);
  assert.deepEqual(await archive(page), initial);
  await confirm.tap();
  await editor.waitFor({ state: "hidden" });

  const saved = await archive(page);
  const [reservation] = saved.bookings;
  assert.equal(saved.bookings.length, 1);
  assert.equal(reservation.name, "Confronto disposizioni");
  assert.equal(reservation.status, "confirmed");
  assert.deepEqual([...reservation.tables].sort(), edited.filter(t => t.member).map(t => t.id).sort());
  for (const { id, x, y } of edited) {
    const table = saved.tables.find(t => t.id === id);
    assert.deepEqual([table.x, table.y], [x, y]);
  }
  const bookingEvents = saved.history.slice(initial.history.length).filter(event => event.target === "booking");
  assert.equal(bookingEvents.length, 1);
  assert.equal(bookingEvents[0].entityId, reservation.id);
  await page.reload();
  await button(page, reservation.name).waitFor();
  const restored = await archive(page);
  assert.deepEqual(restored.bookings, saved.bookings);
  assert.deepEqual(restored.tables, saved.tables);
  assert.deepEqual(restored.history, saved.history);
});

test("an available position-locked table can be confirmed without moving it", async (t) => {
  const page = await openTestRoom(t, { onlyLockedTable: true });
  const initial = await archive(page);
  await button(page, "Nuova prenotazione").click();
  const form = page.getByRole("dialog", { name: "Prenotazione", exact: true });
  await form.getByLabel("Nome e cognome").fill("Tavolo in posizione bloccata");
  await form.getByLabel("Numero di persone").fill("4");
  await button(form, "Trova disposizioni").click();

  const editor = page.getByRole("dialog", { name: "Componi i tavoli" });
  const option = editor.getByRole("radio", { name: /Proposta 1/i });
  await option.waitFor();
  assert.match(await option.textContent(), /Q1/);
  assert.deepEqual((await previewTables(editor)).filter(table => table.member), [
    { id: "Q1", x: initial.tables[0].x, y: initial.tables[0].y, member: true },
  ]);
  await button(editor, "Conferma composizione").click();
  await editor.waitFor({ state: "hidden" });
  const saved = await archive(page);
  assert.equal(saved.bookings[0].status, "confirmed");
  assert.deepEqual(saved.bookings[0].tables, ["Q1"]);
  assert.deepEqual(saved.tables, initial.tables);
});

test("close a shift comparison after viewing another plan without changing the archive", async (t) => {
  const page = await openTestRoom(t, { guests: [4, 6] });
  const initial = await archive(page);
  await button(page, "Ottimizza sala").click();
  const second = page.getByRole("radio", { name: /Proposta 2/i });
  await second.waitFor({ timeout: 20000 });
  await second.click();
  assert.equal(await second.getAttribute("aria-checked"), "true");
  await page.getByRole("radio", { name: /Disposizione attuale/i }).click();
  await button(page, "Scarta proposta").click();
  await second.waitFor({ state: "hidden" });
  assert.deepEqual(await archive(page), initial);
});

test("the 45-person demo compares layouts, shows usable space and confirms both parallel rows", async (t) => {
  const page = await openPage(t);
  await button(page, "Mostra sala alle 18:00").click();
  const initial = await archive(page);
  await button(page, "Giulia Bianchi").click();
  const form = page.getByRole("dialog", { name: "Prenotazione", exact: true });
  await button(form, "Trova disposizioni").click();
  const editor = page.getByRole("dialog", { name: "Componi i tavoli" });
  await editor.waitFor({ timeout: 20000 });
  const reference = editor.getByRole("radio", { name: /Disposizione attuale/i });
  await reference.click();
  const currentTables = await previewTables(editor);
  const seats = editor.locator(".assembly-table.base .assembly-chair, .assembly-table.movable .assembly-chair");
  assert.ok(await seats.count() >= 45);
  const map = editor.getByRole("group", { name: /^Planimetria della sala/ });
  assert.equal(await map.locator(".room-fixed").filter({ hasText: "Armadio" }).count(), 0);
  const passage = map.locator(".room-passage").filter({ hasText: "Passaggio lato destro" }).locator("rect");
  assert.equal(Number(await passage.getAttribute("x")) + Number(await passage.getAttribute("width")), 700);
  const reservedIds = initial.bookings.filter(b => ["demo-2", "demo-3", "demo-4"].includes(b.id)).flatMap(b => b.tables);
  const reserved = currentTables.filter(t => reservedIds.includes(t.id));
  assert.equal(reserved.length, 10);

  const l = editor.getByRole("radio", { name: /Proposta \d+ · L$/i }).first();
  await l.click();
  assert.ok(await seats.count() >= 45);
  assert.deepEqual((await previewTables(editor)).filter(t => reservedIds.includes(t.id)), reserved);

  const e = editor.getByRole("radio", { name: /Proposta \d+ · E$/i }).first();
  if (await e.count()) {
    await e.click();
    assert.ok(await seats.count() >= 45);
  } else {
    assert.match(await editor.locator(".assembly-editor-message").innerText(), /«E»/);
  }

  const rows = editor.getByRole("radio", { name: /Due tavolate parallele/i }).first();
  const rowsText = await rows.innerText();
  const parts = rowsText.match(/2 tavolate · (\d+) \+ (\d+) posti/);
  assert.ok(parts, rowsText);
  const rowSeats = Number(parts[1]) + Number(parts[2]);
  assert.ok(rowSeats >= 45);
  assert.match(rowsText, /Spazio utilizzabile [\d,]+ m²/);
  await rows.click();
  assert.equal(await seats.count(), rowSeats);
  const candidate = await previewTables(editor);
  assert.match(await map.locator(".layout-passage-markers").getAttribute("aria-label"),
    /Ospiti, passaggio di \d+ centimetri.*Servizio, passaggio di \d+ centimetri/);
  assert.deepEqual(await archive(page), initial);
  await button(editor, "Conferma composizione").click();
  await editor.waitFor({ state: "hidden" });
  const saved = await archive(page);
  const group = saved.bookings.find(b => b.id === "demo-1");
  assert.equal(group.splitSeating, true);
  assert.deepEqual([...group.tables].sort(), candidate.filter(t => t.member).map(t => t.id).sort());
  for (const id of ["demo-2", "demo-3", "demo-4"])
    assert.deepEqual(saved.bookings.find(b => b.id === id).tables, initial.bookings.find(b => b.id === id).tables);
});
