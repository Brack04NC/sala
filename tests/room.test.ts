import { test } from "node:test";
import assert from "node:assert/strict";
import { createLegacyDemo as createDemo } from "./fixtures/legacy-demo";
import {
  applyProposal,
  assignmentCapacity,
  moveTable,
  optimize,
  protectedRoomTables,
  repositionRoomTables,
  saveBooking,
  saveRoomLayout,
  separateRoomAssembly,
  validateBookings,
} from "../src/engine";
import { validLayout } from "../src/geometry";
import {
  createDefaultRoom,
  doorAccess,
  fitOpening,
  forbiddenAreas,
  newRoomElement,
  resizeRoom,
  roomOf,
  validateRoom,
} from "../src/room";
import { ArchiveRepository } from "../src/storage";
import type { Booking, RoomElement, RoomPlan } from "../src/types";
const DATE = "2026-10-19";
const empty = () => {
  const s = createDemo(DATE);
  s.bookings = [];
  return s;
};
const request = (guests: number): Booking => ({
  id: "custom",
  name: "Giulia Test",
  guests,
  date: DATE,
  time: "20:00",
  duration: 90,
  reset: 15,
  status: "pending",
  tables: [],
  zone: "any",
  notes: "",
});

test("The configurable default room matches the existing demo without sharing mutable state", () => {
  const a = createDefaultRoom(),
    b = createDefaultRoom();
  assert.equal(validateRoom(a), null);
  const s = createDemo(DATE);
  assert.equal(validLayout(s.tables, s.assemblies, 25, a), null);
  a.elements[0].x = 0;
  assert.equal(b.elements[0].x, 350);
  assert.equal(roomOf({}).w, 1000);
});

test("Custom dimensions allow positions beyond the demo bounds and enforce the new limits", () => {
  const s = empty();
  s.tables = [s.tables[0]];
  s.room = { w: 1400, h: 1000, elements: [] };
  const next = moveTable(s, "T1", 1200, 800, false, DATE, 1080, 1);
  assert.equal(validLayout(next.tables, [], 25, s.room), null);
  assert.throws(
    () => moveTable(next, "T1", 1350, 800, false, DATE, 1080, 1),
    /sala/,
  );
});

test("Custom columns, walls, fixed objects, corridors and free zones block tables and seating envelopes", () => {
  for (const kind of [
    "column",
    "wall",
    "fixed",
    "passage",
    "freezone",
  ] as const) {
    const s = empty();
    s.tables = [s.tables[0]];
    s.room = {
      w: 1000,
      h: 800,
      elements: [
        { id: kind, kind, label: kind, x: 350, y: 300, w: 100, h: 100 },
      ],
    };
    assert.throws(
      () => moveTable(s, "T1", 350, 300, false, DATE, 1080, 1),
      /ingombro/,
    );
    assert.throws(
      () => moveTable(s, "T1", 270, 300, false, DATE, 1080, 1),
      /ingombro/,
    );
  }
});

test("Door access is reserved while a window on the same wall does not reserve floor area", () => {
  const s = empty();
  s.tables = [s.tables[0]];
  const door: RoomElement = {
    id: "door",
    kind: "door",
    label: "Entrata",
    side: "north",
    x: 300,
    y: 0,
    w: 100,
    h: 25,
    accessDepth: 150,
  };
  s.room = { w: 1000, h: 800, elements: [door] };
  assert.equal(validateRoom(s.room), null);
  assert.throws(
    () => moveTable(s, "T1", 300, 100, false, DATE, 1080, 1),
    /porta/,
  );
  s.room.elements = [{ ...door, kind: "window" }];
  assert.doesNotThrow(() => moveTable(s, "T1", 300, 100, false, DATE, 1080, 1));
  assert.equal(forbiddenAreas(s.room).length, 0);
});

test("Doors remain anchored and access areas rotate correctly on all four walls", () => {
  const room: RoomPlan = { w: 1200, h: 900, elements: [] };
  for (const side of ["north", "east", "south", "west"] as const) {
    const e = fitOpening(
      newRoomElement("door", room, "door"),
      room,
      side,
      200,
      125,
    );
    const plan = { ...room, elements: [e] };
    assert.equal(validateRoom(plan), null);
    const area = doorAccess(e, plan);
    assert.ok(
      area.x >= 0 &&
        area.y >= 0 &&
        area.x + area.w <= room.w &&
        area.y + area.h <= room.h,
    );
    assert.equal(side === "north" || side === "south" ? e.w : e.h, 125);
  }
});

test("Resizing a room updates wall openings while retaining fixed object coordinates", () => {
  const room = createDefaultRoom(),
    resized = resizeRoom(room, 1200, 900);
  assert.equal(validateRoom(resized), null);
  assert.equal(resized.elements.find((e) => e.id === "window-3")!.x, 1175);
  assert.equal(resized.elements.find((e) => e.id === "entry")!.y, 875);
  assert.deepEqual(
    resized.elements.find((e) => e.id === "bar"),
    room.elements.find((e) => e.id === "bar"),
  );
  assert.equal(room.w, 1000);
});

test("Invalid dimensions, out-of-room elements and overlapping wall openings are rejected", () => {
  assert.match(validateRoom({ w: NaN, h: 900, elements: [] })!, /metri/);
  assert.match(validateRoom({ w: 150, h: 900, elements: [] })!, /metri/);
  const room: RoomPlan = { w: 1000, h: 800, elements: [] };
  const window = fitOpening(
    newRoomElement("window", room, "window"),
    room,
    "north",
    300,
    150,
  );
  assert.match(
    validateRoom({
      ...room,
      elements: [window, { ...window, id: "copy", x: 400 }],
    })!,
    /sovrappongono/,
  );
  assert.match(
    validateRoom({
      ...room,
      elements: [
        {
          id: "wall",
          kind: "wall",
          label: "Muro",
          x: 950,
          y: 200,
          w: 100,
          h: 25,
        },
      ],
    })!,
    /confini/,
  );
});

test("A door, passage or free zone cannot be blocked by fixed furniture", () => {
  const room: RoomPlan = {
    w: 1000,
    h: 800,
    elements: [
      {
        id: "fixed",
        kind: "fixed",
        label: "Bancone",
        x: 300,
        y: 50,
        w: 150,
        h: 50,
      },
    ],
  };
  for (const kind of ["door", "passage", "freezone"] as const) {
    const e: RoomElement = {
      id: kind,
      kind,
      label: "Area libera",
      x: 300,
      y: 0,
      w: 100,
      h: kind === "door" ? 25 : 150,
      side: "north",
      accessDepth: 150,
    };
    assert.match(
      validateRoom({ ...room, elements: [...room.elements, e] })!,
      /bancone/,
    );
  }
});

test("Room rearrangement resolves a new obstacle and preserves occupied tables and bookings", () => {
  const s = createDemo(DATE),
    room = resizeRoom(createDefaultRoom(), 1200, 900);
  s.bookings = s.bookings.map((b) =>
    ["demo-1", "demo-2"].includes(b.id) ? { ...b, status: "seated" } : b,
  );
  const before = JSON.stringify(s);
  room.elements.push({
    id: "zone",
    kind: "freezone",
    label: "Area di servizio",
    x: 600,
    y: 400,
    w: 200,
    h: 150,
  });
  assert.equal(validateRoom(room), null);
  assert.match(
    validLayout(s.tables, s.assemblies, 25, room)!,
    /Area di servizio/i,
  );
  const tables = repositionRoomTables(s, room, DATE, 19 * 60 + 30),
    next = saveRoomLayout(s, room, tables, DATE, 19 * 60 + 30);
  assert.equal(validLayout(next.tables, next.assemblies, 25, room), null);
  assert.equal(validateBookings(next), null);
  for (const id of ["T1", "T5"])
    assert.deepEqual(
      next.tables.find((t) => t.id === id),
      s.tables.find((t) => t.id === id),
    );
  assert.deepEqual(next.bookings, s.bookings);
  assert.equal(next.tables.length, 12);
  assert.equal(next.revision, s.revision + 1);
  assert.equal(JSON.stringify(s), before);
});

test("An obstacle under an occupied or locked table cannot silently relocate that table", () => {
  const s = createDemo(DATE),
    room = createDefaultRoom();
  room.elements.push({
    id: "column",
    kind: "column",
    label: "Nuovo pilastro",
    x: 100,
    y: 225,
    w: 25,
    h: 25,
  });
  s.bookings[0].status = "seated";
  assert.throws(
    () => repositionRoomTables(s, room, DATE, 19 * 60 + 30),
    /occupati o bloccati/,
  );
  const free = empty();
  free.tables[0].locked = true;
  assert.throws(
    () => repositionRoomTables(free, room, DATE, 18 * 60),
    /occupati o bloccati/,
  );
});

test("Locking one member protects an entire assembly during room rearrangement", () => {
  let s = empty();
  s.bookings = [request(8)];
  s = applyProposal(s, optimize(s, DATE, 18 * 60));
  const group = s.assemblies[0];
  s.tables.find((t) => t.id === group.tableIds[0])!.locked = true;
  const room = resizeRoom(roomOf(s), 1200, 900);
  const tables = repositionRoomTables(s, room, DATE, 18 * 60);
  for (const id of group.tableIds) {
    assert.ok(protectedRoomTables(s, DATE, 18 * 60).has(id));
    assert.deepEqual(
      tables.find((t) => t.id === id),
      s.tables.find((t) => t.id === id),
    );
  }
});

test("Room save rejects collisions and missing inventory and creates immutable room state", () => {
  const s = empty(),
    room = resizeRoom(roomOf(s), 1200, 900);
  assert.throws(
    () => saveRoomLayout(s, room, s.tables.slice(1), DATE, 18 * 60),
    /conservare/,
  );
  const bad = {
    ...room,
    elements: [
      ...room.elements,
      {
        id: "bad",
        kind: "column" as const,
        label: "Pilastro",
        x: 100,
        y: 225,
        w: 50,
        h: 50,
      },
    ],
  };
  assert.throws(
    () => saveRoomLayout(s, bad, s.tables, DATE, 18 * 60),
    /ingombro/,
  );
  const next = saveRoomLayout(s, room, s.tables, DATE, 18 * 60);
  room.w = 1300;
  assert.equal(next.room!.w, 1200);
  assert.equal(s.room!.w, 1000);
});

test("Joining, reducing and separating compositions use the configured room and obstacles", () => {
  let s = empty();
  s.room = {
    w: 1200,
    h: 900,
    elements: [
      {
        id: "wall",
        kind: "wall",
        label: "Muretto",
        x: 0,
        y: 500,
        w: 400,
        h: 25,
      },
    ],
  };
  s.bookings = [request(8)];
  s = applyProposal(s, optimize(s, DATE, 18 * 60));
  assert.equal(validLayout(s.tables, s.assemblies, 25, s.room), null);
  s = saveBooking(s, { ...s.bookings[0], guests: 4 });
  s = applyProposal(s, optimize(s, DATE, 18 * 60));
  assert.equal(assignmentCapacity(s, s.bookings[0].tables), 4);
  assert.equal(validLayout(s.tables, s.assemblies, 25, s.room), null);
  let standalone = empty();
  standalone.room = { w: 1200, h: 900, elements: [] };
  standalone.bookings = [request(8)];
  standalone = applyProposal(standalone, optimize(standalone, DATE, 1080));
  const group = standalone.assemblies[0];
  standalone.bookings = [];
  standalone = separateRoomAssembly(standalone, group.id);
  assert.equal(standalone.assemblies.length, 0);
  assert.equal(validLayout(standalone.tables, [], 25, standalone.room), null);
});

test("Removing a configured passage releases that floor area for manual positioning", () => {
  const s = empty();
  assert.throws(
    () => moveTable(s, "T1", 450, 450, false, DATE, 1080, 1),
    /passaggio/,
  );
  s.room!.elements = s.room!.elements.filter((e) => e.kind !== "passage");
  assert.doesNotThrow(() => moveTable(s, "T1", 450, 450, false, DATE, 1080, 1));
});

test("An impossible room fit stops without deleting inventory or modifying operational state", () => {
  const s = empty(),
    before = JSON.stringify(s),
    start = performance.now();
  assert.throws(
    () => repositionRoomTables(s, { w: 200, h: 200, elements: [] }, DATE, 1080),
    /Non è stata trovata/,
  );
  assert.ok(performance.now() - start < 3500);
  assert.equal(JSON.stringify(s), before);
});

test("Legacy browser data gets the default plan without losing bookings; custom rooms survive storage", () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage"),
    memory = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => memory.set(key, value),
    },
  });
  try {
    const repository = new ArchiveRepository(globalThis.localStorage, {
      active: true,
      generation: 1,
      assert() {},
    });
    const legacy = empty();
    delete legacy.room;
    legacy.bookings = [request(2)];
    memory.set("sala-osteria-demo-v1", JSON.stringify(legacy));
    const loaded = repository.load();
    assert.deepEqual(loaded.room, createDefaultRoom());
    assert.deepEqual(loaded.bookings, legacy.bookings);
    loaded.room = resizeRoom(loaded.room!, 1400, 1000);
    assert.equal(repository.save(loaded), true);
    assert.deepEqual(repository.load().room, loaded.room);
  } finally {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete (globalThis as { localStorage?: Storage }).localStorage;
  }
});
