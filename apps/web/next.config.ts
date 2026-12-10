import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  transpilePackages: ["@cedt-hub/db", "@cedt-hub/connectors"],
  // Group invite links carry a token in the URL; it must not leak through the Referer header.
  async headers() {
    return [
      {
        source: "/community/groups/join",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
    ];
  },
};

export default nextConfig;
