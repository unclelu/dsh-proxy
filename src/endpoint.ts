/**
 * HTTP endpoint framework for the two web bridges (design G4):
 * admission (`auth: 'required'`, enforced by the host) stays in the
 * route definition; body reading with a byte limit, JSON parsing and
 * the unified error packet live here so handlers only declare their
 * differences. A throwing handler becomes a 500 packet with a
 * credential-redacted, truncated message instead of rejecting into
 * the host (BUG-05).
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { redactUrlCredentials } from './proxy-url.ts'

export interface EndpointResult {
  status: number
  body: unknown
}

export interface EndpointContext {
  req: IncomingMessage
  peer: object | undefined
  /** Parsed JSON body (only when `bodyLimit` was set). */
  body: unknown
  /** Reply with an arbitrary status/body (keeps legacy packet shapes). */
  result(status: number, body: unknown): EndpointResult
  /** Reply with the unified error packet `{ ok: false, error: { message } }`. */
  fail(status: number, message: string): EndpointResult
  /** Reply 200 with `{ ok: true, value }`. */
  ok(value: unknown): EndpointResult
}

export interface EndpointOptions {
  path: string
  /** When set, the framework reads and JSON-parses the body under this byte limit. */
  bodyLimit?: number
  handler(ctx: EndpointContext): Promise<EndpointResult>
}

export interface EndpointRoute {
  kind: 'exact'
  path: string
  auth: 'required'
  handler(req: IncomingMessage, res: ServerResponse, peer?: object): Promise<void>
}

const MAX_ERROR_MESSAGE_CHARS = 256

async function readBody(req: IncomingMessage, limit: number): Promise<string> {
  const chunks: Buffer[] = []
  let total = 0
  let oversized = false
  // Drain (and discard) past the limit instead of throwing mid-stream:
  // abandoning the request stream destroys the socket, so the 400 could
  // never reach the client. Memory stays bounded by `limit`.
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
    total += buf.length
    if (total > limit) oversized = true
    else chunks.push(buf)
  }
  if (oversized) throw new Error('BODY_TOO_LARGE')
  return Buffer.concat(chunks).toString('utf8')
}

/** Build one webServer route with admission, body limit and error packet. */
export function createEndpoint(options: EndpointOptions): EndpointRoute {
  const send = (res: ServerResponse, status: number, body: unknown): void => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify(body))
  }
  const fail = (status: number, message: string): EndpointResult => ({ status, body: { ok: false, error: { message } } })
  return {
    kind: 'exact',
    path: options.path,
    auth: 'required',
    async handler(req, res, peer) {
      try {
        let body: unknown
        // GET/HEAD carry no body to parse; the handler's own method
        // check answers them (405) instead of a body-parse 400.
        if (options.bodyLimit !== undefined && req.method !== 'GET' && req.method !== 'HEAD') {
          let text: string
          try {
            text = await readBody(req, options.bodyLimit)
          } catch (error) {
            const blocked = fail(400, error instanceof Error && error.message === 'BODY_TOO_LARGE' ? '请求体过大' : '请求体不是合法 JSON')
            send(res, blocked.status, blocked.body)
            return
          }
          try {
            body = JSON.parse(text)
          } catch {
            const blocked = fail(400, '请求体不是合法 JSON')
            send(res, blocked.status, blocked.body)
            return
          }
        }
        const ctx: EndpointContext = {
          req,
          peer,
          body,
          result: (status, resultBody) => ({ status, body: resultBody }),
          fail,
          ok: value => ({ status: 200, body: { ok: true, value } }),
        }
        const out = await options.handler(ctx)
        send(res, out.status, out.body)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        send(res, 500, { ok: false, error: { message: redactUrlCredentials(message).slice(0, MAX_ERROR_MESSAGE_CHARS) || '内部错误' } })
      }
    },
  }
}
