type OaProps = Record<string, string | number | boolean>;
type Oa = ((...args: unknown[]) => void) & {
	q?: unknown[][];
	track?: (name: string, props?: OaProps) => void;
};

declare global {
	interface Window {
		oa?: Oa;
	}
}

/** Evento do OpenAnalytics. Antes de o oa.js carregar, vai para a fila que ele esvazia. */
export function oaTrack(name: string, props?: OaProps) {
	if (typeof window === "undefined" || !process.env.NEXT_PUBLIC_OA_KEY) return;
	if (!window.oa) {
		const stub: Oa = (...args) => {
			stub.q?.push(args);
		};
		stub.q = [];
		window.oa = stub;
	}
	if (typeof window.oa.track === "function") window.oa.track(name, props);
	else if (typeof window.oa === "function") window.oa("track", name, props);
}
