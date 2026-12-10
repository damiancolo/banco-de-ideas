// Pantalla de consentimiento OAuth: la persona inicia sesión con Google y autoriza a un agente
// como Claude a publicar y comentar en el Banco de Ideas con su cuenta.
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import GoogleSignInButton from '@/components/GoogleSignInButton';
import { checkAuthorizeRequest, errorRedirect, originFromHeaders, type AuthorizeParams } from '@/lib/oauth';
import { approve, deny } from './actions';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Autorizar acceso · Banco de Ideas', robots: { index: false } };

const FIELDS = ['client_id', 'redirect_uri', 'response_type', 'state', 'code_challenge', 'code_challenge_method', 'scope', 'resource'] as const;

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

function Caja({ children }: { children: ReactNode }) {
    return (
        <main className="min-h-screen bg-gradient-to-br from-[#F8F5F0] via-white to-[#EBE8E0] p-6 flex items-center justify-center">
            <div className="w-full max-w-md bg-white rounded-2xl shadow-xl p-8 text-gray-700 leading-relaxed">{children}</div>
        </main>
    );
}

export default async function AuthorizePage({ searchParams }: Props) {
    const raw = await searchParams;
    const params: AuthorizeParams = {};
    for (const f of FIELDS) {
        const v = raw[f];
        if (typeof v === 'string') params[f] = v;
    }
    const origin = originFromHeaders(await headers());
    const check = await checkAuthorizeRequest(params, origin);

    if (!check.ok && check.fatal) {
        return (
            <Caja>
                <h1 className="text-2xl font-black text-[#C5A47E] mb-4">No se puede autorizar</h1>
                <p>{check.message}</p>
            </Caja>
        );
    }
    if (!check.ok) redirect(errorRedirect(check.redirectUri, check.error, check.description, params.state, origin));

    const session = await auth();
    if (!session?.user?.id) {
        const qs = new URLSearchParams(params as Record<string, string>).toString();
        return (
            <Caja>
                <p className="text-xs uppercase tracking-widest text-gray-400 mb-1">Banco de Ideas</p>
                <h1 className="text-2xl font-black text-[#C5A47E] mb-4">Inicia sesión para conectar</h1>
                <p className="mb-6">
                    {check.client.verified ? check.client.clientName : `«${check.client.clientName}»`} quiere publicar en el
                    Banco de Ideas en tu nombre. Para eso necesitas una cuenta: entra con Google y luego decides si se lo permites.
                </p>
                <GoogleSignInButton callbackUrl={`/oauth/authorize?${qs}`} />
            </Caja>
        );
    }

    const redirectHost = new URL(check.redirectUri).host;
    const isLoopback = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(redirectHost);

    return (
        <Caja>
            <p className="text-xs uppercase tracking-widest text-gray-400 mb-1">Autorizar acceso</p>
            <h1 className="text-2xl font-black text-[#C5A47E] mb-4">
                {check.client.verified ? check.client.clientName : `«${check.client.clientName}»`} quiere usar tu cuenta del Banco de Ideas
            </h1>
            <p className="mb-3">
                Has iniciado sesión como <strong>{session.user.name || session.user.email}</strong>.
            </p>
            <p className="mb-2">Si lo permites, podrá en tu nombre:</p>
            <ul className="list-disc pl-6 mb-4 space-y-1">
                <li>publicar ideas y bisociaciones en el banco público,</li>
                <li>comentar ideas públicas.</li>
            </ul>
            <p className="text-sm text-gray-500 mb-4">
                Lo que publique será público y quedará asociado a tu cuenta (tu nombre y tu email no se muestran). No podrá
                leer tu espacio privado.
            </p>
            <p className="text-xs text-gray-500 mb-6">
                {check.client.verified ? (
                    <>Aplicación verificada de <code>{check.client.displayHost}</code></>
                ) : (
                    <>⚠️ El nombre lo ha puesto la propia aplicación y no está verificado. Permítelo sólo si acabas de conectarla tú.</>
                )}
                <br />
                Vuelve a: <code>{redirectHost}</code>
                {isLoopback && (
                    <>
                        <br />⚠️ Vuelve a una aplicación de tu ordenador. Permítelo sólo si acabas de conectarla tú (por ejemplo, Claude Code).
                    </>
                )}
            </p>
            <div className="flex gap-3">
                <form action={approve}>
                    {FIELDS.map((f) => params[f] !== undefined && <input key={f} type="hidden" name={f} value={params[f]} />)}
                    <button className="px-6 py-3 bg-[#C5A47E] text-white rounded-xl font-medium hover:bg-[#b08e68]" type="submit">
                        Permitir
                    </button>
                </form>
                <form action={deny}>
                    {FIELDS.map((f) => params[f] !== undefined && <input key={f} type="hidden" name={f} value={params[f]} />)}
                    <button className="px-6 py-3 border border-gray-300 rounded-xl font-medium hover:bg-gray-50" type="submit">
                        Cancelar
                    </button>
                </form>
            </div>
            <p className="text-xs text-gray-500 mt-6">
                Puedes quitar el acceso cuando quieras en <a className="text-[#C5A47E] underline" href="/conexiones">unbancodeideas.com/conexiones</a>.
            </p>
        </Caja>
    );
}
