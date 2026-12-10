// Endpoint de tokens: canje del código (con PKCE) y renovación con refresh token rotatorio.
import { exchangeCode, refreshTokens } from '@/lib/oauth'
import { checkRateLimit } from '@/lib/rate-limit'
import { getIp } from '@/lib/request-utils'

export const dynamic = 'force-dynamic'

const HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type',
  'Cache-Control': 'no-store',
  Pragma: 'no-cache',
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: HEADERS })
}

export async function POST(req: Request) {
  if (!(await checkRateLimit(getIp(req), 'oauth-token', 60, 60)).success) {
    return Response.json({ error: 'slow_down', error_description: 'Demasiadas peticiones' }, { status: 429, headers: HEADERS })
  }
  const type = req.headers.get('content-type') || ''
  let form: URLSearchParams
  if (type.includes('application/x-www-form-urlencoded')) {
    form = new URLSearchParams(await req.text())
  } else if (type.includes('application/json')) {
    const body = await req.json().catch(() => ({}))
    form = new URLSearchParams(Object.entries(body ?? {}).map(([k, v]) => [k, String(v)]))
  } else {
    return Response.json({ error: 'invalid_request', error_description: 'Usa application/x-www-form-urlencoded' }, { status: 400, headers: HEADERS })
  }

  const grant = form.get('grant_type')
  const result =
    grant === 'authorization_code' ? await exchangeCode(form)
    : grant === 'refresh_token' ? await refreshTokens(form)
    : { error: 'unsupported_grant_type', error_description: 'Sólo authorization_code y refresh_token' }

  return Response.json(result, { status: 'error' in result ? 400 : 200, headers: HEADERS })
}
