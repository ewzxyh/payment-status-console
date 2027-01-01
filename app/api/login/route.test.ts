import assert from "node:assert/strict"
import { test } from "node:test"
import type { NextRequest } from "next/server"
import { POST } from "./route"

process.env.ADMIN_EMAIL = "admin@example.com"
process.env.ADMIN_PASSWORD = "secret"
process.env.SESSION_SECRET = "test-secret"

let ip = 0
function login(body: string, headers?: Record<string, string>) {
  const request = new Request("http://localhost/api/login", {
    method: "POST",
    body,
    headers: headers ?? { "x-real-ip": `10.0.0.${++ip}` },
  })
  return POST(request as NextRequest)
}

test("rejects malformed credentials with 401 instead of crashing", async () => {
  for (const body of [
    '{"email":1,"password":"secret"}',
    '{"email":["admin@example.com"],"password":"secret"}',
    '{"email":"admin@example.com","password":{}}',
    "null",
    "not json",
  ]) {
    assert.equal((await login(body)).status, 401, body)
  }
})

test("accepts valid credentials", async () => {
  const response = await login(
    '{"email":" Admin@Example.com ","password":"secret"}',
  )
  assert.equal(response.status, 200)
  assert.equal(response.headers.get("cache-control"), "no-store")
})

test("enforces rate limit after 5 failures and blocks X-Forwarded-For spoofing", async () => {
  const realIp = "198.51.100.42"
  const wrongBody = '{"email":"admin@example.com","password":"wrong"}'

  for (let i = 0; i < 5; i += 1) {
    const res = await login(wrongBody, {
      "x-real-ip": realIp,
      "x-forwarded-for": `203.0.113.${i}, ${realIp}`,
    })
    assert.equal(res.status, 401)
  }

  // 6th attempt even with a new spoofed leading X-Forwarded-For is blocked with 429
  const blocked = await login(
    '{"email":"admin@example.com","password":"secret"}',
    {
      "x-real-ip": realIp,
      "x-forwarded-for": `203.0.113.99, ${realIp}`,
    },
  )
  assert.equal(blocked.status, 429)
  assert.ok(Number(blocked.headers.get("retry-after")) >= 1)
})
