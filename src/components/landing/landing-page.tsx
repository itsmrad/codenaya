import { billingRolloutEnabled } from "@/features/billing/server/dodo-config";

import { LandingHero } from "./hero";
import { WatchItWork } from "./watch-it-work";
import { YourModel } from "./your-model";
import { FromGithub } from "./from-github";
import { InControl } from "./in-control";
import { LandingCommunityStrip } from "./community-strip";
import { LandingFaq } from "./faq";
import { LandingCTA } from "./cta-section";
import { PublicShell } from "./public-shell";

// Server only: the billing switch is read here (at build on static pages) and passed down.
export const LandingPage = () => {
  return (
    <PublicShell hero={<LandingHero restrictFree={billingRolloutEnabled()} />}>
      <WatchItWork />
      <YourModel />
      <FromGithub />
      <InControl />
      <LandingCommunityStrip />
      <LandingFaq />
      <LandingCTA />
    </PublicShell>
  );
};
