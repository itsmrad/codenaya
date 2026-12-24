export interface ChatStarters {
  title: string;
  suggestions: string[];
}

/** The chat empty state's title and one-click prompts, picked to fit the project (#312). */
export const chatStarters = (project: {
  name: string;
  imported: boolean;
  hasFiles: boolean;
}): ChatStarters => {
  if (!project.imported && !project.hasFiles) {
    return {
      title: "What do you want to build?",
      suggestions: [
        "Add a landing page with a hero and pricing section",
        "Restyle the app with a clean, minimal dark theme",
        "Find and fix bugs in the current code",
        "Add a todo list that saves to localStorage",
      ],
    };
  }
  return {
    title: `Continue building ${project.name}`,
    suggestions: project.imported
      ? [
          "Explain this codebase",
          "Find and fix bugs",
          "Add a README",
        ]
      : [
          "Improve the mobile layout",
          "Add dark mode",
          "Find and fix bugs",
        ],
  };
};
