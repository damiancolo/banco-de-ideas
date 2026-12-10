'use server'

import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import {
  checkAuthorizeRequest, createAuthorizationCode, errorRedirect, originFromHeaders, resourceUrl, type AuthorizeParams,
} from '@/lib/oauth'

const FIELDS = ['client_id', 'redirect_uri', 'response_type', 'state', 'code_challenge', 'code_challenge_method', 'scope', 'resource'] as const

function readParams(form: FormData): AuthorizeParams {
  const p: AuthorizeParams = {}
  for (const f of FIELDS) {
    const v = form.get(f)
    if (typeof v === 'string') p[f] = v
  }
  return p
}

export async function approve(form: FormData) {
  const params = readParams(form)
  const origin = originFromHeaders(await headers())
  const check = await checkAuthorizeRequest(params, origin)
  if (!check.ok) {
    if (check.fatal) throw new Error(check.message)
    redirect(errorRedirect(check.redirectUri, check.error, check.description, params.state, origin))
  }
  const session = await auth()
  if (!session?.user?.id) throw new Error('Sesión caducada: vuelve a conectar el conector.')

  const code = await createAuthorizationCode({
    userId: session.user.id,
    clientId: check.client.clientId,
    redirectUri: check.redirectUri,
    codeChallenge: params.code_challenge!,
    scopes: check.scopes,
    resource: resourceUrl(origin),
  })
  const back = new URL(check.redirectUri)
  back.searchParams.set('code', code)
  if (params.state) back.searchParams.set('state', params.state)
  back.searchParams.set('iss', origin)
  redirect(back.toString())
}

export async function deny(form: FormData) {
  const params = readParams(form)
  const origin = originFromHeaders(await headers())
  const check = await checkAuthorizeRequest(params, origin)
  if (!check.ok) {
    if (check.fatal) throw new Error(check.message)
    redirect(errorRedirect(check.redirectUri, check.error, check.description, params.state, origin))
  }
  redirect(errorRedirect(check.redirectUri, 'access_denied', 'La persona no ha dado permiso', params.state, origin))
}
