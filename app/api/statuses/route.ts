import { NextResponse } from "next/server";
import { isRequestAuthenticated } from "@/lib/auth";
import type { AppData, PaymentStatus } from "@/lib/members";
import {
	type AddMonthInput,
	type MemberInput,
	StatusStoreError,
	addMonth,
	createMember,
	deleteMember,
	getRevision,
	getSnapshot,
	removeMonth,
	replaceAllData,
	setPaymentStatus,
	updateMember,
} from "@/lib/statuses";

const formatEtag = (isAdmin: boolean, revision: number) =>
	`"${isAdmin ? "admin" : "pub"}-${revision}"`;

const statusHeaders = (etag: string): HeadersInit => ({
	ETag: etag,
	"Cache-Control": "private, no-cache",
	Vary: "Cookie",
});

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
	Boolean(v) && typeof v === "object" && !Array.isArray(v);

function matchesIfNoneMatch(header: string | null, etag: string): boolean {
	if (!header) return false;
	return header.split(",").some((part) => {
		const tag = part.trim();
		return Boolean(tag) && (tag === "*" || tag.replace(/^W\//, "") === etag);
	});
}

function mutationOk(result: { revision: number } & Record<string, unknown>) {
	return NextResponse.json(
		{ success: true, ...result },
		{ headers: statusHeaders(formatEtag(true, result.revision)) },
	);
}

function mutationError(label: string, error: unknown) {
	if (error instanceof StatusStoreError) {
		return NextResponse.json(
			{ error: error.message },
			{ status: error.statusCode },
		);
	}
	console.error(label, error);
	return NextResponse.json(
		{ error: "Não foi possível salvar os dados." },
		{ status: 500 },
	);
}

export async function GET(request: Request) {
	try {
		const admin = isRequestAuthenticated(request);
		const fastEtag = formatEtag(admin, getRevision());
		if (matchesIfNoneMatch(request.headers.get("if-none-match"), fastEtag)) {
			return new NextResponse(null, {
				status: 304,
				headers: statusHeaders(fastEtag),
			});
		}
		const { data, revision } = getSnapshot(admin);
		return NextResponse.json(
			{ data, revision },
			{ headers: statusHeaders(formatEtag(admin, revision)) },
		);
	} catch (error) {
		console.error("Erro ao carregar dados:", error);
		return NextResponse.json(
			{ error: "Não foi possível carregar os dados." },
			{ status: 500 },
		);
	}
}

export async function PATCH(request: Request) {
	if (!isRequestAuthenticated(request)) {
		return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
	}
	const body = await request.json().catch(() => null);
	if (!isPlainObject(body) || typeof body.action !== "string") {
		return NextResponse.json({ error: "Payload inválido." }, { status: 400 });
	}

	try {
		switch (body.action) {
			case "set_status":
				return mutationOk(
					setPaymentStatus(
						body.month as string,
						body.memberId as string,
						body.status as PaymentStatus,
					),
				);
			case "add_month":
				return mutationOk(
					addMonth({
						month: body.month as AddMonthInput["month"],
						direction: body.direction as AddMonthInput["direction"],
					}),
				);
			case "remove_month":
				return mutationOk(removeMonth(body.month as string));
			case "create_member":
				return mutationOk(
					createMember({
						name: body.name as string,
						phone: body.phone as MemberInput["phone"],
						alwaysPaid: body.alwaysPaid as MemberInput["alwaysPaid"],
					}),
				);
			case "update_member":
				return mutationOk(
					updateMember(body.id as string, {
						name: body.name as string,
						phone: body.phone as MemberInput["phone"],
						alwaysPaid: body.alwaysPaid as MemberInput["alwaysPaid"],
					}),
				);
			case "delete_member":
				return mutationOk(deleteMember(body.id as string));
			default:
				return NextResponse.json({ error: "Ação inválida." }, { status: 400 });
		}
	} catch (error) {
		return mutationError("Erro ao atualizar dados:", error);
	}
}

export async function PUT(request: Request) {
	if (!isRequestAuthenticated(request)) {
		return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
	}
	const body = await request.json().catch(() => null);
	if (!isPlainObject(body)) {
		return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
	}
	try {
		return mutationOk(replaceAllData(body.data as AppData));
	} catch (error) {
		return mutationError("Erro ao salvar dados:", error);
	}
}
