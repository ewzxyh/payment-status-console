import assert from "node:assert/strict"
import { test } from "node:test"
import type { NextRequest } from "next/server"
import { POST } from "./route"

process.env.ADMIN_EMAIL = "admin@example.com"
process.env.ADMIN_PASSWORD = "secret"
process.env.SESSION_SECRET = "test-secret"

let ip = 0
function login(body: string) {
  const request = new Request("http://localhost/api/login", {
    method: "POST",
    body,
    headers: { "x-real-ip": `10.0.0.${++ip}` },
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
})
