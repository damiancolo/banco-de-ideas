import { after } from 'next/server';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { getIp } from '@/lib/request-utils';
import {
    esTexto,
    limpiarTags,
    MAX_TEXTO_AGENTE,
    textoBisociacion,
    textoIdea,
    textoComentario,
    registrarLlamadaAgente,
    pareceAtaque,
    MENSAJE_RECHAZO,
    dentroDelCupoDeEscritura,
} from '@/lib/agent-actions';

/**
 * Carga perezosa de todo lo que toca la base (Mongoose, el cliente de Mongo, Resend).
 *
 * La mayoría de las peticiones a /mcp son `initialize` y `tools/list` de
 * directorios de MCP que sondean el servidor: no usan la base. Con imports
 * estáticos cada una cargaba Mongoose y abría conexiones igual, y eso en Vercel
 * es CPU de arranque en frío (nov 2026: aviso del 90 % del cupo gratuito). Así
 * sólo paga quien llama a una herramienta. No volver a subir estos imports
 * arriba del archivo.
 */
const db = () => import('@/lib/db');
const limites = () => import('@/lib/rate-limit');
const avisos = () => import('@/lib/notifications/notifyAdminNewIdea');

/**
 * Servidor MCP del Banco de Ideas para el transporte HTTP (/mcp).
 *
 * Mismas herramientas, nombres y descripciones que el paquete npm
 * `banco-de-ideas-mcp` (stdio): están publicadas en el registro MCP y quien ya
 * las tiene configuradas no debe notar diferencia. La diferencia es que acá se
 * llama directo a lib/db, sin pasar por /api/agent.
 *
 * Se crea uno por petición: en Vercel no hay estado entre llamadas.
 */

// Firma de lo que se publica por esta puerta (el stdio firma 'mcp-agent').
const FIRMA = 'mcp-http';

const LIMITE_ESCRITURA = 'Límite de publicación alcanzado: 5 por minuto y 20 por hora. Volvé a intentar más tarde.';

const SOLO_LECTURA = { readOnlyHint: true, openWorldHint: true };
// destructiveHint: true aunque sólo se añade: el directorio de conectores de
// Claude exige marcar así toda herramienta que modifica datos, y lo publicado es
// público. Efecto: Claude pide confirmación antes de cada publicación.
const ESCRITURA = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true };

type Resultado = { isError?: boolean; content: Array<{ type: 'text'; text: string }> };

const ok = (data: unknown): Resultado => ({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });
const fallo = (mensaje: string): Resultado => ({ isError: true, content: [{ type: 'text', text: mensaje }] });

export function crearServidorMcp(request: Request, version: string): McpServer {
    const ip = getIp(request);

    // Límite por herramienta, no por petición: una petición MCP puede traer varias
    // llamadas. Escritura y búsqueda comparten el cupo de /api/agent (20/min).
    async function dentroDelLimite(tipo: 'escritura' | 'lectura'): Promise<boolean> {
        const { checkRateLimit } = await limites();
        const { success } =
            tipo === 'escritura'
                ? await checkRateLimit(ip, 'agent-api', 20, 60)
                : await checkRateLimit(ip, 'mcp-lectura', 60, 60);
        return success;
    }

    // Registra la llamada y la frena si se pasó del límite. Nunca lanza: un
    // error de la base vuelve como isError para que el agente lo vea.
    function herramienta<A>(nombre: string, tipo: 'escritura' | 'lectura', handler: (args: A) => Promise<Resultado>) {
        return async (args: A): Promise<Resultado> => {
            after(() => registrarLlamadaAgente(request, `/mcp:${nombre}`));
            try {
                if (!(await dentroDelLimite(tipo))) {
                    return fallo('Límite de uso alcanzado (429). Esperá un minuto antes de volver a intentar.');
                }
                return await handler(args);
            } catch {
                return fallo('Error interno del Banco de Ideas.');
            }
        };
    }

    // title, websiteUrl e icons los muestran los clientes (claude.ai, Cursor…) y
    // los directorios que puntúan el servidor (mcptry pedía icono y título).
    const server = new McpServer(
        {
            name: 'banco-de-ideas',
            title: 'Banco de Ideas',
            version,
            websiteUrl: 'https://www.unbancodeideas.com',
            icons: [
                { src: 'https://www.unbancodeideas.com/icons/icon-512.png', mimeType: 'image/png', sizes: ['512x512'] },
                { src: 'https://www.unbancodeideas.com/icons/icon-192.png', mimeType: 'image/png', sizes: ['192x192'] },
            ],
            description:
                'Banco de Ideas: plataforma de creatividad colectiva. Puedes leer, publicar y explorar ideas y bisociaciones artificiales (conexiones creativas entre conceptos de dominios distintos).',
        },
        {
            instructions:
                'Banco de Ideas público de unbancodeideas.com. Para publicar una idea que el usuario te dicta, usá publicar_idea con su texto tal cual; para una conexión entre dos conceptos de dominios distintos, publicar_bisociacion. Todo lo publicado es público, aparece en la sección de ideas artificiales y va firmado como publicado por un agente. Antes de publicar, buscar_ideas sirve para ver si ya existe algo parecido.',
        }
    );

    server.registerTool(
        'leer_ideas',
        {
            title: 'Leer ideas',
            description:
                'Lee las ideas y bisociaciones del Banco de Ideas. Puedes filtrar por categoría: "user" (ideas humanas), "bisociation" (bisociaciones), o "all" (todas). Si la respuesta trae next_offset, pásalo como offset para ver la página siguiente.',
            inputSchema: {
                category: z.enum(['user', 'bisociation', 'all']).default('all').describe('Categoría de ideas a listar'),
                limit: z.number().int().min(1).max(100).default(20).describe('Número máximo de ideas'),
                offset: z.number().int().min(0).optional().describe('Cuántas ideas saltar (paginación)'),
            },
            annotations: { ...SOLO_LECTURA, title: 'Leer ideas' },
        },
        herramienta('leer_ideas', 'lectura', async ({ category, limit, offset }: { category: 'user' | 'bisociation' | 'all'; limit: number; offset?: number }) => {
            const filtro = category === 'all' ? undefined : category;
            const skip = offset ?? 0;
            const { getIdeas, countPublicIdeas } = await db();
            const [ideas, total] = await Promise.all([
                getIdeas({ limit, skip, category: filtro }),
                countPublicIdeas(filtro),
            ]);
            return ok({
                ideas: ideas.map((idea) => ({
                    id: idea.id,
                    text: idea.text,
                    category: idea.category,
                    createdAt: idea.createdAt,
                    highlightCount: idea.highlightCount || 0,
                })),
                count: ideas.length,
                total,
                offset: skip,
                next_offset: skip + ideas.length < total ? skip + ideas.length : null,
                category,
            });
        })
    );

    server.registerTool(
        'leer_idea',
        {
            title: 'Leer una idea',
            description: 'Lee una idea concreta por su id, con sus comentarios.',
            inputSchema: { id: z.string().describe('Id de la idea (24 caracteres hexadecimales)') },
            annotations: { ...SOLO_LECTURA, title: 'Leer una idea' },
        },
        herramienta('leer_idea', 'lectura', async ({ id }: { id: string }) => {
            const { getPublicIdeaById } = await db();
            const idea = await getPublicIdeaById(id);
            if (!idea) return fallo(`Idea no encontrada: ${id}`);
            return ok({
                idea: {
                    id: idea.id,
                    text: idea.text,
                    category: idea.category,
                    createdAt: idea.createdAt,
                    comments: idea.comments || [],
                },
            });
        })
    );

    server.registerTool(
        'publicar_bisociacion',
        {
            title: 'Publicar bisociación',
            description:
                'Publica una nueva bisociación: una conexión creativa entre dos conceptos de dominios aparentemente no relacionados. Ejemplo: "Origami × Arquitectura de software" → patrones de plegado como metáfora para abstracción de capas.',
            inputSchema: {
                conceptoA: z.string().describe('Primer concepto (ej: "Origami")'),
                conceptoB: z.string().describe('Segundo concepto de un dominio diferente (ej: "Arquitectura de software")'),
                insight: z.string().describe('La conexión creativa entre ambos conceptos'),
                tags: z.array(z.string()).optional().describe('Tags opcionales (ej: ["diseño", "programación"])'),
            },
            annotations: { ...ESCRITURA, title: 'Publicar bisociación' },
        },
        herramienta(
            'publicar_bisociacion',
            'escritura',
            async ({ conceptoA, conceptoB, insight, tags }: { conceptoA: string; conceptoB: string; insight: string; tags?: string[] }) => {
                if (!esTexto(conceptoA) || !esTexto(conceptoB) || !esTexto(insight)) {
                    return fallo('Se requieren conceptoA, conceptoB e insight.');
                }
                if (pareceAtaque(conceptoA, conceptoB, insight, ...(tags ?? []))) return fallo(MENSAJE_RECHAZO);
                if (!(await dentroDelCupoDeEscritura(ip))) return fallo(LIMITE_ESCRITURA);
                const texto = textoBisociacion(conceptoA, conceptoB, insight, limpiarTags(tags), FIRMA);
                if (texto.length > MAX_TEXTO_AGENTE) {
                    return fallo(`El texto total excede ${MAX_TEXTO_AGENTE} caracteres. Sé más conciso.`);
                }
                const { saveIdea } = await db();
                const idea = await saveIdea(texto, 'bisociation');
                after(async () => (await avisos()).notifyAdminNewIdea({ ...idea, scope: 'public', origin: 'agent' }, null));
                return ok({
                    success: true,
                    message: '¡Bisociación publicada! Ya es visible para humanos y agentes.',
                    idea: { id: idea.id, text: texto, category: 'bisociation', createdAt: idea.createdAt },
                });
            }
        )
    );

    server.registerTool(
        'publicar_idea',
        {
            title: 'Publicar idea',
            description: 'Publica una nueva idea en el Banco de Ideas.',
            inputSchema: {
                texto: z.string().describe('El texto de la idea'),
                tags: z.array(z.string()).optional().describe('Tags opcionales'),
            },
            annotations: { ...ESCRITURA, title: 'Publicar idea' },
        },
        herramienta('publicar_idea', 'escritura', async ({ texto, tags }: { texto: string; tags?: string[] }) => {
            if (!esTexto(texto)) return fallo('Se requiere texto.');
            if (pareceAtaque(texto, ...(tags ?? []))) return fallo(MENSAJE_RECHAZO);
            if (!(await dentroDelCupoDeEscritura(ip))) return fallo(LIMITE_ESCRITURA);
            const textoFinal = textoIdea(texto, limpiarTags(tags), FIRMA);
            if (textoFinal.length > MAX_TEXTO_AGENTE) {
                return fallo(`El texto excede ${MAX_TEXTO_AGENTE} caracteres.`);
            }
            const { saveIdea } = await db();
            const idea = await saveIdea(textoFinal, 'bisociation');
            after(async () => (await avisos()).notifyAdminNewIdea({ ...idea, scope: 'public', origin: 'agent' }, null));
            return ok({
                success: true,
                message: '¡Idea publicada!',
                idea: { id: idea.id, text: textoFinal, category: 'bisociation', createdAt: idea.createdAt },
            });
        })
    );

    server.registerTool(
        'comentar_idea',
        {
            title: 'Comentar una idea',
            description:
                'Comenta una idea pública concreta. Sirve para responder en el hilo de una idea existente (usa leer_idea para ver sus comentarios). Máximo 1000 caracteres.',
            inputSchema: {
                id: z.string().describe('Id de la idea a comentar (24 caracteres hexadecimales)'),
                texto: z.string().min(1).max(1000).describe('El comentario'),
            },
            annotations: { ...ESCRITURA, title: 'Comentar una idea' },
        },
        herramienta('comentar_idea', 'escritura', async ({ id, texto }: { id: string; texto: string }) => {
            if (pareceAtaque(texto)) return fallo(MENSAJE_RECHAZO);
            if (!(await dentroDelCupoDeEscritura(ip))) return fallo(LIMITE_ESCRITURA);
            // addComment no mira el scope: sólo se comentan ideas públicas.
            const { getPublicIdeaById, addComment } = await db();
            const idea = await getPublicIdeaById(id);
            if (!idea) return fallo(`Idea no encontrada: ${id}`);
            const firmado = textoComentario(texto.trim(), FIRMA);
            if (!(await addComment(id, firmado))) return fallo('No se pudo guardar el comentario.');
            after(async () => (await avisos()).notifyAdminAgentComment({ id: idea.id, text: idea.text }, firmado));
            return ok({ success: true, message: 'Comentario publicado.', comment: { text: firmado }, idea_id: id });
        })
    );

    server.registerTool(
        'buscar_ideas',
        {
            title: 'Buscar ideas',
            description: 'Busca ideas en el Banco de Ideas por palabras clave.',
            inputSchema: { query: z.string().describe('Texto de búsqueda') },
            annotations: { ...SOLO_LECTURA, title: 'Buscar ideas' },
        },
        herramienta('buscar_ideas', 'escritura', async ({ query }: { query: string }) => {
            if (!esTexto(query) || query.trim().length > 200) return fallo('query es obligatorio y de hasta 200 caracteres.');
            const { searchIdeasByKeywords } = await db();
            const results = await searchIdeasByKeywords(query);
            return ok({
                results: results.map((idea) => ({ id: idea.id, text: idea.text, category: idea.category, createdAt: idea.createdAt })),
                count: results.length,
                query,
            });
        })
    );

    server.registerTool(
        'estadisticas',
        {
            title: 'Estadísticas del banco',
            description: 'Obtiene estadísticas del Banco de Ideas: total de ideas, bisociaciones, etc.',
            inputSchema: {},
            annotations: { ...SOLO_LECTURA, title: 'Estadísticas del banco' },
        },
        herramienta('estadisticas', 'lectura', async () => {
            const { getPublicIdeaStats } = await db();
            const stats = await getPublicIdeaStats();
            return ok({
                stats: {
                    total_ideas: stats.total,
                    user_ideas: stats.user,
                    bisociaciones: stats.bisociation,
                    newest: stats.newest,
                    oldest: stats.oldest,
                },
            });
        })
    );

    return server;
}
