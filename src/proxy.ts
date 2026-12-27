import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server';
import { type NextFetchEvent, type NextRequest, NextResponse } from 'next/server';
import { fetchQuery } from 'convex/nextjs';
import { api } from '../convex/_generated/api';
import { ownCallbackUrl } from '@/features/ai-providers/chatgpt-plan';
import { validShareToken } from '@/features/share/preview-policy';

import { ownerPreviewProject } from '@/features/projects/server/owner-preview';

import { adminOrNull } from '@/features/admin/server/require-admin';
import { SIGN_IN_URL, SIGN_UP_URL } from '@/features/auth/constants';

const isAdminPage = createRouteMatcher(['/admin(.*)']);

/** `src/app/landing`: the prerendered home page of signed-out visitors, only ever shown at `/`. */
const LANDING_PATH = '/landing';

// Routes are protected where they read data (`auth.protect()` in pages,
// `requireUserId()` in route handlers), not here. The URLs tell
// `auth.protect()` where to send signed-out visitors.
const withClerk = clerkMiddleware(
  async (auth, request) => {
    if (request.nextUrl.pathname === LANDING_PATH) return NextResponse.redirect(new URL('/', request.url), 308);
    // Page loads only: the router keeps what its own fetches return, and a kept landing page would outlive a sign-in.
    const isHomeLoad = request.nextUrl.pathname === '/' && request.headers.get('accept')?.includes('text/html');
    if (isHomeLoad && !(await auth()).userId) {
      // Prerendered pages are cacheable by default, but who is asking decides what `/` answers.
      return NextResponse.rewrite(new URL(LANDING_PATH, request.url), {
        headers: { 'Cache-Control': 'private, no-cache, no-store, max-age=0, must-revalidate' },
      });
    }
    const legacyShare = /^\/s\/([^/]+)\/?$/.exec(request.nextUrl.pathname);
    if (legacyShare) return NextResponse.redirect(new URL(`/preview/${encodeURIComponent(legacyShare[1])}`, request.url), 308);
    const previewMatch = /^\/preview\/([^/]+)\/?$/.exec(request.nextUrl.pathname);
    if (previewMatch && (!validShareToken(previewMatch[1]) || !(await fetchQuery(api.projects.getShared, { token: previewMatch[1] })))) {
      return NextResponse.rewrite(new URL('/404', request.url), { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }
    // Check before streaming so an inaccessible preview has a real HTTP 404.
    const preview = /^\/p\/([^/]+)\/preview\/?$/.exec(request.nextUrl.pathname);
    if (preview && !(await ownerPreviewProject(preview[1], await auth()))) {
      return NextResponse.rewrite(new URL('/404', request.url), { status: 404 });
    }
    // /admin is the exception, only so non-admins get a real 404 status: with
    // Cache Components the layout's `notFound()` runs after the shell has
    // streamed as a 200. The layout still checks too.
    if (isAdminPage(request) && !(await adminOrNull(await auth()))) {
      return NextResponse.rewrite(new URL('/404', request.url), { status: 404 });
    }
  },
  { signInUrl: SIGN_IN_URL, signUpUrl: SIGN_UP_URL },
);

// Without Clerk, which would start a session of its own on the other host. The route redirects, not
// this proxy: Next.js shortens a proxy's redirect to a path when it leads to the server's own address,
// and the browser would stay on 127.0.0.1.
const proxy: typeof withClerk = (request: NextRequest, event: NextFetchEvent) =>
  ownCallbackUrl(request) ? NextResponse.next() : withClerk(request, event);
export default proxy;

export const config = {
  matcher: [
    // Skip Next.js internals, Sentry's tunnel (`tunnelRoute` in next.config.ts,
    // one request per browser event) and all static files (unless found in search params)
    '/((?!_next|api/inngest|api/bot-events|monitoring$|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|webm|mp4|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    // Always run for API routes, except /api/inngest: Inngest signs its own
    // calls (serve() verifies INNGEST_SIGNING_KEY), so skipping Clerk saves a
    // middleware run per step. /api/bot-events checks a bot's own secret, which
    // comes as a bearer token that Clerk would read as one of its sessions.
    '/(api(?!/inngest|/bot-events)|trpc)(.*)',
  ],
};
