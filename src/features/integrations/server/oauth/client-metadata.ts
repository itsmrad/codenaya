/** Where the client metadata document is served. Must match the route's file location. */
const CLIENT_METADATA_PATH = "/api/integrations/oauth/client-metadata";

/**
 * The URL that names Codenaya to an authorization server which reads client
 * metadata documents, used as the `client_id`. Undefined outside production
 * and without https: the server has to fetch it, and a preview deployment's
 * address changes, so those register a client each time.
 */
export const clientMetadataUrl = (redirectUri: string) => {
  const { protocol, origin } = new URL(redirectUri);
  return process.env.VERCEL_ENV === "production" && protocol === "https:" ? `${origin}${CLIENT_METADATA_PATH}` : undefined;
};
