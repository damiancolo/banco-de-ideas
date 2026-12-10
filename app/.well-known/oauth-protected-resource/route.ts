// RFC 9728: metadatos del recurso protegido (el servidor MCP en /mcp).
import { originFromHeaders, protectedResourceMetadata } from '@/lib/oauth'

export const dynamic = 'force-dynamic'

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS' }

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS })
}

export function GET(req: Request) {
  return Response.json(protectedResourceMetadata(originFromHeaders(req.headers)), { headers: CORS })
}
