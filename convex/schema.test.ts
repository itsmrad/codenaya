import { expect, test } from "vitest";
import schema from "./schema";

// Convex refuses the whole push when an index name exceeds 64 characters; convex-test doesn't check.
test("index names fit Convex's identifier limit", () => {
  const names = Object.values(schema.tables).flatMap(table => table[" indexes"]().map(index => index.indexDescriptor));
  expect(names.length).toBeGreaterThan(0);
  expect(names.filter(name => name.length > 64)).toEqual([]);
});

// A field missing from `isStorageReferenced` (projectCascade.ts) loses its blobs to the daily cleanup.
// Add its lookup there, and a case to `pruneUnusedUploads` in maintenance.test.ts, before listing it here.
test("every field that holds a storage id is known to the upload cleanup", () => {
  const holders = Object.entries(schema.tables).flatMap(([table, { validator }]) =>
    Object.entries("fields" in validator ? validator.fields : { "*": validator })
      .filter(([, field]) => JSON.stringify(field).includes('"_storage"'))
      .map(([field]) => `${table}.${field}`));
  expect(holders.sort()).toEqual([
    "chatImages.storageId",
    "checkpointFiles.storageId",
    "checkpoints.picture",
    "feedbackReports.pictureId",
    "files.storageId",
    "messages.images", // Each id also has a `chatImages` row (`assertOwnedImages`).
    "messages.proofPoints", // The same for each picture (`proofPoints.finish`).
    "pinnedPages.pictureId",
    "projectPictures.storageId",
    "queuedMessages.images", // The same.
    "showcaseProjects.previewImageId",
  ]);
});
