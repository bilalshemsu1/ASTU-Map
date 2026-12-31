import { defineCloudflareConfig } from "@opennextjs/cloudflare";

export default {
  ...defineCloudflareConfig({}),
  // Avoid `npm run build` recursion: this script is called by `npm run build`.
  buildCommand: "next build",
};
