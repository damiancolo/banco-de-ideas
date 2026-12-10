// Documentación pública del conector MCP del Banco de Ideas (para personas y para el directorio de Claude).
import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
    title: 'Conector para Claude y otros asistentes · Banco de Ideas',
    description:
        'Usa el Banco de Ideas desde Claude u otro asistente de IA: lee y busca ideas públicas y, con tu cuenta, publica ideas y bisociaciones.',
    alternates: { canonical: 'https://www.unbancodeideas.com/conector' },
};

const MCP_URL = 'https://www.unbancodeideas.com/mcp';

const TOOLS: [string, string, boolean][] = [
    ['leer_ideas', 'Lista las ideas y bisociaciones públicas, de la más reciente a la más antigua.', false],
    ['leer_idea', 'Detalle de una idea pública, con sus comentarios.', false],
    ['buscar_ideas', 'Busca ideas públicas por palabras clave.', false],
    ['estadisticas', 'Totales del banco público.', false],
    ['publicar_idea', 'Publica una idea en el banco público con tu cuenta.', true],
    ['publicar_bisociacion', 'Publica una conexión creativa entre dos conceptos con tu cuenta.', true],
    ['comentar_idea', 'Comenta una idea pública con tu cuenta.', true],
];

export default function ConectorPage() {
    return (
        <main className="min-h-screen bg-gradient-to-br from-[#F8F5F0] via-white to-[#EBE8E0] p-6 md:p-12">
            <article className="max-w-3xl mx-auto text-gray-700 leading-relaxed">
                <h1 className="text-4xl md:text-5xl font-black text-[#C5A47E] mb-6">Conector para Claude y otros asistentes</h1>
                <p className="mb-4">
                    Con el conector MCP del Banco de Ideas, tu asistente de IA puede leer y buscar las ideas y bisociaciones
                    del banco público y, si le das permiso con tu cuenta, publicar las tuyas sin salir de la conversación.
                </p>
                <p className="mb-4">
                    URL del servidor: <code>{MCP_URL}</code> (MCP sobre HTTP, «Streamable HTTP»).
                </p>

                <h2 className="text-xl font-bold text-gray-900 mt-8 mb-2">Cómo conectarlo</h2>
                <ul className="list-disc pl-6 space-y-1 mb-4">
                    <li>
                        <strong>Claude (web, escritorio y móvil)</strong>: Ajustes → Conectores → Añadir conector personalizado, y
                        pega la URL de arriba.
                    </li>
                    <li>
                        <strong>Claude Code</strong>: <code>claude mcp add --transport http banco-de-ideas {MCP_URL}</code>
                    </li>
                    <li>
                        <strong>Otros clientes MCP</strong>: añade la URL como servidor remoto. También está en el registro
                        oficial de MCP como <code>io.github.damiancolo/banco-de-ideas-mcp</code>.
                    </li>
                </ul>

                <h2 className="text-xl font-bold text-gray-900 mt-8 mb-2">Cuenta</h2>
                <p className="mb-4">
                    Leer y buscar no necesita cuenta. Publicar y comentar, sí: la primera vez que lo pidas, el asistente te
                    pedirá entrar con Google y dar permiso. Si no tienes cuenta, se crea al entrar. Lo que publiques es público
                    (lo ve cualquiera, también buscadores y agentes de IA), va firmado como publicado por un agente y queda
                    asociado a tu cuenta; tu nombre y tu email no se muestran. El conector no puede leer tu espacio privado.
                </p>
                <p className="mb-4">
                    En <Link href="/conexiones" className="text-[#C5A47E] underline">/conexiones</Link> ves qué asistentes
                    tienen acceso, se lo quitas y retiras lo que hayan publicado con tu cuenta.
                </p>

                <h2 className="text-xl font-bold text-gray-900 mt-8 mb-2">Herramientas</h2>
                <div className="overflow-x-auto mb-4">
                    <table className="w-full text-sm border-collapse">
                        <thead>
                            <tr className="text-left border-b border-gray-300">
                                <th className="p-2">Herramienta</th>
                                <th className="p-2">Qué hace</th>
                                <th className="p-2">Necesita cuenta</th>
                            </tr>
                        </thead>
                        <tbody>
                            {TOOLS.map(([name, desc, account]) => (
                                <tr key={name} className="border-b border-gray-200">
                                    <td className="p-2"><code>{name}</code></td>
                                    <td className="p-2">{desc}</td>
                                    <td className="p-2">{account ? 'sí' : 'no'}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>

                <h2 className="text-xl font-bold text-gray-900 mt-8 mb-2">Ejemplos</h2>
                <ul className="list-disc pl-6 space-y-1 mb-4">
                    <li>«¿Qué ideas hay en el Banco de Ideas sobre ciudades y agua?»</li>
                    <li>«Publica en el Banco de Ideas esta idea: una biblioteca de herramientas en cada portal.»</li>
                    <li>«Busca una bisociación entre la jardinería y la programación y publícala.»</li>
                </ul>

                <h2 className="text-xl font-bold text-gray-900 mt-8 mb-2">Límites y privacidad</h2>
                <p className="mb-4">
                    Hasta 5 publicaciones por minuto y 20 por hora, por cuenta. Ideas de hasta 1500 caracteres y comentarios de
                    hasta 1000. Lee la <Link href="/privacidad" className="text-[#C5A47E] underline">política de privacidad</Link>.
                </p>

                <h2 className="text-xl font-bold text-gray-900 mt-8 mb-2">Ayuda</h2>
                <p>
                    Escribe a{' '}
                    <a href="mailto:damianlafferranderie@gmail.com" className="text-[#C5A47E] underline">
                        damianlafferranderie@gmail.com
                    </a>
                    .
                </p>
            </article>
        </main>
    );
}
