"use client";

import { Check, Pencil, X } from "lucide-react";
import { Button, ConfirmDeleteButton, focusRing } from "@/components/ui";
import { type Member, type PaymentStatus, statusLabel } from "@/lib/members";

type Props = {
	member: Member;
	status: PaymentStatus;
	initials: string;
	readOnly?: boolean;
	pending?: boolean;
	onToggle?: () => void;
	onEdit?: () => void;
	onRemove?: () => void;
};

const pillStyles: Record<
	PaymentStatus,
	{ static: string; interactive: string }
> = {
	pago: {
		static: "border-paid-border bg-paid-soft text-paid",
		interactive: "border-paid-border bg-paid-soft text-paid hover-paid",
	},
	"nao-pago": {
		static: "border-unpaid-border bg-unpaid-soft text-unpaid",
		interactive: "border-unpaid-border bg-unpaid-soft text-unpaid hover-unpaid",
	},
};

export function MemberRow({
	member,
	status,
	initials,
	readOnly = false,
	pending = false,
	onToggle,
	onEdit,
	onRemove,
}: Props) {
	const Icon = status === "pago" ? Check : X;
	const label = statusLabel[status];
	const nextLabel =
		statusLabel[status === "pago" ? "nao-pago" : "pago"].toLocaleLowerCase(
			"pt-BR",
		);

	return (
		<li className="flex items-center gap-2.5 px-3 py-2.5 sm:gap-3 sm:px-4 sm:py-3">
			<div
				aria-hidden="true"
				className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-subtle text-xs font-semibold text-muted-foreground sm:h-9 sm:w-9"
			>
				{initials}
			</div>

			<div className="min-w-0 flex-1">
				<div className="flex items-center gap-1.5">
					<p className="truncate text-sm font-medium text-foreground">
						{member.name}
					</p>
					{!readOnly && member.alwaysPaid && (
						<span className="shrink-0 rounded-full border border-paid-border bg-paid-soft px-1.5 py-0.5 text-xs font-medium text-paid">
							Sempre pago
						</span>
					)}
				</div>
				{member.phone && (
					<p className="truncate text-xs text-muted-foreground tabular-nums">
						{member.phone}
					</p>
				)}
			</div>

			{readOnly ? (
				<span
					className={`inline-flex min-w-22 shrink-0 items-center justify-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium sm:min-w-24 ${pillStyles[status].static}`}
				>
					<Icon className="h-3.5 w-3.5" aria-hidden="true" />
					{label}
				</span>
			) : (
				<div
					className={`flex shrink-0 items-center gap-1 sm:gap-1.5 ${pending ? "opacity-60" : ""}`}
				>
					{member.alwaysPaid ? (
						<span
							title="Membro marcado como sempre pago. Altere em Editar membro."
							className={`inline-flex h-8 min-w-22 shrink-0 items-center justify-center gap-1.5 rounded-full border px-2.5 text-xs font-medium sm:min-w-24 ${pillStyles.pago.static}`}
						>
							<Check className="h-3.5 w-3.5" aria-hidden="true" />
							{statusLabel.pago}
						</span>
					) : (
						<button
							type="button"
							disabled={pending}
							onClick={onToggle}
							aria-pressed={status === "pago"}
							aria-label={`${member.name}: ${label}. Clique para marcar como ${nextLabel}.`}
							className={`pressable inline-flex h-8 min-w-22 shrink-0 items-center justify-center gap-1.5 rounded-full border px-2.5 text-xs font-medium disabled:pointer-events-none sm:min-w-24 ${focusRing} ${pillStyles[status].interactive}`}
						>
							<Icon className="h-3.5 w-3.5" aria-hidden="true" />
							{label}
						</button>
					)}
					<Button
						variant="ghost"
						size="icon"
						disabled={pending}
						onClick={onEdit}
						title="Editar membro"
						aria-label={`Editar ${member.name}`}
					>
						<Pencil className="h-4 w-4" aria-hidden="true" />
					</Button>
					<ConfirmDeleteButton
						label={`Remover ${member.name}`}
						disabled={pending}
						onConfirm={() => onRemove?.()}
					/>
				</div>
			)}
		</li>
	);
}
