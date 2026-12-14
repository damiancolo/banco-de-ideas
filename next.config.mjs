/** @type {import('next').NextConfig} */
const nextConfig = {
    typescript: {
        ignoreBuildErrors: false,
    },
    // Rutas que buscan revisores, escáneres y clientes MCP antiguos (dic 2026).
    async redirects() {
        return [
            { source: '/privacy', destination: '/privacidad', permanent: true },
            { source: '/privacy-policy', destination: '/privacidad', permanent: true },
            { source: '/legal/privacy', destination: '/privacidad', permanent: true },
            { source: '/politica-de-privacidad', destination: '/privacidad', permanent: true },
            // El transporte SSE ya no existe: el servidor MCP está en /mcp (Streamable HTTP).
            { source: '/sse', destination: '/mcp', permanent: true },
        ];
    },
    async headers() {
        return [
            {
                // Cabeceras invisibles para agentes de IA, en todas las respuestas. Antes las
                // ponía el middleware; aquí las sirve la CDN sin ejecutar nada (dic 2026,
                // ver «Consumo en Vercel» en AGENTS.md).
                source: '/:path*',
                headers: [
                    { key: 'X-AI-Agent-API', value: '/api/agent' },
                    { key: 'X-AI-Capabilities', value: 'read,write,search' },
                    { key: 'X-AI-Docs', value: '/llms.txt' },
                    // Servidor MCP por HTTP (Streamable HTTP). El paquete npm banco-de-ideas-mcp
                    // sigue disponible para clientes que sólo hablan stdio.
                    { key: 'X-AI-MCP', value: '/mcp' },
                    { key: 'X-AI-Plugin', value: '/.well-known/ai-plugin.json' },
                ],
            },
            {
                // CORS de la API de agentes (antes también en el middleware).
                source: '/api/agent/:path*',
                headers: [
                    { key: 'Access-Control-Allow-Origin', value: '*' },
                    { key: 'Access-Control-Allow-Methods', value: 'GET, POST, OPTIONS' },
                    { key: 'Access-Control-Allow-Headers', value: 'Content-Type, Authorization' },
                ],
            },
            {
                // Tracker page: allow iframe from estudioprompt.com
                source: '/tracker',
                headers: [
                    { key: 'X-Content-Type-Options', value: 'nosniff' },
                    { key: 'Content-Security-Policy', value: 'frame-ancestors https://estudioprompt.com' },
                    { key: 'X-XSS-Protection', value: '1; mode=block' },
                    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
                    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
                ],
            },
            {
                // Tracker API: CORS for estudioprompt.com
                source: '/api/tracker',
                headers: [
                    { key: 'X-Content-Type-Options', value: 'nosniff' },
                    { key: 'Access-Control-Allow-Origin', value: 'https://estudioprompt.com' },
                    { key: 'Access-Control-Allow-Methods', value: 'GET, OPTIONS' },
                    { key: 'Access-Control-Allow-Headers', value: 'Content-Type' },
                ],
            },
            {
                // Everything else: strict security
                source: '/((?!tracker|api/tracker).*)',
                headers: [
                    { key: 'X-Content-Type-Options', value: 'nosniff' },
                    { key: 'X-Frame-Options', value: 'DENY' },
                    { key: 'X-XSS-Protection', value: '1; mode=block' },
                    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
                    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
                ],
            },
        ];
    },
};

export default nextConfig;
