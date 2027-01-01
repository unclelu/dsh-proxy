import type { IncomingMessage } from 'node:http'
import { createEndpoint } from './endpoint.ts'
import { redactProxyUrl, redactUrlCredentials } from './proxy-url.ts'
import type { SystemProxy } from './system-proxy.ts'

export const STATUS_PATH = '/api/dsh-proxy/proxy-status'

function isSameOriginRequest(req: IncomingMessage): boolean {
  try {
    if (req.headers['sec-fetch-site'] === 'cross-site') return false
    const host = new URL(`http://${req.headers.host ?? ''}`)
    return req.headers.origin === undefined || new URL(req.headers.origin).host === host.host
  } catch { return false }
}

/** Match the free-search bridge's loopback and same-origin checks. */
export function isLocalRequest(req: IncomingMessage): boolean {
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '')) return false
  try {
    const host = new URL(`http://${req.headers.host ?? ''}`)
    if (!['localhost', '127.0.0.1', '[::1]'].includes(host.hostname)) return false
  } catch { return false }
  return isSameOriginRequest(req)
}

/**
 * Admission for the status bridge. Hosts that pass an authenticated peer as
 * the handler's third argument only reach the handler after authentication
 * (see `auth: 'required'` in createEndpoint), so peer requests need just the
 * same-origin check — this keeps LAN-bound GUIs (`dsh web --host <ip>`) working.
 * Peers are absent on older hosts and for unauthenticated callers; those keep
 * the loopback-only bridge checks.
 */
export function isAllowedRequest(req: IncomingMessage, peer?: object): boolean {
  return peer ? isSameOriginRequest(req) : isLocalRequest(req)
}

export function statusRoute(detect: () => Promise<SystemProxy | null>) {
  return createEndpoint({
    path: STATUS_PATH,
    handler: async ctx => {
      if (!isAllowedRequest(ctx.req, ctx.peer)) return ctx.result(403, { ok: false })
      if (ctx.req.method !== 'POST') return ctx.result(405, { ok: false })
      const system = await detect()
      return ctx.ok({ system: system ? { ...system, url: redactProxyUrl(new URL(system.url)) } : null })
    },
  })
}

export const PROVIDER_MODELS_PATH = '/api/dsh-proxy/provider-models'

/** The slice of the host `llm` service this endpoint forwards to. */
export interface ModelCatalogService {
  listModels?: (provider: string) => Promise<readonly { id: string; name: string }[]>
}

const MAX_BODY_BYTES = 16 * 1024

/**
 * Provider id admission for the models bridge, an intentionally loose
 * caliber of its own: any non-blank string up to 256 chars without
 * control characters. Provider ids are host-registered names, not
 * config keys, so the config-side id rules do not apply here.
 */
function isUsableProviderId(value: unknown): value is string {
  // eslint-disable-next-line no-control-regex -- intentional: reject control characters in provider ids
  return typeof value === 'string' && value.trim() !== '' && value.length <= 256 && !/[\u0000-\u001F\u007F]/.test(value)
}

export function providerModelsRoute(getLlm: () => ModelCatalogService | undefined | null) {
  return createEndpoint({
    path: PROVIDER_MODELS_PATH,
    bodyLimit: MAX_BODY_BYTES,
    handler: async ctx => {
      if (!isAllowedRequest(ctx.req, ctx.peer)) return ctx.fail(403, 'Forbidden')
      if (ctx.req.method !== 'POST') return ctx.fail(405, 'Method Not Allowed')
      const provider = isObjectBody(ctx.body) ? ctx.body.provider : undefined
      if (!isUsableProviderId(provider)) return ctx.fail(400, 'provider 无效')
      const llm = getLlm()
      const listModels = llm?.listModels
      if (typeof listModels !== 'function') return ctx.fail(500, '模型目录服务不可用')
      try {
        const models = await listModels.call(llm, provider)
        return ctx.ok({
          models: models
            .filter(item => typeof item?.id === 'string' && item.id !== '')
            .map(item => ({ id: item.id, name: typeof item.name === 'string' && item.name !== '' ? item.name : item.id })),
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        return ctx.ok({ models: [], error: redactUrlCredentials(message).slice(0, 256) || '模型目录拉取失败' })
      }
    },
  })
}

function isObjectBody(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
