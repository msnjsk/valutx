import path from 'node:path';
import type { NextConfig } from 'next';
import { serviceWorkerPolicy, workerSecurityPolicy } from './src/lib/csp';

const workspaceRoot = path.join(import.meta.dirname, '../..');

const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: workspaceRoot,
  turbopack: { root: workspaceRoot },
  poweredByHeader: false,
  // CLAUDE.md holds the rules for this repository. Both switches are needed to stop AGENTS.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
  headers: async () =>
    [
      ['/kdf-worker.js', workerSecurityPolicy] as const,
      ['/sw.js', serviceWorkerPolicy] as const,
    ].map(([source, value]) => ({
      source,
      headers: [
        { key: 'content-security-policy', value },
        { key: 'x-content-type-options', value: 'nosniff' },
        { key: 'cache-control', value: 'no-cache' },
      ],
    })),
  // Local development only. In a deployment nginx routes /api on the same origin.
  // The port is API_PORT in the root .env, which holds secrets and is therefore not loaded here.
  rewrites: async () =>
    process.env.NODE_ENV === 'development'
      ? [{ source: '/api/:path*', destination: 'http://127.0.0.1:4100/api/:path*' }]
      : [],
  // Local development only. The API accepts changes from one origin, and to a browser `localhost` is
  // another one: pages would load there, but signing in would fail. Not for /api, which must answer
  // such requests with a refusal.
  redirects: async () =>
    process.env.NODE_ENV === 'development'
      ? [
          {
            source: '/:path((?!api/|_next/).*)',
            has: [{ type: 'host', value: 'localhost' }],
            destination: 'http://127.0.0.1:3100/:path',
            permanent: false,
          },
        ]
      : [],
};

export default config;
