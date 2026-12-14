import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { crearServidorMcp, PROTECTED_TOOLS } from '@/lib/mcp/server';
import { originFromHeaders, resourceUrl, SCOPE, type VerifiedToken } from '@/lib/oauth';
import { logger } from '@/lib/logger';

/**
 * ============================================================
 * 🤖 Servidor MCP por HTTP — /mcp
 * ============================================================
 *
 * Transporte Streamable HTTP, sin sesión: cada POST crea su servidor y su
 * transporte, responde en JSON y se cierra. En Vercel cada petición puede caer
 * en una instancia distinta, así que no hay nada que valga la pena recordar.
 *
 * El paquete npm `banco-de-ideas-mcp` (stdio) sigue existiendo para clientes
 * que no hablan HTTP remoto.
 *
 * Autenticación perezosa (como Recomendapp): initialize, tools/list y las
 * herramientas de lectura funcionan sin token. Si se llama a una herramienta
 * de PROTECTED_TOOLS (publicar o comentar) sin token, se responde 401 con
 * WWW-Authenticate antes de que corra el SDK, y Claude ofrece iniciar sesión.
 * OAuth propio en lib/oauth.ts (Google por debajo, con NextAuth).
 * ============================================================
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Versión del protocolo del Banco, no del paquete npm.
const VERSION = '1.1.0';

const CORS_HEADERS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept, Authorization, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID',
    'Access-Control-Expose-Headers': 'Mcp-Session-Id, Mcp-Protocol-Version, WWW-Authenticate',
};

function conCors(response: Response): Response {
    const headers = new Headers(response.headers);
    for (const [k, v] of Object.entries(CORS_HEADERS)) headers.set(k, v);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function llamaHerramienta(body: unknown): boolean {
    const mensajes = Array.isArray(body) ? body : [body];
    return mensajes.some((m) => !!m && typeof m === 'object' && (m as { method?: unknown }).method === 'tools/call');
}

/** Cuánto se recuerda en memoria un token ya comprobado. */
const MEMORIA_TOKEN_MS = 60_000;
const tokensVistos = new Map<string, { verificado: VerifiedToken; hasta: number }>();

/** Comprueba el token contra la base como mucho una vez por minuto y por instancia. */
async function verificarConMemoria(token: string): Promise<VerifiedToken | null> {
    // Carga perezosa: sólo quien llama a una herramienta con token paga la conexión a la base.
    const { verifyAccessToken, sha256 } = await import('@/lib/oauth');
    const clave = sha256(token);
    const ahora = Date.now();
    const visto = tokensVistos.get(clave);
    if (visto && visto.hasta > ahora && visto.verificado.expiresAt * 1000 > ahora) return visto.verificado;
    tokensVistos.delete(clave);
    const verificado = await verifyAccessToken(token).catch(() => null);
    if (verificado) {
        if (tokensVistos.size > 500) tokensVistos.clear();
        tokensVistos.set(clave, { verificado, hasta: ahora + MEMORIA_TOKEN_MS });
    }
    return verificado;
}

function llamaHerramientaProtegida(body: unknown): boolean {
    const mensajes = Array.isArray(body) ? body : [body];
    return mensajes.some((m) => {
        if (!m || typeof m !== 'object') return false;
        const msg = m as { method?: unknown; params?: { name?: unknown } };
        return msg.method === 'tools/call' && typeof msg.params?.name === 'string' && PROTECTED_TOOLS.has(msg.params.name);
    });
}

function noAutorizado(origin: string, descripcion: string): Response {
    // La cabecera va en ASCII; la explicación en español va en el cuerpo.
    const header =
        `Bearer error="invalid_token", error_description="Authentication required", ` +
        `resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="${SCOPE}"`;
    return conCors(
        Response.json(
            { error: 'invalid_token', error_description: descripcion },
            { status: 401, headers: { 'WWW-Authenticate': header } }
        )
    );
}

export async function POST(request: Request) {
    const origin = originFromHeaders(request.headers);
    const authz = request.headers.get('authorization') || '';
    const token = authz.toLowerCase().startsWith('bearer ') ? authz.slice(7).trim() : '';

    // El cuerpo se lee una vez y se reenvía igual al transporte.
    const crudo = await request.text();
    let cuerpo: unknown;
    try {
        cuerpo = JSON.parse(crudo);
    } catch {
        cuerpo = undefined;
    }

    let cuenta: string | undefined;
    // Sólo las llamadas a herramientas necesitan saber quién llama. El saludo de cada
    // sesión (initialize, notificaciones, tools/list) no comprueba el token ni abre la base.
    if (token && llamaHerramienta(cuerpo)) {
        const verificado = await verificarConMemoria(token);
        // Token caducado o emitido para otro recurso: 401 para que el cliente lo renueve.
        if (!verificado || verificado.resource !== resourceUrl(origin)) {
            return noAutorizado(origin, 'Token inválido o caducado');
        }
        cuenta = verificado.userId;
    } else if (llamaHerramientaProtegida(cuerpo)) {
        return noAutorizado(origin, 'Publicar y comentar necesitan iniciar sesión en el Banco de Ideas');
    }

    const reenviada = new Request(request.url, { method: 'POST', headers: request.headers, body: crudo });
    const server = crearServidorMcp(reenviada, VERSION, cuenta);
    const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
    });

    try {
        await server.connect(transport);
        return conCors(await transport.handleRequest(reenviada));
    } catch (error) {
        logger.error('MCP /mcp error:', error);
        return conCors(
            Response.json(
                { jsonrpc: '2.0', error: { code: -32603, message: 'Error interno' }, id: null },
                { status: 500 }
            )
        );
    } finally {
        // Con respuesta JSON la respuesta ya está completa: se puede cerrar.
        await transport.close().catch(() => {});
        await server.close().catch(() => {});
    }
}

// Sin sesión no hay stream de notificaciones (GET) ni sesión que cerrar (DELETE).
function noPermitido() {
    return conCors(
        Response.json(
            { jsonrpc: '2.0', error: { code: -32000, message: 'Método no permitido: este servidor MCP no usa sesiones. Usá POST.' }, id: null },
            { status: 405, headers: { Allow: 'POST, OPTIONS' } }
        )
    );
}

export const GET = noPermitido;
export const DELETE = noPermitido;

export function OPTIONS() {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
}
