import { api } from "../../convex/_generated/api";
import { ALICE, type App, expect, KEY, test } from "../harness";

const SEALED = { kekProvider: "local", kekKeyId: "k", wrappedDek: "w", ciphertext: "c", iv: "i", authTag: "a" };

const connect = ({ t, projectId }: App) =>
  t.mutation(api.system.createUserConnection, {
    internalKey: KEY, userId: ALICE, projectId, providerId: "context7", label: "Context7", authMode: "api_key",
    serverUrl: "https://mcp.context7.com/mcp", credentialRef: "ref", maskedPreview: "good...key", scopes: [], ...SEALED,
  });

test("connect a service with an API key, after a refused one", async ({ app }) => {
  const { page, t, projectId } = app;
  const connectPath = "/api/integrations/connect";
  // As the route does: a key is stored only after the service took it.
  app.routes[connectPath] = async ({ apiKey }: { apiKey: string }) => {
    if (apiKey !== "good-key") return Response.json({ ok: false, error: "HTTP 401", kind: "unauthorized" }, { status: 400 });
    const { projectConnectionId } = await connect(app);
    return { ok: true, linkedToProject: true, projectConnectionId, provider: { id: "context7", displayName: "Context7" }, toolCount: 1, truncated: false, tools: [{ name: "get-docs" }] };
  };
  const rows = () => t.run(async (ctx) => ({
    connections: await ctx.db.query("userConnections").collect(),
    links: await ctx.db.query("projectConnections").collect(),
  }));

  await app.open();
  await app.press("Integrations");
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Search integrations").fill("context7");
  await dialog.getByRole("button", { name: "Connect Context7" }).click();
  const key = dialog.getByLabel("API key", { exact: true });
  const send = dialog.getByRole("button", { name: "Connect", exact: true });

  await send.click();
  await expect(dialog.getByText("An API key is required")).toBeVisible();
  expect(app.posts.filter(({ path }) => path === connectPath)).toEqual([]);

  await key.fill("bad-key");
  await send.click();
  const refused = dialog.getByText("The provider rejected that credential.");
  await expect(refused, "said in the form, not in a corner").toBeVisible();
  await expect(key, "the form stays, to try another key").toHaveAttribute("aria-invalid", "true");
  await app.look("connect-refused");
  expect(await rows()).toEqual({ connections: [], links: [] });

  await key.fill("good-key");
  await expect(refused).toHaveCount(0);
  await send.click();
  await expect(page.getByText("Connected Context7 to this project with read-only access")).toBeVisible();
  await app.refresh();
  await expect(dialog.getByRole("button", { name: "Remove Context7 connection" }).first()).toBeVisible();
  await expect(key).toHaveCount(0);
  expect(await rows()).toMatchObject({ connections: [{ providerId: "context7", userId: ALICE }], links: [{ projectId, readOnly: true }] });
  expect(app.posts.filter(({ path }) => path === connectPath).map(({ body }) => body)).toMatchObject([
    { providerId: "context7", projectId, apiKey: "bad-key" },
    { providerId: "context7", projectId, apiKey: "good-key" },
  ]);
});

test("approve one request of the agent, deny the next, and miss a third", async ({ app }) => {
  const { page, t, projectId } = app;
  const projectConnectionId = (await connect(app)).projectConnectionId!;
  await app.message("user", "Tidy up my tickets");
  const messageId = await app.message("assistant", "", { status: "processing" });
  const ask = (toolName: string, expiresAt = Date.now() + 600_000) =>
    t.mutation(api.system.createMcpApproval, {
      internalKey: KEY, projectId, messageId, projectConnectionId, providerId: "context7", toolName, argsPreview: `{"ticket":"${toolName}-7"}`, expiresAt,
    });
  const answers = () => t.run(async (ctx) =>
    Object.fromEntries((await ctx.db.query("mcpApprovals").collect()).map(({ toolName, status }) => [toolName, status])));
  const card = (toolName: string) => page.getByRole("region", { name: `Approval required for Context7 tool ${toolName}` });

  await ask("close_ticket");
  await app.open();
  await expect(card("close_ticket").getByText('{"ticket":"close_ticket-7"}')).toBeVisible();
  await card("close_ticket").getByRole("button", { name: "Approve and run close_ticket" }).click();
  await expect(page.getByText("Approved close_ticket — the agent will run it now")).toBeVisible();
  await expect(card("close_ticket")).toHaveCount(0);

  await ask("delete_ticket");
  await app.refresh();
  await card("delete_ticket").getByRole("button", { name: "Deny delete_ticket" }).click();
  await expect(page.getByText("Denied delete_ticket")).toBeVisible();
  await expect(card("delete_ticket")).toHaveCount(0);

  await ask("move_ticket", Date.now() + 3_000);
  await app.refresh();
  await expect(card("move_ticket").getByText("This request expired and the agent stopped waiting.")).toBeVisible();
  await expect(card("move_ticket").getByRole("button")).toHaveCount(0);
  expect(await answers()).toEqual({ close_ticket: "approved", delete_ticket: "denied", move_ticket: "pending" });
});
