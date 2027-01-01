import { LoginForm } from "@/components/login-form";
import { SubscriptionDashboard } from "@/components/subscription-dashboard";
import { isAuthenticated } from "@/lib/auth";
import { getSnapshot } from "@/lib/statuses";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
	const authed = await isAuthenticated();

	if (!authed) {
		return <LoginForm />;
	}

	const { data, revision } = getSnapshot(true);

	return (
		<SubscriptionDashboard
			admin
			initialData={data}
			initialRevision={revision}
		/>
	);
}
