import assert from "node:assert/strict";
import test from "node:test";
import { changeBookingStatus } from "../src/bookingActions";
import { assessCirculation } from "../src/circulation";
import { createDemo } from "../src/data";
import { moveTable, saveRoomLayout, stamp, validateOperationalCirculation } from "../src/engine";
import { applyInventoryDraft } from "../src/inventory";
import type { Booking, RoomPlan, Table } from "../src/types";

const table = (id: string, x: number, y: number): Table => ({
  id, x, y, w: 100, h: 100, seats: 4, rotation: 0, zone: "any", locked: false,
});
const room = (elements: RoomPlan["elements"] = []): RoomPlan => ({
  w: 700,
  h: 600,
  elements: [
    { id: "entrance", kind: "door", label: "Ingresso", side: "south", x: 280, y: 575, w: 140, h: 25 },
    ...elements,
  ],
});

test("circulation uses occupied chair backs for the width between facing rows", () => {
  const first = table("T1", 250, 120);
  const second = table("T2", 250, 360);
  const run = (shift: number) => assessCirculation(
    room(), [first, { ...second, y: second.y + shift }],
    {
      T1: [{ x: 280, y: 220, w: 40, h: 20 }],
      T2: [{ x: 280, y: 340 + shift, w: 40, h: 20 }],
    },
    70, 100,
  );
  const exact = run(0);
  assert.equal(exact.error, null);
  assert.equal(exact.minimumWidth, 100);
  assert.equal(exact.margin, 0);
  assert.equal(exact.guestRoutes.length, 2);
  assert.equal(exact.serviceRoutes.length, 2);
  assert.deepEqual(exact.serviceBottleneck, { x: 300, y: 290, width: 100, required: 100 });
  const wider = run(20);
  assert.equal(wider.error, null);
  assert.equal(wider.minimumWidth, 120);
  assert.equal(wider.margin, 20);
  const narrow = run(-1);
  assert.match(narrow.error ?? "", /99 cm.*100 cm/);
  assert.deepEqual(narrow.bottleneck, { x: 300, y: 289.5, width: 99, required: 100 });
});

test("occupied chairs at the mouth of a U block a wider pocket behind them", () => {
  const joined = [
    { ...table("T1", 190, 120), w: 320, h: 80 },
    { ...table("T2", 190, 200), w: 70, h: 180 },
    { ...table("T3", 440, 200), w: 70, h: 180 },
  ];
  const result = assessCirculation(
    room(), joined,
    {
      T1: [{ x: 330, y: 203, w: 40, h: 45 }],
      T2: [{ x: 263, y: 330, w: 45, h: 40 }],
      T3: [{ x: 392, y: 330, w: 45, h: 40 }],
    },
    90, 90,
  );
  assert.match(result.error ?? "", /84 cm.*90 cm/);
  assert.equal(result.bottleneck?.y, 350);
});

test("a wide pocket is inaccessible through a mouth one centimetre too narrow", () => {
  const obstacle = (id: string, x: number, w: number) =>
    ({ id, kind: "wall" as const, label: id, x, y: 400, w, h: 50 });
  const result = (opening: number) => assessCirculation(
    room([obstacle("left", 0, 305), obstacle("right", 305 + opening, 395 - opening)]),
    [table("T1", 300, 100)],
    { T1: [{ x: 330, y: 200, w: 40, h: 20 }] },
    90, 70,
  );
  const exact = result(90);
  assert.equal(exact.error, null);
  assert.equal(exact.minimumWidth, 90);
  assert.ok(exact.guestRoutes[0].points.some(({ x }) => x === 350));
  assert.deepEqual(exact.guestBottleneck, { x: 350, y: 425, width: 90, required: 90 });
  assert.match(result(89).error ?? "", /89 cm.*90 cm/);
});

test("marked passages remain navigable and an absent door is reported", () => {
  const t = table("T1", 300, 100);
  const marked = room([{ id: "passage", kind: "passage", label: "Passaggio", x: 280, y: 240, w: 140, h: 310 }]);
  const seats = { T1: [{ x: 330, y: 200, w: 40, h: 20 }] };
  assert.equal(assessCirculation(marked, [t], seats, 90, 120).error, null);
  assert.match(assessCirculation({ ...marked, elements: [] }, [t], seats, 90, 120).error ?? "", /porta/);
});

test("operational moves, inventory, floor plans and first seating enforce configured passages", () => {
  const date = "2026-12-06", time = 1170;
  const demo = createDemo(date);
  const { tables: demoTables, ...base } = demo;
  const table = { ...demoTables.find((table) => table.id === "T10")!, x: 180, y: 220 };
  const booking: Booking = {
    id: "A", name: "Prenotazione demo", date, time: "19:30", guests: 2, duration: 45,
    reset: 15, status: "confirmed", tables: ["T10"], zone: "any", notes: "",
  };
  const current = {
    ...base, defaultLayout: undefined, room: room(), tables: [table], assemblies: [], bookings: [booking],
  };
  const before = structuredClone(current);
  assert.equal(validateOperationalCirculation(current), null);
  const legacyNarrow = { ...current, tables: [{ ...table, x: 80 }] };
  assert.throws(() => moveTable(current, table.id, 80, 220, false, date, time, 1), /32 cm.*50 cm/);
  assert.throws(() => applyInventoryDraft(current, legacyNarrow, current.revision, date, time), /32 cm.*50 cm/);
  assert.throws(() => changeBookingStatus(legacyNarrow, "A", "seated", stamp(date, time)), /32 cm.*50 cm/);
  const wall = { id: "wall", kind: "wall" as const, label: "Muretto", x: 0, y: 440, w: 700, h: 25 };
  const blocked = room([wall]);
  assert.throws(() => saveRoomLayout(current, blocked, current.tables, date, time), /0 cm.*50 cm/);
  assert.equal(changeBookingStatus(current, "A", "seated", stamp(date, time)).bookings[0].status, "seated");
  assert.deepEqual(current, before);
});
