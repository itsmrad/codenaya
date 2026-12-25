import { SiteNotFound } from "@/components/site-not-found";
import { billingRolloutEnabled } from "@/features/billing/server/dodo-config";

const NotFound = () => <SiteNotFound restrictFree={billingRolloutEnabled()} />;

export default NotFound;
