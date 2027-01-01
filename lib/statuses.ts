import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join } from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import {
	type AppData,
	type Member,
	type PaymentStatus,
	type StatusMap,
	isDefaultAlwaysPaid,
	normalizeStatus,
	seedMembers,
	seedStatuses,
} from "@/lib/members";
import { addMonthKey, currentMonthKey, isValidMonthKey } from "@/lib/month";

const DEFAULT_DATA_PATH = ".data/statuses.json";
const MAX_NAME = 80;
const MAX_PHONE = 40;

const SCHEMA_SQL = `
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
  PRAGMA temp_store = MEMORY;
  PRAGMA cache_size = -8000;
  PRAGMA mmap_size = 67108864;
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS members (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT, always_paid INTEGER NOT NULL DEFAULT 0, position INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS months (month_key TEXT PRIMARY KEY);
  CREATE TABLE IF NOT EXISTS payment_statuses (
    month_key TEXT NOT NULL REFERENCES months(month_key) ON DELETE CASCADE,
    member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('pago', 'nao-pago')),
    PRIMARY KEY (month_key, member_id)
  );
  CREATE INDEX IF NOT EXISTS idx_payment_statuses_member_id ON payment_statuses(member_id);
`;

const UPSERT_STATUS_SQL = `INSERT INTO payment_statuses (month_key, member_id, status) VALUES (?, ?, ?)
  ON CONFLICT(month_key, member_id) DO UPDATE SET status = excluded.status`;

const BUMP_REV_SQL = `INSERT INTO meta (key, value) VALUES ('revision', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT)`;

export type StatusStoreErrorCode = "VALIDATION_ERROR" | "NOT_FOUND";

export class StatusStoreError extends Error {
	constructor(
		readonly code: StatusStoreErrorCode,
		message: string,
		readonly statusCode: number,
	) {
		super(message);
		this.name = "StatusStoreError";
	}
}

export type StatusSnapshot = { data: AppData; revision: number };
export type AddMonthInput = { month?: string; direction?: "next" | "previous" };
export type MemberInput = {
	name: string;
	phone?: string | null;
	alwaysPaid?: boolean;
};
export type StatusStoreOptions = {
	dbPath: string;
	legacyJsonPath?: string | null;
};

export type StatusStore = {
	readonly dbPath: string;
	getRevision(): number;
	getSnapshot(includePrivate: boolean): StatusSnapshot;
	setPaymentStatus(
		month: string,
		memberId: string,
		status: PaymentStatus,
	): StatusSnapshot;
	addMonth(input?: AddMonthInput): StatusSnapshot & { month: string };
	removeMonth(month: string): StatusSnapshot;
	createMember(input: MemberInput): StatusSnapshot & { member: Member };
	updateMember(
		id: string,
		input: MemberInput,
	): StatusSnapshot & { member: Member };
	deleteMember(id: string): StatusSnapshot;
	replaceAllData(data: AppData): StatusSnapshot;
	close(): void;
};

type CleanDataset = {
	members: Array<{
		id: string;
		name: string;
		phone: string | null;
		alwaysPaid: boolean;
	}>;
	months: Array<{ monthKey: string; statuses: Array<[string, PaymentStatus]> }>;
};
type MemberRow = {
	id: string;
	name: string;
	phone?: string | null;
	always_paid: number;
};
type StatusRow = {
	month_key: string;
	member_id: string;
	status: PaymentStatus;
};
type StmtGetter = (sql: string) => StatementSync;

const GLOBAL_KEY = Symbol.for("payment-status-console.status-store");
const closedStores = new WeakSet<StatusStore>();
type GlobalScope = typeof globalThis & {
	[GLOBAL_KEY]?: { dbPath: string; legacyJsonPath: string; store: StatusStore };
};

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
	Boolean(v) && typeof v === "object" && !Array.isArray(v);
const isValidStatus = (v: unknown): v is PaymentStatus =>
	v === "pago" || v === "nao-pago";
const badRequest = (msg: string): never => {
	throw new StatusStoreError("VALIDATION_ERROR", msg, 400);
};
const notFound = (msg: string): never => {
	throw new StatusStoreError("NOT_FOUND", msg, 404);
};
const assertMonth = (m: unknown): string =>
	typeof m === "string" && isValidMonthKey(m)
		? m
		: badRequest("Mês inválido. Use o formato YYYY-MM.");
const assertMemberId = (id: unknown): string =>
	typeof id === "string" && id.trim()
		? id
		: badRequest("ID do membro é obrigatório.");

function sanitizeMemberInput(input: unknown): {
	name: string;
	phone: string | null;
	alwaysPaid?: boolean;
} {
	if (!isPlainObject(input) || typeof input.name !== "string") {
		return badRequest("Nome do membro é obrigatório.");
	}
	const name = input.name.trim().slice(0, MAX_NAME);
	if (!name) badRequest("Nome do membro é obrigatório.");
	if (
		input.phone !== undefined &&
		input.phone !== null &&
		typeof input.phone !== "string"
	) {
		badRequest("Telefone inválido.");
	}
	if (input.alwaysPaid !== undefined && typeof input.alwaysPaid !== "boolean") {
		badRequest("Campo sempre pago inválido.");
	}
	const phone =
		typeof input.phone === "string"
			? input.phone.trim().slice(0, MAX_PHONE)
			: "";
	return {
		name,
		phone: phone || null,
		...(typeof input.alwaysPaid === "boolean"
			? { alwaysPaid: input.alwaysPaid }
			: {}),
	};
}

function formatMember(
	id: string,
	name: string,
	phone: string | null | undefined,
	alwaysPaid: boolean,
): Member {
	return {
		id,
		name,
		...(phone ? { phone } : {}),
		...(alwaysPaid ? { alwaysPaid: true } : {}),
	};
}

function sanitizeDataset(
	rawMembers: unknown,
	rawMonths: unknown,
	coerce: boolean,
): CleanDataset {
	const members: CleanDataset["members"] = [];
	const validIds = new Set<string>();
	if (Array.isArray(rawMembers)) {
		for (const m of rawMembers) {
			if (
				!isPlainObject(m) ||
				typeof m.id !== "string" ||
				typeof m.name !== "string"
			)
				continue;
			const id = m.id.trim();
			const name = m.name.trim().slice(0, MAX_NAME);
			if (!id || !name || validIds.has(id)) continue;
			const phone =
				typeof m.phone === "string" && m.phone.trim()
					? m.phone.trim().slice(0, MAX_PHONE)
					: null;
			const alwaysPaid =
				typeof m.alwaysPaid === "boolean"
					? m.alwaysPaid
					: isDefaultAlwaysPaid(name);
			members.push({ id, name, phone, alwaysPaid });
			validIds.add(id);
		}
	}
	const months: CleanDataset["months"] = [];
	if (isPlainObject(rawMonths)) {
		for (const [monthKey, map] of Object.entries(rawMonths)) {
			if (!isValidMonthKey(monthKey) || !isPlainObject(map)) continue;
			const statuses: Array<[string, PaymentStatus]> = [];
			for (const [rawId, rawStatus] of Object.entries(map)) {
				const memberId = rawId.trim();
				if (!validIds.has(memberId)) continue;
				if (coerce) statuses.push([memberId, normalizeStatus(rawStatus)]);
				else if (isValidStatus(rawStatus)) statuses.push([memberId, rawStatus]);
			}
			months.push({ monthKey, statuses });
		}
	}
	return { members, months };
}

export function resolveDatabasePaths(rawPath?: string): {
	dbPath: string;
	legacyJsonPath: string;
} {
	const configured =
		rawPath?.trim() || process.env.DATA_FILE_PATH?.trim() || DEFAULT_DATA_PATH;
	if (configured === ":memory:")
		return { dbPath: ":memory:", legacyJsonPath: "" };
	const resolved = isAbsolute(configured)
		? configured
		: join(/*turbopackIgnore: true*/ process.cwd(), configured);
	if (/\.(db|sqlite)$/i.test(resolved)) {
		return {
			dbPath: resolved,
			legacyJsonPath: join(dirname(resolved), "statuses.json"),
		};
	}
	const stem = basename(resolved, extname(resolved)) || "statuses";
	return {
		dbPath: join(dirname(resolved), `${stem}.db`),
		legacyJsonPath: resolved,
	};
}

function readLegacyJson(path: string): Partial<AppData> | null {
	if (!path) return null;
	let raw: string;
	try {
		raw = readFileSync(path, "utf8");
	} catch (error: unknown) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
	if (!raw.trim()) return null;

	const fail = (reason: string): never => {
		throw new Error(
			`Falha ao migrar JSON legado corrompido (${path}): ${reason}`,
		);
	};
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch (error) {
		return fail(error instanceof Error ? error.message : String(error));
	}
	if (!isPlainObject(parsed)) return fail("esperado objeto na raiz.");
	if (parsed.members !== undefined && !Array.isArray(parsed.members))
		return fail('campo "members" inválido.');
	if (parsed.months !== undefined && !isPlainObject(parsed.months))
		return fail('campo "months" inválido.');
	return parsed as Partial<AppData>;
}

function writeDataset(stmt: StmtGetter, { members, months }: CleanDataset) {
	const insMember = stmt(
		"INSERT INTO members (id, name, phone, always_paid, position) VALUES (?, ?, ?, ?, ?)",
	);
	const insMonth = stmt("INSERT OR IGNORE INTO months (month_key) VALUES (?)");
	const upsert = stmt(UPSERT_STATUS_SQL);
	for (let i = 0; i < members.length; i += 1) {
		insMember.run(
			members[i].id,
			members[i].name,
			members[i].phone,
			members[i].alwaysPaid ? 1 : 0,
			i,
		);
	}
	for (const { monthKey, statuses } of months) {
		insMonth.run(monthKey);
		for (const [memberId, status] of statuses)
			upsert.run(monthKey, memberId, status);
	}
}

function initDatabase(
	db: DatabaseSync,
	stmt: StmtGetter,
	writeTx: <T>(fn: () => T) => T,
	legacyJsonPath: string | null,
) {
	try {
		db.exec(SCHEMA_SQL);
		const columns = db.prepare("PRAGMA table_info(members)").all() as Array<{
			name: string;
		}>;
		if (!columns.some((col) => col.name === "always_paid")) {
			writeTx(() => {
				db.exec(
					"ALTER TABLE members ADD COLUMN always_paid INTEGER NOT NULL DEFAULT 0",
				);
				db.exec(
					"UPDATE members SET always_paid = 1 WHERE LOWER(TRIM(name)) = 'enzo'",
				);
			});
		}
		writeTx(() => {
			const init = stmt("SELECT value FROM meta WHERE key = ?").get(
				"initialized",
			) as { value?: string } | undefined;
			if (init?.value === "1") return;
			const legacy = legacyJsonPath ? readLegacyJson(legacyJsonPath) : null;
			const dataset = legacy
				? sanitizeDataset(
						Array.isArray(legacy.members) ? legacy.members : seedMembers,
						legacy.months ??
							(legacy.members === undefined
								? { [currentMonthKey()]: seedStatuses }
								: {}),
						true,
					)
				: sanitizeDataset(
						seedMembers,
						{ [currentMonthKey()]: seedStatuses },
						true,
					);
			if (dataset.months.length === 0)
				dataset.months.push({ monthKey: currentMonthKey(), statuses: [] });
			writeDataset(stmt, dataset);
			db.exec(
				"INSERT OR REPLACE INTO meta (key, value) VALUES ('initialized', '1'), ('revision', '1')",
			);
		});
	} catch (error) {
		try {
			db.close();
		} catch {
			/* ignore */
		}
		throw error;
	}
}

export function createStatusStore({
	dbPath,
	legacyJsonPath = null,
}: StatusStoreOptions): StatusStore {
	if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
	const db = new DatabaseSync(dbPath);
	const stmts = new Map<string, StatementSync>();
	const stmt: StmtGetter = (sql) => {
		let s = stmts.get(sql);
		if (!s) {
			s = db.prepare(sql);
			stmts.set(sql, s);
		}
		return s;
	};

	const runTx = <T>(begin: "BEGIN" | "BEGIN IMMEDIATE", fn: () => T): T => {
		stmt(begin).run();
		try {
			const result = fn();
			stmt("COMMIT").run();
			return result;
		} catch (error) {
			try {
				stmt("ROLLBACK").run();
			} catch {
				/* auto-rolled back */
			}
			throw error;
		}
	};
	const writeTx = <T>(fn: () => T) => runTx("BEGIN IMMEDIATE", fn);
	initDatabase(db, stmt, writeTx, legacyJsonPath);

	const readRevision = (): number => {
		const row = stmt("SELECT value FROM meta WHERE key = ?").get("revision") as
			| { value?: string }
			| undefined;
		const n = Number.parseInt(row?.value ?? "0", 10);
		return Number.isFinite(n) ? n : 0;
	};

	const readSnapshot = (includePrivate: boolean): StatusSnapshot => {
		const sql = includePrivate
			? "SELECT id, name, phone, always_paid FROM members ORDER BY position ASC, rowid ASC"
			: "SELECT id, name, always_paid FROM members ORDER BY position ASC, rowid ASC";
		const alwaysPaidIds: string[] = [];
		const members = (stmt(sql).all() as MemberRow[]).map((r): Member => {
			const alwaysPaid = Number(r.always_paid) === 1;
			if (alwaysPaid) alwaysPaidIds.push(r.id);
			return formatMember(
				r.id,
				r.name,
				includePrivate ? r.phone : null,
				alwaysPaid,
			);
		});
		const months: Record<string, StatusMap> = {};
		for (const r of stmt(
			"SELECT month_key FROM months ORDER BY month_key ASC",
		).all() as Array<{ month_key: string }>) {
			months[r.month_key] = {};
		}
		for (const r of stmt(
			"SELECT month_key, member_id, status FROM payment_statuses",
		).all() as StatusRow[]) {
			if (months[r.month_key]) months[r.month_key][r.member_id] = r.status;
		}
		if (alwaysPaidIds.length > 0) {
			for (const map of Object.values(months)) {
				for (const id of alwaysPaidIds) map[id] = "pago";
			}
		}
		return { data: { members, months }, revision: readRevision() };
	};

	const bumpAndRead = (): StatusSnapshot => {
		stmt(BUMP_REV_SQL).run();
		return readSnapshot(true);
	};

	const store: StatusStore = {
		dbPath,
		getRevision: readRevision,
		getSnapshot: (includePrivate) =>
			runTx("BEGIN", () => readSnapshot(includePrivate)),

		setPaymentStatus(month, memberId, status) {
			assertMonth(month);
			assertMemberId(memberId);
			if (!isValidStatus(status)) badRequest("Status inválido.");
			return writeTx(() => {
				if (status === "nao-pago") {
					const row = stmt("SELECT always_paid FROM members WHERE id = ?").get(
						memberId,
					) as { always_paid: number } | undefined;
					if (row && Number(row.always_paid) === 1) {
						badRequest(
							"Membro marcado como sempre pago não pode ser alterado para não pago.",
						);
					}
				}
				try {
					stmt(UPSERT_STATUS_SQL).run(month, memberId, status);
				} catch (error) {
					if (!stmt("SELECT 1 FROM months WHERE month_key = ?").get(month))
						notFound("Mês não encontrado.");
					if (!stmt("SELECT 1 FROM members WHERE id = ?").get(memberId))
						notFound("Membro não encontrado.");
					throw error;
				}
				return bumpAndRead();
			});
		},

		addMonth(input: AddMonthInput = {}) {
			if (!isPlainObject(input)) badRequest("Parâmetros inválidos.");
			if (
				input.direction !== undefined &&
				input.direction !== "next" &&
				input.direction !== "previous"
			) {
				badRequest("Direção inválida.");
			}
			if (input.month !== undefined) {
				const month = assertMonth(input.month);
				return writeTx(() => {
					const changed =
						Number(
							stmt("INSERT OR IGNORE INTO months (month_key) VALUES (?)").run(
								month,
							).changes,
						) > 0;
					return { month, ...(changed ? bumpAndRead() : readSnapshot(true)) };
				});
			}
			const dir = input.direction ?? "next";
			return writeTx(() => {
				const bounds = stmt(
					"SELECT MIN(month_key) AS min_m, MAX(month_key) AS max_m FROM months",
				).get() as {
					min_m: string | null;
					max_m: string | null;
				};
				const anchor = dir === "previous" ? bounds.min_m : bounds.max_m;
				const month = anchor
					? addMonthKey(anchor, dir === "previous" ? -1 : 1)
					: currentMonthKey();
				if (!isValidMonthKey(month))
					badRequest("Não foi possível calcular o novo mês.");
				stmt("INSERT OR IGNORE INTO months (month_key) VALUES (?)").run(month);
				return { month, ...bumpAndRead() };
			});
		},

		removeMonth(month) {
			assertMonth(month);
			return writeTx(() => {
				const { total, matched } = stmt(
					"SELECT COUNT(*) AS total, SUM(month_key = ?) AS matched FROM months",
				).get(month) as {
					total: number | bigint;
					matched: number | bigint | null;
				};
				if (!matched || Number(matched) === 0) notFound("Mês não encontrado.");
				if (Number(total) <= 1)
					badRequest("Não é possível remover o último mês.");
				stmt("DELETE FROM months WHERE month_key = ?").run(month);
				return bumpAndRead();
			});
		},

		createMember(input) {
			const { name, phone, alwaysPaid } = sanitizeMemberInput(input);
			const resolvedAlwaysPaid = alwaysPaid ?? isDefaultAlwaysPaid(name);
			const id = randomUUID();
			return writeTx(() => {
				stmt(
					"INSERT INTO members (id, name, phone, always_paid, position) VALUES (?, ?, ?, ?, COALESCE((SELECT MAX(position) FROM members), -1) + 1)",
				).run(id, name, phone, resolvedAlwaysPaid ? 1 : 0);
				return {
					member: formatMember(id, name, phone, resolvedAlwaysPaid),
					...bumpAndRead(),
				};
			});
		},

		updateMember(id, input) {
			assertMemberId(id);
			const { name, phone, alwaysPaid } = sanitizeMemberInput(input);
			return writeTx(() => {
				const existing = stmt(
					"SELECT always_paid FROM members WHERE id = ?",
				).get(id) as { always_paid: number } | undefined;
				if (!existing) return notFound("Membro não encontrado.");
				const resolvedAlwaysPaid =
					alwaysPaid ?? Number(existing.always_paid) === 1;
				stmt(
					"UPDATE members SET name = ?, phone = ?, always_paid = ? WHERE id = ?",
				).run(name, phone, resolvedAlwaysPaid ? 1 : 0, id);
				return {
					member: formatMember(id, name, phone, resolvedAlwaysPaid),
					...bumpAndRead(),
				};
			});
		},

		deleteMember(id) {
			assertMemberId(id);
			return writeTx(() => {
				if (
					Number(stmt("DELETE FROM members WHERE id = ?").run(id).changes) === 0
				)
					notFound("Membro não encontrado.");
				return bumpAndRead();
			});
		},

		replaceAllData(incoming) {
			if (!isPlainObject(incoming)) badRequest("Dados inválidos.");
			const dataset = sanitizeDataset(incoming.members, incoming.months, false);
			if (dataset.months.length === 0)
				badRequest("É necessário manter pelo menos um mês válido.");
			return writeTx(() => {
				db.exec(
					"DELETE FROM payment_statuses; DELETE FROM months; DELETE FROM members;",
				);
				writeDataset(stmt, dataset);
				return bumpAndRead();
			});
		},

		close() {
			if (closedStores.has(store)) return;
			closedStores.add(store);
			stmts.clear();
			db.close();
		},
	};
	return store;
}

export function getDefaultStatusStore(): StatusStore {
	const { dbPath, legacyJsonPath } = resolveDatabasePaths();
	const g = globalThis as GlobalScope;
	const cur = g[GLOBAL_KEY];
	if (
		cur &&
		!closedStores.has(cur.store) &&
		cur.dbPath === dbPath &&
		cur.legacyJsonPath === legacyJsonPath
	) {
		return cur.store;
	}
	resetDefaultStatusStore();
	const store = createStatusStore({
		dbPath,
		legacyJsonPath: legacyJsonPath || null,
	});
	g[GLOBAL_KEY] = { dbPath, legacyJsonPath, store };
	return store;
}

export function resetDefaultStatusStore(): void {
	const g = globalThis as GlobalScope;
	const cur = g[GLOBAL_KEY];
	if (!cur) return;
	try {
		cur.store.close();
	} catch {
		/* already closed */
	}
	delete g[GLOBAL_KEY];
}

export const getRevision = () => getDefaultStatusStore().getRevision();
export const getSnapshot = (includePrivate: boolean) =>
	getDefaultStatusStore().getSnapshot(includePrivate);
export const setPaymentStatus = (
	month: string,
	memberId: string,
	status: PaymentStatus,
) => getDefaultStatusStore().setPaymentStatus(month, memberId, status);
export const addMonth = (input?: AddMonthInput) =>
	getDefaultStatusStore().addMonth(input);
export const removeMonth = (month: string) =>
	getDefaultStatusStore().removeMonth(month);
export const createMember = (input: MemberInput) =>
	getDefaultStatusStore().createMember(input);
export const updateMember = (id: string, input: MemberInput) =>
	getDefaultStatusStore().updateMember(id, input);
export const deleteMember = (id: string) =>
	getDefaultStatusStore().deleteMember(id);
export const replaceAllData = (data: AppData) =>
	getDefaultStatusStore().replaceAllData(data);
