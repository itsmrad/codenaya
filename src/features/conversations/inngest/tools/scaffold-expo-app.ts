import { z } from "zod";
import { createTool } from "@inngest/agent-kit";

import { EXPO_STARTER } from "../expo-starter";
import { type ScaffoldToolOptions, writeStarter } from "./write-starter";

export const createScaffoldExpoAppTool = (options: ScaffoldToolOptions) =>
  createTool({
    name: "scaffoldExpoApp",
    description:
      "Write the Expo + Expo Router + TypeScript starter for a phone app into the project root: " +
      EXPO_STARTER.map((file) => file.path).join(", ") +
      ". Call it first when any of these files is missing from a new phone app, then extend it. Files that already exist are kept.",
    parameters: z.object({}),
    handler: async (_params, { step: toolStep }) => {
      try {
        return await toolStep?.run("scaffold-expo-app", () =>
          writeStarter(options, {
            starter: EXPO_STARTER,
            title: "Expo",
            name: "Expo",
            next: "Build the app in src/app/. Extend package.json with editFile, keeping every package and version it lists.",
          }),
        );
      } catch (error) {
        return `Error scaffolding Expo app: ${error instanceof Error ? error.message : "Unknown error"}`;
      }
    },
  });
