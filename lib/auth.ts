import { cookies } from "next/headers";
import {
	SESSION_MAX_AGE_SECONDS,
	createSignedSession,
	safeEqual,
	verifySignedSession,
} from "@/lib/auth-token";

export const SESSION_COOKIE = "assinaturas-admin";
export { SESSION_MAX_AGE_SECONDS };

const MAX_EMAIL_LENGTH = 320;
const MAX_PASSWORD_LENGTH = 1024;

export function checkCredentials(email: string, password: string): boolean {
	const expectedEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase() ?? "";
	const expectedPassword = process.env.ADMIN_PASSWORD ?? "";
	if (
		!expectedEmail ||
		!expectedPassword ||
		email.length > MAX_EMAIL_LENGTH ||
		password.length > MAX_PASSWORD_LENGTH
	) {
		return false;
	}

	const emailOk = safeEqual(email.trim().toLowerCase(), expectedEmail);
	const passwordOk = safeEqual(password, expectedPassword);
	return emailOk && passwordOk;
}

export function createSessionValue(): string | null {
	const secret = process.env.SESSION_SECRET ?? "";
	return secret ? createSignedSession(secret) : null;
}

export function verifySessionValue(value?: string): boolean {
	const secret = process.env.SESSION_SECRET ?? "";
	return Boolean(value && secret && verifySignedSession(value, secret));
}

export async function isAuthenticated(): Promise<boolean> {
	const store = await cookies();
	return store
		.getAll(SESSION_COOKIE)
		.some((cookie) => verifySessionValue(cookie.value));
}

export function isRequestAuthenticated(request: Request): boolean {
	const header = request.headers.get("cookie");
	if (!header) return false;

	for (const part of header.split(";")) {
		const eq = part.indexOf("=");
		if (eq === -1 || part.slice(0, eq).trim() !== SESSION_COOKIE) continue;

		const raw = part.slice(eq + 1).trim();
		const unquoted =
			raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')
				? raw.slice(1, -1)
				: raw;
		let value = unquoted;
		try {
			value = decodeURIComponent(unquoted);
		} catch {
			// Malformed percent-encoding falls back to raw unquoted token
		}
		if (verifySessionValue(value)) return true;
	}
	return false;
}
