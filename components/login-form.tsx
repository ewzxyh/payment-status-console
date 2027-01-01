"use client";

import { Lock } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button, Input, focusRing } from "@/components/ui";
import { oaTrack } from "@/lib/oa";

export function LoginForm() {
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [error, setError] = useState("");
	const [loading, setLoading] = useState(false);

	async function handleSubmit(e: React.FormEvent) {
		e.preventDefault();
		setError("");
		setLoading(true);
		try {
			const res = await fetch("/api/login", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ email, password }),
			});
			if (!res.ok) {
				const data = (await res.json().catch(() => ({}))) as { error?: string };
				setError(data.error ?? "Não foi possível entrar.");
				setLoading(false);
				return;
			}
			oaTrack("admin_login");
			window.location.href = "/admin";
		} catch {
			setError("Erro de conexão. Tente novamente.");
			setLoading(false);
		}
	}

	return (
		<main className="flex min-h-dvh items-center justify-center bg-background px-4 py-8">
			<div className="w-full max-w-sm rounded-2xl border border-border bg-surface p-6 shadow-xs">
				<div className="mb-6 flex flex-col items-center gap-2 text-center">
					<div className="flex h-11 w-11 items-center justify-center rounded-full bg-surface-subtle text-foreground">
						<Lock className="h-5 w-5" aria-hidden="true" />
					</div>
					<h1 className="text-xl font-semibold tracking-tight text-foreground">
						Acesso do administrador
					</h1>
					<p className="text-sm text-muted-foreground">
						Entre para gerenciar os pagamentos mensais.
					</p>
				</div>

				<form onSubmit={handleSubmit} className="flex flex-col gap-4">
					<div className="flex flex-col gap-1.5">
						<label
							htmlFor="email"
							className="text-sm font-medium text-foreground"
						>
							E-mail
						</label>
						<Input
							id="email"
							type="email"
							autoComplete="email"
							autoCapitalize="none"
							spellCheck={false}
							required
							value={email}
							onChange={(e) => {
								setEmail(e.target.value);
								if (error) setError("");
							}}
						/>
					</div>

					<div className="flex flex-col gap-1.5">
						<label
							htmlFor="password"
							className="text-sm font-medium text-foreground"
						>
							Senha
						</label>
						<Input
							id="password"
							type="password"
							autoComplete="current-password"
							required
							value={password}
							onChange={(e) => {
								setPassword(e.target.value);
								if (error) setError("");
							}}
						/>
					</div>

					{error && (
						<p
							role="alert"
							className="rounded-lg border border-unpaid-border bg-unpaid-soft px-3 py-2 text-sm text-unpaid"
						>
							{error}
						</p>
					)}

					<Button
						type="submit"
						variant="primary"
						disabled={loading}
						className="w-full"
					>
						{loading ? "Entrando…" : "Entrar"}
					</Button>
				</form>

				<div className="mt-4 text-center">
					<Link
						href="/"
						className={`hover-link inline-flex h-8 items-center rounded-md px-2 text-xs font-medium text-muted-foreground underline-offset-4 ${focusRing}`}
					>
						Voltar para a visualização
					</Link>
				</div>
			</div>
		</main>
	);
}
