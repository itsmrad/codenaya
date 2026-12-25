import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("./project-actions", () => ({ ProjectActionsMenu: () => null, RenameProjectDialog: () => null, DeleteProjectDialog: () => null }));
import { ProjectCard } from "./project-card";

const card = (coverUrl?: string) => renderToStaticMarkup(createElement(ProjectCard, {
  project: { _id: "project_1", _creationTime: 1, name: "Bakery", ownerId: "user_1", updatedAt: Date.now(), coverUrl } as never,
}));

it("shows the picture of the app over the drawn cover, which stays for a project without one", () => {
  expect(card("https://files.test/cover.jpg")).toMatch(/project-cover.*<img[^>]*src="https:\/\/files\.test\/cover\.jpg"[^>]*alt=""/);
  expect(card()).toContain("project-cover");
  expect(card()).not.toContain("<img");
});
