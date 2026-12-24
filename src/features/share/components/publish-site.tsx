"use client";

import { useEffect, useId, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { formatDistanceToNow } from "date-fns";
import { CopyIcon, ExternalLinkIcon, LoaderIcon } from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useEnvVars } from "@/features/integrations/hooks/use-integrations";
import { useProject } from "@/features/projects/hooks/use-projects";
import { SecurityScanDialog } from "@/features/security/components/security-scan-dialog";
import type { SecurityGateState } from "@/features/security/hooks/use-security-gate";
import { copyToClipboard } from "@/lib/clipboard";

import { hostingFailureMessage } from "../hosting-failures";
import type { AcceptedFindings, ShareFinding } from "../share-findings";
import { SITE_NAME_MAX_LENGTH, siteNameFrom } from "../site-name";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

const TOKENS_URL = "https://vercel.com/account/tokens";
const POLL_MS = 5_000;
/** The route may run 300 s; past this its server is gone. The same limit as in convex/hosting.ts. */
const SENDING_LIMIT_MS = 6 * 60_000;
/** Asking again can help with these; any other answer stays the same. */
const TEMPORARY = new Set(["host_unreachable", "host_limit", "internal"]);

type Hosting = (typeof api.hosting.get)["_returnType"];
type Site = NonNullable<Hosting["site"]>;
type Reply = { error?: string; code?: string; findings?: ShareFinding[]; teams?: { id: string; name: string }[] };

/** Our route's answer. A lost connection or a crash page reads as an error too. */
const post = async (route: "connect" | "publish" | "status", body: object): Promise<Reply> => {
  try {
    const response = await fetch(`/api/hosting/${route}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const reply: Reply = await response.json().catch(() => ({}));
    return response.ok || reply.error ? reply : { error: hostingFailureMessage("internal"), code: "internal" };
  } catch {
    return { error: "Couldn't reach Codenaya. See if you are online.", code: "internal" };
  }
};

const externalLink = "inline-flex items-center gap-1 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

const ExternalLink = ({ href, children }: { href: string; children: React.ReactNode }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" className={externalLink}>
    <span className="break-all">{children}</span>
    <ExternalLinkIcon aria-hidden="true" className="size-3 shrink-0" />
  </a>
);

const ErrorAlert = ({ children }: { children: React.ReactNode }) => (
  <Alert variant="destructive"><AlertDescription>{children}</AlertDescription></Alert>
);

/** Asks for the user's own Vercel token, and for the team when there are several. */
const ConnectForm = () => {
  const id = useId();
  const [token, setToken] = useState("");
  const [teams, setTeams] = useState<{ id: string; name: string }[]>([]);
  const [teamId, setTeamId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const connect = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    const reply = await post("connect", { token: token.trim(), ...(teamId ? { teamId } : {}) });
    setSaving(false);
    if (reply.error) setError(reply.error);
    else if (reply.teams) {
      setTeams(reply.teams);
      setTeamId(reply.teams[0].id);
    }
  };

  return (
    <form onSubmit={connect} className="flex flex-col gap-5">
      <Field>
        <FieldLabel htmlFor={`${id}-token`}>Vercel access token</FieldLabel>
        <Input
          id={`${id}-token`}
          type="password"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={token}
          disabled={saving}
          onChange={(event) => { setToken(event.target.value); setTeams([]); setTeamId(""); }}
        />
        <FieldDescription>
          Create one on <ExternalLink href={TOKENS_URL}>Vercel&apos;s token page</ExternalLink>. We test it, then keep it encrypted.
          A Vercel account is yours: its plan, limits and costs are between you and Vercel.
        </FieldDescription>
      </Field>
      {teams.length > 0 && (
        <Field>
          <FieldLabel htmlFor={`${id}-team`}>Team to publish to</FieldLabel>
          <Select value={teamId} onValueChange={setTeamId} disabled={saving}>
            <SelectTrigger id={`${id}-team`} className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              {teams.map((team) => <SelectItem key={team.id} value={team.id}>{team.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>
      )}
      {error && <ErrorAlert>{error}</ErrorAlert>}
      <Button type="submit" disabled={saving || !token.trim()}>{saving ? "Connecting…" : "Connect Vercel"}</Button>
    </form>
  );
};

/** What the last publish did, and where visitors find the site. */
const SiteState = ({ site }: { site: Site }) => {
  const [now] = useState(() => Date.now());
  const working = site.state === "building" || (site.state === "sending" && now - site.startedAt < SENDING_LIMIT_MS);
  const failed = !working && site.state !== "ready";
  return (
    <div className="flex flex-col gap-3">
      {site.live && (
        <div className="flex items-center gap-2 rounded-md border px-3 py-2.5">
          <div className="min-w-0 flex-1 text-sm">
            <ExternalLink href={site.live.address}>{site.live.address.replace("https://", "")}</ExternalLink>
            <p className="text-xs text-muted-foreground">
              Online. Last updated {formatDistanceToNow(site.live.at, { addSuffix: true })}.
            </p>
          </div>
          <Button size="icon-sm" variant="ghost" aria-label="Copy address" title="Copy address"
            onClick={() => void copyToClipboard(site.live!.address, "Address copied")}>
            <CopyIcon aria-hidden="true" />
          </Button>
        </div>
      )}
      <div role="status" className="text-sm empty:hidden">
        {working && (
          <p className="flex items-center gap-2">
            <LoaderIcon aria-hidden="true" className="size-4 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none" />
            {site.state === "sending" ? "Sending your app to Vercel…" : "Vercel is building your app. This often takes one to three minutes."}
          </p>
        )}
      </div>
      {failed && (
        <ErrorAlert>
          <p>
            {hostingFailureMessage(site.errorCode)}.
            {site.live && " Visitors still see the version before."}
          </p>
        </ErrorAlert>
      )}
      {site.logUrl && (working || failed) && (
        <p className="text-xs text-muted-foreground"><ExternalLink href={site.logUrl}>Open the build log in Vercel</ExternalLink></p>
      )}
    </div>
  );
};

const Names = ({ keys }: { keys: string[] }) => (
  <span className="font-mono text-xs break-all">{keys.join(", ")}</span>
);

/** Shows what goes public, then publishes or updates the site. */
const PublishForm = ({ projectId, site }: { projectId: Id<"projects">; site: Site | null }) => {
  const id = useId();
  const project = useProject(projectId);
  const variables = useEnvVars(projectId);
  const [typedName, setName] = useState<string | null>(null);
  const [chosenSecrets, setSendSecrets] = useState<boolean | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [refusal, setRefusal] = useState<Reply | null>(null);
  const [review, setReview] = useState<SecurityGateState | null>(null);

  const isNew = !site?.inThisAccount;
  const name = typedName ?? siteNameFrom(project?.name ?? "");
  const publicKeys = variables?.filter(({ visibility }) => visibility === "public").map(({ key }) => key) ?? [];
  const secretKeys = variables?.filter(({ visibility }) => visibility === "secret").map(({ key }) => key) ?? [];
  const sendSecrets = chosenSecrets ?? site?.sendsSecrets ?? false;
  const building = site?.state === "building";

  const publish = async (accepted?: AcceptedFindings) => {
    setPublishing(true);
    setRefusal(null);
    const reply = await post("publish", {
      projectId, sendSecrets: sendSecrets && secretKeys.length > 0,
      ...(isNew ? { name } : {}),
      ...(accepted ? { acceptedFindings: accepted } : {}),
    });
    setPublishing(false);
    if (reply.code === "secrets_found" || reply.code === "scan_too_large") {
      const tooLarge = reply.code === "scan_too_large";
      const findings = reply.findings ?? [];
      setReview({
        projectId, findings, failed: tooLarge,
        ...(tooLarge ? { title: "Project too large to check" } : {}),
        description: tooLarge
          ? "This project is too large to check for exposed keys, so look for them yourself before you put it online."
          : "Anyone who opens your site may be able to read these. Fix them before you put it online.",
        // Only what was shown is accepted; anything newer opens the window again.
        proceed: () => publish({
          ids: [...new Set([...(accepted?.ids ?? []), ...findings.map(({ id }) => id)])],
          tooLarge: tooLarge || accepted?.tooLarge === true,
        }),
      });
    } else if (reply.error) setRefusal(reply);
  };
  // Recorded on the site too when it failed halfway; that one is shown with the site.
  const error = site?.state === "failed" && site.errorCode === refusal?.code ? undefined : refusal?.error;

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => { event.preventDefault(); void publish(); }}
    >
      <SecurityScanDialog pending={review} onDismiss={() => setReview(null)} />
      {isNew && (
        <Field>
          <FieldLabel htmlFor={`${id}-name`}>Name in the address</FieldLabel>
          <div className="flex items-center gap-2">
            <Input
              id={`${id}-name`}
              value={name}
              maxLength={SITE_NAME_MAX_LENGTH}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              disabled={publishing}
              aria-describedby={`${id}-name-help`}
              onChange={(event) => setName(event.target.value.toLowerCase())}
            />
            <span className="shrink-0 text-sm text-muted-foreground">.vercel.app</span>
          </div>
          <FieldDescription id={`${id}-name-help`}>
            If somebody else has this address, Vercel adds a few letters to it. You see the final one here.
          </FieldDescription>
        </Field>
      )}

      <section aria-labelledby={`${id}-public`} className="flex flex-col gap-2 rounded-md border bg-muted/30 px-4 py-3 text-sm">
        <h3 id={`${id}-public`} className="font-medium">What goes public</h3>
        <ul className="flex list-disc flex-col gap-1.5 pl-4 text-muted-foreground">
          <li>The running app, as your files are now. Anyone on the internet can open it.</li>
          {publicKeys.length > 0 && <li>The values of your public variables: <Names keys={publicKeys} /></li>}
          <li>Not your code, chats or <code>.env</code> files. Your code goes to your own Vercel account to be built there.</li>
        </ul>
      </section>

      {secretKeys.length > 0 && (
        <Field orientation="horizontal">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <FieldLabel htmlFor={`${id}-secrets`}>Copy secret variables to Vercel</FieldLabel>
            <FieldDescription>
              Your app&apos;s server can use them there, visitors can&apos;t see them. Without them, features that need them won&apos;t work:{" "}
              <Names keys={secretKeys} />
            </FieldDescription>
          </div>
          <Switch id={`${id}-secrets`} checked={sendSecrets} disabled={publishing} onCheckedChange={setSendSecrets} />
        </Field>
      )}

      {error && <ErrorAlert>{error}</ErrorAlert>}
      <Button type="submit" disabled={publishing || building || !project || !variables || (isNew && !name)}>
        {publishing ? "Checking and sending…" : isNew ? "Publish" : "Publish update"}
      </Button>
    </form>
  );
};

const DomainHelp = ({ name }: { name: string }) => (
  <details className="text-sm">
    <summary className="cursor-pointer font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Use your own domain</summary>
    <ol className="mt-2 flex list-decimal flex-col gap-1.5 pl-5 text-muted-foreground">
      <li>Open the project <span className="font-mono text-xs break-all">{name}</span> in Vercel, then <b>Settings</b> and <b>Domains</b>.</li>
      <li>Add your domain. Vercel shows one or two DNS records.</li>
      <li>Enter these records where you bought the domain. It can take a few hours until they work everywhere.</li>
      <li>Publish an update here. The address above then changes to your domain.</li>
    </ol>
    <p className="mt-2 text-muted-foreground">To take the site offline, delete that project in Vercel.</p>
  </details>
);

/** The window's content. Exported for its tests. */
export const PublishSitePanel = ({ projectId }: { projectId: Id<"projects"> }) => {
  const hosting = useQuery(api.hosting.get, { projectId });
  const disconnect = useMutation(api.hosting.disconnect);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const site = hosting?.site ?? null;
  const connected = Boolean(hosting?.account);
  const building = site?.state === "building" && connected;

  useEffect(() => {
    if (!building) return;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const ask = async () => {
      const { code, error } = await post("status", { projectId });
      if (stopped) return;
      const giveUp = error !== undefined && !(code && TEMPORARY.has(code));
      setStatusError(giveUp ? error : null);
      if (!giveUp) timer = setTimeout(ask, POLL_MS);
    };
    timer = setTimeout(ask, POLL_MS);
    return () => { stopped = true; clearTimeout(timer); };
  }, [building, projectId]);

  if (!hosting) return <p role="status" className="text-sm text-muted-foreground">Loading…</p>;

  const forgetAccount = async () => {
    setChanging(true);
    try { await disconnect({}); }
    catch { toast.error("Couldn't disconnect Vercel. Try again."); }
    finally { setChanging(false); }
  };

  return (
    <div className="flex min-w-0 flex-col gap-5">
      {site && <SiteState key={site.startedAt} site={site} />}
      {building && statusError && <ErrorAlert>{statusError}</ErrorAlert>}
      {hosting.account ? (
        <>
          {site?.live && !site.inThisAccount && (
            <p className="text-sm text-muted-foreground">
              This site is in another Vercel account and stays online there. Publishing now makes a new one in {hosting.account.accountName}.
            </p>
          )}
          <PublishForm projectId={projectId} site={site} />
          {site?.inThisAccount && site.hostProjectName && <DomainHelp name={site.hostProjectName} />}
          <div className="flex items-center justify-between gap-3 border-t pt-4 text-xs text-muted-foreground">
            <span className="min-w-0 break-words">
              Vercel account: {hosting.account.accountName} ({hosting.account.maskedPreview})
            </span>
            <Button size="sm" variant="ghost" disabled={changing} onClick={() => void forgetAccount()}>Disconnect</Button>
          </div>
        </>
      ) : <ConnectForm />}
    </div>
  );
};

/** The way into publishing from the Share menu. */
export const PublishSiteRow = ({ projectId }: { projectId: Id<"projects"> }) => (
  <Dialog>
    <div className="flex items-center justify-between gap-3 text-sm">
      <span>
        <span className="block font-medium">Your own web address</span>
        <span className="block text-xs text-muted-foreground">Run this app for real visitors, in your Vercel account.</span>
      </span>
      <DialogTrigger asChild><Button size="sm" variant="outline">Open</Button></DialogTrigger>
    </div>
    <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>Put your app on the internet</DialogTitle>
        <DialogDescription>
          Your app runs in your own Vercel account, at its own address, also when Codenaya is closed.
        </DialogDescription>
      </DialogHeader>
      <PublishSitePanel projectId={projectId} />
    </DialogContent>
  </Dialog>
);
