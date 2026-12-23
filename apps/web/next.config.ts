import path from 'node:path';
import type { NextConfig } from 'next';
import { workerSecurityPolicy } from './src/lib/csp';

const workspaceRoot = path.join(import.meta.dirname, '../..');

const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: workspaceRoot,
  turbopack: { root: workspaceRoot },
  poweredByHeader: false,
  // CLAUDE.md holds the rules for this repository. Both switches are needed to stop AGENTS.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
  headers: async () => [
    {
      source: '/kdf-worker.js',
      headers: [
        { key: 'content-security-policy', value: workerSecurityPolicy },
        { key: 'x-content-type-options', value: 'nosniff' },
        { key: 'cache-control', value: 'no-cache' },
      ],
    },
  ],
  // Local development only. In a deployment nginx routes /api on the same origin.
  // The port is API_PORT in the root .env, which holds secrets and is therefore not loaded here.
  rewrites: async () =>
    process.env.NODE_ENV === 'development'
      ? [{ source: '/api/:path*', destination: 'http://127.0.0.1:4100/api/:path*' }]
      : [],
};

export default config;
