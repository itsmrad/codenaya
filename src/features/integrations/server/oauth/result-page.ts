/**
 * Minimal self-closing page that reports the outcome to the opener.
 *
 * The `postMessage` target origin is the popup's own `location.origin`, never
 * `*`, so the result cannot be read by another window. It is read in the browser
 * rather than from `request.url`, which under `next dev` is `0.0.0.0` and never
 * matches the opener.
 *
 * `message` can carry provider-supplied text, so it is HTML-escaped for the page
 * and, in the script, JSON-encoded with `<`, `>`, `&`, U+2028 and U+2029 escaped:
 * plain `JSON.stringify` would let `</script>` close the block (#222).
 */
export function resultPage(status: "success" | "error", message: string): Response {
  const payload = JSON.stringify({
    source: "codenaya-oauth",
    status,
    message,
  }).replace(
    /[<>&\u2028\u2029]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${status === "success" ? "Connected" : "Connection failed"}</title>
<style>
  body { font-family: ui-sans-serif, system-ui, sans-serif; display: grid; place-items: center;
         min-height: 100vh; margin: 0; background: #0b0b0c; color: #e8e8ea; }
  main { max-width: 28rem; padding: 2rem; text-align: center; }
  h1 { font-size: 1rem; margin: 0 0 .5rem; }
  p { font-size: .8125rem; color: #a1a1aa; margin: 0; line-height: 1.5; }
</style>
</head>
<body>
<main>
  <h1>${status === "success" ? "Connected" : "Connection failed"}</h1>
  <p>${message.replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[c] as string)}</p>
</main>
<script>
  try {
    if (window.opener) {
      window.opener.postMessage(${payload}, window.location.origin);
    }
  } catch (e) {}
  setTimeout(function () { window.close(); }, ${status === "success" ? 600 : 4000});
</script>
</body>
</html>`;

  return new Response(html, {
    status: status === "success" ? 200 : 400,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      // Nothing here should ever be cached: it carries flow-specific results.
      "Cache-Control": "no-store",
    },
  });
}
