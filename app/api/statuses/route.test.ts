import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, test } from "node:test"
import { SESSION_COOKIE, createSessionValue } from "@/lib/auth"
import type { AppData } from "@/lib/members"
import { currentMonthKey } from "@/lib/month"
import { resetDefaultStatusStore } from "@/lib/statuses"
import { GET, PATCH, PUT } from "./route"

let tempDir: string | null = null
const originalDataPath = process.env.DATA_FILE_PATH
const originalSecret = process.env.SESSION_SECRET

function adminCookieHeader(): string {
  const token = createSessionValue()
  assert.ok(token, "expected valid session token")
  return `${SESSION_COOKIE}=${token}`
}

function makeRequest(
  init?: RequestInit & { admin?: boolean; headers?: Record<string, string> },
): Request {
  const { admin = false, headers = {}, ...rest } = init ?? {}
  const finalHeaders: Record<string, string> = { ...headers }
  if (admin) {
    finalHeaders.cookie = adminCookieHeader()
  }
  return new Request("http://localhost/api/statuses", {
    ...rest,
    headers: finalHeaders,
  })
}

beforeEach(() => {
  process.env.SESSION_SECRET = "route-test-secret"
  tempDir = mkdtempSync(join(tmpdir(), "payment-status-route-"))
  process.env.DATA_FILE_PATH = join(tempDir, "statuses.db")
  resetDefaultStatusStore()
})

afterEach(() => {
  resetDefaultStatusStore()
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true })
    tempDir = null
  }
  if (originalDataPath === undefined) {
    delete process.env.DATA_FILE_PATH
  } else {
    process.env.DATA_FILE_PATH = originalDataPath
  }
  if (originalSecret === undefined) {
    delete process.env.SESSION_SECRET
  } else {
    process.env.SESSION_SECRET = originalSecret
  }
})

describe("GET /api/statuses", () => {
  test("never exposes phone to public callers and supports ETag / 304 (exact, weak, list, wildcard)", async () => {
    const res1 = await GET(makeRequest())
    assert.equal(res1.status, 200)
    assert.equal(res1.headers.get("etag"), '"pub-1"')
    assert.equal(res1.headers.get("cache-control"), "private, no-cache")
    assert.equal(res1.headers.get("vary"), "Cookie")

    const body1 = (await res1.json()) as { data: AppData; revision: number }
    assert.equal(body1.revision, 1)
    assert.ok(body1.data.members.length > 0)
    for (const member of body1.data.members) {
      assert.equal("phone" in member, false)
    }

    const res304 = await GET(makeRequest({ headers: { "If-None-Match": '"pub-1"' } }))
    assert.equal(res304.status, 304)
    assert.equal(res304.headers.get("etag"), '"pub-1"')
    assert.equal(res304.headers.get("cache-control"), "private, no-cache")
    assert.equal(res304.headers.get("vary"), "Cookie")
    assert.equal(await res304.text(), "")

    const resWeak = await GET(
      makeRequest({ headers: { "If-None-Match": '"pub-0", W/"pub-1"' } }),
    )
    assert.equal(resWeak.status, 304)

    const resWildcard = await GET(makeRequest({ headers: { "If-None-Match": "*" } }))
    assert.equal(resWildcard.status, 304)

    const resScopeMismatch = await GET(
      makeRequest({ headers: { "If-None-Match": '"admin-1"' } }),
    )
    assert.equal(resScopeMismatch.status, 200)
  })

  test("exposes phone to authenticated admin, parses complex Cookie headers safely, and scopes ETag", async () => {
    const token = createSessionValue()
    assert.ok(token)

    // Complex Cookie header: malformed %-encoding, `=` in values, stale token, quoted valid token
    const complexCookie = [
      "theme=dark=mode",
      `${SESSION_COOKIE}=%E0%A4%A`,
      `${SESSION_COOKIE}=expired.token.sig`,
      `  ${SESSION_COOKIE}="${encodeURIComponent(token)}" `,
    ].join("; ")

    const res = await GET(makeRequest({ headers: { Cookie: complexCookie } }))
    assert.equal(res.status, 200)
    assert.equal(res.headers.get("etag"), '"admin-1"')

    const body = (await res.json()) as { data: AppData; revision: number }
    assert.equal(body.revision, 1)
    assert.ok(body.data.members.some((m) => typeof m.phone === "string"))

    // Malformed %-encoding alone must return public view without crashing
    const resMalformedOnly = await GET(
      makeRequest({ headers: { Cookie: `${SESSION_COOKIE}=%E0%A4%A` } }),
    )
    assert.equal(resMalformedOnly.status, 200)
    assert.equal(resMalformedOnly.headers.get("etag"), '"pub-1"')

    // Public ETag must NOT satisfy admin request
    const resPubTag = await GET(
      makeRequest({ admin: true, headers: { "If-None-Match": '"pub-1"' } }),
    )
    assert.equal(resPubTag.status, 200)

    const resAdmin304 = await GET(
      makeRequest({ admin: true, headers: { "If-None-Match": '"admin-1"' } }),
    )
    assert.equal(resAdmin304.status, 304)
  })
})

describe("PATCH & PUT /api/statuses", () => {
  test("rejects unauthenticated PATCH and PUT with 401", async () => {
    const patchRes = await PATCH(
      makeRequest({
        method: "PATCH",
        body: JSON.stringify({ action: "add_month", direction: "next" }),
      }),
    )
    assert.equal(patchRes.status, 401)

    const putRes = await PUT(
      makeRequest({
        method: "PUT",
        body: JSON.stringify({ data: { members: [], months: {} } }),
      }),
    )
    assert.equal(putRes.status, 401)
  })

  test("executes all atomic PATCH actions and validates payloads", async () => {
    const month = currentMonthKey()

    for (const payload of [
      "not json",
      JSON.stringify({}),
      JSON.stringify({ action: "unknown" }),
      JSON.stringify({ action: "set_status", month, memberId: "1", status: "invalid" }),
      JSON.stringify({ action: "add_month", direction: "sideways" }),
      JSON.stringify({ action: "remove_month", month }),
      JSON.stringify({ action: "create_member", name: "   " }),
      JSON.stringify({ action: "update_member", id: "1", name: 123 }),
      JSON.stringify({ action: "delete_member", id: 99 }),
    ]) {
      const bad = await PATCH(makeRequest({ admin: true, method: "PATCH", body: payload }))
      assert.equal(bad.status, 400, `expected 400 for ${payload}`)
    }

    // 1. set_status
    const r1 = await PATCH(
      makeRequest({
        admin: true,
        method: "PATCH",
        body: JSON.stringify({ action: "set_status", month, memberId: "2", status: "pago" }),
      }),
    )
    assert.equal(r1.status, 200)
    assert.equal(r1.headers.get("etag"), '"admin-2"')
    const b1 = (await r1.json()) as { success: boolean; data: AppData; revision: number }
    assert.equal(b1.success, true)
    assert.equal(b1.revision, 2)
    assert.equal(b1.data.months[month]["2"], "pago")

    // 2. add_month
    const r2 = await PATCH(
      makeRequest({
        admin: true,
        method: "PATCH",
        body: JSON.stringify({ action: "add_month", direction: "next" }),
      }),
    )
    assert.equal(r2.status, 200)
    assert.equal(r2.headers.get("etag"), '"admin-3"')
    const b2 = (await r2.json()) as { success: boolean; month: string; revision: number }
    assert.equal(b2.revision, 3)
    assert.ok(b2.month > month)

    // 3. create_member
    const r3 = await PATCH(
      makeRequest({
        admin: true,
        method: "PATCH",
        body: JSON.stringify({
          action: "create_member",
          name: "Maria Silva",
          phone: "+55 62 90000-0000",
        }),
      }),
    )
    assert.equal(r3.status, 200)
    const b3 = (await r3.json()) as {
      member: { id: string; name: string; phone?: string }
      revision: number
    }
    assert.equal(b3.revision, 4)
    assert.equal(b3.member.name, "Maria Silva")
    assert.equal(b3.member.phone, "+55 62 90000-0000")

    // 4. update_member
    const r4 = await PATCH(
      makeRequest({
        admin: true,
        method: "PATCH",
        body: JSON.stringify({
          action: "update_member",
          id: b3.member.id,
          name: "Maria S.",
          phone: "",
        }),
      }),
    )
    assert.equal(r4.status, 200)
    const b4 = (await r4.json()) as {
      member: { id: string; name: string; phone?: string }
      revision: number
    }
    assert.equal(b4.revision, 5)
    assert.equal(b4.member.name, "Maria S.")
    assert.equal("phone" in b4.member, false)

    // 5. delete_member
    const r5 = await PATCH(
      makeRequest({
        admin: true,
        method: "PATCH",
        body: JSON.stringify({ action: "delete_member", id: b3.member.id }),
      }),
    )
    assert.equal(r5.status, 200)
    assert.equal(r5.headers.get("etag"), '"admin-6"')

    const r5Missing = await PATCH(
      makeRequest({
        admin: true,
        method: "PATCH",
        body: JSON.stringify({ action: "delete_member", id: b3.member.id }),
      }),
    )
    assert.equal(r5Missing.status, 404)

    // 6. remove_month
    const r6 = await PATCH(
      makeRequest({
        admin: true,
        method: "PATCH",
        body: JSON.stringify({ action: "remove_month", month: b2.month }),
      }),
    )
    assert.equal(r6.status, 200)
    assert.equal(r6.headers.get("etag"), '"admin-7"')
  })

  test("PUT replaces all data atomically, returns updated ETag, and rejects empty months", async () => {
    const emptyMonthsRes = await PUT(
      makeRequest({
        admin: true,
        method: "PUT",
        body: JSON.stringify({
          data: { members: [{ id: "u1", name: "Teste" }], months: {} },
        }),
      }),
    )
    assert.equal(emptyMonthsRes.status, 400)

    const res = await PUT(
      makeRequest({
        admin: true,
        method: "PUT",
        body: JSON.stringify({
          data: {
            members: [{ id: "u1", name: "Teste", phone: "+55 11 9999-9999" }],
            months: { "2026-05": { u1: "pago" } },
          },
        }),
      }),
    )
    assert.equal(res.status, 200)
    assert.equal(res.headers.get("etag"), '"admin-2"')

    const body = (await res.json()) as {
      success: boolean
      data: AppData
      revision: number
    }
    assert.equal(body.success, true)
    assert.equal(body.revision, 2)
    assert.deepEqual(body.data, {
      members: [{ id: "u1", name: "Teste", phone: "+55 11 9999-9999" }],
      months: { "2026-05": { u1: "pago" } },
    })
  })

  test("PATCH supports alwaysPaid on create_member/update_member and blocks nao-pago", async () => {
    const created = await PATCH(
      makeRequest({
        admin: true,
        method: "PATCH",
        body: JSON.stringify({ action: "create_member", name: "Enzo", alwaysPaid: true }),
      }),
    )
    assert.equal(created.status, 200)
    const createdBody = (await created.json()) as { member: { id: string; alwaysPaid?: boolean }; data: AppData }
    assert.equal(createdBody.member.alwaysPaid, true)
    const month = Object.keys(createdBody.data.months)[0]
    assert.equal(createdBody.data.months[month][createdBody.member.id], "pago")

    const blocked = await PATCH(
      makeRequest({
        admin: true,
        method: "PATCH",
        body: JSON.stringify({
          action: "set_status",
          month,
          memberId: createdBody.member.id,
          status: "nao-pago",
        }),
      }),
    )
    assert.equal(blocked.status, 400)
  })
})
