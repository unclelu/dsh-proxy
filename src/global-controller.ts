/**
 * Global proxy controller: the reconcile state machine for the
 * process-wide proxy (design G3). `transition(desired)` is the only
 * entry point: an unchanged desired key returns immediately — before
 * any warning — so an anomaly warns exactly once per entry into the
 * state and re-arms after leaving it (BUG-04). The only install path
 * is the Harness host package; when it is missing every want degrades
 * to direct with one warning, and an install failure deterministically
 * restores the pre-install proxy environment snapshot (BUG-13).
 */
import type { DesiredGlobalState } from "./semantics.ts"
import { redactProxyUrl, redactUrlCredentials } from "./proxy-url.ts"

type Dispose = () => Promise<void>

/** The subset of `@deepseek-ai/dsh-http-proxy` this layer uses. */
export interface HttpProxyModule {
  installProxyFromEnvironment(
    env: { get(name: string): { readonly value: string } | undefined },
    report: (message: string) => void,
  ): Promise<Dispose>
}

export interface GlobalControllerOptions {
  /** Loads the Harness proxy package; resolves `undefined` when the host does not ship it. */
  loadHttpProxy?: () => Promise<HttpProxyModule | undefined>
  info(message: string): void
  warn(message: string): void
}

/** Proxy variable names snapshotted around an install for BUG-13 restore. */
const PROXY_ENV_NAMES = [
  "http_proxy", "HTTP_PROXY", "https_proxy", "HTTPS_PROXY",
  "all_proxy", "ALL_PROXY", "no_proxy", "NO_PROXY",
] as const

function snapshotProxyEnv(): Map<string, string | undefined> {
  return new Map(PROXY_ENV_NAMES.map(name => [name, process.env[name]]))
}

function restoreProxyEnv(snapshot: Map<string, string | undefined>): void {
  for (const [name, value] of snapshot) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
}

async function loadHostHttpProxy(): Promise<HttpProxyModule | undefined> {
  try {
    return await import("@deepseek-ai/dsh-http-proxy") as HttpProxyModule
  } catch {
    return undefined
  }
}

export class GlobalController {
  private key: string | undefined
  private dispose: Dispose | undefined
  /** Serializes transitions: the host package requires LIFO disposal. */
  private queue: Promise<void> = Promise.resolve()
  private modulePromise: Promise<HttpProxyModule | undefined> | undefined
  /** Settled host probe result; undefined until the probe lands. */
  private probedHost: boolean | undefined

  constructor(private readonly options: GlobalControllerOptions) {
    // Warm the probe at construction so the first reconcile after
    // apply() usually finds a settled answer instead of awaiting it.
    void this.hostModule()
  }

  /** Whether the host proxy package is present (probed once, then cached). */
  hostAvailable(): Promise<boolean> {
    return this.hostModule().then(module => module !== undefined)
  }

  /** Bring the process-wide proxy in line with `desired`; same key is a no-op. */
  transition(desired: DesiredGlobalState): Promise<void> {
    const next = this.queue.then(() => this.apply(desired))
    this.queue = next.catch(() => {})
    return next
  }

  /** Remove this layer, restoring the launcher's own proxy policy. */
  close(): Promise<void> {
    const next = this.queue.then(() => this.release())
    this.queue = next.catch(() => {})
    return next
  }

  private async release(): Promise<void> {
    const dispose = this.dispose
    this.dispose = undefined
    this.key = undefined
    await dispose?.()
  }

  private async apply(desired: DesiredGlobalState): Promise<void> {
    // Dedup first: warnings must never precede the unchanged-key return.
    if (desired.key === this.key) return
    this.key = desired.key
    try {
      await this.releaseCurrent()
    } catch (error) {
      // Release failed before anything new was installed: forget the
      // key so the same desired state is retried, not deduped away.
      this.key = undefined
      throw error
    }
    const { options } = this
    switch (desired.want.kind) {
      case "off":
        options.info("全局代理已关闭，恢复启动时的代理设置")
        return
      case "host-missing":
        options.warn("宿主代理包不可用，全局代理已停用，所有请求直连")
        return
      case "system-unavailable":
        options.warn("未检测到可用的系统 HTTP(S) 代理，恢复启动时的代理设置")
        return
      case "manual-invalid":
        options.warn(`全局代理未生效：${desired.want.reason}`)
        return
      case "install": {
        const module = await this.hostModule()
        if (module === undefined) {
          options.warn("宿主代理包不可用，全局代理已停用，所有请求直连")
          return
        }
        const { url, noProxy } = desired.want
        const values: Record<string, string> = {
          HTTP_PROXY: url,
          HTTPS_PROXY: url,
          ...(noProxy.length === 0 ? {} : { NO_PROXY: noProxy.join(",") }),
        }
        const snapshot = snapshotProxyEnv()
        try {
          this.dispose = await module.installProxyFromEnvironment(
            { get: name => name in values ? { value: values[name]! } : undefined },
            message => { options.warn(`全局代理：${redactUrlCredentials(message)}`) },
          )
        } catch (error) {
          // Deterministic compensation: put the environment back exactly
          // as it was; never retry an install on a cleared environment.
          restoreProxyEnv(snapshot)
          this.key = undefined
          options.warn(`全局代理安装失败：${redactUrlCredentials(error instanceof Error ? error.message : String(error))}`)
          return
        }
        options.info(`全局代理已启用：${redactProxyUrl(new URL(url))}`)
        return
      }
    }
  }

  private async releaseCurrent(): Promise<void> {
    const dispose = this.dispose
    this.dispose = undefined
    await dispose?.()
  }

  private hostModule(): Promise<HttpProxyModule | undefined> {
    // A rejected load is evicted (and reported as host-missing) instead
    // of being cached forever or surfacing as an unhandled rejection
    // from the constructor's warm-up probe.
    this.modulePromise ??= (this.options.loadHttpProxy ?? loadHostHttpProxy)().then(
      module => { this.probedHost = module !== undefined; return module },
      () => { this.modulePromise = undefined; this.probedHost = false; return undefined },
    )
    return this.modulePromise
  }

  /** The settled probe result, or undefined while it is still in flight. */
  cachedHostAvailable(): boolean | undefined {
    return this.probedHost
  }
}
