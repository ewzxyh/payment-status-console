export type PaymentStatus = "pago" | "nao-pago";

export type Member = {
	id: string;
	name: string;
	phone?: string;
	alwaysPaid?: boolean;
};

export type StatusMap = Record<string, PaymentStatus>;

export type AppData = {
	members: Member[];
	months: Record<string, StatusMap>;
};

export const seedMembers: Member[] = [
	{ id: "1", name: "Loran Mendonça" },
	{ id: "2", name: "Lucas Rezende Kuhn" },
	{ id: "3", name: "Emerson Garcia", phone: "+55 62 8104-3304" },
	{ id: "4", name: "Emilly", phone: "+55 62 8138-9300" },
	{ id: "5", name: "Èmily Vitória Sousa Andra", phone: "+55 63 8122-7039" },
	{ id: "6", name: "Giovanna", phone: "+55 62 8445-5187" },
	{ id: "7", name: "Glaucya M. Laranjeira", phone: "+55 62 8120-4227" },
	{ id: "8", name: "Isa", phone: "+55 62 9138-8169" },
	{ id: "9", name: "Juscelino", phone: "+55 62 8474-9159" },
	{ id: "10", name: "Jose Amigo Do Enzo" },
	{ id: "11", name: "Vinicius" },
	{ id: "12", name: "Claudia Cristina", phone: "+55 62 8536-3232" },
	{ id: "13", name: "João Thallys", phone: "+55 64 8405-9485" },
	{ id: "14", name: "Karla", phone: "+55 62 9990-3949" },
	{ id: "15", name: "Fabio Luis Da Fonseca Braga" },
	{ id: "16", name: "Geber Mendonça" },
	{ id: "17", name: "Henrique" },
	{ id: "18", name: "Jao" },
];

export const seedStatuses: StatusMap = {
	"1": "pago",
	"2": "nao-pago",
	"3": "nao-pago",
	"4": "pago",
	"5": "nao-pago",
	"6": "nao-pago",
	"7": "pago",
	"8": "nao-pago",
	"9": "nao-pago",
	"10": "pago",
	"11": "pago",
	"12": "nao-pago",
	"13": "nao-pago",
	"14": "pago",
	"15": "nao-pago",
	"16": "pago",
	"17": "nao-pago",
	"18": "nao-pago",
};

export const DEFAULT_STATUS: PaymentStatus = "nao-pago";

export const statusLabel: Record<PaymentStatus, string> = {
	pago: "Pago",
	"nao-pago": "Não pago",
};

export function normalizeStatus(status: unknown): PaymentStatus {
	return status === "pago" ? "pago" : DEFAULT_STATUS;
}

export function isDefaultAlwaysPaid(name: string): boolean {
	return name.trim().toLocaleLowerCase("pt-BR") === "enzo";
}

export function resolveMemberStatus(
	member: Pick<Member, "id" | "alwaysPaid">,
	statusMap: StatusMap,
): PaymentStatus {
	return member.alwaysPaid ? "pago" : normalizeStatus(statusMap[member.id]);
}

export function getInitials(name: string): string {
	const parts = name.trim().split(/\s+/);
	const raw =
		parts.length <= 1
			? parts[0].slice(0, 2)
			: `${parts[0][0] ?? ""}${parts.at(-1)?.[0] ?? ""}`;
	return raw.toLocaleUpperCase("pt-BR");
}
