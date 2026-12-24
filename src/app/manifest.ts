import type { MetadataRoute } from "next";

/** iPhones and iPads allow alerts only for a site on the Home Screen that opens in its own window (ADR 0021). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Codenaya",
    short_name: "Codenaya",
    start_url: "/",
    display: "standalone",
    background_color: "#fbfcfd",
    theme_color: "#fbfcfd",
    icons: [{ src: "/apple-icon.png", sizes: "180x180", type: "image/png" }],
  };
}
