import assert from "node:assert/strict";
import test from "node:test";
import { assessCirculation } from "../src/circulation";
import { createDemo } from "../src/data";
import { applyProposal, optimize, validateBookings } from "../src/engine";
import { configureSeating, intersects, validLayout } from "../src/geometry";
import { backupText, parseBackup } from "../src/storage";

const date = "2026-12-05";

test("the demo uses only the nine rectangles for the large booking, leaving three smaller groups", () => {
  const { tables, assemblies, room, settings } = createDemo(date);
  const plan = room!;
  assert.deepEqual([plan.w, plan.h], [700, 1000]);
  const doors = plan.elements.filter((element) => element.kind === "door");
  assert.deepEqual(doors.map(({ side, x, y, w }) => [side, x, y, w]), [
    ["north", 595, 0, 100], ["south", 595, 975, 100],
  ]);
  const column = plan.elements.find((element) => element.kind === "column")!;
  assert.deepEqual([column.x + column.w / 2, column.y + column.h / 2], [400, 500]);
  const aisle = plan.elements.find((element) => element.kind === "passage")!;
  assert.ok(!plan.elements.some((element) => element.id === "wardrobe"));
  assert.deepEqual([aisle.y, aisle.h, aisle.w, aisle.x + aisle.w], [0, 1000, 90, plan.w]);
  assert.equal(tables.length, 19);
  assert.equal(tables.filter((table) => table.seatProfile === "rectangle6" && Math.max(table.w, table.h) === 132 && Math.min(table.w, table.h) === 66).length, 9);
  assert.equal(tables.filter((table) => table.seatProfile === "square4" && table.w === 66 && table.h === 66).length, 10);

  const [banquet] = assemblies;
  assert.deepEqual(assemblies.map((assembly) => assembly.capacity), [49, 8, 7, 9]);
  assert.equal(banquet.tableIds.length, 9);
  const members = tables.filter(({ id }) => banquet.tableIds.includes(id));
  assert.ok(members.every(({ seatProfile }) => seatProfile === "rectangle6"));
  const spine = Math.min(...members.map(({ x }) => x));
  assert.equal(members.filter(({ x }) => x === spine).length, 6);
  assert.deepEqual([...new Set(members.filter(({ x }) => x > spine).map(({ y }) => y))], [98]);
  assert.equal(assemblies.slice(1).flatMap(({ tableIds }) => tableIds).length, 10);

  const seats = configureSeating(tables, assemblies, plan, settings.clearance);
  assert.deepEqual(["west", "east", "north", "south"].map(
    (side) => seats.T6.filter((seat) => seat.side === side).length,
  ), [3, 3, 0, 1]);
  assert.ok([...tables, ...Object.values(seats).flat()].every((rect) => !intersects(rect, aisle)));
  assert.equal(validLayout(tables, assemblies, settings.clearance, plan), null);
  assert.equal(assessCirculation(plan, tables, seats, settings.guestPassage!, settings.serviceAisle!).error, null);
});

test("the original demo room moves its corridor on load without rewriting a customized room", () => {
  const demo = createDemo(date);
  const room = demo.room!;
  const corridor = room.elements.find(({ id }) => id === "right-passage")!;
  corridor.x = 560;
  corridor.label = "Passaggio lato armadio";
  room.elements.push({ id: "wardrobe", kind: "fixed", label: "Armadio", x: 650, y: 400, w: 50, h: 200 });
  const restored = parseBackup(backupText(demo)).payload;
  assert.deepEqual(restored.room, createDemo(date).room);
  const positions = (state: typeof demo) => state.tables.map(({ id, x, y, w, h, rotation }) => ({ id, x, y, w, h, rotation }));
  assert.deepEqual(positions(restored), positions(demo));
  corridor.label = "Corridoio personalizzato";
  assert.deepEqual(parseBackup(backupText(demo)).payload.room, room);
});

test("the saved demo can assign its pending booking after loading", () => {
  const initial = createDemo(date);
  const state = parseBackup(backupText(initial)).payload;
  assert.equal(validateBookings(state), null);
  const banquet = state.bookings.find((item) => item.guests === 45)!;
  assert.equal(banquet.status, "confirmed");
  assert.deepEqual(banquet.tables, state.assemblies[0].tableIds);
  assert.equal(state.assemblies[0].seating?.T6, "long-sides-with-head");
  assert.deepEqual(state.bookings.slice(1, 4).map(({ tables }) => tables),
    state.assemblies.slice(1).map(({ tableIds }) => tableIds));
  const proposal = optimize(state, date, state.layoutTime!);
  assert.deepEqual(proposal.assigned, ["demo-6"]);
  const confirmed = applyProposal(state, proposal);
  const booking = confirmed.bookings.find((item) => item.id === "demo-6")!;
  assert.equal(booking.status, "confirmed");
  assert.equal(booking.guests, 36);
  assert.equal(validateBookings(confirmed), null);
});
