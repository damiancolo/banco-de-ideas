// Aplicaciones conectadas (Claude u otros agentes) con acceso a la cuenta, lo que han publicado
// en su nombre, y botones para quitarles el acceso o retirar lo publicado.
import type { Metadata } from 'next';
import { revalidatePath } from 'next/cache';
import { auth } from '@/auth';
import GoogleSignInButton from '@/components/GoogleSignInButton';
import { listGrants, revokeGrant } from '@/lib/oauth';
import { deleteIdeaPublishedBy, getIdeasPublishedBy } from '@/lib/db';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Aplicaciones conectadas · Banco de Ideas', robots: { index: false } };

async function quitarAcceso(form: FormData) {
    'use server';
    const session = await auth();
    if (!session?.user?.id) return;
    const clientId = form.get('clientId');
    if (typeof clientId === 'string' && clientId.length <= 500) await revokeGrant(session.user.id, clientId);
    revalidatePath('/conexiones');
}

async function retirarIdea(form: FormData) {
    'use server';
    const session = await auth();
    if (!session?.user?.id) return;
    const id = form.get('id');
    // deleteIdeaPublishedBy sólo borra si la idea la publicó esta misma cuenta.
    if (typeof id === 'string') await deleteIdeaPublishedBy(id, session.user.id);
    revalidatePath('/conexiones');
}

const fmt = (d: Date | string) =>
    new Date(d).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Madrid' });

export default async function ConexionesPage() {
    const session = await auth();

    if (!session?.user?.id) {
        return (
            <main className="min-h-screen bg-gradient-to-br from-[#F8F5F0] via-white to-[#EBE8E0] p-6 flex items-center justify-center">
                <div className="w-full max-w-md bg-white rounded-2xl shadow-xl p-8 text-gray-700">
                    <h1 className="text-2xl font-black text-[#C5A47E] mb-4">Aplicaciones conectadas</h1>
                    <p className="mb-6">Inicia sesión para ver qué asistentes pueden publicar con tu cuenta y quitarles el acceso.</p>
                    <GoogleSignInButton callbackUrl="/conexiones" />
                </div>
            </main>
        );
    }

    const [grants, ideas] = await Promise.all([listGrants(session.user.id), getIdeasPublishedBy(session.user.id)]);

    return (
        <main className="min-h-screen bg-gradient-to-br from-[#F8F5F0] via-white to-[#EBE8E0] p-6 md:p-12">
            <div className="max-w-2xl mx-auto text-gray-700 leading-relaxed">
                <h1 className="text-4xl font-black text-[#C5A47E] mb-2">Aplicaciones conectadas</h1>
                <p className="text-gray-500 mb-8">
                    Asistentes como Claude a los que has dado permiso para publicar y comentar en el Banco de Ideas con tu
                    cuenta. Si les quitas el acceso, tendrán que pedirte permiso otra vez.
                </p>

                {grants.length === 0 ? (
                    <p className="bg-white rounded-xl p-6 text-gray-500">No hay ninguna aplicación conectada.</p>
                ) : (
                    <ul className="space-y-3">
                        {grants.map((g) => (
                            <li key={g.clientId} className="bg-white rounded-xl p-4 flex items-center justify-between gap-4">
                                <div>
                                    <div className="font-semibold text-gray-900">
                                        {g.name}
                                        {g.verified ? '' : ' (sin verificar)'}
                                    </div>
                                    <div className="text-sm text-gray-500">
                                        {g.host} · desde {fmt(g.since)} · último uso {fmt(g.lastRefresh)}
                                    </div>
                                </div>
                                <form action={quitarAcceso}>
                                    <input type="hidden" name="clientId" value={g.clientId} />
                                    <button className="px-4 py-2 text-sm rounded-lg border border-red-300 text-red-600 hover:bg-red-50" type="submit">
                                        Quitar acceso
                                    </button>
                                </form>
                            </li>
                        ))}
                    </ul>
                )}

                <h2 className="text-xl font-bold text-gray-900 mt-12 mb-2">Publicado desde un asistente</h2>
                <p className="text-gray-500 mb-4">
                    Ideas públicas que un asistente ha publicado con tu cuenta. Puedes retirar cualquiera.
                </p>
                {ideas.length === 0 ? (
                    <p className="bg-white rounded-xl p-6 text-gray-500">Todavía no hay ninguna.</p>
                ) : (
                    <ul className="space-y-3">
                        {ideas.map((idea) => (
                            <li key={idea.id} className="bg-white rounded-xl p-4 flex items-start justify-between gap-4">
                                <div>
                                    <p className="whitespace-pre-wrap break-words">{idea.text}</p>
                                    <p className="text-sm text-gray-400 mt-1">{fmt(idea.createdAt)}</p>
                                </div>
                                <form action={retirarIdea}>
                                    <input type="hidden" name="id" value={idea.id} />
                                    <button className="px-4 py-2 text-sm rounded-lg border border-gray-300 hover:bg-gray-50 shrink-0" type="submit">
                                        Retirar
                                    </button>
                                </form>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </main>
    );
}
