import type { MetadataRoute } from "next";

/** Lets Rally be added to a home screen. iPhones only allow alerts after that. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Rally",
    short_name: "Rally",
    description: "Turn a want into a real activity.",
    start_url: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#2563eb",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
