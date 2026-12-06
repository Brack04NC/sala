import assert from "node:assert/strict";
import { test } from "node:test";
import { createLegacyDemo as createDemo } from "./fixtures/legacy-demo";
import {
  applyInventoryDraft,
  inventorySpecification,
  updateInventoryTable,
} from "../src/inventory";

const DATE = "2026-10-28";
const TIME = 1080;
const SPEC = { seats: 4, width: 100, height: 70 };

test("Changing the position preference preserves a rotated booked table", () => {
  const state = createDemo(DATE);
  const table = state.tables.find((t) => t.id === "T5")!;
  Object.assign(table, { w: 70, h: 100, rotation: 90, specification: SPEC });

  const draft = updateInventoryTable(state, table.id, SPEC, "inner", DATE, TIME);
  const saved = applyInventoryDraft(state, draft, state.revision, DATE, TIME);

  assert.deepEqual(saved.tables.find((t) => t.id === table.id), {
    ...table,
    zone: "inner",
  });
  assert.deepEqual(saved.bookings, state.bookings);
});

test("A legacy rotated rectangle exposes its original dimensions for editing", () => {
  const state = createDemo(DATE);
  const table = state.tables.find((t) => t.id === "T7")!;
  Object.assign(table, { w: 70, h: 100, rotation: 90 });

  assert.deepEqual(inventorySpecification(table), SPEC);
  const draft = updateInventoryTable(
    state,
    table.id,
    inventorySpecification(table),
    "window",
    DATE,
    TIME,
  );
  const saved = applyInventoryDraft(state, draft, state.revision, DATE, TIME);
  assert.deepEqual(saved.tables.find((t) => t.id === table.id), {
    ...table,
    zone: "window",
    specification: SPEC,
  });
});

test("Resizing an unbooked rotated table updates the rotated footprint", () => {
  const state = createDemo(DATE);
  const table = state.tables.find((t) => t.id === "T7")!;
  Object.assign(table, { w: 70, h: 100, rotation: 90, specification: SPEC });
  const spec = { ...SPEC, width: 110, height: 60 };

  const draft = updateInventoryTable(state, table.id, spec, table.zone, DATE, TIME);
  const saved = applyInventoryDraft(state, draft, state.revision, DATE, TIME);

  assert.deepEqual(saved.tables.find((t) => t.id === table.id), {
    ...table,
    w: 60,
    h: 110,
    specification: spec,
  });
});

test("An existing long-side orientation survives a preference-only edit", () => {
  const state = createDemo(DATE);
  const table = state.tables.find((t) => t.id === "T5")!;
  const spec = { seats: 4, width: 70, height: 100 };
  table.specification = spec;

  const draft = updateInventoryTable(state, table.id, spec, "inner", DATE, TIME);
  const saved = applyInventoryDraft(state, draft, state.revision, DATE, TIME);

  assert.deepEqual(saved.tables.find((t) => t.id === table.id), {
    ...table,
    zone: "inner",
  });
});
