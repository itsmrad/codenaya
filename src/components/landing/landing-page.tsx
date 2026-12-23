import { LandingHero } from "./hero";
import { WatchItWork } from "./watch-it-work";
import { YourModel } from "./your-model";
import { LandingFeatures } from "./features";
import { LandingProviders } from "./providers";
import { LandingCommunityStrip } from "./community-strip";
import { LandingTrust } from "./trust";
import { LandingFaq } from "./faq";
import { LandingCTA } from "./cta-section";
import { PublicShell } from "./public-shell";

export const LandingPage = () => {
  return (
    <PublicShell hero={<LandingHero />}>
      <WatchItWork />
      <YourModel />
      {/* The older sections keep the shell's framed column, which the two above step out of (sections.css). */}
      <div className="mx-auto w-full max-w-[1200px] border-x border-t border-border">
        <LandingFeatures />
        <LandingProviders />
        <LandingCommunityStrip />
        <LandingTrust />
        <LandingFaq />
        <LandingCTA />
      </div>
    </PublicShell>
  );
};
