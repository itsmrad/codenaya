import { LandingHero } from "./hero";
import { WatchItWork } from "./watch-it-work";
import { YourModel } from "./your-model";
import { FromGithub } from "./from-github";
import { InControl } from "./in-control";
import { LandingCommunityStrip } from "./community-strip";
import { LandingFaq } from "./faq";
import { LandingCTA } from "./cta-section";
import { PublicShell } from "./public-shell";

export const LandingPage = () => {
  return (
    <PublicShell hero={<LandingHero />}>
      <WatchItWork />
      <YourModel />
      <FromGithub />
      <InControl />
      {/* The older sections keep the shell's framed column, which the ones above step out of (sections.css). */}
      <div className="mx-auto w-full max-w-[1200px] border-x border-t border-border">
        <LandingCommunityStrip />
        <LandingFaq />
        <LandingCTA />
      </div>
    </PublicShell>
  );
};
