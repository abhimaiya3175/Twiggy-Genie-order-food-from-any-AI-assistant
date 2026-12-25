import next from "eslint-config-next/core-web-vitals";
export default [
  ...next,
  { settings: { next: { rootDir: "apps/web/" } } },
  { ignores: ["**/.next/**", "**/next-env.d.ts"] },
];
