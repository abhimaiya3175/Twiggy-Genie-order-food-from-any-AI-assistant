const nextConfig = {
  allowedDevOrigins: ["127.0.0.1"],
  devIndicators: false,
  async rewrites() {
    const gateway = new URL(
      process.env.GATEWAY_PUBLIC_URL || "http://127.0.0.1:4100",
    );
    if (
      gateway.username ||
      gateway.password ||
      (gateway.protocol !== "https:" && gateway.hostname !== "127.0.0.1") ||
      (process.env.VERCEL && gateway.protocol !== "https:")
    )
      throw Error("Invalid GATEWAY_PUBLIC_URL");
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
