import assert from "node:assert/strict";
import test from "node:test";
import { restaurantConfig } from "../../src/restaurant.config.ts";
import { createLegacyDemo } from "../fixtures/legacy-demo.ts";
import { useBrowser } from "./fixture.mjs";

const openPage = useBrowser();

test("restoring from history reopens a booking without altering its closed service snapshot", async (t) => {
  const date = "2026-10-28";
  const booking = {
    id: "closed-service-to-reopen",
    name: "Ospite da ripristinare",
    guests: 2,
    date,
    time: "19:30",
    duration: 90,
    reset: 15,
    status: "completed",
    tables: ["T4"],
    zone: "any",
    notes: "Prenotazione fittizia",
    seatedAt: Date.parse(`${date}T19:45:00+01:00`),
    endedAt: Date.parse(`${date}T21:00:00+01:00`),
  };
  const deleted = {
    ...createLegacyDemo(date),
    bookings: [],
    historyVersion: 1,
    history: [{
      id: "closed-service-deleted",
      entityId: booking.id,
      action: "deleted",
      target: "booking",
      at: booking.endedAt,
      effectiveAt: booking.endedAt,
      before: { booking, resources: [] },
    }],
  };
  const key = restaurantConfig.storageKey;
  const page = await openPage(t, {
    initScript: `if (!localStorage.getItem(${JSON.stringify(key)})) {
      localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(JSON.stringify(deleted))});
    }`,
  });
  await page.getByRole("navigation").getByRole("button", { name: "Storico", exact: true }).click();
  const row = page.getByRole("row", { name: /Ospite da ripristinare/ });
  await row.getByText("Eliminata", { exact: true }).waitFor();
  await row.getByRole("button", { name: "Ripristina", exact: true }).click();
  await row.getByText("Confermata", { exact: true }).waitFor();

  const archive = await page.evaluate((id) => JSON.parse(localStorage.getItem(id)), key);
  const liveBooking = archive.bookings.find(({ id }) => id === booking.id);
  assert.equal(liveBooking?.status, "confirmed");
  assert.equal(liveBooking.seatedAt, undefined);
  assert.equal(liveBooking.endedAt, undefined);

  const events = archive.history.filter(({ entityId }) => entityId === booking.id);
  assert.deepEqual(events.map(({ action }) => action), ["deleted", "restored"]);
  assert.deepEqual(events[0].before?.booking, booking);
  assert.deepEqual(events[1].after?.booking, liveBooking);
});
