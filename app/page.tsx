import { SubscriptionDashboard } from "@/components/subscription-dashboard";
import { getSnapshot } from "@/lib/statuses";

export const dynamic = "force-dynamic";

export default async function Page() {
	const { data, revision } = getSnapshot(false);
	return (
		<SubscriptionDashboard initialData={data} initialRevision={revision} />
	);
}
