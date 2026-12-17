import type { NextConfig } from 'next';
const csp = ["default-src 'self'", `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''}`, "style-src 'self' 'unsafe-inline'", `img-src 'self' data: blob:${process.env.MAP_TILE_URL ? ' ' + new URL(process.env.MAP_TILE_URL.replace(/\{[^}]+\}/g, '0')).origin : ''}`, "font-src 'self' data:", "connect-src 'self'", "media-src 'self' blob:", "worker-src 'self' blob:", `frame-src 'self' https://www.paytr.com${process.env.PAYTR_URL ? ' ' + new URL(process.env.PAYTR_URL).origin : ''}`, "frame-ancestors 'self'", "base-uri 'self'", "form-action 'self'", "object-src 'none'"].join('; ');
const config: NextConfig = {
  output: process.env.STANDALONE === '1' ? 'standalone' : undefined,
  poweredByHeader: false,
  serverExternalPackages: ['@electric-sql/pglite', 'pg', 'sharp', 'web-push', 'nodemailer'],
  outputFileTracingIncludes: { '/**': ['./db/migrations/**'] },
  experimental: { serverActions: { bodySizeLimit: '24mb' } },
  async headers() {
    return [{ source: '/:path*', headers: [
      { key: 'Content-Security-Policy', value: csp }, { key: 'X-Content-Type-Options', value: 'nosniff' }, { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), geolocation=(self)' }, { key: 'Strict-Transport-Security', value: 'max-age=31536000' } ] }];
  },
};
export default config;
