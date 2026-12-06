import { test } from "node:test";
import assert from "node:assert/strict";
import { migrateDemoOccupancy } from "../src/data";
import { createLegacyDemo as createDemo } from "./fixtures/legacy-demo";
import {
  applyProposal,
  effectiveTableIds,
  optimize,
  roomAvailability,
  saveBooking,
  stamp,
  tableState,
  validateBookings,
} from "../src/engine";
import { validLayout } from "../src/geometry";
import { ArchiveRepository } from "../src/storage";
import type { Booking, Table } from "../src/types";
const DATE = "2026-10-28";
const empty = () => {
  const s = createDemo(DATE);
  s.bookings = [];
  return s;
};
const request = (id: string, guests = 8): Booking => ({
  id,
  name: "Stesso nome",
  guests,
  date: DATE,
  time: "19:30",
  duration: 90,
  reset: 15,
  status: "pending",
  tables: [],
  zone: "any",
  notes: "",
});

test("Fresh demo T1 and T5 are reserved only during their bookings and never automatically occupied", () => {
  const s = createDemo(DATE);
  for (const [id, start, end] of [
    ["T1", 1140, 1245],
    ["T5", 1155, 1260],
  ] as const) {
    assert.equal(tableState(id, s, DATE, start - 1), "free");
    assert.equal(tableState(id, s, DATE, start), "reserved");
    assert.equal(tableState(id, s, DATE, end), "free");
    assert.equal(tableState(id, s, "2026-10-29", 1170), "free");
  }
  assert.equal(
    s.bookings.some((b) => b.status === "seated"),
    false,
  );
});

test("No bookings means all twelve tables are free, including T1 and T5", () => {
  const s = empty();
  for (const date of [DATE, "2026-11-01"])
    for (const time of [1080, 1170, 1470]) {
      assert.deepEqual(roomAvailability(s, date, time), {
        freeTables: 12,
        totalTables: 12,
        singleTables: 12,
        assemblies: 0,
      });
    }
});

test("Migration repairs old default demo occupancies without changing bookings, room or inventory", () => {
  const s = createDemo("2026-10-19");
  delete s.demoOccupancyVersion;
  s.bookings[0].status = "seated";
  s.bookings[1].status = "seated";
  const before = structuredClone(s);
  const next = migrateDemoOccupancy(s);
  assert.equal(next.bookings[0].status, "confirmed");
  assert.equal(next.bookings[1].status, "confirmed");
  assert.equal(next.bookings.length, 10);
  assert.deepEqual(next.room, s.room);
  assert.deepEqual(next.tables, s.tables);
  assert.equal(next.revision, s.revision + 1);
  assert.deepEqual(s, before);
  for (const id of ["T1", "T5"])
    assert.equal(tableState(id, next, DATE, 1170), "free");
  assert.deepEqual(migrateDemoOccupancy(next), next);
});

test("Migration preserves explicit seating, custom bookings and edited demo examples", () => {
  const s = createDemo(DATE);
  delete s.demoOccupancyVersion;
  s.bookings[0] = {
    ...s.bookings[0],
    status: "seated",
    seatedAt: stamp(DATE, "19:10"),
  };
  s.bookings[1] = {
    ...s.bookings[1],
    status: "seated",
    name: "Nome modificato",
  };
  const custom = {
    ...request("custom", 2),
    status: "seated" as const,
    tables: ["T3"],
  };
  s.bookings.push(custom);
  const next = migrateDemoOccupancy(s);
  assert.equal(next.bookings[0].status, "seated");
  assert.equal(next.bookings[1].status, "seated");
  assert.deepEqual(
    next.bookings.find((b) => b.id === "custom"),
    custom,
  );
});

test("A repaired demo can be explicitly seated again and is not reset after reloading", () => {
  let s = createDemo(DATE);
  delete s.demoOccupancyVersion;
  s.bookings[0].status = "seated";
  s = migrateDemoOccupancy(s);
  s = saveBooking(
    s,
    { ...s.bookings[0], status: "seated" },
    stamp(DATE, "19:05"),
  );
  assert.equal(s.bookings[0].seatedAt, stamp(DATE, "19:05"));
  const next = migrateDemoOccupancy(JSON.parse(JSON.stringify(s)));
  assert.equal(tableState("T1", next, DATE, 1320), "occupied");
});

test("Storage migrates old demo occupancy once and keeps the repaired state after save/load", () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => values.get(k) ?? null,
      setItem: (k: string, v: string) => values.set(k, v),
    },
  });
  try {
    const repository = new ArchiveRepository(globalThis.localStorage, {
      active: true,
      generation: 1,
      assert() {},
    });
    const s = createDemo("2026-10-19");
    delete s.demoOccupancyVersion;
    s.bookings[0].status = "seated";
    s.bookings[1].status = "seated";
    values.set("sala-osteria-demo-v1", JSON.stringify(s));
    const loaded = repository.load();
    assert.equal(tableState("T1", loaded, DATE, 1170), "free");
    assert.equal(tableState("T5", loaded, DATE, 1170), "free");
    assert.ok(repository.save(loaded));
    assert.deepEqual(repository.load(), loaded);
  } finally {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete (globalThis as { localStorage?: Storage }).localStorage;
  }
});

test("Two simultaneous equal-size groups with the same name receive separate physical resources", () => {
  for (const guests of [2, 4, 6, 8, 9, 12]) {
    let s = empty();
    s = saveBooking(s, request("first", guests));
    s = saveBooking(s, request("second", guests));
    const before = JSON.stringify(s),
      p = optimize(s, DATE, 1170),
      next = applyProposal(s, p);
    const [a, b] = next.bookings;
    assert.equal(a.status, "confirmed", `${guests}: first group`);
    assert.equal(b.status, "confirmed", `${guests}: second group`);
    const usedA = effectiveTableIds(a.tables, next.assemblies),
      usedB = effectiveTableIds(b.tables, next.assemblies);
    assert.equal(
      usedA.some((id) => usedB.includes(id)),
      false,
    );
    assert.equal(
      roomAvailability(next, DATE, 1170).freeTables,
      12 - new Set([...usedA, ...usedB]).size,
    );
    assert.equal(
      roomAvailability({ ...s, ...p }, DATE, 1170).freeTables,
      roomAvailability(next, DATE, 1170).freeTables,
    );
    assert.equal(validateBookings(next), null);
    assert.equal(
      validLayout(next.tables, next.assemblies, 25, next.room),
      null,
    );
    assert.equal(JSON.stringify(s), before);
  }
});

test("Saving the second group after applying the first still updates occupancy and availability correctly", () => {
  let s = saveBooking(empty(), request("first"));
  s = applyProposal(s, optimize(s, DATE, 1170));
  const first = structuredClone(s.bookings[0]);
  s = saveBooking(s, request("second"));
  const p = optimize(s, DATE, 1170),
    next = applyProposal(s, p);
  assert.deepEqual(next.bookings[0], first);
  assert.equal(next.bookings[1].status, "confirmed");
  assert.equal(roomAvailability(next, DATE, 1170).freeTables, 8);
  assert.equal(validateBookings(next), null);
});

test("Availability distinguishes free physical components from free rigid compositions", () => {
  let s = saveBooking(empty(), request("first"));
  s = applyProposal(s, optimize(s, DATE, 1080));
  const before = roomAvailability(s, DATE, 1080);
  assert.equal(before.freeTables, 12);
  assert.equal(before.assemblies, 1);
  assert.equal(before.singleTables, 10);
  const during = roomAvailability(s, DATE, 1170);
  assert.equal(during.freeTables, 10);
  assert.equal(during.assemblies, 0);
  s.bookings = [];
  assert.equal(roomAvailability(s, DATE, 1170).freeTables, 12);
  assert.equal(roomAvailability(s, DATE, 1170).assemblies, 1);
});

test("Cancelling either simultaneous group releases exactly its resources", () => {
  let s = saveBooking(empty(), request("first"));
  s = saveBooking(s, request("second"));
  s = applyProposal(s, optimize(s, DATE, 1170));
  const free = roomAvailability(s, DATE, 1170).freeTables,
    count = s.bookings[0].tables.length;
  s = saveBooking(s, { ...s.bookings[0], status: "cancelled" });
  assert.equal(roomAvailability(s, DATE, 1170).freeTables, free + count);
  assert.equal(validateBookings(s), null);
});

test("A proposal rotates and moves an empty reserved composition to fit a second simultaneous group", () => {
  const s = empty();
  s.room = {
    w: 500,
    h: 300,
    elements: [
      {
        id: "wall",
        kind: "wall",
        label: "Muretto",
        x: 200,
        y: 150,
        w: 100,
        h: 150,
      },
    ],
  };
  const base = s.tables[4];
  s.tables = [
    { ...base, id: "A", x: 25, y: 25, w: 100, h: 100 },
    { ...base, id: "B", x: 125, y: 25, w: 100, h: 100 },
    { ...base, id: "C", x: 25, y: 175, w: 150, h: 100 },
    { ...base, id: "D", x: 325, y: 175, w: 150, h: 100 },
  ];
  const group = {
    id: "existing",
    tableIds: ["A", "B"],
    capacity: 8,
    label: "A + B",
  };
  s.assemblies = [group];
  const other = {
    ...request("other"),
    status: "confirmed" as const,
    tables: ["A", "B"],
  };
  s.bookings = [other, request("new")];
  assert.equal(validLayout(s.tables, s.assemblies, 25, s.room), null);
  const p = optimize(s, DATE, 1170);
  assert.ok(p.assigned.includes("new"));
  const next = applyProposal(s, p);
  for (const id of ["A", "B"]) {
    const before = s.tables.find((t) => t.id === id)!,
      after = next.tables.find((t) => t.id === id)!;
    assert.notEqual(after.rotation, before.rotation);
  }
  assert.ok(p.moved.includes("A"));
  assert.ok(
    p.operations.some((o) => o.startsWith("Ruota ") && o.includes("A")),
  );
  assert.deepEqual(next.bookings[0], other);
  assert.deepEqual(
    next.assemblies.find((g) => g.id === "existing"),
    group,
  );
  assert.equal(roomAvailability(next, DATE, 1170).freeTables, 0);
  assert.equal(validateBookings(next), null);
  assert.equal(validLayout(next.tables, next.assemblies, 25, next.room), null);
});

test("The same arrangement never moves an occupied or manually locked composition", () => {
  for (const protection of ["occupied", "locked"]) {
    const s = empty();
    s.tables = s.tables.filter((t) => ["T5", "T6", "T7", "T8"].includes(t.id));
    s.tables = s.tables.map((t, i) =>
      i < 2 ? { ...t, x: 100 + i * 100, y: 225 } : t,
    );
    s.assemblies = [
      {
        id: "protected",
        tableIds: ["T5", "T6"],
        capacity: 8,
        label: "T5 + T6",
      },
    ];
    s.bookings = [
      {
        ...request("old"),
        tables: ["T5", "T6"],
        status: protection === "occupied" ? "seated" : "confirmed",
      },
      request("new"),
    ];
    if (protection === "locked") s.tables[0].locked = true;
    const p = optimize(s, DATE, 1170);
    for (const id of ["T5", "T6"])
      assert.deepEqual(
        p.tables.find((t) => t.id === id),
        s.tables.find((t) => t.id === id),
      );
  }
});

test("Historical reservations do not prevent a valid composition in a later service", () => {
  const s = empty();
  s.tables = s.tables.filter((t) => ["T5", "T6"].includes(t.id));
  const old = [
    {
      ...request("old-a", 4),
      date: "2026-10-27",
      tables: ["T5"],
      status: "confirmed" as const,
    },
    {
      ...request("old-b", 4),
      date: "2026-10-27",
      tables: ["T6"],
      status: "confirmed" as const,
    },
  ];
  s.bookings = [...old, request("new")];
  const p = optimize(s, DATE, 1170);
  assert.ok(p.assigned.includes("new"));
  const next = applyProposal(s, p);
  assert.deepEqual(next.bookings.slice(0, 2), old);
  assert.equal(validateBookings(next), null);
  assert.equal(roomAvailability(next, DATE, 1170).freeTables, 0);
});
