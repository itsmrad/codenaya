"use client";

/** A page of the harness's own that fails in the browser, to show the error page. */
export default function Broken() {
  if (typeof window !== "undefined") throw new Error("broken on purpose");
  return null;
}
