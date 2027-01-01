import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { afterEach, describe, test } from "node:test"
import { seedMembers, seedStatuses } from "@/lib/members"
import { currentMonthKey, monthLabel, monthShort } from "@/lib/month"
import {
  StatusStoreError,
  type StatusStore,
  createStatusStore,
  getDefaultStatusStore,
  resetDefaultStatusStore,
  resolveDatabasePaths,
} from "@/lib/statuses"

const tempDirs: string[] = []
const openStores: StatusStore[] = []
const originalDataPath = process.env.DATA_FILE_PATH

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "payment-status-test-"))
  tempDirs.push(dir)
  return dir
}

function trackStore(store: StatusStore): StatusStore {
  openStores.push(store)
  return store
}

afterEach(() => {
  resetDefaultStatusStore()
  if (originalDataPath === undefined) {
    delete process.env.DATA_FILE_PATH
  } else {
    process.env.DATA_FILE_PATH = originalDataPath
  }
  while (openStores.length > 0) {
    try {
      openStores.pop()?.close()
    } catch {
      // already closed
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe("resolveDatabasePaths & singleton lifecycle", () => {
  test("maps json paths to sibling .db, preserves .db/.sqlite, and supports :memory:", () => {
    const fromJson = resolveDatabasePaths("/app/.data/statuses.json")
    assert.equal(fromJson.dbPath, join("/app/.data", "statuses.db"))
    assert.equal(fromJson.legacyJsonPath, "/app/.data/statuses.json")

    const fromDb = resolveDatabasePaths("/app/.data/custom.db")
    assert.equal(fromDb.dbPath, "/app/.data/custom.db")

    const fromSqlite = resolveDatabasePaths("/app/.data/custom.sqlite")
    assert.equal(fromSqlite.dbPath, "/app/.data/custom.sqlite")

    const fromMemory = resolveDatabasePaths(":memory:")
    assert.equal(fromMemory.dbPath, ":memory:")
    assert.equal(fromMemory.legacyJsonPath, "")
  })

  test("recreates default singleton when DATA_FILE_PATH changes or store is closed", () => {
    const dir = makeTempDir()
    const dbA = join(dir, "a.db")
    const dbB = join(dir, "b.db")

    process.env.DATA_FILE_PATH = dbA
    const storeA = getDefaultStatusStore()
    assert.equal(storeA.dbPath, dbA)
    assert.equal(getDefaultStatusStore(), storeA)

    // Closing directly marks it closed so subsequent calls transparently re-open
    storeA.close()
    const reopenedA = getDefaultStatusStore()
    assert.notEqual(reopenedA, storeA)
    assert.equal(reopenedA.getRevision(), 1)

    // Switching DATA_FILE_PATH closes old store and opens new path
    process.env.DATA_FILE_PATH = dbB
    const storeB = getDefaultStatusStore()
    assert.equal(storeB.dbPath, dbB)
    assert.notEqual(storeB, reopenedA)
  })
})

describe("status store initialization, pragmas & migration", () => {
  test("applies WAL and durability pragmas on disk and seeds default data without leaking phone", () => {
    const dir = makeTempDir()
    const dbPath = join(dir, "pragmas.db")
    const store = trackStore(createStatusStore({ dbPath }))
    assert.equal(store.getRevision(), 1)

    const inspector = new DatabaseSync(dbPath)
    try {
      const journal = inspector.prepare("PRAGMA journal_mode").get() as { journal_mode: string }
      assert.equal(journal.journal_mode.toLowerCase(), "wal")
    } finally {
      inspector.close()
    }

    const priv = store.getSnapshot(true)
    assert.equal(priv.revision, 1)
    assert.equal(priv.data.members.length, seedMembers.length)
    assert.deepEqual(
      priv.data.members.map((m) => m.id),
      seedMembers.map((m) => m.id),
    )

    const expectedMonth = currentMonthKey()
    assert.deepEqual(Object.keys(priv.data.months), [expectedMonth])
    assert.deepEqual(priv.data.months[expectedMonth], seedStatuses)

    const pub = store.getSnapshot(false)
    assert.equal(pub.data.members.length, seedMembers.length)
    for (const member of pub.data.members) {
      assert.equal("phone" in member, false)
    }
    assert.ok(priv.data.members.some((m) => typeof m.phone === "string"))
  })

  test("seeds default data when legacy JSON file exists but is empty", () => {
    const dir = makeTempDir()
    const legacyPath = join(dir, "statuses.json")
    const dbPath = join(dir, "statuses.db")
    writeFileSync(legacyPath, "   \n", "utf8")

    const store = trackStore(createStatusStore({ dbPath, legacyJsonPath: legacyPath }))
    const snap = store.getSnapshot(true)
    assert.equal(snap.revision, 1)
    assert.equal(snap.data.members.length, seedMembers.length)
  })

  test("migrates legacy statuses.json losslessly, deduplicates/skips invalid rows, and preserves original file", () => {
    const dir = makeTempDir()
    const legacyPath = join(dir, "statuses.json")
    const dbPath = join(dir, "statuses.db")

    const legacyPayload = {
      members: [
        { id: "m-2", name: "Bruno", phone: "+55 11 99999-0002" },
        { id: "m-2", name: "Duplicado Ignorado", phone: "+55 11 00000-0000" },
        { id: "   ", name: "ID Vazio Ignorado" },
        { id: "m-empty", name: "   " },
        { id: "m-1", name: "Ana" },
        { id: "m-3", name: "Carla", phone: "+55 11 99999-0003" },
      ],
      months: {
        "2026-03": {
          "m-2": "pago",
          "m-1": "invalido-vira-nao-pago",
          dangling: "pago",
        },
        "2026-04": {
          "m-3": "pago",
        },
        "not-a-month": {
          "m-1": "pago",
        },
      },
    }
    const rawJson = JSON.stringify(legacyPayload, null, 2)
    writeFileSync(legacyPath, rawJson, "utf8")

    const store = trackStore(createStatusStore({ dbPath, legacyJsonPath: legacyPath }))
    const snap = store.getSnapshot(true)

    assert.equal(snap.revision, 1)
    assert.deepEqual(snap.data.members, [
      { id: "m-2", name: "Bruno", phone: "+55 11 99999-0002" },
      { id: "m-1", name: "Ana" },
      { id: "m-3", name: "Carla", phone: "+55 11 99999-0003" },
    ])
    assert.deepEqual(snap.data.months, {
      "2026-03": { "m-2": "pago", "m-1": "nao-pago" },
      "2026-04": { "m-3": "pago" },
    })

    // Original JSON untouched
    assert.equal(readFileSync(legacyPath, "utf8"), rawJson)

    // Public snapshot never exposes phone
    const pub = store.getSnapshot(false)
    assert.deepEqual(pub.data.members, [
      { id: "m-2", name: "Bruno" },
      { id: "m-1", name: "Ana" },
      { id: "m-3", name: "Carla" },
    ])

    // Re-opening does not re-migrate even if JSON changes
    store.setPaymentStatus("2026-04", "m-1", "pago")
    store.close()
    writeFileSync(legacyPath, "{corrupted", "utf8")

    const reopened = trackStore(createStatusStore({ dbPath, legacyJsonPath: legacyPath }))
    assert.equal(reopened.getRevision(), 2)
    assert.equal(reopened.getSnapshot(true).data.months["2026-04"]["m-1"], "pago")
  })

  test("guarantees at least one month when legacy JSON has empty months object", () => {
    const dir = makeTempDir()
    const legacyPath = join(dir, "statuses.json")
    const dbPath = join(dir, "statuses.db")
    writeFileSync(
      legacyPath,
      JSON.stringify({ members: [{ id: "m-1", name: "Ana" }], months: {} }),
      "utf8",
    )

    const store = trackStore(createStatusStore({ dbPath, legacyJsonPath: legacyPath }))
    const snap = store.getSnapshot(true)
    assert.deepEqual(Object.keys(snap.data.months), [currentMonthKey()])
  })

  test("throws on corrupted or non-object legacy JSON without marking initialized or overwriting file", () => {
    for (const badJson of ['{"members": [broken', '["not-an-object"]', '{"members": "bad"}']) {
      const dir = makeTempDir()
      const legacyPath = join(dir, "statuses.json")
      const dbPath = join(dir, "statuses.db")
      writeFileSync(legacyPath, badJson, "utf8")

      assert.throws(
        () => createStatusStore({ dbPath, legacyJsonPath: legacyPath }),
        /corrompido/i,
      )
      assert.equal(readFileSync(legacyPath, "utf8"), badJson)

      const rawDb = new DatabaseSync(dbPath)
      try {
        const row = rawDb.prepare("SELECT value FROM meta WHERE key = 'initialized'").get()
        assert.equal(row, undefined)
      } finally {
        rawDb.close()
      }
    }
  })
})

describe("atomic mutations, rollback safety & invariants", () => {
  test("setPaymentStatus updates status, bumps revision, rolls back cleanly on 404/400", () => {
    const store = trackStore(createStatusStore({ dbPath: ":memory:" }))
    const month = currentMonthKey()

    const r1 = store.setPaymentStatus(month, "2", "pago")
    assert.equal(r1.revision, 2)
    assert.equal(r1.data.months[month]["2"], "pago")

    const r2 = store.setPaymentStatus(month, "2", "nao-pago")
    assert.equal(r2.revision, 3)
    assert.equal(r2.data.months[month]["2"], "nao-pago")

    assert.throws(
      () => store.setPaymentStatus("2099-01", "2", "pago"),
      (err: unknown) => err instanceof StatusStoreError && err.statusCode === 404,
    )
    assert.throws(
      () => store.setPaymentStatus(month, "missing-member", "pago"),
      (err: unknown) => err instanceof StatusStoreError && err.statusCode === 404,
    )
    assert.throws(
      () => store.setPaymentStatus("bad-month", "2", "pago"),
      (err: unknown) => err instanceof StatusStoreError && err.statusCode === 400,
    )
    assert.equal(store.getRevision(), 3)

    // Subsequent write succeeds (proves singleton connection has no stuck transaction)
    const r3 = store.setPaymentStatus(month, "2", "pago")
    assert.equal(r3.revision, 4)
  })

  test("addMonth resolves next/previous/explicit atomically (including 00xx/9999 bounds) and removeMonth protects last month", () => {
    const store = trackStore(createStatusStore({ dbPath: ":memory:" }))
    const initialMonth = currentMonthKey()

    assert.throws(
      () => store.removeMonth(initialMonth),
      (err: unknown) =>
        err instanceof StatusStoreError &&
        err.code === "VALIDATION_ERROR" &&
        err.statusCode === 400,
    )
    assert.equal(store.getRevision(), 1)

    const nextRes = store.addMonth({ direction: "next" })
    assert.equal(nextRes.revision, 2)
    assert.ok(nextRes.month > initialMonth)
    assert.ok(nextRes.month in nextRes.data.months)

    const prevRes = store.addMonth({ direction: "previous" })
    assert.equal(prevRes.revision, 3)
    assert.ok(prevRes.month < initialMonth)

    const explicitRes = store.addMonth({ month: "2030-11" })
    assert.equal(explicitRes.month, "2030-11")
    assert.equal(explicitRes.revision, 4)

    // Idempotent when explicit month already exists
    const duplicateRes = store.addMonth({ month: "2030-11" })
    assert.equal(duplicateRes.month, "2030-11")
    assert.equal(duplicateRes.revision, 4)

    // Early 4-digit year does not hit JS Date 1900-offset bug
    store.addMonth({ month: "0050-01" })
    const earlyPrev = store.addMonth({ direction: "previous" })
    assert.equal(earlyPrev.month, "0049-12")
    assert.equal(monthLabel("0050-01"), "Janeiro de 0050")
    assert.equal(monthShort("0050-01"), "Jan/50")
    assert.equal(monthLabel("2026-03"), "Março de 2026")
    assert.equal(monthShort("2026-09"), "Set/26")

    // Upper 4-digit boundary rolls back cleanly with 400
    store.addMonth({ month: "9999-12" })
    const revBeforeOverflow = store.getRevision()
    assert.throws(
      () => store.addMonth({ direction: "next" }),
      (err: unknown) => err instanceof StatusStoreError && err.statusCode === 400,
    )
    assert.equal(store.getRevision(), revBeforeOverflow)

    const afterRemove = store.removeMonth("2030-11")
    assert.equal(afterRemove.revision, revBeforeOverflow + 1)
    assert.equal("2030-11" in afterRemove.data.months, false)

    assert.throws(
      () => store.removeMonth("2030-11"),
      (err: unknown) => err instanceof StatusStoreError && err.statusCode === 404,
    )
  })

  test("member CRUD sanitizes inputs, preserves order, and cascades status deletions", () => {
    const dir = makeTempDir()
    const dbPath = join(dir, "crud.db")
    const store = trackStore(createStatusStore({ dbPath }))
    const m1 = currentMonthKey()
    const { month: m2 } = store.addMonth({ direction: "next" })

    const longName = `  ${"A".repeat(100)}  `
    const longPhone = `  ${"9".repeat(60)}  `
    const created = store.createMember({ name: longName, phone: longPhone })
    assert.equal(created.member.name.length, 80)
    assert.equal(created.member.phone?.length, 40)
    assert.equal(created.data.members.at(-1)?.id, created.member.id)
    const revAfterCreate = created.revision

    store.setPaymentStatus(m1, created.member.id, "pago")
    store.setPaymentStatus(m2, created.member.id, "pago")

    const updated = store.updateMember(created.member.id, {
      name: "  Novo Nome  ",
      phone: "   ",
    })
    assert.equal(updated.member.name, "Novo Nome")
    assert.equal("phone" in updated.member, false)
    assert.equal(updated.data.members.at(-1)?.id, created.member.id)
    assert.equal(updated.revision, revAfterCreate + 3)

    const afterDelete = store.deleteMember(created.member.id)
    assert.equal(
      afterDelete.data.members.some((m) => m.id === created.member.id),
      false,
    )
    assert.equal(afterDelete.data.months[m1][created.member.id], undefined)
    assert.equal(afterDelete.data.months[m2][created.member.id], undefined)

    const checkDb = new DatabaseSync(dbPath)
    try {
      const row = checkDb
        .prepare("SELECT COUNT(*) AS count FROM payment_statuses WHERE member_id = ?")
        .get(created.member.id) as { count: number | bigint }
      assert.equal(Number(row.count), 0)
    } finally {
      checkDb.close()
    }

    assert.throws(
      () => store.updateMember("non-existent", { name: "Teste" }),
      (err: unknown) => err instanceof StatusStoreError && err.statusCode === 404,
    )
    assert.throws(
      () => store.deleteMember("non-existent"),
      (err: unknown) => err instanceof StatusStoreError && err.statusCode === 404,
    )
    assert.throws(
      () => store.createMember({ name: "   " }),
      (err: unknown) => err instanceof StatusStoreError && err.statusCode === 400,
    )
  })

  test("replaceAllData atomically replaces everything, increments revision, and rejects zero valid months", () => {
    const store = trackStore(createStatusStore({ dbPath: ":memory:" }))
    const res = store.replaceAllData({
      members: [
        { id: "a", name: "Alice", phone: "+55 11 1111-1111" },
        { id: "b", name: "Bob" },
      ],
      months: {
        "2026-01": { a: "pago", b: "nao-pago", unknown: "pago" },
        invalid: { a: "pago" },
      },
    })

    assert.equal(res.revision, 2)
    assert.deepEqual(res.data, {
      members: [
        { id: "a", name: "Alice", phone: "+55 11 1111-1111" },
        { id: "b", name: "Bob" },
      ],
      months: {
        "2026-01": { a: "pago", b: "nao-pago" },
      },
    })

    // Cannot wipe out all months via replaceAllData
    assert.throws(
      () => store.replaceAllData({ members: [{ id: "a", name: "Alice" }], months: {} }),
      (err: unknown) => err instanceof StatusStoreError && err.statusCode === 400,
    )
    assert.equal(store.getRevision(), 2)
    assert.deepEqual(Object.keys(store.getSnapshot(true).data.months), ["2026-01"])
  })

  test("marks Enzo as alwaysPaid during legacy migration and keeps alwaysPaid members paid in all future months", () => {
    const dir = makeTempDir()
    const legacyPath = join(dir, "statuses.json")
    const dbPath = join(dir, "statuses.db")
    writeFileSync(
      legacyPath,
      JSON.stringify({
        members: [
          { id: "10", name: "Jose Amigo Do Enzo" },
          { id: "e1", name: "Enzo", phone: "+55 62 90000-0000" },
        ],
        months: {
          "2026-12": { "10": "nao-pago", e1: "nao-pago" },
        },
      }),
      "utf8",
    )

    const store = trackStore(createStatusStore({ dbPath, legacyJsonPath: legacyPath }))
    const initial = store.getSnapshot(false)
    const jose = initial.data.members.find((m) => m.id === "10")
    const enzo = initial.data.members.find((m) => m.id === "e1")

    assert.equal(jose?.alwaysPaid, undefined)
    assert.equal(enzo?.alwaysPaid, true)
    assert.equal("phone" in (enzo ?? {}), false)
    assert.equal(initial.data.months["2026-12"]["10"], "nao-pago")
    assert.equal(initial.data.months["2026-12"].e1, "pago")

    // New months automatically keep Enzo as paid
    const nextMonth = store.addMonth({ direction: "next" })
    assert.equal(nextMonth.data.months[nextMonth.month].e1, "pago")

    // Rejects setting an alwaysPaid member to nao-pago
    assert.throws(
      () => store.setPaymentStatus(nextMonth.month, "e1", "nao-pago"),
      (err: unknown) => err instanceof StatusStoreError && err.statusCode === 400,
    )

    // Admin can toggle alwaysPaid off and back on via updateMember
    const toggledOff = store.updateMember("e1", { name: "Enzo", alwaysPaid: false })
    assert.equal(toggledOff.member.alwaysPaid, undefined)
    const nowUnpaid = store.setPaymentStatus(nextMonth.month, "e1", "nao-pago")
    assert.equal(nowUnpaid.data.months[nextMonth.month].e1, "nao-pago")

    const toggledOn = store.updateMember("e1", { name: "Enzo", alwaysPaid: true })
    assert.equal(toggledOn.member.alwaysPaid, true)
    assert.equal(toggledOn.data.months[nextMonth.month].e1, "pago")
  })
})
