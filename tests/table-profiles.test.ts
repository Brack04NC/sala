import assert from "node:assert/strict";
import { test } from "node:test";
import { createLegacyDemo as createDemo } from "./fixtures/legacy-demo";
import { validateSavedLayouts } from "../src/engine";
import {
  addInventoryTable,
  applyInventoryDraft,
  inventorySpecification,
  tableDimensions,
  tableModelError,
  updateInventoryTable,
} from "../src/inventory";
import {
  captureLayout,
  initializeLayouts,
  rememberServiceLayout,
  selectServiceDate,
} from "../src/layouts";
import { recordTransition } from "../src/operations";
import { backupText, parseBackup } from "../src/storage";
import { stamp } from "../src/time";
import type { AppState, Assembly, Booking, Table } from "../src/types";

const DATE = "2026-10-29";
const EARLY = 1170;
const LATE = 1380;
const measurements = {
  tableModule: 90,
  guestPassage: 60,
  serviceAisle: 80,
};

function state(tables: Table[] = [], assemblies: Assembly[] = []): AppState {
  const demo = createDemo(DATE);
  return initializeLayouts(
    {
      ...demo,
      bookings: [],
      tables,
      assemblies,
      defaultLayout: undefined,
      room: { w: 1000, h: 700, elements: [] },
    },
    DATE,
  );
}

function rectangle(id: string, x: number): Table {
  return {
    id,
    x,
    y: 300,
    w: 180,
    h: 90,
    seats: 6,
    rotation: 0,
    locked: false,
    zone: "any",
    seatProfile: "rectangle6",
  };
}

test("legacy archives keep their geometry and only complete settings enable profiles", () => {
  const legacy = parseBackup(backupText(createDemo(DATE))).payload;
  assert.equal(legacy.settings.tableModule, undefined);
  assert.deepEqual(
    legacy.tables.map(({ seatProfile, w, h, seats }) => ({ seatProfile, w, h, seats })),
    createDemo(DATE).tables.map(({ seatProfile, w, h, seats }) => ({ seatProfile, w, h, seats })),
  );
  assert.equal(tableModelError({}), null);
  assert.match(tableModelError({ tableModule: 90 })!, /Configura modulo/);
  assert.match(
    tableModelError({ ...measurements, tableModule: 65 })!,
    /Modulo del tavolo/,
  );
  assert.equal(tableModelError(measurements, true), null);
  assert.throws(
    () => addInventoryTable(legacy, { seatProfile: "square4" }, "any", DATE, EARLY),
    /Configura modulo/,
  );
  assert.throws(
    () => parseBackup(backupText({ ...legacy, settings: { ...legacy.settings, tableModule: 90 } })),
    /Configura modulo/,
  );
});

test("profile creation and explicit conversion use the current module without resizing existing tables", () => {
  const empty = state();
  const start = {
    ...empty,
    room: {
      ...empty.room!,
      elements: [{ id: "door", kind: "door" as const, label: "Ingresso", side: "south" as const,
        x: 425, y: 675, w: 150, h: 25, accessDepth: 100 }],
    },
    settings: { ...empty.settings, ...measurements },
  };
  const draft = addInventoryTable(start, { seatProfile: "square4" }, "any", DATE, EARLY);
  const created = applyInventoryDraft(start, draft, start.revision, DATE, EARLY);
  const [table] = created.tables;
  assert.equal(table.seatProfile, "square4");
  assert.deepEqual([table.w, table.h, table.seats], [90, 90, 4]);
  const updated = {
    ...created,
    settings: { ...created.settings, tableModule: 100 },
  };
  const metadata = updateInventoryTable(
    updated,
    table.id,
    inventorySpecification(table),
    "window",
    DATE,
    EARLY,
  );
  const preserved = applyInventoryDraft(updated, metadata, updated.revision, DATE, EARLY);
  assert.deepEqual(
    preserved.tables.map(({ w, h, seats, zone }) => ({ w, h, seats, zone })),
    [{ w: 90, h: 90, seats: 4, zone: "window" }],
  );
  const converted = updateInventoryTable(
    preserved,
    table.id,
    { seatProfile: "rectangle6" },
    "window",
    DATE,
    EARLY,
  );
  const saved = applyInventoryDraft(preserved, converted, preserved.revision, DATE, EARLY);
  const [changed] = saved.tables;
  assert.equal(changed.id, table.id);
  assert.equal(changed.seatProfile, "rectangle6");
  assert.deepEqual([changed.w, changed.h, changed.seats], [200, 100, 6]);
  assert.deepEqual(tableDimensions({ seatProfile: "square4" }, measurements), {
    w: 90,
    h: 90,
    seats: 4,
  });
});

test("converting a booked table is checked even when dimensions and capacity match", () => {
  const legacy: Table = {
    ...rectangle("T1", 350),
    w: 90,
    h: 90,
    seats: 4,
    seatProfile: undefined,
  };
  const initial = state([legacy]);
  const booking: Booking = {
    id: "booking",
    name: "Ospite di prova",
    date: DATE,
    time: "19:30",
    duration: 60,
    reset: 15,
    guests: 4,
    status: "confirmed",
    tables: [legacy.id],
    zone: "any",
    notes: "",
  };
  const booked = {
    ...initial,
    settings: { ...initial.settings, ...measurements },
    bookings: [booking],
  };
  assert.throws(
    () => updateInventoryTable(booked, legacy.id, { seatProfile: "square4" }, "any", DATE, EARLY),
    /Riassegna prima/,
  );
  assert.throws(
    () =>
      applyInventoryDraft(
        booked,
        { ...booked, tables: [{ ...legacy, seatProfile: "square4" }] },
        booked.revision,
        DATE,
        EARLY,
      ),
    /Riassegna prima/,
  );
});

test("backup round-trip preserves profile and seating mode in live, timed and concluded layouts", () => {
  const tables = [rectangle("T1", 300), rectangle("T2", 480)];
  const assembly: Assembly = {
    id: "joined",
    tableIds: ["T1", "T2"],
    capacity: 10,
    label: "T1 + T2",
    seating: { T1: "long-sides" },
  };
  const initial = state(tables, [assembly]);
  const start = { ...initial, settings: { ...initial.settings, ...measurements } };
  const booking: Booking = {
    id: "closed",
    name: "Comitiva di prova",
    date: DATE,
    time: "19:30",
    duration: 60,
    reset: 15,
    guests: 10,
    status: "completed",
    tables: ["T1", "T2"],
    zone: "any",
    notes: "",
    endedAt: stamp(DATE, "20:30"),
  };
  const booked = recordTransition(start, { ...start, bookings: [booking] }, booking.endedAt!);
  const restored = parseBackup(backupText(booked)).payload;
  assert.equal(restored.tables[0].seatProfile, "rectangle6");
  assert.deepEqual(restored.assemblies[0].seating, assembly.seating);
  assert.deepEqual(restored.serviceTimeline?.[DATE][0]?.assemblies[0].seating, assembly.seating);
  const frozen = restored.history
    ?.filter((event) => event.entityId === booking.id)
    .at(-1)?.after?.assemblies?.[0];
  assert.deepEqual(frozen?.seating, assembly.seating);
  assert.equal(frozen?.tables[0].w, 180);
  assert.equal(frozen?.seatSlots.filter((slot) => slot.tableId === "T1").length, 6);
});

test("timeline navigation and reload preserve the stored footprint when the planner swaps sides without changing rotation", () => {
  const table: Table = {
    ...rectangle("T1", 400),
    w: 60,
    h: 100,
    seats: 4,
    seatProfile: undefined,
    specification: { seats: 4, width: 60, height: 100 },
  };
  const early = state([table]);
  const aligned = rememberServiceLayout(
    { ...early, tables: [{ ...table, w: 100, h: 60 }], layoutTime: LATE },
    captureLayout(early),
  );
  const earlier = selectServiceDate(aligned, DATE, EARLY);
  assert.deepEqual([earlier.tables[0].w, earlier.tables[0].h, earlier.tables[0].rotation], [60, 100, 0]);
  const later = selectServiceDate(earlier, DATE, LATE);
  assert.deepEqual([later.tables[0].w, later.tables[0].h, later.tables[0].rotation], [100, 60, 0]);
  const restored = parseBackup(backupText(later)).payload;
  const afterReload = selectServiceDate(restored, DATE, EARLY);
  assert.deepEqual([afterReload.tables[0].w, afterReload.tables[0].h, afterReload.tables[0].rotation], [60, 100, 0]);
});

test("operational layout validation uses saved dimensions when width and height swapped without rotation", () => {
  const table = { ...rectangle("T1", 400), w: 60, h: 100, seats: 4, seatProfile: undefined };
  const future = captureLayout(state([table]));
  const current = state([{ ...table, x: 650, w: 100, h: 60 }]);
  const room = {
    ...current.room!,
    elements: [{ id: "pillar", label: "Pilastro", kind: "column" as const,
      x: 490, y: 300, w: 40, h: 40 }],
  };
  const planned = {
    ...current,
    room,
    serviceTimeline: { [DATE]: [{ ...future, from: LATE }] },
  };
  assert.equal(validateSavedLayouts(planned, DATE, EARLY), null);
  const wide = captureLayout(state([{ ...table, w: 100, h: 60 }]));
  assert.match(validateSavedLayouts({
    ...planned,
    serviceTimeline: { [DATE]: [{ ...wide, from: LATE }] },
  }, DATE, EARLY) ?? "", /ingombro su pilastro/);
});
