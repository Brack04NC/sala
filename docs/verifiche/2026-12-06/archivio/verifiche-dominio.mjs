import assert from "node:assert/strict";
import { createLegacyDemo } from "../../../../tests/fixtures/legacy-demo.ts";
import {
  addInventoryTable,
  applyInventoryDraft,
} from "../../../../src/inventory.ts";
import {
  captureLayout,
  initializeLayouts,
  selectServiceDate,
  tablesForLayout,
} from "../../../../src/layouts.ts";
import {
  saveBooking,
  saveRoomLayout,
  stamp,
  validateOperationalCirculation,
  validateSavedLayouts,
} from "../../../../src/engine.ts";
import { validLayout } from "../../../../src/geometry.ts";
import { recordTransition } from "../../../../src/operations.ts";
import {
  ArchiveError,
  ArchiveRepository,
  backupText,
  parseBackup,
} from "../../../../src/storage.ts";

const date = "2026-12-05";
const yesterday = "2026-12-04";
const tomorrow = "2026-12-06";
const time = 1170;

function makeRepository() {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
  const lease = { assert() {}, active: true, generation: 1 };
  return { storage, repository: new ArchiveRepository(storage, lease) };
}

const { storage, repository } = makeRepository();
const old = repository.load();
assert.ok(repository.save(old), repository.error);
const imported = repository.restore(backupText({
  ...old, revision: 1000, bookings: [], history: [],
}));
assert.equal(imported.bookings.length, 0);
const editFromOpenPage = recordTransition(old, {
  ...old, revision: 1, settings: { ...old.settings, duration: 105 },
}, stamp(old.layoutDate, old.layoutTime));
assert.ok(repository.save(editFromOpenPage), repository.error);
assert.equal(JSON.parse(storage.getItem(repository.key)).bookings.length, old.bookings.length);
assert.equal(JSON.parse(repository.recoveryRaw()).bookings.length, old.bookings.length);
console.log("SALA-01: nel dominio, dopo restore rev1000/0 prenotazioni, lo stato precedente salva rev1/6 prenotazioni.");

const legacy = createLegacyDemo(date);
const booking = {
  id: "fixture",
  name: "Prenotazione sintetica",
  date,
  time: "19:30",
  duration: 60,
  reset: 15,
  guests: 2,
  status: "completed",
  seatedAt: stamp(date, "19:35"),
  endedAt: stamp(date, "20:30"),
  tables: ["T1"],
  zone: "any",
  notes: "",
};
const table = { ...legacy.tables[0], x: 400, y: 300 };
const room = { w: 900, h: 700, elements: [] };
const initial = initializeLayouts({
  ...legacy, bookings: [], tables: [table], defaultLayout: undefined, room,
}, date);
const beforeDelete = recordTransition(initial, {
  ...initial, bookings: [booking],
}, booking.endedAt);
const deleted = recordTransition(beforeDelete, {
  ...beforeDelete, bookings: [],
}, booking.endedAt);
const restore = saveBooking(
  selectServiceDate(deleted, date, time),
  { ...booking, tables: [], status: "pending" },
  stamp(date, time),
);
const reopened = parseBackup(backupText(restore)).payload.bookings[0];
assert.equal(reopened.status, "confirmed");
assert.equal(reopened.seatedAt, booking.seatedAt);
assert.equal(reopened.endedAt, booking.endedAt);
console.log("SALA-04: il ripristino dallo Storico conferma la prenotazione e conserva entrambi gli istanti effettivi anche nel backup.");

const prior = { ...initial, layoutDate: yesterday, tables: [{ ...table, x: 100, y: 100 }] };
const closed = { ...booking, date: yesterday, seatedAt: stamp(yesterday, "19:35"), endedAt: stamp(yesterday, "20:30") };
const active = {
  ...initial, bookings: [closed],
  serviceTimeline: {
    ...initial.serviceTimeline, [yesterday]: [{ ...captureLayout(prior), from: 0 }],
  },
};
const proposed = {
  ...room, elements: [{ id: "column", kind: "column", label: "Colonna", x: 100, y: 100, w: 40, h: 40 }],
};
assert.doesNotThrow(() => saveRoomLayout(initial, proposed, [table], date, time));
assert.throws(() => saveRoomLayout(active, proposed, [table], date, time), /invalida un allestimento salvato/);
console.log("SALA-06: stessa colonna accettata senza il frame storico e rifiutata quando il frame contiene il servizio concluso.");

const orientedRoom = {
  ...room, elements: [{ id: "column", kind: "column", label: "Colonna", x: 190, y: 105, w: 30, h: 40 }],
};
const aligned = {
  ...table, w: 100, h: 60, seats: 4, rotation: 0,
  specification: { seats: 4, width: 60, height: 100 },
};
const current = initializeLayouts({
  ...legacy, defaultLayout: undefined, tables: [aligned], bookings: [], room: orientedRoom,
}, date);
const frame = captureLayout({
  ...current, tables: [{ ...aligned, x: 100, y: 100, w: 60, h: 100 }],
});
const reopenedFrame = tablesForLayout(current, frame);
assert.deepEqual([reopenedFrame[0].w, reopenedFrame[0].h], [60, 100]);
assert.equal(validLayout(reopenedFrame, [], current.settings.clearance, orientedRoom), null);
const future = {
  ...current, serviceTimeline: {
    ...current.serviceTimeline, [tomorrow]: [{ ...frame, from: 0 }],
  },
};
assert.match(validateSavedLayouts(future), /ingombro su colonna/);
console.log("SALA-10 parziale: il frame viene correttamente proiettato a 60×100 nella vista, ma il validatore lo verifica come 100×60 e rifiuta il cambio.");

const operationalRoom = {
  ...room,
  elements: [{
    id: "entry", kind: "door", side: "south", label: "Ingresso", x: 400, y: 675, w: 140, h: 25,
  }],
};
const configured = initializeLayouts({
  ...legacy, bookings: [], tables: [], defaultLayout: undefined, room: operationalRoom,
  settings: { ...legacy.settings, tableModule: 80, guestPassage: 60, serviceAisle: 60 },
}, date);
assert.equal(validateOperationalCirculation(configured), null);
const draft = addInventoryTable(configured, { seatProfile: "square4" }, "any", date, time);
const next = applyInventoryDraft(configured, draft, configured.revision, date, time);
const bad = validateOperationalCirculation(next);
assert.match(bad, /ospiti di 52 cm, servono 60 cm/);
assert.equal(validateOperationalCirculation(parseBackup(backupText(next)).payload), bad);
console.log("Passaggi: bozza e backup accettano il tavolo in (100,100). " + bad);

const { storage: corruptStorage, repository: corruptRepository } = makeRepository();
const broken = '{"schema":1,"bookings":';
corruptStorage.setItem(corruptRepository.key, broken);
assert.throws(() => corruptRepository.load(), (error) => error instanceof ArchiveError && error.raw === broken);
assert.ok(corruptRepository.reset().bookings.length);
assert.equal(corruptRepository.recoveryRaw(), broken);
assert.throws(() => corruptRepository.recoveryBackup(), SyntaxError);
console.log("Recovery: i byte dell’archivio illeggibile sopravvivono al reset, la conversione in backup JSON fallisce.");
