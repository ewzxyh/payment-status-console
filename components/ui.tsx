"use client";

import { Trash2, X } from "lucide-react";
import {
	type ComponentProps,
	type ReactNode,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
type ButtonSize = "sm" | "md" | "icon";

const variantClasses: Record<ButtonVariant, string> = {
	primary:
		"bg-primary text-primary-foreground border border-transparent hover-primary",
	secondary: "bg-surface text-foreground border border-border hover-surface",
	ghost:
		"bg-transparent text-muted-foreground border border-transparent hover-surface",
	danger:
		"bg-unpaid text-unpaid-foreground border border-transparent hover-danger-solid",
};

const sizeClasses: Record<ButtonSize, string> = {
	sm: "h-8 px-2.5 text-xs gap-1.5 rounded-lg",
	md: "h-9 px-3.5 text-sm gap-2 rounded-lg",
	icon: "h-8 w-8 rounded-lg",
};

export const focusRing =
	"focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background";

export function Button({
	variant = "secondary",
	size = "md",
	className = "",
	type = "button",
	...props
}: ComponentProps<"button"> & { variant?: ButtonVariant; size?: ButtonSize }) {
	return (
		<button
			type={type}
			className={`pressable inline-flex shrink-0 items-center justify-center font-medium whitespace-nowrap disabled:pointer-events-none disabled:opacity-50 ${focusRing} ${variantClasses[variant]} ${sizeClasses[size]} ${className}`}
			{...props}
		/>
	);
}

export function PillButton({
	active = false,
	className = "",
	type = "button",
	...props
}: ComponentProps<"button"> & { active?: boolean }) {
	return (
		<button
			type={type}
			aria-pressed={active}
			className={`pressable inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 font-medium ${focusRing} ${
				active
					? "border-transparent bg-primary text-primary-foreground"
					: "border-border bg-surface text-muted-foreground hover-surface"
			} ${className}`}
			{...props}
		/>
	);
}

export function Input({ className = "", ...props }: ComponentProps<"input">) {
	return (
		<input
			className={`h-10 w-full rounded-lg border border-border bg-surface px-3 text-base text-foreground placeholder:text-muted-foreground sm:h-9 sm:text-sm ${focusRing} ${className}`}
			{...props}
		/>
	);
}

export function Modal({
	title,
	description,
	onClose,
	size = "sm",
	children,
}: {
	title: string;
	description?: string;
	onClose: () => void;
	size?: "sm" | "lg";
	children: ReactNode;
}) {
	const titleId = useId();
	const descId = useId();
	const dialogRef = useRef<HTMLDialogElement>(null);

	useEffect(() => {
		const dialog = dialogRef.current;
		if (!dialog) return;
		const previous =
			document.activeElement instanceof HTMLElement
				? document.activeElement
				: null;
		const prevOverflow = document.body.style.overflow;
		document.body.style.overflow = "hidden";
		if (!dialog.open) dialog.showModal();
		dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
		return () => {
			document.body.style.overflow = prevOverflow;
			if (dialog.open) dialog.close();
			previous?.focus();
		};
	}, []);

	return (
		<dialog
			ref={dialogRef}
			aria-labelledby={titleId}
			aria-describedby={description ? descId : undefined}
			onClose={onClose}
			onPointerDown={(e) => {
				if (e.target === e.currentTarget) onClose();
			}}
			className={`modal-dialog m-auto w-[calc(100%-2rem)] overflow-hidden rounded-2xl border border-border bg-surface p-0 text-foreground shadow-lg ${
				size === "lg" ? "max-w-lg" : "max-w-sm"
			}`}
		>
			<div className="flex max-h-[88dvh] flex-col gap-4 overflow-hidden p-5">
				<div className="flex items-start justify-between gap-3">
					<div className="min-w-0">
						<h2 id={titleId} className="text-lg font-semibold text-foreground">
							{title}
						</h2>
						{description && (
							<p id={descId} className="mt-0.5 text-sm text-muted-foreground">
								{description}
							</p>
						)}
					</div>
					<Button
						variant="ghost"
						size="icon"
						onClick={onClose}
						aria-label="Fechar"
					>
						<X className="h-4 w-4" aria-hidden="true" />
					</Button>
				</div>
				{children}
			</div>
		</dialog>
	);
}

export function ConfirmDeleteButton({
	label,
	onConfirm,
	disabled = false,
	className = "",
}: {
	label: string;
	onConfirm: () => void;
	disabled?: boolean;
	className?: string;
}) {
	const [armed, setArmed] = useState(false);
	const btnRef = useRef<HTMLButtonElement>(null);
	const isArmed = armed && !disabled;

	useEffect(() => {
		if (!isArmed) return;
		const timer = setTimeout(() => setArmed(false), 3500);
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				e.stopPropagation();
				setArmed(false);
			}
		};
		const onPointerDown = (e: PointerEvent) => {
			if (!btnRef.current?.contains(e.target as Node)) setArmed(false);
		};
		window.addEventListener("keydown", onKeyDown, true);
		window.addEventListener("pointerdown", onPointerDown);
		return () => {
			clearTimeout(timer);
			window.removeEventListener("keydown", onKeyDown, true);
			window.removeEventListener("pointerdown", onPointerDown);
		};
	}, [isArmed]);

	return (
		<Button
			ref={btnRef}
			variant={isArmed ? "danger" : "ghost"}
			size={isArmed ? "sm" : "icon"}
			disabled={disabled}
			onClick={() => {
				if (!isArmed) return setArmed(true);
				setArmed(false);
				onConfirm();
			}}
			aria-label={isArmed ? `Confirmar: ${label}` : label}
			title={isArmed ? "Clique novamente para confirmar" : label}
			className={isArmed ? className : `hover-danger ${className}`}
		>
			{isArmed ? (
				"Confirmar"
			) : (
				<Trash2 className="h-4 w-4" aria-hidden="true" />
			)}
		</Button>
	);
}
