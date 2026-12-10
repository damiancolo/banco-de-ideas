// RFC 7591: registro dinámico de clientes OAuth (para agentes que no usan CIMD).
import { registerClient } from '@/lib/oauth'
import { checkRateLimit } from '@/lib/rate-limit'
import { getIp } from '@/lib/request-utils'

export const dynamic = 'force-dynamic'

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'content-type' }

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS })
}

export async function POST(req: Request) {
  // Cada registro crea un documento: tope por IP para que nadie llene la base.
  if (!(await checkRateLimit(getIp(req), 'oauth-register', 10, 3600)).success) {
    return Response.json({ error: 'slow_down', error_description: 'Demasiados registros. Prueba más tarde.' }, { status: 429, headers: CORS })
  }
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') {
    return Response.json({ error: 'invalid_client_metadata', error_description: 'JSON inválido' }, { status: 400, headers: CORS })
  }
  const result = await registerClient(body)
  return Response.json(result, { status: 'error' in result ? 400 : 201, headers: CORS })
}
