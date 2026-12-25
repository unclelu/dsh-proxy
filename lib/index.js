import { AsyncLocalStorage } from "node:async_hooks";
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import Schema from "@deepseek-ai/schemastery";
// src/undici.ts
/**
* undici, loaded on first use. Importing it costs well over 100 ms, and a
* Harness with no proxied provider never needs it, so it must not ride along
* with the plugin's own import. `require` keeps the load synchronous for the
* callers that hand out a dispatcher from a getter.
*/
let loaded;
function undici() {
	return loaded ??= createRequire(import.meta.url)("undici");
}
// src/fetch-router.ts
/**
* Request-scoped transport selection.
*
* A provider's model call runs inside `llm/stream`; everything the adapter
* awaits from there (SDK construction, `fetch`, retries) shares one async
* context. The router keeps the chosen dispatcher in an AsyncLocalStorage
* and a thin `globalThis.fetch` wrapper passes it as `init.dispatcher`, which
* undici prefers over the global dispatcher. Outside such a scope the wrapper
* calls the original `fetch` untouched, so every other request keeps the
* global route (the global layer, or the launcher's env-var policy).
*
* A routed request goes through this package's own undici `fetch`: the
* `fetch` built into Node 22 bundles an older undici that cannot drive a
* dispatcher from undici 8 passed per request.
*
* The wrapper is process-wide and reference-counted, so a plugin reload or a
* second instance never stacks wrappers or removes one still in use.
*/
const STATE_KEY = Symbol.for("dsh-proxy.fetch-router.v1");
function acquireState() {
	const existing = globalThis[STATE_KEY];
	if (existing !== void 0) {
		existing.owners += 1;
		return existing;
	}
	if (typeof globalThis.fetch !== "function") throw new Error("@copylee/dsh-proxy: 当前 Node 运行时没有全局 fetch");
	const storage = new AsyncLocalStorage();
	const descriptor = Object.getOwnPropertyDescriptor(globalThis, "fetch");
	const original = globalThis.fetch;
	const routed = function fetch(input, init) {
		const scope = storage.getStore();
		if (scope === void 0) return original.call(globalThis, input, init);
		return routedFetch(input, init, scope.dispatcher);
	};
	Object.defineProperty(globalThis, "fetch", {
		configurable: true,
		enumerable: descriptor?.enumerable ?? true,
		writable: true,
		value: routed
	});
	const state = {
		owners: 1,
		storage,
		original,
		routed,
		descriptor
	};
	Object.defineProperty(globalThis, STATE_KEY, {
		configurable: true,
		value: state
	});
	return state;
}
/**
* Issue one request through `dispatcher`. A global `Request` is unpacked
* because undici's own `fetch` only recognizes its own Request class.
*/
async function routedFetch(input, init, dispatcher) {
	let url;
	let merged;
	if (typeof Request !== "undefined" && input instanceof Request) {
		url = input.url;
		merged = {
			method: input.method,
			headers: input.headers,
			signal: input.signal,
			redirect: input.redirect,
			...input.body === null ? {} : {
				body: input.body,
				duplex: "half"
			},
			...init
		};
	} else {
		url = input;
		merged = { ...init };
	}
	const { fetch: undiciFetch } = undici();
	return await undiciFetch(url, {
		...merged,
		dispatcher
	});
}
function scopedIterable(storage, scope, factory) {
	return { [Symbol.asyncIterator]() {
		let iterator;
		const target = () => {
			iterator ??= factory()[Symbol.asyncIterator]();
			return iterator;
		};
		return {
			next: (...args) => storage.run(scope, () => target().next(...args)),
			return: (value) => storage.run(scope, async () => {
				if (iterator?.return === void 0) return {
					done: true,
					value
				};
				return await iterator.return(value);
			}),
			throw: (error) => storage.run(scope, async () => {
				if (iterator?.throw === void 0) throw error;
				return await iterator.throw(error);
			})
		};
	} };
}
/** Take a hold on the process-wide fetch router. */
function acquireFetchRouter() {
	const state = acquireState();
	let released = false;
	return {
		run: (dispatcher, callback) => state.storage.run({ dispatcher }, callback),
		wrap: (dispatcher, factory) => scopedIterable(state.storage, { dispatcher }, factory),
		release() {
			if (released) return;
			released = true;
			state.owners -= 1;
			if (state.owners > 0) return;
			const host = globalThis;
			if (globalThis.fetch === state.routed) {
				if (state.descriptor === void 0) Reflect.deleteProperty(globalThis, "fetch");
				else Object.defineProperty(globalThis, "fetch", state.descriptor);
			}
			if (host[STATE_KEY] === state) Reflect.deleteProperty(host, STATE_KEY);
			state.storage.disable();
		}
	};
}
// src/proxy-url.ts
/** Proxy URL validation and credential-safe display. */
/** Why a proxy URL was refused, phrased for the user. */
var ProxyUrlError = class extends Error {
	name = "ProxyUrlError";
};
/**
* Parse a proxy URL the user typed.
*
* Only `http:` and `https:` forward proxies are accepted: the Harness transport
* (undici's ProxyAgent, like the launcher's own env-var policy) speaks CONNECT
* over HTTP. A bare `127.0.0.1:7890` is read as `http://127.0.0.1:7890`.
*
* @param raw - the configured value.
* @returns the normalized URL.
* @throws ProxyUrlError when the value cannot be used; the message never contains credentials.
*/
function parseProxyUrl(raw) {
	const text = raw.trim();
	if (text.length === 0) throw new ProxyUrlError("代理地址为空");
	const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`;
	let url;
	try {
		url = new URL(candidate);
	} catch {
		throw new ProxyUrlError("代理地址不是合法的 URL");
	}
	if (url.protocol === "socks:" || url.protocol.startsWith("socks")) throw new ProxyUrlError("不支持 SOCKS 代理，请改用代理软件的 HTTP 端口（如 Clash 的 7890 混合端口）");
	if (url.protocol !== "http:" && url.protocol !== "https:") throw new ProxyUrlError(`不支持的代理协议 ${url.protocol}，只支持 http:// 或 https://`);
	if (url.hostname.length === 0) throw new ProxyUrlError("代理地址缺少主机名");
	if (url.pathname !== "" && url.pathname !== "/" || url.search !== "" || url.hash !== "") throw new ProxyUrlError("代理地址不能包含路径、查询参数或片段");
	return url;
}
/**
* Render a proxy URL for logs and errors with any credentials masked.
* @param url - a parsed proxy URL.
* @returns `scheme://***@host:port` or `scheme://host:port`.
*/
function redactProxyUrl(url) {
	const auth = url.username !== "" || url.password !== "" ? "***@" : "";
	return `${url.protocol}//${auth}${url.host}`;
}
/** Mask credentials in URLs embedded in free-text error messages. */
function redactUrlCredentials(text) {
	return text.replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/]*@/gi, "$1***@");
}
// src/system-proxy.ts
function runCommand(file, args) {
	return new Promise((resolve) => {
		execFile(file, args, {
			timeout: 3e3,
			windowsHide: true
		}, (error, stdout) => resolve(error ? "" : stdout));
	});
}
function pickWindowsProxy(server) {
	if (!server.includes("=")) return server.trim() || void 0;
	const parts = Object.fromEntries(server.split(";").map((part) => part.split("=").map((x) => x.trim())).filter((pair) => pair.length === 2 && pair[1]));
	return parts.https ?? parts.http;
}
/** Same priority as dsh-free-search: environment, Windows Internet Settings, macOS scutil. */
async function detectSystemProxy(options = {}) {
	const env = options.env ?? process.env;
	const platform = options.platform ?? process.platform;
	const run = options.run ?? runCommand;
	const candidates = [];
	for (const name of [
		"HTTPS_PROXY",
		"https_proxy",
		"HTTP_PROXY",
		"http_proxy",
		"ALL_PROXY",
		"all_proxy"
	]) if (env[name]) candidates.push({
		url: env[name],
		source: `env ${name}`
	});
	if (platform === "win32") {
		const out = await run("reg", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"]);
		const server = out.match(/ProxyServer\s+REG_SZ\s+(.+)/i)?.[1];
		const picked = /ProxyEnable\s+REG_DWORD\s+0x0*1\b/i.test(out) && server ? pickWindowsProxy(server) : void 0;
		if (picked) candidates.push({
			url: picked,
			source: "Windows system proxy"
		});
	} else if (platform === "darwin") {
		const out = await run("scutil", ["--proxy"]);
		const field = (key) => out.match(new RegExp(`\\b${key}\\s*:\\s*(\\S+)`))?.[1];
		for (const kind of ["HTTPS", "HTTP"]) {
			const host = field(`${kind}Proxy`);
			if (field(`${kind}Enable`) === "1" && host) candidates.push({
				url: `${host.includes(":") ? `[${host}]` : host}:${field(`${kind}Port`) ?? "80"}`,
				source: "macOS system proxy"
			});
		}
	}
	for (const candidate of candidates) try {
		return {
			...candidate,
			url: parseProxyUrl(candidate.url).href.replace(/\/$/, "")
		};
	} catch {}
	return null;
}
// src/status-route.ts
const STATUS_PATH = "/api/dsh-proxy/proxy-status";
function isSameOriginRequest(req) {
	try {
		if (req.headers["sec-fetch-site"] === "cross-site") return false;
		const host = new URL(`http://${req.headers.host ?? ""}`);
		return req.headers.origin === void 0 || new URL(req.headers.origin).host === host.host;
	} catch {
		return false;
	}
}
/** Match the free-search bridge's loopback and same-origin checks. */
function isLocalRequest(req) {
	if (![
		"127.0.0.1",
		"::1",
		"::ffff:127.0.0.1"
	].includes(req.socket.remoteAddress ?? "")) return false;
	try {
		const host = new URL(`http://${req.headers.host ?? ""}`);
		if (![
			"localhost",
			"127.0.0.1",
			"[::1]"
		].includes(host.hostname)) return false;
	} catch {
		return false;
	}
	return isSameOriginRequest(req);
}
/**
* Admission for the status bridge. Hosts that pass an authenticated peer as
* the handler's third argument only reach the handler after authentication
* (see `auth: 'required'` below), so peer requests need just the same-origin
* check — this keeps LAN-bound GUIs (`dsh web --host <ip>`) working. Peers
* are absent on older hosts and for unauthenticated callers; those keep the
* loopback-only bridge checks.
*/
function isAllowedRequest(req, peer) {
	return peer ? isSameOriginRequest(req) : isLocalRequest(req);
}
function statusRoute(detect) {
	return {
		kind: "exact",
		path: STATUS_PATH,
		auth: "required",
		async handler(req, res, peer) {
			const send = (status, body) => {
				res.writeHead(status, {
					"content-type": "application/json; charset=utf-8",
					"cache-control": "no-store"
				});
				res.end(JSON.stringify(body));
			};
			if (!isAllowedRequest(req, peer)) return send(403, { ok: false });
			if (req.method !== "POST") return send(405, { ok: false });
			const system = await detect();
			send(200, {
				ok: true,
				value: { system: system ? {
					...system,
					url: redactProxyUrl(new URL(system.url))
				} : null }
			});
		}
	};
}
const PROVIDER_MODELS_PATH = "/api/dsh-proxy/provider-models";
const MAX_BODY_BYTES = 16384;
async function readBody(req) {
	const chunks = [];
	let total = 0;
	for await (const chunk of req) {
		const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
		total += buf.length;
		if (total > MAX_BODY_BYTES) throw new Error("BODY_TOO_LARGE");
		chunks.push(buf);
	}
	return Buffer.concat(chunks).toString("utf8");
}
function isUsableProviderId(value) {
	return typeof value === "string" && value.trim() !== "" && value.length <= 256 && !/[\u0000-\u001F\u007F]/.test(value);
}
function providerModelsRoute(getLlm) {
	return {
		kind: "exact",
		path: PROVIDER_MODELS_PATH,
		auth: "required",
		async handler(req, res, peer) {
			const send = (status, body) => {
				res.writeHead(status, {
					"content-type": "application/json; charset=utf-8",
					"cache-control": "no-store"
				});
				res.end(JSON.stringify(body));
			};
			const fail = (status, message) => send(status, {
				ok: false,
				error: { message }
			});
			if (!isAllowedRequest(req, peer)) return fail(403, "Forbidden");
			if (req.method !== "POST") return fail(405, "Method Not Allowed");
			let parsed;
			try {
				parsed = JSON.parse(await readBody(req));
			} catch (error) {
				return fail(400, error instanceof Error && error.message === "BODY_TOO_LARGE" ? "请求体过大" : "请求体不是合法 JSON");
			}
			const provider = isObjectBody(parsed) ? parsed.provider : void 0;
			if (!isUsableProviderId(provider)) return fail(400, "provider 无效");
			try {
				const llm = getLlm();
				const listModels = llm?.listModels;
				if (typeof listModels !== "function") return fail(500, "模型目录服务不可用");
				send(200, {
					ok: true,
					value: { models: (await listModels.call(llm, provider)).filter((item) => typeof item?.id === "string" && item.id !== "").map((item) => ({
						id: item.id,
						name: typeof item.name === "string" && item.name !== "" ? item.name : item.id
					})) }
				});
			} catch (error) {
				send(200, {
					ok: true,
					value: {
						models: [],
						error: redactUrlCredentials(error instanceof Error ? error.message : String(error)).slice(0, 256) || "模型目录拉取失败"
					}
				});
			}
		}
	};
}
function isObjectBody(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
// src/global.ts
/** Loopback is always direct: the Web UI and local servers would otherwise loop through the proxy. */
const LOOPBACK = [
	"localhost",
	"127.0.0.1",
	"::1",
	"[::1]",
	"0.0.0.0"
];
async function loadHostHttpProxy() {
	try {
		return await import("@deepseek-ai/dsh-http-proxy");
	} catch {
		return;
	}
}
/**
* Fallback for a Harness without `dsh-http-proxy`: swap undici's global
* dispatcher directly.
*/
async function installWithUndici(url, noProxy) {
	const { EnvHttpProxyAgent, getGlobalDispatcher, setGlobalDispatcher } = await import("undici");
	const previous = getGlobalDispatcher();
	const agent = new EnvHttpProxyAgent({
		httpProxy: url,
		httpsProxy: url,
		noProxy: [...LOOPBACK, ...noProxy].join(",")
	});
	setGlobalDispatcher(agent);
	return async () => {
		if (getGlobalDispatcher() === agent) setGlobalDispatcher(previous);
		await agent.close();
	};
}
/** Stable key of what an install depends on; `undefined` means "no global proxy". */
function keyOf(config) {
	if (!config.enabled || config.url.trim() === "") return void 0;
	return JSON.stringify([config.url.trim(), config.noProxy.map((host) => host.trim()).filter(Boolean)]);
}
var GlobalProxyLayer = class {
	options;
	key;
	dispose;
	/** Serializes installs: the host package requires LIFO disposal. */
	queue = Promise.resolve();
	constructor(options) {
		this.options = options;
	}
	/**
	* Bring the process-wide proxy in line with `config`.
	* @param config - the current global section.
	* @returns resolves once the new route is installed (or the invalid value was reported).
	*/
	apply(config) {
		const next = this.queue.then(() => this.reconcile(config));
		this.queue = next.catch(() => {});
		return next;
	}
	/** Remove this layer, restoring the launcher's own proxy policy. */
	close() {
		const next = this.queue.then(() => this.release());
		this.queue = next.catch(() => {});
		return next;
	}
	async release() {
		const dispose = this.dispose;
		this.dispose = void 0;
		this.key = void 0;
		await dispose?.();
	}
	async reconcile(config) {
		if (config.enabled && config.mode === "system") {
			const detected = await (this.options.detectSystemProxy ?? detectSystemProxy)();
			if (!detected) this.options.warn("未检测到可用的系统 HTTP(S) 代理，恢复启动时的代理设置");
			config = {
				...config,
				url: detected?.url ?? ""
			};
		}
		const key = keyOf(config);
		if (key === this.key) return;
		await this.release();
		if (key === void 0) {
			this.options.info("全局代理已关闭，恢复启动时的代理设置");
			return;
		}
		let url;
		try {
			url = parseProxyUrl(config.url);
		} catch (error) {
			this.options.warn(`全局代理未生效：${error.message}`);
			return;
		}
		const proxy = url.href.replace(/\/$/, "");
		const noProxy = config.noProxy.map((host) => host.trim()).filter(Boolean);
		const module = await (this.options.loadHttpProxy ?? loadHostHttpProxy)();
		if (module === void 0) this.dispose = await installWithUndici(proxy, noProxy);
		else {
			const values = {
				HTTP_PROXY: proxy,
				HTTPS_PROXY: proxy,
				...noProxy.length === 0 ? {} : { NO_PROXY: noProxy.join(",") }
			};
			this.dispose = await module.installProxyFromEnvironment({ get: (name) => name in values ? { value: values[name] } : void 0 }, (message) => {
				this.options.warn(`全局代理：${message}`);
			});
		}
		this.key = key;
		this.options.info(`全局代理已启用：${redactProxyUrl(url)}`);
	}
};
// src/provider-routes.ts
/** Route-table key for one model exception; NUL keeps slash-bearing model ids unambiguous. */
function modelRouteKey(provider, model) {
	return provider + "\0" + model;
}
/**
* Build the dispatchers for every enabled provider entry and every enabled
* per-model exception (provider-level `enabled: false` does not disable them).
* @param providers - the `providers` section.
* @returns the table, plus one issue per entry that could not be used (it stays on the global route).
*/
function createRouteTable(providers) {
	const routes = /* @__PURE__ */ new Map();
	const owned = /* @__PURE__ */ new Map();
	const route = (key, create, label) => {
		let cell = owned.get(key);
		if (cell === void 0) owned.set(key, cell = { create });
		const shared = cell;
		return {
			get dispatcher() {
				return shared.made ??= shared.create();
			},
			label
		};
	};
	const issues = [];
	const addRoute = (routeKey, cfg, issue) => {
		if (cfg.mode === "direct") {
			routes.set(routeKey, route("direct", () => new (undici()).Agent(), "直连"));
			return;
		}
		let url;
		try {
			url = parseProxyUrl(cfg.url);
		} catch (error) {
			issues.push({
				...issue,
				message: error.message
			});
			return;
		}
		const key = url.href;
		routes.set(routeKey, route(key, () => new (undici()).ProxyAgent({ uri: key.replace(/\/$/, "") }), redactProxyUrl(url)));
	};
	for (const [provider, entry] of Object.entries(providers)) {
		if (entry.enabled) addRoute(provider, entry, { provider });
		for (const [modelId, model] of Object.entries(entry.models ?? {})) {
			if (model.enabled === false) continue;
			addRoute(modelRouteKey(provider, modelId), model, {
				provider,
				model: modelId
			});
		}
	}
	return {
		table: {
			routes,
			async close() {
				await Promise.allSettled([...owned.values()].map((cell) => cell.made?.close()));
			}
		},
		issues
	};
}
// src/config.ts
/**
* Plugin configuration. Both sections are volatile: a Settings edit updates
* the running references and fires `loader/volatile-update` instead of
* remounting the plugin, so a changed proxy applies to the next request.
*/
const GlobalProxyConfig = Schema.object({
	enabled: Schema.boolean().default(false).description("启用全局代理"),
	mode: Schema.union(["proxy", "system"]).default("proxy").description("proxy：手动代理；system：自动检测系统代理"),
	url: Schema.string().default("").description("全局代理地址，例如 http://127.0.0.1:7890"),
	noProxy: Schema.array(String).default([]).description("不走代理的主机名（本机回环地址始终直连）")
});
const ModelProxyConfig = Schema.object({
	enabled: Schema.boolean().default(true).description("启用此模型的单独代理设置"),
	mode: Schema.union([
		"proxy",
		"direct",
		"system"
	]).default("proxy").description("proxy：复用全局代理；direct：强制直连"),
	url: Schema.string().default("").description("代理模式下统一使用全局代理地址，此地址不再使用（保留兼容）")
});
const ProviderProxyConfig = Schema.object({
	enabled: Schema.boolean().default(true).description("启用此提供商的单独代理设置"),
	mode: Schema.union([
		"proxy",
		"direct",
		"system"
	]).default("proxy").description("proxy：复用全局代理；direct：强制直连"),
	url: Schema.string().default("").description("代理模式下统一使用全局代理地址，此地址不再使用（保留兼容）"),
	models: Schema.dict(ModelProxyConfig).default({}).description("按模型 id 单独配置代理（精确匹配，区分大小写）")
});
const Config = Schema.object({
	global: GlobalProxyConfig.volatile(),
	providers: Schema.dict(ProviderProxyConfig).default({}).description("按 LLM 提供商 id 单独配置代理").volatile()
});
// src/index.ts
const name = "@copylee/dsh-proxy";
/**
* How long a replaced provider route stays open. A stream that started on it
* may still issue requests (a retry, a follow-up call) under its old scope.
*/
const RETIRED_ROUTE_GRACE_MS = 6e5;
/** Read both live references once, for one reconciliation. */
function snapshot(config) {
	return {
		global: config.global.get() ?? {
			enabled: false,
			url: "",
			noProxy: []
		},
		providers: config.providers.get() ?? {}
	};
}
/** Whether any enabled provider- or model-level entry needs system proxy detection. */
function needsSystemProxy(providers) {
	return Object.values(providers).some((entry) => entry.enabled && entry.mode === "system" || Object.values(entry.models ?? {}).some((m) => m.enabled !== false && m.mode === "system"));
}
/** Resolve `system` entries (provider and model level) to the detected proxy, without mutating the snapshot. */
function resolveSystemProxyUrls(providers, url) {
	let changed = false;
	const resolved = Object.fromEntries(Object.entries(providers).map(([id, entry]) => {
		let next = entry;
		if (entry.models !== void 0) {
			let modelsChanged = false;
			const models = Object.fromEntries(Object.entries(entry.models).map(([modelId, model]) => {
				if (model.mode !== "system") return [modelId, model];
				modelsChanged = true;
				return [modelId, {
					...model,
					mode: "proxy",
					url
				}];
			}));
			if (modelsChanged) next = {
				...next,
				models
			};
		}
		if (entry.mode === "system") next = {
			...next,
			mode: "proxy",
			url
		};
		if (next !== entry) changed = true;
		return [id, next];
	}));
	return changed ? resolved : providers;
}
/**
* Point every `proxy` entry (provider and model level) at the global proxy
* URL: per-entry proxy URLs are ignored, so choosing "use proxy" anywhere
* reuses the one global proxy setting. Runs before system resolution, so
* `system` entries are untouched here and get the detected proxy afterwards.
* Returns the original object when nothing changed.
*/
function resolveGlobalProxyUrls(providers, globalUrl) {
	let changed = false;
	const resolved = Object.fromEntries(Object.entries(providers).map(([id, entry]) => {
		let next = entry;
		if (entry.models !== void 0) {
			let modelsChanged = false;
			const models = Object.fromEntries(Object.entries(entry.models).map(([modelId, model]) => {
				if (model.mode !== "proxy" || model.url === globalUrl) return [modelId, model];
				modelsChanged = true;
				return [modelId, {
					...model,
					url: globalUrl
				}];
			}));
			if (modelsChanged) next = {
				...next,
				models
			};
		}
		if (entry.mode === "proxy" && entry.url !== globalUrl) next = {
			...next,
			url: globalUrl
		};
		if (next !== entry) changed = true;
		return [id, next];
	}));
	return changed ? resolved : providers;
}
function apply(context, config) {
	const ctx = context;
	const logger = ctx.logger("dsh-proxy");
	const launchEnv = { ...process.env };
	const detect = () => detectSystemProxy({ env: launchEnv });
	const global = new GlobalProxyLayer({
		detectSystemProxy: detect,
		info: (message) => {
			logger.info(message);
		},
		warn: (message) => {
			logger.warn(message);
		}
	});
	let table = createRouteTable({}).table;
	const retired = /* @__PURE__ */ new Set();
	let lastProviders;
	const updateProviders = (providers) => {
		if (providers === lastProviders) return;
		lastProviders = providers;
		const { table: next, issues } = createRouteTable(providers);
		for (const issue of issues) logger.warn(issue.model === void 0 ? `提供商 ${issue.provider} 的代理未生效：${issue.message}` : `提供商 ${issue.provider} 模型 ${issue.model} 的代理未生效：${issue.message}`);
		for (const [key, route] of next.routes) {
			const sep = key.indexOf("\0");
			logger.info(`提供商 ${sep < 0 ? key : `${key.slice(0, sep)}/${key.slice(sep + 1)}`} → ${route.label}`);
		}
		const previous = table;
		table = next;
		const timer = setTimeout(() => {
			retired.delete(timer);
			previous.close();
		}, RETIRED_ROUTE_GRACE_MS);
		timer.unref?.();
		retired.add(timer);
	};
	let generation = 0;
	let stopped = false;
	let resolvedKey = "";
	const reconcile = () => {
		const settings = snapshot(config);
		const current = ++generation;
		if (needsSystemProxy(settings.providers) || settings.global.mode === "system") detect().then((system) => {
			if (stopped || current !== generation) return;
			const resolved = resolveSystemProxyUrls(resolveGlobalProxyUrls(settings.providers, settings.global.mode === "system" ? system?.url ?? "" : settings.global.url), system?.url ?? "");
			const key = JSON.stringify(resolved);
			if (key !== resolvedKey) {
				resolvedKey = key;
				updateProviders(resolved);
			}
		}).catch((error) => logger.warn(`系统代理检测失败：${String(error)}`));
		else {
			resolvedKey = "";
			updateProviders(resolveGlobalProxyUrls(settings.providers, settings.global.url));
		}
		global.apply(settings.global).catch((error) => {
			logger.warn(`全局代理安装失败：${error instanceof Error ? error.message : String(error)}`);
		});
	};
	ctx.effect(() => {
		reconcile();
		const stop = ctx.on("loader/volatile-update", () => {
			reconcile();
		});
		const poll = setInterval(() => {
			const providers = snapshot(config).providers;
			if (snapshot(config).global.mode === "system" || needsSystemProxy(providers)) reconcile();
		}, 3e4);
		poll.unref?.();
		return async () => {
			stopped = true;
			stop();
			clearInterval(poll);
			for (const timer of retired) clearTimeout(timer);
			retired.clear();
			await Promise.allSettled([global.close(), table.close()]);
		};
	}, "dsh-proxy: routes");
	ctx.inject(["webServer"], (serverCtx) => {
		serverCtx.effect(() => {
			const offStatus = serverCtx.webServer.register(statusRoute(detect));
			const offModels = serverCtx.webServer.register(providerModelsRoute(() => ctx.get("llm")));
			return () => {
				offModels();
				offStatus();
			};
		}, "dsh-proxy: web bridges");
	});
	ctx.inject(["llm"], (llmCtx) => {
		llmCtx.effect(() => {
			const router = acquireFetchRouter();
			const stopStream = llmCtx.on("llm/stream", (options, next) => {
				const route = options.provider === void 0 ? void 0 : (options.model === void 0 ? void 0 : table.routes.get(modelRouteKey(options.provider, options.model))) ?? table.routes.get(options.provider);
				return route === void 0 ? next() : router.wrap(route.dispatcher, next);
			}, { global: true });
			const llm = llmCtx.llm;
			const original = llm.discoverModels;
			let patched;
			if (typeof original === "function") {
				patched = function discoverModels(settingsNs, request, signal) {
					const route = request?.provider === void 0 ? void 0 : table.routes.get(request.provider);
					const call = () => original.call(this, settingsNs, request, signal);
					return route === void 0 ? call() : router.run(route.dispatcher, call);
				};
				try {
					llm.discoverModels = patched;
				} catch {
					patched = void 0;
				}
			}
			return () => {
				stopStream();
				if (patched !== void 0 && llm.discoverModels === patched) llm.discoverModels = original;
				router.release();
			};
		}, "dsh-proxy: provider routing");
	});
}
export { Config, ProxyUrlError, RETIRED_ROUTE_GRACE_MS, apply, name, parseProxyUrl, redactProxyUrl };
