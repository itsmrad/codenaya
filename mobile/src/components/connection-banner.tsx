import { useConvexConnectionState } from "convex/react";
import { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Text } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { monoLabel } from "@/components/grid";
import { useColors } from "@/lib/theme";

/** A short blip (the app resuming, a network switch) isn't worth a banner. */
const GRACE_MS = 3000;

/** True once Convex has been unreachable for longer than a blip. */
export const useConnectionLost = () => {
  const { isWebSocketConnected } = useConvexConnectionState();
  const [lost, setLost] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset the grace period when the external connection recovers
    if (isWebSocketConnected) return setLost(false);
    const timer = setTimeout(() => setLost(true), GRACE_MS);
    return () => clearTimeout(timer);
  }, [isWebSocketConnected]);
  return lost;
};

/**
 * A grid tag at the top while Convex is unreachable, so a dropped connection
 * reads as "reconnecting" instead of a screen that silently stops updating.
 */
export function ConnectionBanner() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const lost = useConnectionLost();

  if (!lost) return null;
  return (
    <Animated.View
      entering={FadeIn}
      exiting={FadeOut}
      pointerEvents="none"
      style={[styles.banner, { top: insets.top + 6, backgroundColor: c.card, borderColor: c.border }]}
    >
      <ActivityIndicator size="small" color={c.mutedForeground} />
      <Text style={[monoLabel, { color: c.foreground }]}>Can&apos;t reach Codenaya · Reconnecting</Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  banner: {
    position: "absolute",
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
});
