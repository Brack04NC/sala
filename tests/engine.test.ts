import { test } from "node:test";
import assert from "node:assert/strict";
import { createLegacyDemo as createDemo } from "./fixtures/legacy-demo";
import {
  applyProposal,
  assignmentCapacity,
  clock,
  findAssignment,
  effectiveTableIds,
  resourceFree,
  interval,
  moveTable,
  optimize,
  overlaps,
  saveBooking,
  stamp,
  tableState,
  validateBookings,
} from "../src/engine";
import { validLayout } from "../src/geometry";
import type { Booking } from "../src/types";
const DATE = "2026-10-19";
const empty = () => {
  const s = createDemo(DATE);
  s.bookings = [];
  return s;
};
const booking = (patch: Partial<Booking> = {}): Booking => ({
  id: "new",
  name: "Francesca Martini",
  guests: 2,
  date: DATE,
  time: "20:00",
  duration: 90,
  reset: 15,
  status: "pending",
  tables: [],
  zone: "any",
  notes: "",
  ...patch,
});
test("Demo has 12 geometrically valid tables and 10 consistent bookings", () => {
  const s = createDemo(DATE);
  assert.equal(s.tables.length, 12);
  assert.equal(s.bookings.length, 10);
  assert.equal(validLayout(s.tables, s.assemblies, 25), null);
  assert.equal(validateBookings(s), null);
});
test("New booking is assigned, editing capacity and time recalculates it", () => {
  let s = saveBooking(empty(), booking());
  assert.equal(s.bookings[0].status, "confirmed");
  assert.equal(s.bookings[0].tables[0], "T1");
  s = saveBooking(s, { ...s.bookings[0], guests: 4, time: "21:00" });
  assert.equal(s.bookings[0].tables[0], "T5");
  assert.equal(validateBookings(s), null);
});
test("Reset interval blocks a table until its exact end", () => {
  const a = booking({ id: "a", status: "confirmed", tables: ["T1"] });
  const b = booking({ id: "b", time: "21:30" });
  assert.equal(overlaps(a, b), true);
  b.time = "21:45";
  assert.equal(overlaps(a, b), false);
});
test("An occupied table remains occupied after predicted departure and cannot move", () => {
  const s = empty();
  s.bookings = [booking({ status: "seated", tables: ["T1"] })];
  assert.equal(tableState("T1", s, DATE, 23 * 60), "occupied");
  assert.throws(
    () => moveTable(s, "T1", 125, 225, false, DATE, 23 * 60),
    /occupato/,
  );
  assert.equal(
    findAssignment(s, booking({ id: "other", time: "23:00" }))?.id,
    "T2",
  );
});

test("A table can move before its booking starts regardless of the saved arrival status", () => {
  for (const status of ["confirmed", "arrived", "seated"] as const) {
    const s = empty();
    s.bookings = [booking({ status, tables: ["T1"] })];
    assert.equal(tableState("T1", s, DATE, 19 * 60 + 59), "free");
    const next = moveTable(s, "T1", 125, 225, false, DATE, 19 * 60 + 59, 1);
    assert.equal(next.tables.find((t) => t.id === "T1")!.x, 125);
    assert.deepEqual(next.bookings, s.bookings);
    assert.equal(validateBookings(next), null);
    if (status === "seated")
      assert.throws(
        () => moveTable(next, "T1", 150, 225, false, DATE, 20 * 60, 1),
        /occupato/,
      );
  }
});

test("Movement compares full reservation dates and keeps earlier unfinished services occupied", () => {
  const s = empty();
  s.bookings = [
    booking({
      date: "2026-10-20",
      time: "00:30",
      status: "seated",
      tables: ["T1"],
    }),
  ];
  const next = moveTable(s, "T1", 125, 225, false, DATE, 23 * 60 + 45, 1);
  assert.equal(next.tables.find((t) => t.id === "T1")!.x, 125);
  assert.throws(
    () => moveTable(next, "T1", 150, 225, false, "2026-10-20", 30, 1),
    /occupato/,
  );
  s.bookings[0].date = "2026-10-18";
  assert.throws(
    () => moveTable(s, "T1", 125, 225, false, DATE, 18 * 60, 1),
    /occupato/,
  );
});

test("The optimizer may arrange tables before a later seated booking without changing it", () => {
  const s = empty();
  s.tables = s.tables.filter((t) => ["T1", "T5"].includes(t.id));
  const later = booking({ id: "later", status: "seated", tables: ["T1"] });
  s.bookings = [later, booking({ guests: 6, time: "18:00", duration: 60 })];
  const p = optimize(s, DATE, 18 * 60);
  assert.ok(p.assigned.includes("new"));
  const next = applyProposal(s, p);
  assert.deepEqual(
    next.bookings.find((b) => b.id === "later"),
    later,
  );
  assert.equal(validLayout(next.tables, next.assemblies, 25), null);
  assert.equal(validateBookings(next), null);
});
test("Concluding a booking frees the table only after actual reset", () => {
  let s = empty();
  s.bookings = [booking({ status: "seated", tables: ["T1"] })];
  s = saveBooking(s, {
    ...s.bookings[0],
    status: "completed",
    endedAt: stamp(DATE, "22:00"),
  });
  assert.equal(tableState("T1", s, DATE, 22 * 60 + 10), "cleaning");
  assert.equal(tableState("T1", s, DATE, 22 * 60 + 15), "free");
});
test("6 person group generates a valid preview without mutating current layout", () => {
  const s = createDemo(DATE),
    before = JSON.stringify(s);
  const p = optimize(s, DATE, 1170);
  assert.ok(p.assigned.includes("demo-6"));
  assert.equal(p.moved.length, 2);
  assert.equal(JSON.stringify(s), before);
  assert.equal(validLayout(p.tables, p.assemblies, 25), null);
  assert.equal(validateBookings({ ...s, ...p }), null);
  const applied = applyProposal(s, p);
  assert.equal(
    applied.bookings.find((b) => b.id === "demo-6")?.status,
    "confirmed",
  );
  assert.ok(applied.assemblies[0].capacity >= 6);
});
test("Proposal cannot double assign component tables or change confirmed bookings", () => {
  const s = createDemo(DATE);
  const original = s.bookings.filter((b) => b.tables.length);
  const p = optimize(s, DATE, 1170);
  for (const b of original)
    assert.deepEqual(
      p.bookings.find((x) => x.id === b.id),
      b,
    );
  assert.equal(validateBookings({ ...s, ...p }), null);
});
test("Pending requests are checked against all other accepted proposals", () => {
  const s = empty();
  s.bookings = [
    booking({ id: "a", guests: 6 }),
    booking({ id: "b", guests: 6 }),
    booking({ id: "c", guests: 6 }),
  ];
  const p = optimize(s, DATE, 1080);
  const next = { ...s, ...p };
  assert.equal(validateBookings(next), null);
  const assigned = p.bookings.filter((b) => b.tables.length);
  assert.ok(assigned.length > 0);
  for (const a of assigned)
    for (const b of assigned)
      if (a.id !== b.id)
        assert.ok(!a.tables.some((id) => b.tables.includes(id)));
});
test("Impossible groups stay pending and confirmed bookings stay intact", () => {
  const s = createDemo(DATE);
  s.bookings.push(booking({ guests: 40 }));
  const p = optimize(s, DATE, 1170);
  assert.ok(p.unresolved.includes("new"));
  assert.equal(p.bookings.find((b) => b.id === "new")?.status, "pending");
});
test("Moves over corridor, occupied tables, outside room, and collisions are rejected", () => {
  const s = empty();
  assert.throws(
    () => moveTable(s, "T1", 450, 225, false, DATE, 1170),
    /passaggio/i,
  );
  assert.throws(() => moveTable(s, "T1", -50, 225, false, DATE, 1170), /sala/);
  assert.throws(
    () => moveTable(s, "T1", 290, 225, false, DATE, 1170),
    /sovrappongono/,
  );
  s.tables[0].locked = true;
  assert.throws(
    () => moveTable(s, "T1", 100, 200, false, DATE, 1170),
    /bloccato/,
  );
});
test("Stale proposals are rejected", () => {
  const s = createDemo(DATE),
    p = optimize(s, DATE, 1170);
  s.revision++;
  assert.throws(() => applyProposal(s, p), /ricalcola/);
});
test("Intervals and reset continue correctly across midnight", () => {
  const a = booking({ time: "23:30" }),
    b = booking({ id: "b", date: "2026-10-20", time: "00:30" });
  assert.equal(overlaps(a, b), true);
  b.time = "01:15";
  assert.equal(overlaps(a, b), false);
  assert.equal(clock(1500), "01:00");
});
test("Cancelling and removing a reservation release its resources", () => {
  let s = saveBooking(empty(), booking());
  const id = s.bookings[0].tables[0];
  s = saveBooking(s, { ...s.bookings[0], status: "cancelled" });
  assert.equal(tableState(id, s, DATE, 1200), "free");
  assert.deepEqual(s.bookings[0].tables, []);
  s.bookings = [];
  assert.equal(findAssignment(s, booking())?.id, "T1");
});

test("An eight-person request is saved and generates a measured composition automatically", () => {
  const original = createDemo(DATE);
  const s = saveBooking(original, booking({ guests: 8, time: "19:30" }));
  assert.equal(s.bookings.length, 11);
  assert.equal(s.bookings.find((b) => b.id === "new")?.status, "pending");
  const p = optimize(s, DATE, 1170);
  assert.ok(p.assigned.includes("new"));
  const applied = applyProposal(s, p),
    b = applied.bookings.find((b) => b.id === "new")!;
  assert.equal(b.status, "confirmed");
  assert.ok(b.tables.length >= 2);
  assert.ok(
    applied.assemblies.find((g) =>
      b.tables.every((id) => g.tableIds.includes(id)),
    )!.capacity >= 8,
  );
  assert.equal(validLayout(applied.tables, applied.assemblies, 25), null);
  assert.equal(validateBookings(applied), null);
  assert.ok(p.operations.some((o) => o.includes("Ingombro con sedute")));
  for (const old of original.bookings.filter((b) => b.tables.length))
    assert.deepEqual(
      applied.bookings.find((b) => b.id === old.id),
      old,
    );
});

test("Eight guests still fit after the existing six-person group has been assembled", () => {
  const initial = createDemo(DATE),
    assembled = applyProposal(initial, optimize(initial, DATE, 1170));
  const s = saveBooking(assembled, booking({ guests: 8, time: "19:30" })),
    p = optimize(s, DATE, 1170);
  assert.ok(p.assigned.includes("new"));
  const next = applyProposal(s, p);
  assert.equal(validateBookings(next), null);
  assert.equal(validLayout(next.tables, next.assemblies, 25), null);
  assert.deepEqual(
    next.bookings.find((b) => b.id === "demo-6")?.tables,
    assembled.bookings.find((b) => b.id === "demo-6")?.tables,
  );
});

test("Party sizes 8, 10, 12 and 16 use actual inventory without a six-seat ceiling", () => {
  for (const guests of [8, 10, 12, 16]) {
    const s = empty();
    s.bookings = [booking({ guests })];
    const p = optimize(s, DATE, 1080);
    assert.ok(
      p.assigned.includes("new"),
      `${guests} guests must fit in the empty demo`,
    );
    const next = applyProposal(s, p);
    assert.equal(validLayout(next.tables, next.assemblies, 25), null);
    assert.equal(validateBookings(next), null);
  }
});

test("A saved legacy six-seat assembly can be reconfigured for an eight-person edit", () => {
  let s = createDemo(DATE);
  s = applyProposal(s, optimize(s, DATE, 1170));
  s.assemblies[0].capacity = 6;
  const old = s.bookings.find((b) => b.id === "demo-6")!;
  s = saveBooking(s, { ...old, guests: 8 });
  const p = optimize(s, DATE, 1170);
  assert.ok(p.assigned.includes(old.id));
  const next = applyProposal(s, p);
  assert.equal(next.bookings.find((b) => b.id === old.id)?.guests, 8);
  assert.equal(validateBookings(next), null);
});

test("An entire assembly is reserved even when an existing later booking uses one component", () => {
  const base = createDemo(DATE),
    assembled = applyProposal(base, optimize(base, DATE, 1170));
  const s = saveBooking(assembled, booking({ guests: 8, time: "19:30" }));
  const p = optimize(s, DATE, 1170);
  const next = applyProposal(s, p);
  const chiara = next.bookings.find((b) => b.id === "demo-9")!;
  assert.ok(effectiveTableIds(chiara.tables, next.assemblies).length > 1);
  const resource = effectiveTableIds(chiara.tables, next.assemblies).find(
    (id) => id !== chiara.tables[0],
  )!;
  assert.equal(
    resourceFree(
      [resource],
      booking({ id: "overlap", time: "22:15" }),
      next.bookings,
      next.assemblies,
    ),
    false,
  );
  assert.equal(tableState(resource, next, DATE, 22 * 60 + 15), "reserved");
});

test("Impossible large requests are retained and search finishes in a bounded time", () => {
  const s = saveBooking(createDemo(DATE), booking({ guests: 50 }));
  const start = performance.now(),
    p = optimize(s, DATE, 1170);
  assert.ok(performance.now() - start < 3000);
  assert.ok(p.unresolved.includes("new"));
  assert.ok(s.bookings.some((b) => b.id === "new"));
});

test("Dynamic layouts never move occupied or locked tables", () => {
  const s = createDemo(DATE);
  s.tables.find((t) => t.id === "T10")!.locked = true;
  s.bookings.push(booking({ guests: 8, time: "19:30" }));
  s.bookings = s.bookings.map((b) =>
    ["demo-1", "demo-2"].includes(b.id) ? { ...b, status: "seated" } : b,
  );
  const p = optimize(s, DATE, 1170);
  for (const id of ["T1", "T5", "T10"])
    assert.deepEqual(
      p.tables.find((t) => t.id === id),
      s.tables.find((t) => t.id === id),
    );
  assert.equal(validLayout(p.tables, p.assemblies, 25), null);
});

test("A large banquet repacks unassigned tables to clear its footprint", () => {
  const s = empty();
  s.bookings = [booking({ guests: 24 })];
  const p = optimize(s, DATE, 1080);
  assert.ok(p.assigned.includes("new"));
  assert.ok(p.operations.some((o) => o.startsWith("Riposiziona ")));
  const next = applyProposal(s, p);
  assert.equal(validLayout(next.tables, next.assemblies, 25), null);
  assert.equal(validateBookings(next), null);
  assert.equal(new Set(next.tables.map((t) => t.id)).size, 12);
});

function ninePersonAssembly() {
  const s = empty(),
    ids = ["T7", "T8", "T10"];
  s.tables = s.tables.map((t) =>
    ids.includes(t.id)
      ? {
          ...t,
          x: ({ T7: 640, T8: 740, T10: 840 } as Record<string, number>)[t.id],
          y: 425,
        }
      : t,
  );
  s.assemblies = [
    { id: "nine", tableIds: ids, capacity: 10, label: "T7 + T8 + T10" },
  ];
  s.bookings = [
    booking({ guests: 9, status: "confirmed", tables: ids, time: "19:30" }),
  ];
  assert.equal(validLayout(s.tables, s.assemblies, 25), null);
  return s;
}

test("A future nine-person composition moves together until its seated booking begins", () => {
  const s = ninePersonAssembly();
  s.bookings[0].status = "seated";
  const next = moveTable(s, "T8", 700, 350, false, DATE, 18 * 60 + 30, 1);
  for (const id of s.assemblies[0].tableIds) {
    const before = s.tables.find((t) => t.id === id)!,
      after = next.tables.find((t) => t.id === id)!;
    assert.equal(after.x - before.x, -40);
    assert.equal(after.y - before.y, -75);
  }
  assert.deepEqual(next.bookings, s.bookings);
  assert.deepEqual(next.assemblies, s.assemblies);
  assert.equal(validLayout(next.tables, next.assemblies, 25), null);
  for (const id of s.assemblies[0].tableIds)
    assert.throws(
      () => moveTable(next, id, 0, 0, false, DATE, 19 * 60 + 30, 1),
      /occupato/,
    );
});

test("A nine-person composition moves as a rigid unit from any member in free mode", () => {
  const s = ninePersonAssembly(),
    before = JSON.stringify(s);
  const next = moveTable(s, "T8", 700, 350, false, DATE, 1170, 1);
  for (const id of ["T7", "T8", "T10"]) {
    const a = s.tables.find((t) => t.id === id)!,
      b = next.tables.find((t) => t.id === id)!;
    assert.equal(b.x - a.x, -40);
    assert.equal(b.y - a.y, -75);
  }
  for (const t of s.tables.filter(
    (t) => !s.assemblies[0].tableIds.includes(t.id),
  ))
    assert.deepEqual(
      next.tables.find((n) => n.id === t.id),
      t,
    );
  assert.deepEqual(next.assemblies, s.assemblies);
  assert.deepEqual(next.bookings, s.bookings);
  assert.equal(validLayout(next.tables, next.assemblies, 25), null);
  assert.equal(validateBookings(next), null);
  assert.equal(JSON.stringify(s), before);
});

test("Free placement keeps centimetre positions while optional grid snap preserves joins", () => {
  const s = ninePersonAssembly(),
    free = moveTable(s, "T8", 703, 351, false, DATE, 1170, 1);
  assert.equal(free.tables.find((t) => t.id === "T8")!.x, 703);
  const grid = moveTable(s, "T8", 703, 351, false, DATE, 1170, 25);
  assert.equal(grid.tables.find((t) => t.id === "T8")!.x, 700);
  assert.equal(validLayout(grid.tables, grid.assemblies, 25), null);
  assert.equal(
    grid.tables.find((t) => t.id === "T8")!.x -
      grid.tables.find((t) => t.id === "T7")!.x,
    100,
  );
});

test("Group drops on tables, columns, bar, passage and outside room are rejected atomically", () => {
  const s = ninePersonAssembly(),
    before = JSON.stringify(s);
  for (const [x, y] of [
    [640, 225],
    [425, 350],
    [350, 25],
    [450, 425],
    [-10, 425],
    [900, 425],
  ])
    assert.throws(() => moveTable(s, "T7", x, y, false, DATE, 1170, 1));
  assert.equal(JSON.stringify(s), before);
});

test("The seat envelope also blocks a seemingly clear tabletop position", () => {
  const s = ninePersonAssembly();
  assert.throws(
    () => moveTable(s, "T7", 600, 340, false, DATE, 1170, 1),
    /sedute/,
  );
});

test("A locked or occupied member freezes the entire composition", () => {
  const s = ninePersonAssembly();
  s.tables.find((t) => t.id === "T10")!.locked = true;
  assert.throws(
    () => moveTable(s, "T7", 600, 350, false, DATE, 1170, 1),
    /bloccato/,
  );
  s.tables.find((t) => t.id === "T10")!.locked = false;
  s.bookings[0].status = "seated";
  assert.throws(
    () => moveTable(s, "T8", 700, 350, false, DATE, 1170, 1),
    /occupato/,
  );
});

test("An entire composition rotates without losing its identity, capacity or connections", () => {
  const s = ninePersonAssembly();
  s.tables = s.tables.filter((t) => s.assemblies[0].tableIds.includes(t.id));
  const next = moveTable(s, "T8", 740, 425, true, DATE, 1170, 1);
  assert.equal(validLayout(next.tables, next.assemblies, 25), null);
  assert.equal(validateBookings(next), null);
  assert.deepEqual(next.assemblies, s.assemblies);
  assert.equal(next.tables.find((t) => t.id === "T7")!.w, 70);
});

test("Manual preview movement keeps the saved proposal revision and can be applied", () => {
  const s = empty();
  s.bookings = [booking({ guests: 9 })];
  const p = optimize(s, DATE, 1080),
    before = JSON.stringify(s);
  const preview = {
    ...s,
    tables: p.tables,
    assemblies: p.assemblies,
    bookings: p.bookings,
  };
  const anchor = p.tables.find((t) => p.assemblies[0].tableIds.includes(t.id))!;
  let adjusted: ReturnType<typeof moveTable> | undefined;
  for (const [dx, dy] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ]) {
    try {
      adjusted = moveTable(
        preview,
        anchor.id,
        anchor.x + dx,
        anchor.y + dy,
        false,
        DATE,
        1080,
        1,
      );
      break;
    } catch {}
  }
  assert.ok(adjusted);
  const result = applyProposal(s, { ...p, tables: adjusted.tables });
  assert.equal(result.bookings[0].status, "confirmed");
  assert.equal(validLayout(result.tables, result.assemblies, 25), null);
  assert.equal(JSON.stringify(s), before);
});

function fifteenPersonAssembly() {
  const s = empty();
  s.bookings = [booking({ guests: 15 })];
  const p = optimize(s, DATE, 18 * 60);
  assert.ok(p.assigned.includes("new"));
  return applyProposal(s, p);
}

test("Reducing an assembled booking from 15 to 4 releases surplus tables through a valid preview", () => {
  const s = fifteenPersonAssembly(),
    before = JSON.stringify(s),
    old = s.assemblies[0];
  const saved = saveBooking(s, { ...s.bookings[0], guests: 4 });
  assert.equal(saved.bookings[0].status, "pending");
  assert.deepEqual(saved.bookings[0].resizeFrom, old.tableIds);
  assert.deepEqual(saved.tables, s.tables);
  assert.deepEqual(saved.assemblies, s.assemblies);
  const p = optimize(saved, DATE, 18 * 60);
  assert.ok(p.assigned.includes("new"));
  assert.ok(p.operations.some((o) => o.startsWith("Ridimensiona")));
  const next = applyProposal(saved, p),
    b = next.bookings[0];
  assert.equal(b.guests, 4);
  assert.equal(b.tables.length, 1);
  assert.equal(assignmentCapacity(next, b.tables), 4);
  assert.equal(next.assemblies.length, 0);
  assert.equal(b.resizeFrom, undefined);
  assert.equal(validLayout(next.tables, next.assemblies, 25), null);
  assert.equal(validateBookings(next), null);
  for (const id of old.tableIds.filter((id) => !b.tables.includes(id)))
    assert.equal(tableState(id, next, DATE, 20 * 60), "free");
  for (const table of s.tables.filter((t) => !old.tableIds.includes(t.id)))
    assert.deepEqual(
      next.tables.find((t) => t.id === table.id),
      table,
    );
  assert.equal(next.tables.length, 12);
  assert.equal(JSON.stringify(s), before);
});

test("Repeated reductions from 15 to 9 to 4 rebuild only the necessary composition", () => {
  let s = fifteenPersonAssembly();
  for (const guests of [9, 4]) {
    s = saveBooking(s, { ...s.bookings[0], guests });
    const p = optimize(s, DATE, 18 * 60);
    assert.ok(p.assigned.includes("new"));
    s = applyProposal(s, p);
    const b = s.bookings[0],
      capacity = assignmentCapacity(s, b.tables);
    assert.ok(capacity >= guests && capacity < 15);
    assert.equal(validLayout(s.tables, s.assemblies, 25), null);
    assert.equal(validateBookings(s), null);
  }
  assert.equal(s.bookings[0].tables.length, 1);
});

test("Shrinking an assembly preserves later single-table reservations and locked table positions", () => {
  const s = fifteenPersonAssembly(),
    id = s.assemblies[0].tableIds[0];
  const table = s.tables.find((t) => t.id === id)!;
  table.locked = true;
  const later = booking({
    id: "later",
    guests: table.seats,
    time: "23:00",
    status: "confirmed",
    tables: [id],
  });
  s.bookings.push(later);
  const saved = saveBooking(s, { ...s.bookings[0], guests: 4 }),
    p = optimize(saved, DATE, 18 * 60),
    next = applyProposal(saved, p);
  assert.equal(next.assemblies.length, 0);
  assert.deepEqual(
    next.tables.find((t) => t.id === id),
    table,
  );
  assert.deepEqual(
    next.bookings.find((b) => b.id === "later"),
    later,
  );
  assert.equal(validateBookings(next), null);
  assert.equal(validLayout(next.tables, next.assemblies, 25), null);
});

test("A composition needed by a later large booking is retained while the smaller party is reassigned", () => {
  const s = fifteenPersonAssembly(),
    old = structuredClone(s.assemblies[0]);
  const later = booking({
    id: "later",
    guests: 15,
    time: "23:00",
    status: "confirmed",
    tables: [...old.tableIds],
  });
  s.bookings.push(later);
  const saved = saveBooking(s, { ...s.bookings[0], guests: 4 }),
    p = optimize(saved, DATE, 18 * 60),
    next = applyProposal(saved, p);
  assert.deepEqual(
    next.assemblies.find((g) => g.id === old.id),
    old,
  );
  assert.deepEqual(
    next.bookings.find((b) => b.id === "later"),
    later,
  );
  assert.equal(assignmentCapacity(next, next.bookings[0].tables), 4);
  for (const id of old.tableIds)
    assert.deepEqual(
      next.tables.find((t) => t.id === id),
      s.tables.find((t) => t.id === id),
    );
  assert.equal(validateBookings(next), null);
  assert.equal(validLayout(next.tables, next.assemblies, 25), null);
});

test("Saving an already reduced legacy reservation recalculates its oversized assembly", () => {
  const s = fifteenPersonAssembly();
  s.bookings[0].guests = 4;
  const saved = saveBooking(s, {
    ...s.bookings[0],
    notes: "Ricalcola la composizione",
  });
  assert.equal(saved.bookings[0].status, "pending");
  const next = applyProposal(saved, optimize(saved, DATE, 18 * 60));
  assert.equal(assignmentCapacity(next, next.bookings[0].tables), 4);
  assert.equal(next.assemblies.length, 0);
});

test("Reducing a single-table booking also chooses a smaller suitable table", () => {
  let s = saveBooking(empty(), booking({ guests: 4 }));
  assert.equal(assignmentCapacity(s, s.bookings[0].tables), 4);
  s = saveBooking(s, { ...s.bookings[0], guests: 2 });
  assert.equal(s.bookings[0].status, "confirmed");
  assert.equal(assignmentCapacity(s, s.bookings[0].tables), 2);
});

test("An unapproved reduction remains pending when edited again and survives storage round trips", () => {
  let s = fifteenPersonAssembly();
  s = saveBooking(s, { ...s.bookings[0], guests: 4 });
  s = JSON.parse(JSON.stringify(s));
  s = saveBooking(s, { ...s.bookings[0], notes: "Una nuova nota" });
  assert.equal(s.bookings[0].status, "pending");
  assert.ok(s.bookings[0].resizeFrom?.length);
  const next = applyProposal(s, optimize(s, DATE, 18 * 60));
  assert.equal(assignmentCapacity(next, next.bookings[0].tables), 4);
  assert.equal(next.assemblies.length, 0);
});

test("The 15-to-4 edit works in the full demo service while preserving other assigned bookings", () => {
  let s = saveBooking(createDemo(DATE), booking({ guests: 15, time: "18:00" }));
  const large = optimize(s, DATE, 18 * 60);
  assert.ok(large.assigned.includes("new"));
  s = applyProposal(s, large);
  const others = s.bookings.filter((b) => b.id !== "new" && b.tables.length);
  s = saveBooking(s, { ...s.bookings.find((b) => b.id === "new")!, guests: 4 });
  const p = optimize(s, DATE, 18 * 60);
  assert.ok(p.assigned.includes("new"));
  const next = applyProposal(s, p);
  assert.equal(
    assignmentCapacity(next, next.bookings.find((b) => b.id === "new")!.tables),
    4,
  );
  for (const b of others)
    assert.deepEqual(
      next.bookings.find((n) => n.id === b.id),
      b,
    );
  assert.equal(validLayout(next.tables, next.assemblies, 25), null);
  assert.equal(validateBookings(next), null);
});
