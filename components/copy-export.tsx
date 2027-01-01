"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Modal, PillButton } from "@/components/ui";
import { type AppData, resolveMemberStatus } from "@/lib/members";
import { formatCount, monthLabel, sortMonthsDesc } from "@/lib/month";
import { oaTrack } from "@/lib/oa";

type Props = {
	data: AppData;
	monthKeys: string[];
	activeMonth?: string;
	onClose: () => void;
};

function buildText(data: AppData, months: string[]): string {
	return sortMonthsDesc(months)
		.map((mk) => {
			const map = data.months[mk] ?? {};
			const lines = data.members.map(
				(m) =>
					`- ${resolveMemberStatus(m, map) === "pago" ? "✅" : "❌"} ${m.name}`,
			);
			return `📅 ${monthLabel(mk)}\n${lines.join("\n")}`;
		})
		.join("\n\n");
}

async function copyToClipboard(text: string): Promise<boolean> {
	if (navigator.clipboard?.writeText) {
		try {
			await navigator.clipboard.writeText(text);
			return true;
		} catch {
			// Fallback below
		}
	}
	try {
		const area = document.createElement("textarea");
		area.value = text;
		area.setAttribute("readonly", "");
		area.style.position = "fixed";
		area.style.opacity = "0";
		document.body.appendChild(area);
		area.select();
		const ok = document.execCommand("copy");
		document.body.removeChild(area);
		return ok;
	} catch {
		return false;
	}
}

export function CopyExport({ data, monthKeys, activeMonth, onClose }: Props) {
	const [selected, setSelected] = useState<string[]>(() =>
		activeMonth && monthKeys.includes(activeMonth)
			? [activeMonth]
			: monthKeys.slice(0, 1),
	);
	const [copyState, setCopyState] = useState<"idle" | "copied" | "error">(
		"idle",
	);
	const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(
		() => () => {
			if (timerRef.current) clearTimeout(timerRef.current);
		},
		[],
	);

	const selectedSet = useMemo(() => new Set(selected), [selected]);
	const text = useMemo(
		() => (selected.length ? buildText(data, selected) : ""),
		[data, selected],
	);
	const allSelected =
		monthKeys.length > 0 && selected.length === monthKeys.length;

	function updateSelection(next: string[]) {
		if (timerRef.current) clearTimeout(timerRef.current);
		setCopyState("idle");
		setSelected(next);
	}

	async function copy() {
		if (!text) return;
		if (await copyToClipboard(text)) {
			setCopyState("copied");
			oaTrack("export_copied", { months: selected.length });
			if (timerRef.current) clearTimeout(timerRef.current);
			timerRef.current = setTimeout(() => setCopyState("idle"), 2000);
		} else {
			setCopyState("error");
		}
	}

	return (
		<Modal
			title="Copiar meses"
			description="Selecione um ou mais meses para gerar a lista pronta para envio."
			size="lg"
			onClose={onClose}
		>
			<div className="flex items-center justify-between gap-2">
				<span className="text-xs text-muted-foreground tabular-nums">
					{formatCount(selected.length)} de {formatCount(monthKeys.length)}{" "}
					selecionados
				</span>
				{monthKeys.length > 1 && (
					<Button
						variant="ghost"
						size="sm"
						onClick={() => updateSelection(allSelected ? [] : [...monthKeys])}
					>
						{allSelected ? "Limpar" : "Selecionar todos"}
					</Button>
				)}
			</div>

			<fieldset
				className="flex min-w-0 flex-wrap gap-1.5"
				aria-label="Meses para exportar"
			>
				{monthKeys.map((mk) => {
					const on = selectedSet.has(mk);
					return (
						<PillButton
							key={mk}
							active={on}
							onClick={() =>
								updateSelection(
									on ? selected.filter((k) => k !== mk) : [...selected, mk],
								)
							}
							className="text-xs"
						>
							{on && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
							{monthLabel(mk)}
						</PillButton>
					);
				})}
			</fieldset>

			<pre className="min-h-32 flex-1 overflow-auto whitespace-pre-wrap rounded-xl border border-border bg-surface-subtle p-3.5 font-mono text-xs leading-relaxed text-foreground">
				{text || "Selecione ao menos um mês."}
			</pre>

			{copyState === "error" && (
				<p role="alert" className="text-xs font-medium text-unpaid">
					Não foi possível acessar a área de transferência. Selecione o texto
					manualmente.
				</p>
			)}

			<Button
				variant="primary"
				onClick={copy}
				disabled={!text}
				className="w-full"
			>
				{copyState === "copied" ? (
					<>
						<Check className="h-4 w-4" aria-hidden="true" />
						Copiado
					</>
				) : (
					<>
						<Copy className="h-4 w-4" aria-hidden="true" />
						Copiar lista
					</>
				)}
			</Button>
		</Modal>
	);
}
