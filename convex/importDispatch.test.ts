// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import {
  IMPORT_DISPATCH_FAILED,
  IMPORT_STUCK_CHECK_MS,
} from "../src/features/projects/constants";

const modules = import.meta.glob("./**/*.ts");
const INTERNAL_KEY = "import-dispatch-key";

beforeEach(() => vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY));
afterEach(() => vi.unstubAllEnvs());

async function setup(importStatus: "importing" | "completed" | "failed" = "importing") {
  const t = convexTest(schema, modules);
  const projectId = await t.run((ctx) =>
    ctx.db.insert("projects", {
      name: "Imported",
      ownerId: "alice",
      updatedAt: 0,
      importStatus,
    }),
  );
  return { t, projectId };
}

it("leaves a completed import unchanged and reports that the job started", async () => {
  const { t, projectId } = await setup("completed");

  await expect(
    t.mutation(api.projects.settleImportDispatch, {
      internalKey: INTERNAL_KEY,
      projectId,
    }),
  ).resolves.toEqual({ started: true });

  const project = await t.run((ctx) => ctx.db.get("projects", projectId));
  expect(project?.importStatus).toBe("completed");
  expect(project?.importError).toBeUndefined();
});

it("keeps the job's own failure reason", async () => {
  const { t, projectId } = await setup("failed");
  await t.run((ctx) => ctx.db.patch("projects", projectId, { importError: "Couldn't find it." }));

  await expect(
    t.mutation(api.projects.settleImportDispatch, {
      internalKey: INTERNAL_KEY,
      projectId,
    }),
  ).resolves.toEqual({ started: true });

  const project = await t.run((ctx) => ctx.db.get("projects", projectId));
  expect(project?.importError).toBe("Couldn't find it.");
});

it("leaves an importing project that already has a file unchanged", async () => {
  const { t, projectId } = await setup("importing");
  await t.run((ctx) =>
    ctx.db.insert("files", {
      projectId,
      name: "README.md",
      type: "file",
      updatedAt: 0,
    }),
  );

  await expect(
    t.mutation(api.projects.settleImportDispatch, {
      internalKey: INTERNAL_KEY,
      projectId,
    }),
  ).resolves.toEqual({ started: true });

  const project = await t.run((ctx) => ctx.db.get("projects", projectId));
  expect(project?.importStatus).toBe("importing");
  expect(project?.importError).toBeUndefined();
});

it("marks an importing project with no files as a dispatch failure", async () => {
  const { t, projectId } = await setup("importing");

  await expect(
    t.mutation(api.projects.settleImportDispatch, {
      internalKey: INTERNAL_KEY,
      projectId,
    }),
  ).resolves.toEqual({ started: false });

  const project = await t.run((ctx) => ctx.db.get("projects", projectId));
  expect(project?.importStatus).toBe("failed");
  expect(project?.importError).toBe(IMPORT_DISPATCH_FAILED);
});

it("rejects a wrong internal key", async () => {
  const { t, projectId } = await setup("importing");

  await expect(
    t.mutation(api.projects.settleImportDispatch, {
      internalKey: "wrong",
      projectId,
    }),
  ).rejects.toThrow();

  expect((await t.run((ctx) => ctx.db.get("projects", projectId)))?.importStatus).toBe(
    "importing",
  );
});

it("marks an import failed after the delay when nothing started", async () => {
  vi.useFakeTimers();
  try {
    const t = convexTest(schema, modules);
    const { projectId } = await t.mutation(api.system.createImportProject, {
      internalKey: INTERNAL_KEY,
      name: "repo",
      ownerId: "alice",
    });

    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const project = await t.run((ctx) => ctx.db.get("projects", projectId));
    expect(project?.importStatus).toBe("failed");
    expect(project?.importError).toBe(IMPORT_DISPATCH_FAILED);
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  ["has a file", async (t: ReturnType<typeof convexTest>, projectId: string) => {
    await t.run((ctx) =>
      ctx.db.insert("files", {
        projectId: projectId as never,
        name: "README.md",
        type: "file",
        updatedAt: 0,
      }),
    );
  }],
  ["has a folder", async (t: ReturnType<typeof convexTest>, projectId: string) => {
    await t.run((ctx) =>
      ctx.db.insert("files", {
        projectId: projectId as never,
        name: "src",
        type: "folder",
        updatedAt: 0,
      }),
    );
  }],
  ["already completed", async (t: ReturnType<typeof convexTest>, projectId: string) => {
    await t.run((ctx) => ctx.db.patch("projects", projectId as never, { importStatus: "completed" }));
  }],
  ["failed for its own reason", async (t: ReturnType<typeof convexTest>, projectId: string) => {
    await t.run((ctx) =>
      ctx.db.patch("projects", projectId as never, {
        importStatus: "failed",
        importError: "Couldn't find it.",
      }),
    );
  }],
  ["being deleted", async (t: ReturnType<typeof convexTest>, projectId: string) => {
    await t.run((ctx) => ctx.db.patch("projects", projectId as never, { deletingAt: 1 }));
  }],
  ["removed", async (t: ReturnType<typeof convexTest>, projectId: string) => {
    await t.run((ctx) => ctx.db.delete("projects", projectId as never));
  }],
] as const)("leaves the project alone when the delayed check finds it %s", async (_case, arrange) => {
  const { t, projectId } = await setup("importing");
  await arrange(t, projectId);

  await expect(
    t.mutation(internal.projects.failUnstartedImport, { projectId }),
  ).resolves.toBeNull();

  if (_case === "removed") return;
  const project = await t.run((ctx) => ctx.db.get("projects", projectId));
  if (_case === "has a file" || _case === "has a folder" || _case === "being deleted") {
    expect(project?.importStatus).toBe("importing");
    expect(project?.importError).toBeUndefined();
  } else if (_case === "already completed") {
    expect(project?.importStatus).toBe("completed");
  } else {
    expect(project?.importStatus).toBe("failed");
    expect(project?.importError).toBe("Couldn't find it.");
  }
});

it("keeps a dispatch failure when a later completed write arrives", async () => {
  const { t, projectId } = await setup("importing");
  await t.mutation(api.projects.settleImportDispatch, {
    internalKey: INTERNAL_KEY,
    projectId,
  });

  await expect(
    t.mutation(api.system.updateImportStatus, {
      internalKey: INTERNAL_KEY,
      projectId,
      status: "completed",
    }),
  ).resolves.toBe("refused");

  const project = await t.run((ctx) => ctx.db.get("projects", projectId));
  expect(project?.importStatus).toBe("failed");
  expect(project?.importError).toBe(IMPORT_DISPATCH_FAILED);
});

it("keeps a completed import when settle runs afterwards", async () => {
  const { t, projectId } = await setup("completed");

  await expect(
    t.mutation(api.projects.settleImportDispatch, {
      internalKey: INTERNAL_KEY,
      projectId,
    }),
  ).resolves.toEqual({ started: true });

  expect((await t.run((ctx) => ctx.db.get("projects", projectId)))?.importStatus).toBe(
    "completed",
  );
});

it("keeps the dispatch message when onFailure writes a later failure", async () => {
  const { t, projectId } = await setup("importing");
  await t.mutation(api.projects.settleImportDispatch, {
    internalKey: INTERNAL_KEY,
    projectId,
  });

  await t.mutation(api.system.updateImportStatus, {
    internalKey: INTERNAL_KEY,
    projectId,
    status: "failed",
    error: "Couldn't find it.",
  });

  const project = await t.run((ctx) => ctx.db.get("projects", projectId));
  expect(project?.importStatus).toBe("failed");
  expect(project?.importError).toBe(IMPORT_DISPATCH_FAILED);
});

it("does not fail a queued import before the delay", async () => {
  vi.useFakeTimers();
  try {
    const t = convexTest(schema, modules);
    const { projectId } = await t.mutation(api.system.createImportProject, {
      internalKey: INTERNAL_KEY,
      name: "repo",
      ownerId: "alice",
    });

    await vi.advanceTimersByTimeAsync(IMPORT_STUCK_CHECK_MS - 1);

    expect((await t.run((ctx) => ctx.db.get("projects", projectId)))?.importStatus).toBe(
      "importing",
    );
  } finally {
    vi.useRealTimers();
  }
});

it("never fails an accepted import, however long it stays empty", async () => {
  vi.useFakeTimers();
  try {
    const t = convexTest(schema, modules);
    const { projectId, dispatchCheckId } = await t.mutation(api.system.createImportProject, {
      internalKey: INTERNAL_KEY,
      name: "repo",
      ownerId: "alice",
    });
    await t.mutation(api.projects.confirmImportDispatch, {
      internalKey: INTERNAL_KEY,
      dispatchCheckId,
    });

    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const project = await t.run((ctx) => ctx.db.get("projects", projectId));
    expect(project?.importStatus).toBe("importing");
    expect(project?.importError).toBeUndefined();

    // A repository with no files still ends as completed.
    await expect(
      t.mutation(api.system.updateImportStatus, {
        internalKey: INTERNAL_KEY,
        projectId,
        status: "completed",
      }),
    ).resolves.toBeNull();
    expect((await t.run((ctx) => ctx.db.get("projects", projectId)))?.importStatus).toBe(
      "completed",
    );
  } finally {
    vi.useRealTimers();
  }
});

it.each(["already ran", "no longer exists"])("does nothing when the check to cancel %s", async (check) => {
  vi.useFakeTimers();
  try {
    const t = convexTest(schema, modules);
    const { projectId, dispatchCheckId } = await t.mutation(api.system.createImportProject, {
      internalKey: INTERNAL_KEY,
      name: "repo",
      ownerId: "alice",
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    if (check === "no longer exists") {
      await t.run((ctx) => ctx.db.delete(dispatchCheckId as never));
    }

    await expect(
      t.mutation(api.projects.confirmImportDispatch, {
        internalKey: INTERNAL_KEY,
        dispatchCheckId,
      }),
    ).resolves.toBeNull();

    const [scheduled, project] = await t.run((ctx) =>
      Promise.all([
        ctx.db.system.get("_scheduled_functions", dispatchCheckId),
        ctx.db.get("projects", projectId),
      ]),
    );
    expect(scheduled?.state.kind).toBe(check === "already ran" ? "success" : undefined);
    expect(project?.importStatus).toBe("failed");
  } finally {
    vi.useRealTimers();
  }
});

it("does not cancel the check for a wrong internal key", async () => {
  vi.useFakeTimers();
  try {
    const t = convexTest(schema, modules);
    const { projectId, dispatchCheckId } = await t.mutation(api.system.createImportProject, {
      internalKey: INTERNAL_KEY,
      name: "repo",
      ownerId: "alice",
    });
    await expect(
      t.mutation(api.projects.confirmImportDispatch, { internalKey: "wrong", dispatchCheckId }),
    ).rejects.toThrow();

    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect((await t.run((ctx) => ctx.db.get("projects", projectId)))?.importStatus).toBe("failed");
  } finally {
    vi.useRealTimers();
  }
});
