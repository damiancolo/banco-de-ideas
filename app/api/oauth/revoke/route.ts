// RFC 7009: un cliente (p. ej. Claude al quitar el conector) revoca su token.
import { revokeToken } from '@/lib/oauth'

export const dynamic = 'force-dynamic'

const HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type',
  'Cache-Control': 'no-store',
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: HEADERS })
}

export async function POST(req: Request) {
  const type = req.headers.get('content-type') || ''
  const form = type.includes('application/json')
    ? new URLSearchParams(Object.entries((await req.json().catch(() => ({}))) ?? {}).map(([k, v]) => [k, String(v)]))
    : new URLSearchParams(await req.text())
  await revokeToken(form.get('token') || '')
  // Siempre 200, exista o no el token (RFC 7009 §2.2).
  return new Response(null, { status: 200, headers: HEADERS })
}
