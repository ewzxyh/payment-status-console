import type { PaymentStatus } from "@/lib/members";
import { formatCount, monthLabel } from "@/lib/month";

export function StatusSummary({
	counts,
	total,
	month,
}: {
	counts: Record<PaymentStatus, number>;
	total: number;
	month?: string;
}) {
	const ratio = total > 0 ? Math.min(1, counts.pago / total) : 0;
	const percent = total > 0 ? Math.round(ratio * 100) : 0;
	const subtitle =
		total === 0
			? "Sem membros cadastrados neste mês"
			: month
				? monthLabel(month)
				: "Progresso de pagamentos do mês";

	return (
		<section
			aria-label="Resumo do mês"
			className="flex flex-col gap-3.5 rounded-xl border border-border bg-surface p-4 sm:p-5"
		>
			<div className="flex items-baseline justify-between gap-3">
				<div className="flex flex-col gap-0.5">
					<p className="text-xl font-semibold text-foreground tabular-nums">
						{formatCount(counts.pago)} de {formatCount(total)} pagos
					</p>
					<p className="text-xs text-muted-foreground">{subtitle}</p>
				</div>
				<span className="text-sm font-semibold text-paid tabular-nums">
					{formatCount(percent)}%
				</span>
			</div>

			<progress
				value={percent}
				max={100}
				aria-label="Percentual de membros pagos"
				className="sr-only"
			/>
			<div
				aria-hidden="true"
				className="h-2 w-full overflow-hidden rounded-full bg-surface-subtle"
			>
				<div
					className="progress-fill h-full w-full rounded-full bg-paid"
					style={{ transform: `scaleX(${ratio})` }}
				/>
			</div>

			<div className="grid grid-cols-2 gap-2.5">
				<div className="flex items-center justify-between rounded-lg border border-paid-border bg-paid-soft px-3 py-2">
					<span className="text-xs font-medium text-paid">Pagos</span>
					<span className="text-sm font-semibold text-paid tabular-nums">
						{formatCount(counts.pago)}
					</span>
				</div>
				<div className="flex items-center justify-between rounded-lg border border-unpaid-border bg-unpaid-soft px-3 py-2">
					<span className="text-xs font-medium text-unpaid">Não pagos</span>
					<span className="text-sm font-semibold text-unpaid tabular-nums">
						{formatCount(counts["nao-pago"])}
					</span>
				</div>
			</div>
		</section>
	);
}
