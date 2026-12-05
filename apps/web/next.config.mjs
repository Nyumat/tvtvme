/** @type {import('next').NextConfig} */
// assetPrefix must only point at the CDN in production builds. In dev, pointing
// at cdn.tvtvme.com loads prod chunk hashes and breaks HMR/static assets.
const CDN_ORIGIN = (
  process.env.NODE_ENV === "production"
    ? (process.env.NEXT_PUBLIC_CDN_ORIGIN ?? "https://cdn.tvtvme.com")
    : ""
).replace(/\/$/, "");

const nextConfig = {
  cacheComponents: true,
  // Next treats http://127.0.0.1 as a different origin from localhost and
  // answers the dev HMR socket with 403. The page then stays an SSR shell
  // and the hero Play button never hydrates.
  allowedDevOrigins: ["127.0.0.1"],
  // App Router defaults `reactStrictMode` to true. In dev that double-invokes
  // effects, which fires duplicate network requests (AniList adult hint,
  // user-settings PATCH, aborted video fetches). Effects are dev-only, so
  // disabling it does not change production behavior.
  reactStrictMode: false,
  reactCompiler: {
    compilationMode: "annotation",
    panicThreshold: "none",
  },
  assetPrefix: CDN_ORIGIN || undefined,
  env: {
    NEXT_PUBLIC_CDN_ORIGIN: CDN_ORIGIN,
  },
  output: "standalone",
  outputFileTracingIncludes: {
    "/api/scrape": ["./node_modules/undici/**/*"],
    "/api/scrape/anime": ["./node_modules/undici/**/*"],
    "/api/scrape/dolby/\\[asset\\]": ["./node_modules/@ffmpeg/core/dist/umd/*"],
  },
  redirects: async () => {
    return [
      {
        source: "/home",
        destination: "/",
        permanent: true,
      },
      {
        source: "/movie",
        destination: "/movies",
        permanent: true,
      },
      {
        source: "/tv",
        destination: "/tvshows",
        permanent: true,
      },
      {
        source: "/movi-player-sw.js",
        destination: "/player-sw.js",
        permanent: true,
      },
    ];
  },
  headers: async () => {
    const isDev = process.env.NODE_ENV !== "production";
    const playerAssetCache = isDev
      ? {
          key: "Cache-Control",
          value: "no-cache, must-revalidate",
        }
      : {
          key: "Cache-Control",
          value: "public, max-age=31536000, immutable",
        };
    const immutablePublicAsset = {
      key: "Cache-Control",
      value: "public, max-age=31536000, immutable",
    };
    const longLivedPublicAsset = {
      key: "Cache-Control",
      value: "public, max-age=86400, stale-while-revalidate=604800",
    };

    const securityHeaders = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      {
        key: "Referrer-Policy",
        value: "strict-origin-when-cross-origin",
      },
      { key: "X-Frame-Options", value: "SAMEORIGIN" },
      {
        key: "Content-Security-Policy",
        value: "frame-ancestors 'self'",
      },
    ];

    return [
      {
        source: "/",
        headers: securityHeaders,
      },
      {
        source: "/:path*",
        headers: securityHeaders,
      },
      {
        source: "/vendor/player/:path*",
        headers: [playerAssetCache],
      },
      {
        source: "/vendor/movi-player/:path*",
        headers: [playerAssetCache],
      },
      {
        source: "/movie-banner.webp",
        headers: [immutablePublicAsset],
      },
      {
        source: "/ascii-art-21st.webm",
        headers: [longLivedPublicAsset],
      },
      {
        source: "/favicon.ico",
        headers: [immutablePublicAsset],
      },
      {
        source: "/icon.png",
        headers: [immutablePublicAsset],
      },
      {
        source: "/apple-touch-icon.png",
        headers: [immutablePublicAsset],
      },
      {
        source: "/apple-touch-icon-120x120.png",
        headers: [immutablePublicAsset],
      },
      {
        source: "/player-sw.js",
        headers: [immutablePublicAsset],
      },
      {
        source: "/movi-player-sw.js",
        headers: [immutablePublicAsset],
      },
    ];
  },
  rewrites: async () => {
    return [
      {
        source: "/assets/client-runtime.js",
        destination: "https://cloud.umami.is/script.js",
      },
      {
        source: "/client/api/send",
        destination: "https://gateway.umami.is/api/send",
      },
    ];
  },
  transpilePackages: ["gsap", "@react-three/fiber", "@react-three/drei"],
  images: {
    unoptimized: true,
    minimumCacheTTL: 60 * 60 * 24 * 30,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "cdn.tvtvme.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "tvtvme.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "www.tvtvme.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "i.pravatar.cc",
      },
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
      {
        protocol: "https",
        hostname: "github.com",
      },
      {
        protocol: "https",
        hostname: "avatars.githubusercontent.com",
      },
      {
        protocol: "https",
        hostname: "image.tmdb.org",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "img.youtube.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "s4.anilist.co",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "media.kitsu.app",
        pathname: "/**",
      },
    ],
  },
  logging: {
    browserToTerminal:
      process.env.NEXT_BROWSER_DEBUG === "1" &&
      process.env.NODE_ENV !== "production",
  },
  experimental: {
    // Reuse recently visited pages for ordinary repeat clicks, not only history.
    staleTimes: { dynamic: 120, static: 300 },
    turbopackFileSystemCacheForDev: true,
    turbopackFileSystemCacheForBuild: true,
    taint: true,
    instantInsights: { validationLevel: "warning" },
    requestInsights: true,
    optimizePackageImports: [
      "@radix-ui/react-accordion",
      "@radix-ui/react-alert-dialog",
      "@radix-ui/react-avatar",
      "@radix-ui/react-checkbox",
      "@radix-ui/react-collapsible",
      "@radix-ui/react-context-menu",
      "@radix-ui/react-dialog",
      "@radix-ui/react-dropdown-menu",
      "@radix-ui/react-hover-card",
      "@radix-ui/react-label",
      "@radix-ui/react-menubar",
      "@radix-ui/react-navigation-menu",
      "@radix-ui/react-popover",
      "@radix-ui/react-progress",
      "@radix-ui/react-radio-group",
      "@radix-ui/react-scroll-area",
      "@radix-ui/react-select",
      "@radix-ui/react-separator",
      "@radix-ui/react-slider",
      "@radix-ui/react-switch",
      "@radix-ui/react-tabs",
      "@radix-ui/react-toast",
      "@radix-ui/react-toggle",
      "@radix-ui/react-toggle-group",
      "@radix-ui/react-tooltip",
    ],
  },
  compiler: {
    removeConsole: process.env.NODE_ENV === "production",
  },
  turbopack: {
    resolveAlias: {
      "movi-player/element": {
        browser: "./lib/player/player-bundle-stub.ts",
      },
      "movi-player": {
        browser: "./lib/player/player-bundle-stub.ts",
      },
    },
  },
};

export default nextConfig;
