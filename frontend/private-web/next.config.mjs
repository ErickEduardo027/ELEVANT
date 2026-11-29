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
  // The licence of each vendored 3D model is a file named LICENSE with no extension (the name the GPL notices and the
  // models' own glTF copyright point to): served as plain text, it opens in the tab the credits dialog links it from,
  // instead of downloading as application/octet-stream under the proxy's nosniff (TRA-10, QA of 2026-11-28).
  async headers() {
    return [
      { source: '/models/aircraft/:icao/LICENSE', headers: [{ key: 'Content-Type', value: 'text/plain; charset=utf-8' }] },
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
