"use client";

import { ChevronLeft, Plus } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef } from "react";
import { Button, ConfirmDeleteButton, PillButton } from "@/components/ui";
import { monthLabel, monthShort } from "@/lib/month";

type Props = {
	months: string[];
	active: string;
	admin?: boolean;
	onSelect: (month: string) => void;
	onAdd?: () => void;
	onAddPrevious?: () => void;
	onRemove?: (month: string) => void;
};

export function MonthBar({
	months,
	active,
	admin = false,
	onSelect,
	onAdd,
	onAddPrevious,
	onRemove,
}: Props) {
	const listRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (!active) return;
		listRef.current
			?.querySelector<HTMLElement>('[data-active="true"]')
			?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
	}, [active]);

	function handleKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
		const nextIdx =
			e.key === "ArrowRight"
				? Math.min(months.length - 1, index + 1)
				: e.key === "ArrowLeft"
					? Math.max(0, index - 1)
					: e.key === "Home"
						? 0
						: e.key === "End"
							? months.length - 1
							: -1;
		if (nextIdx < 0 || nextIdx === index) return;
		e.preventDefault();
		onSelect(months[nextIdx]);
		listRef.current
			?.querySelectorAll<HTMLButtonElement>("[data-month-pill]")
			[nextIdx]?.focus();
	}

	return (
		<section className="flex flex-col gap-2.5" aria-label="Seleção de mês">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<span className="text-sm font-medium text-muted-foreground">Mês</span>
				{admin && (
					<div className="flex flex-wrap items-center gap-1.5">
						<Button variant="secondary" size="sm" onClick={onAddPrevious}>
							<ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
							Mês anterior
						</Button>
						<Button variant="secondary" size="sm" onClick={onAdd}>
							<Plus className="h-3.5 w-3.5" aria-hidden="true" />
							Próximo mês
						</Button>
					</div>
				)}
			</div>

			<div
				ref={listRef}
				className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-1"
			>
				{months.map((m, idx) => {
					const isActive = m === active;
					return (
						<div key={m} className="flex shrink-0 items-center gap-1">
							<PillButton
								active={isActive}
								data-month-pill=""
								data-active={isActive ? "true" : undefined}
								title={monthLabel(m)}
								onClick={() => onSelect(m)}
								onKeyDown={(e) => handleKeyDown(e, idx)}
								className="text-sm tabular-nums"
							>
								{monthShort(m)}
							</PillButton>
							{admin && isActive && months.length > 1 && (
								<ConfirmDeleteButton
									label={`Remover ${monthLabel(m)}`}
									onConfirm={() => onRemove?.(m)}
								/>
							)}
						</div>
					);
				})}
			</div>
		</section>
	);
}
