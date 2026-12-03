import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ["@prisma/client", "pdfkit"],
  experimental: { serverActions: { bodySizeLimit: "16mb" } }, // photos et documents importés (15 Mo)
  // Fichiers lus au moment de générer les PDF : à embarquer dans le serveur (hébergement cloud)
  outputFileTracingIncludes: { "/**": ["./public/brand/logo-cmdpro-document.jpg", "./node_modules/pdfkit/js/data/**"] },
  async headers() {
    return [{
      // Aperçu des documents dans leur fiche (cadre de la même origine uniquement)
      source: "/fichiers/documents/:path*",
      headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }, { key: "Content-Security-Policy", value: "frame-ancestors 'self'" }],
    }, {
      source: "/((?!fichiers/documents/).*)",
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "same-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      ],
    }, {
      source: "/fichiers/documents/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "same-origin" },
      ],
    }];
  },
};
export default nextConfig;
