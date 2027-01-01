"use client";

import { useState } from "react";
import { Button, Input, Modal } from "@/components/ui";
import type { Member } from "@/lib/members";

type Props = {
	member: Member | null;
	onSave: (data: {
		name: string;
		phone: string | null;
		alwaysPaid: boolean;
	}) => void;
	onClose: () => void;
};

export function MemberEditor({ member, onSave, onClose }: Props) {
	const [name, setName] = useState(member?.name ?? "");
	const [phone, setPhone] = useState(member?.phone ?? "");
	const [alwaysPaid, setAlwaysPaid] = useState(Boolean(member?.alwaysPaid));

	function submit(e: React.FormEvent) {
		e.preventDefault();
		const trimmedName = name.trim().slice(0, 80);
		if (!trimmedName) return;
		onSave({
			name: trimmedName,
			phone: phone.trim().slice(0, 40) || null,
			alwaysPaid,
		});
	}

	return (
		<Modal title={member ? "Editar membro" : "Novo membro"} onClose={onClose}>
			<form onSubmit={submit} className="flex flex-col gap-4">
				<div className="flex flex-col gap-1.5 text-sm">
					<label htmlFor="member-name" className="font-medium text-foreground">
						Nome
					</label>
					<Input
						id="member-name"
						data-autofocus=""
						value={name}
						onChange={(e) => setName(e.target.value)}
						placeholder="Nome do membro"
						autoComplete="off"
						maxLength={80}
						required
					/>
				</div>

				<div className="flex flex-col gap-1.5 text-sm">
					<label htmlFor="member-phone" className="font-medium text-foreground">
						Telefone{" "}
						<span className="font-normal text-muted-foreground">
							(opcional)
						</span>
					</label>
					<Input
						id="member-phone"
						type="tel"
						value={phone}
						onChange={(e) => setPhone(e.target.value)}
						placeholder="+55 62 90000-0000"
						autoComplete="off"
						maxLength={40}
					/>
				</div>

				<div className="flex items-start gap-2.5 rounded-lg border border-border bg-surface-subtle px-3 py-2.5 text-sm">
					<input
						id="member-always-paid"
						type="checkbox"
						checked={alwaysPaid}
						onChange={(e) => setAlwaysPaid(e.target.checked)}
						className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded border-border accent-primary"
					/>
					<label
						htmlFor="member-always-paid"
						className="flex cursor-pointer flex-col gap-0.5"
					>
						<span className="font-medium text-foreground">Sempre pago</span>
						<span className="text-xs text-muted-foreground">
							Mantém este membro como pago em todos os meses atuais e futuros.
						</span>
					</label>
				</div>

				<div className="flex justify-end gap-2 pt-1">
					<Button variant="secondary" onClick={onClose}>
						Cancelar
					</Button>
					<Button type="submit" variant="primary" disabled={!name.trim()}>
						Salvar
					</Button>
				</div>
			</form>
		</Modal>
	);
}
