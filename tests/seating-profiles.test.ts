import assert from "node:assert/strict";
import test from "node:test";
import {
  chooseAssemblySeating,
  configureSeating,
  intersects,
  sharedEdge,
  validLayout,
} from "../src/geometry";
import type { Assembly, RoomPlan, Table } from "../src/types";

const room: RoomPlan = { w: 1000, h: 800, elements: [] };
const table = (id: string, x: number, y: number, width = 80): Table => ({
  id, x, y, w: width, h: 80, seats: width === 80 ? 4 : 6,
  seatProfile: width === 80 ? "square4" : "rectangle6",
  rotation: 0, locked: false, zone: "any",
});

function choose(tables: Table[], guests: number, plan = room) {
  const group: Assembly = { id: "joined", label: "Tavolata", tableIds: tables.map((t) => t.id), capacity: 0 };
  const seating = chooseAssemblySeating(tables, [group], group.id, guests, plan, 25);
  assert.equal(validLayout(tables, [seating], 25, plan), null);
  return seating;
}

test("Arrangements count joined square and rectangle seats before and after a quarter turn", () => {
  const examples = [
    { widths: [80, 80], guests: 8, capacity: 6, adjusted: 0 },
    { widths: [80, 80, 80], guests: 8, capacity: 8, adjusted: 0 },
    { widths: [80, 160], guests: 8, capacity: 8, adjusted: 0 },
    { widths: [80, 160], guests: 9, capacity: 9, adjusted: 1 },
    { widths: [160, 160], guests: 10, capacity: 10, adjusted: 0 },
    { widths: [160, 160], guests: 11, capacity: 11, adjusted: 1 },
    { widths: [160, 160], guests: 12, capacity: 12, adjusted: 2 },
  ];
  for (const { widths, guests, capacity, adjusted } of examples) {
    let x = 200;
    const tables = widths.map((width, i) => {
      const t = table(`T${i + 1}`, x, 180, width);
      x += width;
      return t;
    });
    const rotated = tables.map((t) => ({ ...t, x: t.y, y: t.x, w: t.h, h: t.w, rotation: 90 }));
    for (const pose of [tables, rotated]) {
      const group = choose(pose, guests);
      assert.equal(group.capacity, capacity);
      assert.equal(Object.keys(group.seating ?? {}).length, adjusted);
    }
  }
});

test("Sliding along a partial edge repacks the chairs and preserves them when returning", () => {
  const rectangle = table("T1", 100, 200, 160);
  const square = table("T2", 200, 120);
  const joined = (x: number) => {
    const moved = { ...square, x };
    const tables = [rectangle, moved];
    assert.ok(sharedEdge(rectangle, moved));
    return configureSeating(tables, [choose(tables, 8)], room, 25);
  };
  const north = (x: number) => joined(x).T1.filter((seat) => seat.side === "north");
  const initial = north(200);
  assert.equal(initial.length, 2);
  assert.equal(north(150).length, 0);
  assert.deepEqual(north(200), initial);
  assert.equal(sharedEdge(rectangle, { ...square, x: 260 }), null);
});

test("An inside corner cannot count overlapping chairs", () => {
  const tables = [table("T1", 100, 200), table("T2", 180, 200), table("T3", 100, 280)];
  const group = choose(tables, 8);
  assert.equal(group.capacity, 7);
  const slots = Object.values(configureSeating(tables, [group], room, 25)).flat();
  assert.equal(slots.length, group.capacity);
  assert.ok(slots.every((slot, i) => slots.slice(i + 1).every((other) => !intersects(slot, other))));
});

test("A converted rectangle needs space for all three chairs on both sides", () => {
  const tables = [table("T1", 100, 200, 120), table("T2", 220, 200)];
  const group = choose(tables, 9);
  assert.equal(group.capacity, 8);
  assert.equal(group.seating, undefined);
});

test("Rectangles use outside heads for 13 or 14 guests and keep a saved head arrangement", () => {
  const tables = [table("T1", 140, 200, 160), table("T2", 300, 200, 160)];
  const rotated = tables.map((t) => ({ ...t, x: t.y, y: t.x, w: t.h, h: t.w, rotation: 90 }));
  for (const pose of [tables, rotated]) {
    const external = pose === tables ? ["west", "east"] : ["north", "south"];
    const internal = [...external].reverse();
    const thirteen = choose(pose, 13);
    const fourteen = choose(pose, 14);
    assert.equal(thirteen.capacity, 13);
    assert.equal(Object.values(thirteen.seating!).filter((mode) => mode === "long-sides-with-head").length, 1);
    assert.deepEqual(fourteen.seating, { T1: "long-sides-with-head", T2: "long-sides-with-head" });
    const slots = configureSeating(pose, [fourteen], room, 25);
    for (const [i, { id }] of pose.entries()) {
      assert.equal(slots[id].length, 7);
      assert.equal(slots[id].filter((slot) => slot.side === external[i]).length, 1);
      assert.ok(slots[id].every((slot) => slot.side !== internal[i]));
    }
    assert.deepEqual(chooseAssemblySeating(pose, [fourteen], fourteen.id, 12, room, 25), fourteen);
  }
});

test("An outer head must be physically usable; a blocked head falls back to 3+3", () => {
  const tables = [table("T1", 100, 200, 160), table("T2", 260, 200)];
  const joined = choose(tables, 10);
  const blocked: RoomPlan = {
    ...room,
    elements: [{ id: "col", kind: "column", label: "Colonna", x: 52, y: 200, w: 42, h: 80 }],
  };
  assert.equal(joined.seating?.T1, "long-sides-with-head");
  assert.match(validLayout(tables, [joined], 25, blocked) ?? "", /capotavola/);
  const adjusted = chooseAssemblySeating(tables, [joined], joined.id, 10, blocked, 25);
  assert.equal(adjusted.capacity, 9);
  assert.equal(adjusted.seating?.T1, "long-sides");
  assert.equal(validLayout(tables, [adjusted], 25, blocked), null);
});

test("Even small contacts exclude both heads on a rectangle in the middle", () => {
  const tables = [table("T1", 300, 200, 160), table("T2", 220, 130), table("T3", 460, 270)];
  const assembly: Assembly = {
    id: "offset", label: "Tavolata", tableIds: tables.map((t) => t.id), capacity: 0,
    seating: { T1: "long-sides-with-head" },
  };
  assert.deepEqual(sharedEdge(tables[0], tables[1]), { side: "west", from: 200, to: 210 });
  assert.deepEqual(sharedEdge(tables[0], tables[2]), { side: "east", from: 270, to: 280 });
  assert.ok(configureSeating(tables, [assembly], room, 25).T1.every((slot) => slot.side === "north" || slot.side === "south"));
  assert.match(validLayout(tables, [assembly], 25, room) ?? "", /capotavola/);
});
