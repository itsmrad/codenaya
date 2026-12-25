import { connection } from "next/server";

import { clientMetadataUrl } from "@/features/integrations/server/oauth/client-metadata";
import { clientMetadataFor } from "@/features/integrations/server/oauth/flow";
import { resolveRedirectUri } from "@/features/integrations/server/oauth/redirect-uri";

/**
 * GET /api/integrations/oauth/client-metadata
 *
 * Who Codenaya is, for authorization servers that take a URL as the client id
 * (OAuth Client ID Metadata Document). Public: it holds what a client
 * registration would send. Production only, as `clientMetadataUrl` says, and
 * served whether or not OAUTH_CLIENT_METADATA is on: connections made with it need it.
 */
export async function GET() {
  // Read when asked, not at build time.
  await connection();
  const redirect = resolveRedirectUri();
  const clientId = redirect.ok && clientMetadataUrl(redirect.redirectUri);
  if (!clientId) return new Response(null, { status: 404 });

  const { origin } = new URL(clientId);
  return Response.json(
    {
      ...clientMetadataFor(redirect.redirectUri),
      client_id: clientId,
      // A PNG far under 100 KB, which some servers ask for.
      logo_uri: `${origin}/apple-icon.png`,
    },
    { headers: { "Cache-Control": "public, max-age=3600" } },
  );
}
