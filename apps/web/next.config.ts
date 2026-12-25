const nextConfig = {
  allowedDevOrigins: ["127.0.0.1"],
  devIndicators: false,
  async rewrites() {
    const value =
      process.env.GATEWAY_PUBLIC_URL?.trim() ||
      (process.env.VERCEL ? "" : "http://127.0.0.1:4100");
    // Railway's dashboard may copy just the generated hostname.
    const url = /^[a-z0-9-]+\.up\.railway\.app\/?$/i.test(value)
      ? "https://" + value
      : value;
    const gateway = URL.parse(url);
    const local =
      !process.env.VERCEL &&
      gateway?.hostname === "127.0.0.1" &&
      gateway.protocol === "http:";
    if (
      !gateway ||
      (!local && !/^https:\/\//i.test(url)) ||
      gateway.username ||
      gateway.password ||
      gateway.pathname !== "/" ||
      gateway.search ||
      gateway.hash ||
      gateway.hostname.endsWith(".railway.internal") ||
      (process.env.VERCEL &&
        ["localhost", "127.0.0.1", "[::1]"].includes(gateway.hostname))
    )
      throw Error(
        "Set GATEWAY_PUBLIC_URL to the public HTTPS origin of the Railway gateway. Include https:// and omit credentials, paths and query parameters.",
      );
    return [
      { source: "/api/:path*", destination: gateway.origin + "/api/:path*" },
      { source: "/mcp", destination: gateway.origin + "/mcp" },
    ];
  },
  experimental: { cpus: 2 },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Frame-Options", value: "DENY" },
        ],
      },
    ];
  },
};
export default nextConfig;
