import { type NextRequest, NextResponse } from "next/server";
import {
	SESSION_COOKIE,
	SESSION_MAX_AGE_SECONDS,
	checkCredentials,
	createSessionValue,
} from "@/lib/auth";

const WINDOW_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const MAX_TRACKED_KEYS = 1024;
const NO_STORE = { "Cache-Control": "no-store" };
const attempts = new Map<string, { count: number; resetAt: number }>();

function clientKey(request: NextRequest): string {
	const realIp = request.headers.get("x-real-ip")?.trim();
	if (realIp) return realIp;
	const forwarded = request.headers
		.get("x-forwarded-for")
		?.split(",")
		.at(-1)
		?.trim();
	return forwarded || "unknown";
}

function retryAfterSeconds(key: string, now: number): number {
	const item = attempts.get(key);
	if (!item) return 0;
	if (item.resetAt <= now) {
		attempts.delete(key);
		return 0;
	}
	return item.count >= MAX_ATTEMPTS
		? Math.max(1, Math.ceil((item.resetAt - now) / 1000))
		: 0;
}

function recordFailure(key: string, now: number) {
	if (attempts.size >= 64) {
		for (const [k, v] of attempts) {
			if (v.resetAt <= now) attempts.delete(k);
		}
	}

	const item = attempts.get(key);
	if (!item || item.resetAt <= now) {
		if (attempts.size >= MAX_TRACKED_KEYS) {
			const oldest = attempts.keys().next().value;
			if (oldest !== undefined) attempts.delete(oldest);
		}
		attempts.set(key, { count: 1, resetAt: now + WINDOW_MS });
		return;
	}
	item.count += 1;
}

export async function POST(request: NextRequest) {
	const now = Date.now();
	const key = clientKey(request);
	const retryAfter = retryAfterSeconds(key, now);
	if (retryAfter > 0) {
		return NextResponse.json(
			{ error: "Muitas tentativas. Tente novamente em alguns minutos." },
			{
				status: 429,
				headers: { ...NO_STORE, "Retry-After": String(retryAfter) },
			},
		);
	}

	const body = await request.json().catch(() => null);
	const email = typeof body?.email === "string" ? body.email : "";
	const password = typeof body?.password === "string" ? body.password : "";

	if (!checkCredentials(email, password)) {
		recordFailure(key, now);
		return NextResponse.json(
			{ error: "E-mail ou senha inválidos." },
			{ status: 401, headers: NO_STORE },
		);
	}

	const sessionValue = createSessionValue();
	if (!sessionValue) {
		return NextResponse.json(
			{ error: "Login indisponível. Configure SESSION_SECRET." },
			{ status: 500, headers: NO_STORE },
		);
	}

	attempts.delete(key);
	const response = NextResponse.json({ success: true }, { headers: NO_STORE });
	response.cookies.set(SESSION_COOKIE, sessionValue, {
		httpOnly: true,
		secure: process.env.NODE_ENV === "production",
		sameSite: "lax",
		path: "/",
		maxAge: SESSION_MAX_AGE_SECONDS,
	});
	return response;
}
