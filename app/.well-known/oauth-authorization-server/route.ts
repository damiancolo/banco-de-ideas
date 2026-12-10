// RFC 8414: metadatos del servidor de autorización del Banco de Ideas.
import { authorizationServerMetadata, originFromHeaders } from '@/lib/oauth'

export const dynamic = 'force-dynamic'

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS' }

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS })
}

export function GET(req: Request) {
  return Response.json(authorizationServerMetadata(originFromHeaders(req.headers)), { headers: CORS })
}
