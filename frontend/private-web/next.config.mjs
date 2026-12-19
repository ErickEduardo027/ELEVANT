import { fileURLToPath } from 'node:url';

const monorepoRoot = fileURLToPath(new URL('../../', import.meta.url));
const deploymentId = process.env.ELEVANT_DEPLOYMENT_ID;
if (deploymentId !== undefined && !/^[0-9a-f]{40}$/.test(deploymentId)) {
  throw new Error('ELEVANT_DEPLOYMENT_ID must be a canonical source commit.');
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  outputFileTracingRoot: monorepoRoot,
  deploymentId,
  generateBuildId: async () => deploymentId ?? 'local-development',
  poweredByHeader: false,
  reactStrictMode: true,
  trailingSlash: false,
  images: { unoptimized: true },
  transpilePackages: ['@elevant/api-client'],
  turbopack: { root: monorepoRoot },
  // /models (the 3D models, their notices and the livery logos) is static data the proxy does not run on (proxy.js
  // matcher), so its headers are set here. Next applies every rule whose source matches, in this order, and for the
  // same header the last rule wins: the hashed GLB rule goes after the general one. That holds only while a header is
  // spelled the same in every rule (Next gathers the values by their exact name before it sets them). A value never
  // names its rule's parameters (:path, :icao, :file), which Next would replace with the path's.
  // src/config/nextConfig.test.js runs these rules through Next's own matcher.
  async headers() {
    return [
      // Revalidated on every use (no-cache: the ETag answers 304), never sniffed, read only by this origin, inert if
      // opened (a policy that blocks everything, sandboxed and never framed). A browser ignores the policy served with
      // an SVG it loads as an image (Chrome; Firefox since version 77), so the logos on the fins keep their styles.
      {
        source: '/models/:path*',
        headers: [
          { key: 'Cache-Control', value: 'no-cache' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
          { key: 'Content-Security-Policy', value: "default-src 'none'; frame-ancestors 'none'; sandbox" },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
      // The licence of each vendored 3D model is a file named LICENSE with no extension (the name the GPL notices and
      // the models' own glTF copyright point to): served as plain text, it opens in the tab the credits dialog links it
      // from, instead of downloading as application/octet-stream under nosniff (TRA-10, QA of 2026-11-28).
      { source: '/models/aircraft/:icao/LICENSE', headers: [{ key: 'Content-Type', value: 'text/plain; charset=utf-8' }] },
      // A GLB of the model contract v2 is named by its content (l1|l2.<first 12 hex digits of its SHA-256>.glb,
      // aircraft/modelContract.js: MODEL_FILE_PATTERN): a name never holds other bytes, so the browser keeps it a year
      // without asking again. Its type is compressible, so Next compresses it (a v1 .bin, application/octet-stream, is
      // not). A name with no file behind it still gets Next's 404, which is never stored (no-store).
      {
        source: '/models/aircraft/:icao/:file(l[12]\\.[0-9a-f]{12}\\.glb)',
        headers: [
          { key: 'Content-Type', value: 'model/gltf-binary' },
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        ],
      },
    ];
  },
  async redirects() {
    return [
      { source: '/index.html', destination: '/login', permanent: true },
      { source: '/dashboard.html', destination: '/admin-occ/dashboard', permanent: true },
      { source: '/contracts.html', destination: '/contratos', permanent: true },
      { source: '/finance.html', destination: '/finanzas', permanent: true },
    ];
  },
};

export default nextConfig;
