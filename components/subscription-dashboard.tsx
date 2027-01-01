"use client";

import { Copy, LogOut, RefreshCw, Search, UserPlus, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { CopyExport } from "@/components/copy-export";
import { MemberEditor } from "@/components/member-editor";
import { MemberRow } from "@/components/member-row";
import { MonthBar } from "@/components/month-bar";
import { StatusSummary } from "@/components/status-summary";
import { Button, Input, focusRing } from "@/components/ui";
import {
	type AppData,
	type Member,
	type PaymentStatus,
	getInitials,
	resolveMemberStatus,
} from "@/lib/members";
import {
	addMonthKey,
	currentMonthKey,
	formatCount,
	isValidMonthKey,
	sortMonthsDesc,
} from "@/lib/month";
import { oaTrack } from "@/lib/oa";

type Filter = PaymentStatus | "todos";
type Snapshot = { data: AppData; revision: number };
type PendingMutation = { id: number; apply: (data: AppData) => AppData };

const toMember = (
	id: string,
	{
		name,
		phone,
		alwaysPaid,
	}: { name: string; phone: string | null; alwaysPaid?: boolean },
): Member => ({
	id,
	name,
	...(phone ? { phone } : {}),
	...(alwaysPaid ? { alwaysPaid: true } : {}),
});

function nextMonthKey(
	months: AppData["months"],
	dir: "next" | "previous",
): string {
	const sorted = sortMonthsDesc(Object.keys(months));
	const anchor = dir === "next" ? sorted[0] : sorted.at(-1);
	return anchor
		? addMonthKey(anchor, dir === "next" ? 1 : -1)
		: currentMonthKey();
}

function startPublicPoller(
	getEtag: () => string,
	onSnapshot: (etag: string, snap: Snapshot) => void,
) {
	let lastPoll = 0;
	let ac: AbortController | null = null;

	async function check(force: boolean) {
		if (document.hidden) return;
		const now = Date.now();
		if (!force && now - lastPoll < 1_000) return;
		lastPoll = now;
		ac?.abort();
		const ctrl = new AbortController();
		ac = ctrl;
		try {
			const res = await fetch("/api/statuses", {
				headers: { "If-None-Match": getEtag() },
				signal: ctrl.signal,
			});
			if (ac !== ctrl || res.status === 304 || !res.ok) return;
			const { data, revision } = (await res.json()) as Partial<Snapshot>;
			if (ac !== ctrl || !data || typeof revision !== "number") return;
			onSnapshot(res.headers.get("etag") ?? `"pub-${revision}"`, {
				data,
				revision,
			});
		} catch {
			// Aborted or offline; next interval or focus retries
		}
	}

	const timer = setInterval(() => void check(true), 10_000);
	const onVisible = () => void check(false);
	document.addEventListener("visibilitychange", onVisible);
	window.addEventListener("focus", onVisible);
	return () => {
		ac?.abort();
		clearInterval(timer);
		document.removeEventListener("visibilitychange", onVisible);
		window.removeEventListener("focus", onVisible);
	};
}

function useSubscriptionController(
	admin: boolean,
	initialData: AppData,
	initialRevision: number,
) {
	const [appData, setAppData] = useState<AppData>(initialData);
	const [pendingCount, setPendingCount] = useState(0);
	const [saveError, setSaveError] = useState("");
	const [activeMonth, setActiveMonth] = useState("");

	const committedRef = useRef<Snapshot>({
		data: initialData,
		revision: initialRevision,
	});
	const etagRef = useRef(`"${admin ? "admin" : "pub"}-${initialRevision}"`);
	const pendingRef = useRef<PendingMutation[]>([]);
	const queueRef = useRef<Promise<void> | null>(null);
	const nextOpIdRef = useRef(1);
	const expiredRef = useRef(false);

	useEffect(() => {
		if (admin) return;
		return startPublicPoller(
			() => etagRef.current,
			(etag, snap) => {
				etagRef.current = etag;
				if (snap.revision !== committedRef.current.revision) {
					committedRef.current = snap;
					setAppData(snap.data);
				}
			},
		);
	}, [admin]);

	function syncView() {
		setPendingCount(pendingRef.current.length);
		setAppData(
			pendingRef.current.reduce(
				(acc, op) => op.apply(acc),
				committedRef.current.data,
			),
		);
	}

	function enqueue(
		body: Record<string, unknown>,
		apply: (data: AppData) => AppData,
		onSuccess?: (result: { month?: string }) => void,
	) {
		if (expiredRef.current) return;
		const op: PendingMutation = { id: nextOpIdRef.current++, apply };
		pendingRef.current = [...pendingRef.current, op];
		setSaveError("");
		syncView();

		queueRef.current = (queueRef.current ?? Promise.resolve()).then(
			async () => {
				if (expiredRef.current) return;
				try {
					const res = await fetch("/api/statuses", {
						method: "PATCH",
						headers: { "Content-Type": "application/json" },
						body: JSON.stringify(body),
					});
					if (res.status === 401) {
						expiredRef.current = true;
						pendingRef.current = [];
						syncView();
						setSaveError("Sessão expirada. Redirecionando para o login…");
						window.location.href = "/admin";
						return;
					}
					const json = (await res.json().catch(() => ({}))) as {
						data?: AppData;
						revision?: number;
						month?: string;
						error?: string;
					};
					if (!res.ok || !json.data)
						throw new Error(
							json.error ?? "Não foi possível salvar a alteração.",
						);
					const rev =
						typeof json.revision === "number"
							? json.revision
							: committedRef.current.revision;
					committedRef.current = { data: json.data, revision: rev };
					etagRef.current = res.headers.get("etag") ?? `"admin-${rev}"`;
					pendingRef.current = pendingRef.current.filter(
						(item) => item.id !== op.id,
					);
					syncView();
					onSuccess?.({ month: json.month });
				} catch (err) {
					pendingRef.current = pendingRef.current.filter(
						(item) => item.id !== op.id,
					);
					syncView();
					setSaveError(
						err instanceof Error && err.message
							? err.message
							: "Não foi possível salvar. Tente novamente.",
					);
				}
			},
		);
	}

	const monthKeys = useMemo(
		() => sortMonthsDesc(Object.keys(appData.months)),
		[appData.months],
	);
	const month =
		activeMonth && monthKeys.includes(activeMonth)
			? activeMonth
			: (monthKeys[0] ?? "");

	function toggleStatus(member: Member) {
		if (!month || member.alwaysPaid) return;
		const next: PaymentStatus =
			resolveMemberStatus(member, appData.months[month] ?? {}) === "pago"
				? "nao-pago"
				: "pago";
		oaTrack("status_changed", { status: next });
		enqueue(
			{ action: "set_status", month, memberId: member.id, status: next },
			(prev) =>
				prev.months[month]
					? {
							...prev,
							months: {
								...prev.months,
								[month]: { ...prev.months[month], [member.id]: next },
							},
						}
					: prev,
		);
	}

	function addMonth(direction: "next" | "previous") {
		const predicted = nextMonthKey(appData.months, direction);
		if (!isValidMonthKey(predicted)) return;
		setActiveMonth(predicted);
		enqueue(
			{ action: "add_month", direction },
			(prev) => {
				const key = nextMonthKey(prev.months, direction);
				return !isValidMonthKey(key) || prev.months[key]
					? prev
					: { ...prev, months: { ...prev.months, [key]: {} } };
			},
			(res) => {
				if (res.month)
					setActiveMonth((cur) =>
						cur === predicted && res.month ? res.month : cur,
					);
			},
		);
	}

	function removeMonth(mk: string) {
		if (monthKeys.length <= 1) return;
		if (month === mk) {
			const idx = monthKeys.indexOf(mk);
			setActiveMonth(monthKeys[idx + 1] ?? monthKeys[idx - 1] ?? "");
		}
		enqueue({ action: "remove_month", month: mk }, (prev) =>
			Object.keys(prev.months).length <= 1
				? prev
				: {
						...prev,
						months: Object.fromEntries(
							Object.entries(prev.months).filter(([k]) => k !== mk),
						),
					},
		);
	}

	function saveMember(
		target: Member | null,
		input: { name: string; phone: string | null; alwaysPaid: boolean },
	) {
		if (target) {
			enqueue({ action: "update_member", id: target.id, ...input }, (prev) => ({
				...prev,
				members: prev.members.map((m) =>
					m.id === target.id ? toMember(m.id, input) : m,
				),
			}));
			return;
		}
		const tempMember = toMember(`temp-${nextOpIdRef.current}`, input);
		enqueue({ action: "create_member", ...input }, (prev) => ({
			...prev,
			members: [...prev.members, tempMember],
		}));
	}

	function removeMember(id: string) {
		enqueue({ action: "delete_member", id }, (prev) => ({
			members: prev.members.filter((m) => m.id !== id),
			months: Object.fromEntries(
				Object.entries(prev.months).map(([mk, map]) => [
					mk,
					Object.fromEntries(
						Object.entries(map).filter(([memberId]) => memberId !== id),
					),
				]),
			),
		}));
	}

	return {
		appData,
		monthKeys,
		month,
		pendingCount,
		saveError,
		setSaveError,
		setActiveMonth,
		toggleStatus,
		addMonth,
		removeMonth,
		saveMember,
		removeMember,
	};
}

export function SubscriptionDashboard({
	admin = false,
	initialData,
	initialRevision = 0,
}: {
	admin?: boolean;
	initialData: AppData;
	initialRevision?: number;
}) {
	const ctrl = useSubscriptionController(admin, initialData, initialRevision);
	const [query, setQuery] = useState("");
	const [filter, setFilter] = useState<Filter>("todos");
	const [copyOpen, setCopyOpen] = useState(false);
	const [editingMember, setEditingMember] = useState<Member | null | undefined>(
		undefined,
	);

	const { appData, monthKeys, month, pendingCount, saveError } = ctrl;
	const statusMap = appData.months[month] ?? {};
	const members = appData.members;
	const statusOf = (member: Member): PaymentStatus =>
		resolveMemberStatus(member, statusMap);

	let pagoCount = 0;
	for (const m of members) if (statusOf(m) === "pago") pagoCount += 1;
	const counts: Record<PaymentStatus, number> = {
		pago: pagoCount,
		"nao-pago": members.length - pagoCount,
	};

	const q = query.trim().toLocaleLowerCase("pt-BR");
	const filtered = members.filter((m) => {
		const match =
			!q ||
			m.name.toLocaleLowerCase("pt-BR").includes(q) ||
			(admin && (m.phone ?? "").toLocaleLowerCase("pt-BR").includes(q));
		return match && (filter === "todos" || statusOf(m) === filter);
	});

	const filters: { key: Filter; label: string; count: number }[] = [
		{ key: "todos", label: "Todos", count: members.length },
		{ key: "pago", label: "Pagos", count: counts.pago },
		{ key: "nao-pago", label: "Não pagos", count: counts["nao-pago"] },
	];

	return (
		<main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col gap-5 px-4 py-6 sm:gap-6 sm:py-8">
			<header className="flex flex-col gap-3">
				<div className="flex items-start justify-between gap-3">
					<div className="flex min-w-0 flex-col gap-1">
						<div className="flex items-center gap-2">
							<h1 className="truncate text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
								Controle de assinaturas
							</h1>
							{admin && (
								<span className="shrink-0 rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground">
									Admin
								</span>
							)}
						</div>
						<p className="text-sm text-muted-foreground">
							{admin
								? "Gerencie meses, membros e pagamentos com salvamento automático."
								: "Visualização atualizada dos pagamentos. Somente o administrador pode alterar."}
						</p>
					</div>
					{admin && (
						<Button
							variant="secondary"
							size="sm"
							onClick={async () => {
								await fetch("/api/logout", { method: "POST" });
								window.location.href = "/";
							}}
							aria-label="Sair"
						>
							<LogOut className="h-4 w-4" aria-hidden="true" />
							<span className="hidden sm:inline">Sair</span>
						</Button>
					)}
				</div>

				<div className="flex flex-wrap items-center gap-2">
					<Button
						variant="secondary"
						size="sm"
						onClick={() => setCopyOpen(true)}
						disabled={!monthKeys.length}
					>
						<Copy className="h-4 w-4" aria-hidden="true" />
						Copiar meses
					</Button>
					{admin && (
						<Button
							variant="primary"
							size="sm"
							onClick={() => setEditingMember(null)}
						>
							<UserPlus className="h-4 w-4" aria-hidden="true" />
							Adicionar membro
						</Button>
					)}
					<span
						aria-live="polite"
						className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground"
					>
						{pendingCount > 0 && (
							<>
								<RefreshCw
									className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
									aria-hidden="true"
								/>
								Salvando…
							</>
						)}
					</span>
				</div>

				{saveError && (
					<div
						role="alert"
						className="flex items-center justify-between gap-3 rounded-lg border border-unpaid-border bg-unpaid-soft px-3 py-1.5 text-sm text-unpaid"
					>
						<span>{saveError}</span>
						<Button
							variant="ghost"
							size="icon"
							onClick={() => ctrl.setSaveError("")}
							aria-label="Fechar aviso de erro"
							className="h-7 w-7 text-unpaid hover-unpaid"
						>
							<X className="h-4 w-4" aria-hidden="true" />
						</Button>
					</div>
				)}
			</header>

			{(admin || monthKeys.length > 0) && (
				<MonthBar
					months={monthKeys}
					active={month}
					admin={admin}
					onSelect={ctrl.setActiveMonth}
					onAdd={() => ctrl.addMonth("next")}
					onAddPrevious={() => ctrl.addMonth("previous")}
					onRemove={ctrl.removeMonth}
				/>
			)}

			<StatusSummary counts={counts} total={members.length} month={month} />

			<div className="flex flex-col gap-3">
				<div className="relative">
					<Search
						className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
						aria-hidden="true"
					/>
					<Input
						type="search"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						placeholder={
							admin ? "Buscar por nome ou telefone" : "Buscar por nome"
						}
						aria-label="Buscar membro"
						className="pr-9 pl-9"
					/>
					{query && (
						<Button
							variant="ghost"
							size="icon"
							onClick={() => setQuery("")}
							aria-label="Limpar busca"
							className="absolute top-1/2 right-1.5 h-7 w-7 -translate-y-1/2"
						>
							<X className="h-3.5 w-3.5" aria-hidden="true" />
						</Button>
					)}
				</div>

				<fieldset
					className="inline-flex min-w-0 w-full rounded-lg border border-border bg-surface-subtle p-1"
					aria-label="Filtrar por status"
				>
					{filters.map((f) => {
						const selected = filter === f.key;
						return (
							<button
								key={f.key}
								type="button"
								aria-pressed={selected}
								onClick={() => setFilter(f.key)}
								className={`pressable flex-1 rounded-md px-2 py-1.5 text-xs font-medium whitespace-nowrap tabular-nums sm:text-sm ${focusRing} ${
									selected
										? "bg-surface text-foreground shadow-xs"
										: "text-muted-foreground hover-surface"
								}`}
							>
								{f.label} ({formatCount(f.count)})
							</button>
						);
					})}
				</fieldset>
			</div>

			{filtered.length === 0 ? (
				<div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border bg-surface px-4 py-10 text-center">
					<p className="text-sm text-muted-foreground">
						{members.length === 0
							? "Nenhum membro cadastrado ainda."
							: "Nenhum membro encontrado com este filtro."}
					</p>
					{members.length === 0 && admin ? (
						<Button
							variant="primary"
							size="sm"
							onClick={() => setEditingMember(null)}
						>
							<UserPlus className="h-4 w-4" aria-hidden="true" />
							Adicionar membro
						</Button>
					) : (
						(q.length > 0 || filter !== "todos") && (
							<Button
								variant="secondary"
								size="sm"
								onClick={() => {
									setQuery("");
									setFilter("todos");
								}}
							>
								Limpar filtros
							</Button>
						)
					)}
				</div>
			) : (
				<ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
					{filtered.map((m) => (
						<MemberRow
							key={m.id}
							member={m}
							status={statusOf(m)}
							initials={getInitials(m.name)}
							readOnly={!admin}
							pending={m.id.startsWith("temp-")}
							onToggle={() => ctrl.toggleStatus(m)}
							onEdit={() => setEditingMember(m)}
							onRemove={() => ctrl.removeMember(m.id)}
						/>
					))}
				</ul>
			)}

			{!admin && (
				<footer className="pb-2 text-center">
					<Link
						href="/admin"
						className={`hover-link inline-flex h-8 items-center rounded-md px-2 text-xs font-medium text-muted-foreground underline-offset-4 ${focusRing}`}
					>
						Acesso do administrador
					</Link>
				</footer>
			)}

			{copyOpen && (
				<CopyExport
					data={appData}
					monthKeys={monthKeys}
					activeMonth={month}
					onClose={() => setCopyOpen(false)}
				/>
			)}

			{editingMember !== undefined && (
				<MemberEditor
					key={editingMember?.id ?? "new"}
					member={editingMember}
					onSave={(input) => {
						const target = editingMember ?? null;
						setEditingMember(undefined);
						ctrl.saveMember(target, input);
					}}
					onClose={() => setEditingMember(undefined)}
				/>
			)}
		</main>
	);
}
