import assert from "node:assert/strict";
import { test } from "node:test";
import { createLegacyDemo as createDemo } from "./fixtures/legacy-demo";
import {
  applyProposal,
  assignmentCapacity,
  optimize,
  saveBooking,
} from "../src/engine";
import {
  initializeLayouts,
  restoreDefaultPositions,
  selectServiceDate,
} from "../src/layouts";
import { initializeOperations, recordTransition } from "../src/operations";
import { ArchiveRepository, backupText, parseBackup } from "../src/storage";
import { stamp } from "../src/time";
import type { Booking } from "../src/types";

const DATE = "2026-10-29";
const EARLY = 19 * 60 + 30;
const LATE = 23 * 60;

class QuotaStorage implements Storage {
  private readonly values = new Map<string, string>();
  quota = Infinity;
  get length() {
    return this.values.size;
  }
  clear() {
    this.values.clear();
  }
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  key(index: number) {
    return [...this.values.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
  setItem(key: string, value: string) {
    let size = value.length;
    for (const [storedKey, storedValue] of this.values) {
      if (storedKey !== key) size += storedValue.length;
    }
    if (size > this.quota)
      throw new DOMException(
        "Quota dell’archivio esaurita.",
        "QuotaExceededError",
      );
    this.values.set(key, value);
  }
}

function archive() {
  const storage = new QuotaStorage();
  const repository = new ArchiveRepository(storage, {
    active: true,
    generation: 1,
    assert() {},
  });
  return { storage, repository };
}

function request(id: string, guests: number): Booking {
  return {
    id,
    name: id,
    guests,
    date: DATE,
    time: "19:30",
    duration: 90,
    reset: 15,
    status: "pending",
    tables: [],
    zone: "any",
    notes: "",
  };
}

test("a quota failure after copying the active archive preserves the previous recovery slot", () => {
  const { storage, repository } = archive();
  const initial = repository.load();
  assert.ok(repository.save(initial));
  const current = repository.restore(backupText({ ...initial, revision: 7 }));
  const previousRecovery = repository.recoveryRaw();
  assert.ok(previousRecovery);
  const currentRaw = storage.getItem(repository.key)!;
  assert.notEqual(previousRecovery, currentRaw);
  const epoch = repository.epoch;

  // Copying the current archive fits, replacing it with the larger import does not.
  storage.quota = currentRaw.length * 2;
  const incoming = backupText({
    ...current,
    revision: 11,
    bookings: current.bookings.map((b) => ({ ...b, notes: "x".repeat(4096) })),
  });
  assert.throws(() => repository.restore(incoming), {
    name: "QuotaExceededError",
  });
  assert.equal(storage.getItem(repository.key), currentRaw);
  assert.equal(repository.recoveryRaw(), previousRecovery);
  assert.equal(repository.epoch, epoch);

  storage.quota = Infinity;
  assert.equal(repository.restore(incoming).revision, 11);
  assert.equal(repository.recoveryRaw(), currentRaw);
});

test("an archive replacement prevents later saves from the previous editor", () => {
  const { storage, repository } = archive();
  const previous = { ...repository.load(), revision: 10 };
  const previousEpoch = repository.epoch;
  assert.ok(repository.save(previous, previousEpoch));

  const restored = repository.restore(
    backupText({ ...previous, revision: 2, bookings: [], history: [] }),
  );
  assert.notEqual(repository.epoch, previousEpoch);
  const restoredRaw = storage.getItem(repository.key);
  const stale = { ...previous, revision: 11 };
  assert.equal(repository.save(stale, previousEpoch), false);
  assert.equal(repository.save(stale), false);
  assert.match(repository.error, /L’archivio è stato sostituito/);
  assert.equal(storage.getItem(repository.key), restoredRaw);
  assert.ok(repository.save({ ...restored, revision: 3 }, repository.epoch));
  assert.deepEqual(repository.load().bookings, []);
});

test("a reset that exceeds quota leaves the invalid original intact and no new recovery slot", () => {
  const { storage, repository } = archive();
  const original = "{invalid archive";
  storage.setItem(repository.key, original);
  assert.throws(() => repository.load(), /Impossibile aprire/);
  storage.quota = original.length * 2;

  assert.throws(() => repository.reset(), { name: "QuotaExceededError" });
  assert.equal(storage.getItem(repository.key), original);
  assert.equal(repository.recoveryRaw(), null);
  assert.equal(repository.save(createDemo(DATE)), false);

  storage.quota = Infinity;
  assert.doesNotThrow(() => repository.reset());
  assert.equal(repository.recoveryRaw(), original);
});

test("a quota failure during first migration keeps the original archive and the previous recovery", () => {
  const { storage, repository } = archive();
  const original = JSON.stringify(createDemo(DATE));
  storage.setItem(repository.key, original);
  const recoveryKey = `${repository.key}:recovery`;
  const previousRecovery = JSON.stringify(createDemo("2026-10-28"));
  storage.setItem(recoveryKey, previousRecovery);
  const current = repository.load();
  assert.equal(repository.migrationRaw(), original);
  storage.quota =
    original.length * 2 + Math.max(original.length, previousRecovery.length);

  assert.throws(() => repository.restore(backupText(current)), {
    name: "QuotaExceededError",
  });
  assert.equal(storage.getItem(repository.key), original);
  assert.equal(storage.getItem(recoveryKey), previousRecovery);
  assert.equal(storage.getItem(`${repository.key}:before-v15`), original);
});

test("an impossible civil date stays invalid after warming the normalized date cache", () => {
  stamp("2026-03-02", "19:30");
  stamp("2026-03-03", "01:30");
  assert.throws(() => stamp("2026-02-30", "19:30"), /Data non valida/);
  assert.throws(() => stamp("2026-02-30", 25 * 60 + 30), /Data non valida/);
  assert.throws(
    () =>
      parseBackup(
        backupText({
          ...createDemo(DATE),
          bookings: [{ ...request("bad-date", 2), date: "2026-02-30" }],
        }),
      ),
    /Data non valida/,
  );
});

test("v13 migration recovers both simultaneous compositions in a single frame", () => {
  let state = initializeLayouts(
    initializeOperations({ ...createDemo(DATE), bookings: [] }, stamp(DATE, 0)),
    DATE,
  );
  for (const id of ["first", "second"]) {
    const pending = saveBooking(state, request(id, 6));
    state = recordTransition(
      state,
      applyProposal(pending, optimize(pending, DATE, EARLY)),
      stamp(DATE, EARLY),
    );
  }
  assert.equal(state.assemblies.length, 2);
  state = selectServiceDate(state, DATE, LATE);
  const late = {
    ...restoreDefaultPositions(state, DATE, LATE),
    layoutFrom: stamp(DATE, LATE),
  };
  state = recordTransition(state, late, stamp(DATE, LATE));
  assert.equal(state.assemblies.length, 0);
  const { serviceTimeline, layoutTime, ...legacy } = state;
  assert.ok(serviceTimeline);
  assert.equal(layoutTime, LATE);
  const { repository, storage } = archive();
  const raw = JSON.stringify(legacy);
  storage.setItem(repository.key, raw);

  const migrated = repository.load();
  const frames = migrated.serviceTimeline![DATE];
  assert.equal(storage.getItem(repository.key), raw);
  assert.deepEqual(
    frames.map((f) => f.from),
    [0, EARLY, LATE],
  );
  assert.equal(frames[1].assemblies.length, 2);
  const early = selectServiceDate(migrated, DATE, EARLY);
  for (const booking of early.bookings) {
    assert.equal(booking.status, "confirmed");
    assert.ok(assignmentCapacity(early, booking.tables) >= booking.guests);
  }
  assert.deepEqual(parseBackup(backupText(legacy)).payload, migrated);
  assert.deepEqual(parseBackup(backupText(migrated)).payload, migrated);
});
