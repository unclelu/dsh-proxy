import type { IncomingMessage, ServerResponse } from 'node:http'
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
 * (see `auth: 'required'` below), so peer requests need just the same-origin
 * check — this keeps LAN-bound GUIs (`dsh web --host <ip>`) working. Peers
 * are absent on older hosts and for unauthenticated callers; those keep the
 * loopback-only bridge checks.
 */
export function isAllowedRequest(req: IncomingMessage, peer?: object): boolean {
  return peer ? isSameOriginRequest(req) : isLocalRequest(req)
}

export function statusRoute(detect: () => Promise<SystemProxy | null>) {
  return {
    kind: 'exact' as const,
    path: STATUS_PATH,
    auth: 'required' as const,
    async handler(req: IncomingMessage, res: ServerResponse, peer?: object) {
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify(body))
      }
      if (!isAllowedRequest(req, peer)) return send(403, { ok: false })
      if (req.method !== 'POST') return send(405, { ok: false })
      const system = await detect()
      send(200, { ok: true, value: { system: system ? { ...system, url: redactProxyUrl(new URL(system.url)) } : null } })
    },
  }
}

export const PROVIDER_MODELS_PATH = '/api/dsh-proxy/provider-models'

/** The slice of the host `llm` service this endpoint forwards to. */
export interface ModelCatalogService {
  listModels?: (provider: string) => Promise<readonly { id: string; name: string }[]>
}

const MAX_BODY_BYTES = 16 * 1024

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > MAX_BODY_BYTES) throw new Error('BODY_TOO_LARGE')
    chunks.push(buf)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function isUsableProviderId(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && value.length <= 256 && !/[\u0000-\u001F\u007F]/.test(value)
}

export function providerModelsRoute(getLlm: () => ModelCatalogService | undefined | null) {
  return {
    kind: 'exact' as const,
    path: PROVIDER_MODELS_PATH,
    auth: 'required' as const,
    async handler(req: IncomingMessage, res: ServerResponse, peer?: object) {
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify(body))
      }
      const fail = (status: number, message: string) => send(status, { ok: false, error: { message } })
      if (!isAllowedRequest(req, peer)) return fail(403, 'Forbidden')
      if (req.method !== 'POST') return fail(405, 'Method Not Allowed')
      let parsed: unknown
      try {
        parsed = JSON.parse(await readBody(req))
      } catch (error) {
        return fail(400, error instanceof Error && error.message === 'BODY_TOO_LARGE' ? '请求体过大' : '请求体不是合法 JSON')
      }
      const provider = isObjectBody(parsed) ? parsed.provider : undefined
      if (!isUsableProviderId(provider)) return fail(400, 'provider 无效')
      try {
        const llm = getLlm()
        const listModels = llm?.listModels
        if (typeof listModels !== 'function') return fail(500, '模型目录服务不可用')
        const models = await listModels.call(llm, provider)
        send(200, {
          ok: true,
          value: {
            models: models
              .filter(item => typeof item?.id === 'string' && item.id !== '')
              .map(item => ({ id: item.id, name: typeof item.name === 'string' && item.name !== '' ? item.name : item.id })),
          },
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        send(200, { ok: true, value: { models: [], error: redactUrlCredentials(message).slice(0, 256) || '模型目录拉取失败' } })
      }
    },
  }
}

function isObjectBody(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
