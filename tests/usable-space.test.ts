import assert from "node:assert/strict";
import { test } from "node:test";
import { configureSeating } from "../src/geometry";
import type { RoomPlan, Table } from "../src/types";
import { measureUsableSpace, occupiedArea } from "../src/usableSpace";

test("physical floor coverage excludes the empty corner and counts overlaps once", () => {
  assert.equal(occupiedArea([
    { x: 0, y: 0, w: 200, h: 50 },
    { x: 0, y: 0, w: 50, h: 200 },
  ]), 1.75);
});

test("the usable zone leaves the protected passage clear and excludes an inaccessible pocket", () => {
  const room: RoomPlan = {
    w: 800, h: 650,
    elements: [
      { id: "entry", kind: "door", label: "Ingresso", side: "north", x: 700, y: 0, w: 100, h: 25 },
      { id: "passage", kind: "passage", label: "Passaggio", x: 690, y: 0, w: 110, h: 650 },
      { id: "wall", kind: "wall", label: "Parete", x: 390, y: 0, w: 30, h: 650 },
    ],
  };
  const tables: Table[] = [
    { id: "T1", x: 528, y: 480, w: 66, h: 66, seats: 4, rotation: 0, locked: false, zone: "any", seatProfile: "square4" },
  ];
  const seats = configureSeating(tables, [], room, 25);
  const measure = measureUsableSpace(room, tables, seats, 25, 50, 50);
  assert.deepEqual(measure, {
    area: 11.664,
    zone: { x: 420, y: 0, w: 270, h: 432 },
    reference: { w: 162, h: 162 },
  });
});
