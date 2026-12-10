// Servidor de autorización OAuth 2.1 mínimo para el conector MCP del Banco de Ideas.
// Adaptado del de Recomendapp (damiancolo/recomendapp, lib/oauth.ts).
//
// - La persona inicia sesión con Google (Auth.js) y autoriza al cliente en /oauth/authorize.
// - Clientes: registro dinámico (RFC 7591) o, para Claude, Client ID Metadata Document (CIMD).
// - Sólo clientes públicos con PKCE S256. Tokens opacos guardados como hash en MongoDB.
// - Refresh tokens con rotación (cada uso devuelve uno nuevo e invalida el anterior).

import { createHash, randomBytes, timingSafeEqual } from 'crypto'
import type { Db } from 'mongodb'
import { getMongoClient } from '@/lib/auth-client'

export const SCOPE = 'ideas'
export const SUPPORTED_SCOPES = [SCOPE, 'offline_access']
export const MCP_PATH = '/mcp'

const ACCESS_TTL_S = 60 * 60 // 1 hora
const REFRESH_TTL_S = 60 * 24 * 60 * 60 // 60 días
const CODE_TTL_S = 10 * 60 // 10 minutos
/** Un cliente registrado que nunca se usa caduca a los 30 días; cada uso lo alarga 180 días. */
const CLIENT_UNUSED_TTL_S = 30 * 24 * 60 * 60
const CLIENT_USED_TTL_S = 180 * 24 * 60 * 60
/** Margen para que dos renovaciones simultáneas del mismo cliente no se tomen por un robo. */
const REFRESH_REUSE_GRACE_MS = 30_000

/** Hosts cuyos documentos CIMD aceptamos sin registro previo (Claude). El resto usa registro dinámico. */
const CIMD_HOSTS = new Set(['claude.ai', 'claude.com'])

// ─── Utilidades ───

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url')
}

function s256(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url')
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  return ab.length === bb.length && timingSafeEqual(ab, bb)
}

/** Origen canónico de producción. */
export const CANONICAL_ORIGIN = 'https://www.unbancodeideas.com'

/**
 * Origen público a partir de las cabeceras del proxy (Vercel), p. ej. https://www.unbancodeideas.com.
 * Sólo se aceptan hosts propios (el dominio, los previews de Vercel y localhost): con cualquier
 * otro Host se usa el canónico, para que nadie pueda hacer que los metadatos OAuth apunten fuera.
 */
export function originFromHeaders(h: Headers): string {
  const host = (h.get('x-forwarded-host') || h.get('host') || '').split(',')[0].trim().toLowerCase()
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)
  const ours = host === 'www.unbancodeideas.com' || host === 'unbancodeideas.com'
    || /^banco-de-ideas[a-z0-9-]*\.vercel\.app$/.test(host)
  if (!local && !ours) return CANONICAL_ORIGIN
  const proto = local ? (h.get('x-forwarded-proto') || 'http').split(',')[0].trim() : 'https'
  return `${proto}://${host}`
}

export function resourceUrl(origin: string): string {
  return `${origin}${MCP_PATH}`
}

let indexes: Promise<unknown> | null = null
async function db(): Promise<Db> {
  const d = (await getMongoClient()).db()
  if (!indexes) {
    indexes = Promise.all([
      d.collection('oauth_clients').createIndex({ clientId: 1 }, { unique: true }),
      d.collection('oauth_clients').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      d.collection('oauth_tokens').createIndex({ userId: 1, kind: 1 }),
      d.collection('oauth_tokens').createIndex({ familyId: 1 }),
      d.collection('oauth_codes').createIndex({ codeHash: 1 }, { unique: true }),
      d.collection('oauth_codes').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      d.collection('oauth_tokens').createIndex({ tokenHash: 1 }, { unique: true }),
      d.collection('oauth_tokens').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    ]).catch(() => { indexes = null })
  }
  return d
}

// ─── Metadatos ───

export function authorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    revocation_endpoint: `${origin}/api/oauth/revoke`,
    scopes_supported: SUPPORTED_SCOPES,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none'],
    code_challenge_methods_supported: ['S256'],
    client_id_metadata_document_supported: true,
    service_documentation: `${origin}/llms.txt`,
  }
}

export function protectedResourceMetadata(origin: string) {
  return {
    resource: resourceUrl(origin),
    authorization_servers: [origin],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ['header'],
    resource_name: 'Banco de Ideas',
    resource_documentation: `${origin}/llms.txt`,
  }
}

// ─── Clientes ───

export interface OAuthClient {
  clientId: string
  clientName: string
  redirectUris: string[]
  /** Host que se muestra en la pantalla de consentimiento. */
  displayHost: string
  /** true si la identidad del cliente está comprobada (CIMD servido desde un host de Claude). */
  verified: boolean
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/** Un redirect_uri aceptable al registrarse: https, o http sólo en loopback (apps nativas como Claude Code). */
export function isAcceptableRedirect(uri: string): boolean {
  try {
    const u = new URL(uri)
    if (u.hash) return false
    if (u.protocol === 'https:') return true
    return u.protocol === 'http:' && LOOPBACK_HOSTS.has(u.hostname)
  } catch {
    return false
  }
}

/** Coincidencia exacta, salvo en loopback, donde el puerto no cuenta (RFC 8252 §7.3). */
export function redirectMatches(registered: string[], requested: string): boolean {
  if (registered.includes(requested)) return true
  let req: URL
  try { req = new URL(requested) } catch { return false }
  if (req.protocol !== 'http:' || !LOOPBACK_HOSTS.has(req.hostname)) return false
  return registered.some(r => {
    try {
      const u = new URL(r)
      return u.protocol === 'http:' && u.hostname === req.hostname && u.pathname === req.pathname && u.search === req.search
    } catch {
      return false
    }
  })
}

const cimdCache = new Map<string, { client: OAuthClient; until: number }>()

async function fetchCimd(clientId: string): Promise<OAuthClient | null> {
  const cached = cimdCache.get(clientId)
  if (cached && cached.until > Date.now()) return cached.client
  let url: URL
  try { url = new URL(clientId) } catch { return null }
  if (url.protocol !== 'https:' || url.port || !CIMD_HOSTS.has(url.hostname)) return null
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000), redirect: 'error', headers: { accept: 'application/json' } })
    if (!res.ok) return null
    const raw = await res.text()
    if (raw.length > 32_000) return null
    const doc = JSON.parse(raw)
    if (doc.client_id !== clientId || !Array.isArray(doc.redirect_uris)) return null
    const client: OAuthClient = {
      clientId,
      clientName: typeof doc.client_name === 'string' ? doc.client_name.slice(0, 100) : url.hostname,
      redirectUris: doc.redirect_uris.filter((u: unknown) => typeof u === 'string' && isAcceptableRedirect(u)),
      displayHost: url.hostname,
      verified: true,
    }
    cimdCache.set(clientId, { client, until: Date.now() + 60 * 60 * 1000 })
    return client
  } catch {
    return null
  }
}

export async function getClient(clientId: string): Promise<OAuthClient | null> {
  if (!clientId || clientId.length > 500) return null
  if (clientId.startsWith('https://')) return fetchCimd(clientId)
  const doc = await (await db()).collection('oauth_clients').findOne({ clientId })
  if (!doc) return null
  const first = doc.redirectUris[0] as string
  return {
    clientId,
    clientName: doc.clientName,
    redirectUris: doc.redirectUris,
    displayHost: (() => { try { return new URL(first).host } catch { return '?' } })(),
    verified: false,
  }
}

export async function registerClient(body: Record<string, unknown>) {
  const redirectUris = Array.isArray(body.redirect_uris) ? body.redirect_uris : []
  if (redirectUris.length === 0 || redirectUris.length > 10
    || !redirectUris.every(u => typeof u === 'string' && u.length <= 500 && isAcceptableRedirect(u))) {
    return { error: 'invalid_redirect_uri', error_description: 'redirect_uris debe tener entre 1 y 10 URLs https (o http en loopback)' }
  }
  const method = body.token_endpoint_auth_method ?? 'none'
  if (method !== 'none') {
    return { error: 'invalid_client_metadata', error_description: 'Sólo se admiten clientes públicos (token_endpoint_auth_method "none") con PKCE' }
  }
  const clientName = typeof body.client_name === 'string' ? body.client_name.slice(0, 100) : 'Cliente MCP'
  const clientId = `bi_${randomToken(18)}`
  const now = new Date()
  await (await db()).collection('oauth_clients').insertOne({
    clientId, clientName, redirectUris, createdAt: now, expiresAt: new Date(now.getTime() + CLIENT_UNUSED_TTL_S * 1000),
  })
  return {
    client_id: clientId,
    client_id_issued_at: Math.floor(now.getTime() / 1000),
    client_name: clientName,
    redirect_uris: redirectUris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  }
}

// ─── Petición de autorización ───

export interface AuthorizeParams {
  client_id?: string
  redirect_uri?: string
  response_type?: string
  state?: string
  code_challenge?: string
  code_challenge_method?: string
  scope?: string
  resource?: string
}

export type AuthorizeCheck =
  | { ok: true; client: OAuthClient; redirectUri: string; scopes: string[] }
  /** Error que no se puede devolver al cliente (redirect_uri no fiable): se muestra en pantalla. */
  | { ok: false; fatal: true; message: string }
  /** Error que se devuelve al redirect_uri del cliente. */
  | { ok: false; fatal: false; redirectUri: string; error: string; description: string }

export async function checkAuthorizeRequest(p: AuthorizeParams, origin: string): Promise<AuthorizeCheck> {
  const client = p.client_id ? await getClient(p.client_id) : null
  if (!client) return { ok: false, fatal: true, message: 'Cliente desconocido.' }
  if (!p.redirect_uri || !redirectMatches(client.redirectUris, p.redirect_uri)) {
    return { ok: false, fatal: true, message: 'La dirección de vuelta (redirect_uri) no está registrada para este cliente.' }
  }
  const fail = (error: string, description: string): AuthorizeCheck =>
    ({ ok: false, fatal: false, redirectUri: p.redirect_uri!, error, description })
  if (p.response_type !== 'code') return fail('unsupported_response_type', 'Sólo response_type=code')
  if (!p.code_challenge || p.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(p.code_challenge)) {
    return fail('invalid_request', 'Se requiere PKCE con code_challenge_method=S256')
  }
  if (p.resource && p.resource.replace(/\/$/, '') !== resourceUrl(origin)) {
    return fail('invalid_target', 'Recurso desconocido')
  }
  const requested = (p.scope || SCOPE).split(/\s+/).filter(Boolean)
  const scopes = [...new Set([SCOPE, ...requested.filter(s => SUPPORTED_SCOPES.includes(s))])]
  return { ok: true, client, redirectUri: p.redirect_uri, scopes }
}

export function errorRedirect(redirectUri: string, error: string, description: string, state: string | undefined, origin: string): string {
  const u = new URL(redirectUri)
  u.searchParams.set('error', error)
  u.searchParams.set('error_description', description)
  if (state) u.searchParams.set('state', state)
  u.searchParams.set('iss', origin)
  return u.toString()
}

export async function createAuthorizationCode(args: {
  userId: string; clientId: string; redirectUri: string; codeChallenge: string; scopes: string[]; resource: string
}): Promise<string> {
  const code = randomToken()
  await (await db()).collection('oauth_codes').insertOne({
    codeHash: sha256(code),
    ...args,
    expiresAt: new Date(Date.now() + CODE_TTL_S * 1000),
    createdAt: new Date(),
  })
  return code
}

// ─── Tokens ───

type TokenError = { error: string; error_description: string }

async function issueTokens(d: Db, args: { userId: string; clientId: string; scopes: string[]; resource: string; familyId: string }) {
  const access = randomToken()
  const refresh = randomToken()
  const now = Date.now()
  await d.collection('oauth_tokens').insertMany([
    { tokenHash: sha256(access), kind: 'access', ...args, expiresAt: new Date(now + ACCESS_TTL_S * 1000), createdAt: new Date(now) },
    { tokenHash: sha256(refresh), kind: 'refresh', ...args, expiresAt: new Date(now + REFRESH_TTL_S * 1000), createdAt: new Date(now) },
  ])
  return {
    access_token: access,
    token_type: 'Bearer',
    expires_in: ACCESS_TTL_S,
    refresh_token: refresh,
    scope: args.scopes.join(' '),
  }
}

export async function exchangeCode(form: URLSearchParams): Promise<TokenError | Awaited<ReturnType<typeof issueTokens>>> {
  const code = form.get('code') || ''
  const verifier = form.get('code_verifier') || ''
  const clientId = form.get('client_id') || ''
  const redirectUri = form.get('redirect_uri') || ''
  if (!code || !verifier || !clientId) return { error: 'invalid_request', error_description: 'Faltan code, code_verifier o client_id' }
  const d = await db()
  // Un solo uso: se borra al canjearlo.
  const stored = await d.collection('oauth_codes').findOneAndDelete({ codeHash: sha256(code) })
  if (!stored || stored.expiresAt < new Date()) return { error: 'invalid_grant', error_description: 'Código inválido o caducado' }
  if (stored.clientId !== clientId) return { error: 'invalid_grant', error_description: 'El código no es de este cliente' }
  if (redirectUri && redirectUri !== stored.redirectUri) return { error: 'invalid_grant', error_description: 'redirect_uri no coincide' }
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || !safeEqual(s256(verifier), stored.codeChallenge)) {
    return { error: 'invalid_grant', error_description: 'PKCE no válido' }
  }
  if (!clientId.startsWith('https://')) {
    await d.collection('oauth_clients').updateOne(
      { clientId }, { $set: { lastUsedAt: new Date(), expiresAt: new Date(Date.now() + CLIENT_USED_TTL_S * 1000) } },
    )
  }
  return issueTokens(d, {
    userId: stored.userId, clientId, scopes: stored.scopes, resource: stored.resource, familyId: randomToken(12),
  })
}

export async function refreshTokens(form: URLSearchParams): Promise<TokenError | Awaited<ReturnType<typeof issueTokens>>> {
  const refresh = form.get('refresh_token') || ''
  const clientId = form.get('client_id') || ''
  if (!refresh) return { error: 'invalid_request', error_description: 'Falta refresh_token' }
  const d = await db()
  const hash = sha256(refresh)
  const now = new Date()
  // Se marca como usado (no se borra) para detectar si alguien lo vuelve a usar.
  const stored = await d.collection('oauth_tokens').findOneAndUpdate(
    { tokenHash: hash, kind: 'refresh', usedAt: { $exists: false } },
    { $set: { usedAt: now } },
  )
  if (!stored) {
    const used = await d.collection('oauth_tokens').findOne({ tokenHash: hash, kind: 'refresh' })
    if (used?.usedAt && now.getTime() - used.usedAt.getTime() > REFRESH_REUSE_GRACE_MS) {
      // Reutilización de un refresh token ya canjeado: posible robo. Se revoca toda la sesión.
      await d.collection('oauth_tokens').deleteMany({ familyId: used.familyId })
    }
    return { error: 'invalid_grant', error_description: 'refresh_token inválido o caducado' }
  }
  if (stored.expiresAt < now) return { error: 'invalid_grant', error_description: 'refresh_token inválido o caducado' }
  if (clientId && clientId !== stored.clientId) return { error: 'invalid_grant', error_description: 'El token no es de este cliente' }
  return issueTokens(d, {
    userId: stored.userId, clientId: stored.clientId, scopes: stored.scopes, resource: stored.resource, familyId: stored.familyId,
  })
}

export interface VerifiedToken {
  userId: string
  clientId: string
  scopes: string[]
  expiresAt: number
  resource: string
}

export async function verifyAccessToken(token: string): Promise<VerifiedToken | null> {
  if (!token || token.length > 200) return null
  const stored = await (await db()).collection('oauth_tokens').findOne({ tokenHash: sha256(token), kind: 'access' })
  if (!stored || stored.expiresAt < new Date()) return null
  return {
    userId: stored.userId,
    clientId: stored.clientId,
    scopes: stored.scopes,
    expiresAt: Math.floor(stored.expiresAt.getTime() / 1000),
    resource: stored.resource,
  }
}

// ─── Conexiones de la persona y revocación ───

export interface Grant {
  clientId: string
  name: string
  host: string
  verified: boolean
  since: Date
  lastRefresh: Date
}

/** Aplicaciones con acceso vigente a la cuenta de la persona. */
export async function listGrants(userId: string): Promise<Grant[]> {
  const d = await db()
  const rows = await d.collection('oauth_tokens').aggregate([
    { $match: { userId, kind: 'refresh', usedAt: { $exists: false }, expiresAt: { $gt: new Date() } } },
    { $group: { _id: '$clientId', since: { $min: '$createdAt' }, lastRefresh: { $max: '$createdAt' } } },
  ]).toArray()
  const grants: Grant[] = []
  for (const r of rows) {
    const client = await getClient(r._id)
    grants.push({
      clientId: r._id,
      name: client?.clientName ?? 'Aplicación',
      host: client?.displayHost ?? '?',
      verified: client?.verified ?? false,
      since: r.since,
      lastRefresh: r.lastRefresh,
    })
  }
  return grants.sort((a, b) => b.lastRefresh.getTime() - a.lastRefresh.getTime())
}

/** Quita a un cliente todo acceso a la cuenta de la persona (tokens y códigos pendientes). */
export async function revokeGrant(userId: string, clientId: string): Promise<number> {
  const d = await db()
  const [tokens] = await Promise.all([
    d.collection('oauth_tokens').deleteMany({ userId, clientId }),
    d.collection('oauth_codes').deleteMany({ userId, clientId }),
  ])
  return tokens.deletedCount
}

/** RFC 7009: revocar un token (access o refresh) invalida toda su sesión. */
export async function revokeToken(token: string): Promise<void> {
  if (!token || token.length > 200) return
  const d = await db()
  const stored = await d.collection('oauth_tokens').findOne({ tokenHash: sha256(token) })
  if (stored) await d.collection('oauth_tokens').deleteMany({ familyId: stored.familyId })
}
