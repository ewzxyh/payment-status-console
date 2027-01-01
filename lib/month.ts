const MONTHS_LONG = [
	"Janeiro",
	"Fevereiro",
	"Março",
	"Abril",
	"Maio",
	"Junho",
	"Julho",
	"Agosto",
	"Setembro",
	"Outubro",
	"Novembro",
	"Dezembro",
] as const;

const MONTHS_SHORT = [
	"Jan",
	"Fev",
	"Mar",
	"Abr",
	"Mai",
	"Jun",
	"Jul",
	"Ago",
	"Set",
	"Out",
	"Nov",
	"Dez",
] as const;

const countFmt = new Intl.NumberFormat("pt-BR");

export const formatCount = (value: number): string => countFmt.format(value);

export function currentMonthKey(): string {
	const now = new Date();
	return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

export function isValidMonthKey(key: string): boolean {
	return /^\d{4}-(0[1-9]|1[0-2])$/.test(key);
}

export function monthLabel(key: string): string {
	if (!isValidMonthKey(key)) return key;
	return `${MONTHS_LONG[Number(key.slice(5, 7)) - 1]} de ${key.slice(0, 4)}`;
}

export function monthShort(key: string): string {
	if (!isValidMonthKey(key)) return key;
	return `${MONTHS_SHORT[Number(key.slice(5, 7)) - 1]}/${key.slice(2, 4)}`;
}

export function addMonthKey(key: string, delta: number): string {
	const total =
		Number(key.slice(0, 4)) * 12 + (Number(key.slice(5, 7)) - 1) + delta;
	if (total < 0) return "-0001-01";
	return `${String(Math.floor(total / 12)).padStart(4, "0")}-${String((total % 12) + 1).padStart(2, "0")}`;
}

export function sortMonthsDesc(keys: string[]): string[] {
	return [...keys].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
}
