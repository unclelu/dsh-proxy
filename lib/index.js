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
* A routed request goes through this package's own undici `fetch`
* (fallback branch, pending the CI Node 24 leg of the Task 4 spike):
* the dispatcher comes from the host factory, and a global `Request`
* is first repacked with the native constructor so no spec field is
* dropped (BUG-06), then unpacked field by field for undici's fetch.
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
* Repack a global `Request` through the native constructor with the
* caller's `init` merged over it. The native constructor is the single
* source of truth for every spec field (credentials, keepalive, cache,
* mode, referrer, ...), so none can be dropped by a hand-copied field
* list (BUG-06). A streamed body needs `duplex: 'half'` to be cloneable.
*/
function repackRequest(input, init) {
	const merged = { ...init };
	const body = merged.body !== void 0 ? merged.body : input.body;
	if ((body instanceof ReadableStream || body !== null && typeof body === "object" && Symbol.asyncIterator in body) && merged.duplex === void 0) merged.duplex = "half";
	return new Request(input, merged);
}
/** Unpack every spec field of a (repacked) Request for undici's fetch. */
function requestToInit(request) {
	return {
		method: request.method,
		headers: request.headers,
		...request.body === null ? {} : {
			body: request.body,
			duplex: "half"
		},
		redirect: request.redirect,
		credentials: request.credentials,
		mode: request.mode,
		cache: request.cache,
		referrer: request.referrer,
		referrerPolicy: request.referrerPolicy,
		integrity: request.integrity,
		priority: request.priority,
		keepalive: request.keepalive,
		signal: request.signal
	};
}
/** Issue one request through `dispatcher` with this package's undici fetch. */
async function routedFetch(input, init, dispatcher) {
	const { fetch: undiciFetch } = undici();
	if (typeof Request !== "undefined" && input instanceof Request) {
		const packed = repackRequest(input, init);
		return await undiciFetch(packed.url, {
			...requestToInit(packed),
			dispatcher
		});
	}
	return await undiciFetch(input, {
		...init,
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
	return text.replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/]*@/gi, "$1***@").replace(/[^\s/:@'"<>()[\]{}]+:[^\s/@'"<>()[\]{}]+@/g, "***:***@");
}
const detectionCache = /* @__PURE__ */ new Map();
const runIds = /* @__PURE__ */ new WeakMap();
let nextRunId = 1;
function runKey(run) {
	let id = runIds.get(run);
	if (id === void 0) runIds.set(run, id = nextRunId++);
	return id;
}
const PROXY_ENV_NAMES$1 = [
	"HTTPS_PROXY",
	"https_proxy",
	"HTTP_PROXY",
	"http_proxy",
	"ALL_PROXY",
	"all_proxy"
];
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
	const parts = Object.fromEntries(server.split(";").map((part) => part.split("=").map((x) => x.trim())).filter((pair) => pair.length === 2 && pair[1]).map(([key, value]) => [key.toLowerCase(), value]));
	return parts.https ?? parts.http;
}
/** Same priority as dsh-free-search: environment, Windows Internet Settings, macOS scutil. */
async function detectSystemProxy(options = {}) {
	if (options.cache === false) return detectUncached(options);
	const platform = options.platform ?? process.platform;
	const run = options.run ?? runCommand;
	const env = options.env ?? process.env;
	const key = `${platform}|${runKey(run)}|${JSON.stringify(PROXY_ENV_NAMES$1.map((name) => env[name] ?? ""))}`;
	const hit = detectionCache.get(key);
	if (hit !== void 0 && Date.now() - hit.at < 3e4) return hit.value;
	const value = await detectUncached(options);
	detectionCache.set(key, {
		at: Date.now(),
		value
	});
	return value;
}
async function detectUncached(options) {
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
				url: `${host.includes(":") ? `[${host}]` : host}:${field(`${kind}Port`) ?? (kind === "HTTPS" ? "443" : "80")}`,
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
// src/endpoint.ts
const MAX_ERROR_MESSAGE_CHARS = 256;
async function readBody(req, limit) {
	const chunks = [];
	let total = 0;
	let oversized = false;
	for await (const chunk of req) {
		const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
		total += buf.length;
		if (total > limit) oversized = true;
		else chunks.push(buf);
	}
	if (oversized) throw new Error("BODY_TOO_LARGE");
	return Buffer.concat(chunks).toString("utf8");
}
/** Build one webServer route with admission, body limit and error packet. */
function createEndpoint(options) {
	const send = (res, status, body) => {
		res.writeHead(status, {
			"content-type": "application/json; charset=utf-8",
			"cache-control": "no-store"
		});
		res.end(JSON.stringify(body));
	};
	const fail = (status, message) => ({
		status,
		body: {
			ok: false,
			error: { message }
		}
	});
	return {
		kind: "exact",
		path: options.path,
		auth: "required",
		async handler(req, res, peer) {
			try {
				let body;
				if (options.bodyLimit !== void 0 && req.method !== "GET" && req.method !== "HEAD") {
					let text;
					try {
						text = await readBody(req, options.bodyLimit);
					} catch (error) {
						const blocked = fail(400, error instanceof Error && error.message === "BODY_TOO_LARGE" ? "请求体过大" : "请求体不是合法 JSON");
						send(res, blocked.status, blocked.body);
						return;
					}
					try {
						body = JSON.parse(text);
					} catch {
						const blocked = fail(400, "请求体不是合法 JSON");
						send(res, blocked.status, blocked.body);
						return;
					}
				}
				const ctx = {
					req,
					peer,
					body,
					result: (status, resultBody) => ({
						status,
						body: resultBody
					}),
					fail,
					ok: (value) => ({
						status: 200,
						body: {
							ok: true,
							value
						}
					})
				};
				const out = await options.handler(ctx);
				send(res, out.status, out.body);
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				send(res, 500, {
					ok: false,
					error: { message: redactUrlCredentials(message).slice(0, MAX_ERROR_MESSAGE_CHARS) || "内部错误" }
				});
			}
		}
	};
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
* (see `auth: 'required'` in createEndpoint), so peer requests need just the
* same-origin check — this keeps LAN-bound GUIs (`dsh web --host <ip>`) working.
* Peers are absent on older hosts and for unauthenticated callers; those keep
* the loopback-only bridge checks.
*/
function isAllowedRequest(req, peer) {
	return peer ? isSameOriginRequest(req) : isLocalRequest(req);
}
function statusRoute(detect) {
	return createEndpoint({
		path: STATUS_PATH,
		handler: async (ctx) => {
			if (!isAllowedRequest(ctx.req, ctx.peer)) return ctx.result(403, { ok: false });
			if (ctx.req.method !== "POST") return ctx.result(405, { ok: false });
			const system = await detect();
			return ctx.ok({ system: system ? {
				...system,
				url: redactProxyUrl(new URL(system.url))
			} : null });
		}
	});
}
const PROVIDER_MODELS_PATH = "/api/dsh-proxy/provider-models";
const MAX_BODY_BYTES = 16384;
/**
* Provider id admission for the models bridge, an intentionally loose
* caliber of its own: any non-blank string up to 256 chars without
* control characters. Provider ids are host-registered names, not
* config keys, so the config-side id rules do not apply here.
*/
function isUsableProviderId(value) {
	return typeof value === "string" && value.trim() !== "" && value.length <= 256 && !/[\u0000-\u001F\u007F]/.test(value);
}
function providerModelsRoute(getLlm) {
	return createEndpoint({
		path: PROVIDER_MODELS_PATH,
		bodyLimit: MAX_BODY_BYTES,
		handler: async (ctx) => {
			if (!isAllowedRequest(ctx.req, ctx.peer)) return ctx.fail(403, "Forbidden");
			if (ctx.req.method !== "POST") return ctx.fail(405, "Method Not Allowed");
			const provider = isObjectBody(ctx.body) ? ctx.body.provider : void 0;
			if (!isUsableProviderId(provider)) return ctx.fail(400, "provider 无效");
			const llm = getLlm();
			const listModels = llm?.listModels;
			if (typeof listModels !== "function") return ctx.fail(500, "模型目录服务不可用");
			try {
				const models = await listModels.call(llm, provider);
				return ctx.ok({ models: models.filter((item) => typeof item?.id === "string" && item.id !== "").map((item) => ({
					id: item.id,
					name: typeof item.name === "string" && item.name !== "" ? item.name : item.id
				})) });
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				return ctx.ok({
					models: [],
					error: redactUrlCredentials(message).slice(0, 256) || "模型目录拉取失败"
				});
			}
		}
	});
}
function isObjectBody(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
// src/global-controller.ts
/** Proxy variable names snapshotted around an install for BUG-13 restore. */
const PROXY_ENV_NAMES = [
	"http_proxy",
	"HTTP_PROXY",
	"https_proxy",
	"HTTPS_PROXY",
	"all_proxy",
	"ALL_PROXY",
	"no_proxy",
	"NO_PROXY"
];
function snapshotProxyEnv() {
	return new Map(PROXY_ENV_NAMES.map((name) => [name, process.env[name]]));
}
function restoreProxyEnv(snapshot) {
	for (const [name, value] of snapshot) if (value === void 0) delete process.env[name];
	else process.env[name] = value;
}
async function loadHostHttpProxy() {
	try {
		return await import("@deepseek-ai/dsh-http-proxy");
	} catch {
		return;
	}
}
var GlobalController = class {
	options;
	key;
	dispose;
	/** Serializes transitions: the host package requires LIFO disposal. */
	queue = Promise.resolve();
	modulePromise;
	/** Settled host probe result; undefined until the probe lands. */
	probedHost;
	constructor(options) {
		this.options = options;
		this.hostModule();
	}
	/** Whether the host proxy package is present (probed once, then cached). */
	hostAvailable() {
		return this.hostModule().then((module) => module !== void 0);
	}
	/** Bring the process-wide proxy in line with `desired`; same key is a no-op. */
	transition(desired) {
		const next = this.queue.then(() => this.apply(desired));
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
	async apply(desired) {
		if (desired.key === this.key) return;
		this.key = desired.key;
		try {
			await this.releaseCurrent();
		} catch (error) {
			this.key = void 0;
			throw error;
		}
		const { options } = this;
		switch (desired.want.kind) {
			case "off":
				options.info("全局代理已关闭，恢复启动时的代理设置");
				return;
			case "host-missing":
				options.warn("宿主代理包不可用，全局代理已停用，所有请求直连");
				return;
			case "system-unavailable":
				options.warn("未检测到可用的系统 HTTP(S) 代理，恢复启动时的代理设置");
				return;
			case "manual-invalid":
				options.warn(`全局代理未生效：${desired.want.reason}`);
				return;
			case "install": {
				const module = await this.hostModule();
				if (module === void 0) {
					options.warn("宿主代理包不可用，全局代理已停用，所有请求直连");
					return;
				}
				const { url, noProxy } = desired.want;
				const values = {
					HTTP_PROXY: url,
					HTTPS_PROXY: url,
					...noProxy.length === 0 ? {} : { NO_PROXY: noProxy.join(",") }
				};
				const snapshot = snapshotProxyEnv();
				try {
					this.dispose = await module.installProxyFromEnvironment({ get: (name) => name in values ? { value: values[name] } : void 0 }, (message) => {
						options.warn(`全局代理：${redactUrlCredentials(message)}`);
					});
				} catch (error) {
					restoreProxyEnv(snapshot);
					this.key = void 0;
					options.warn(`全局代理安装失败：${redactUrlCredentials(error instanceof Error ? error.message : String(error))}`);
					return;
				}
				options.info(`全局代理已启用：${redactProxyUrl(new URL(url))}`);
				return;
			}
		}
	}
	async releaseCurrent() {
		const dispose = this.dispose;
		this.dispose = void 0;
		await dispose?.();
	}
	hostModule() {
		this.modulePromise ??= (this.options.loadHttpProxy ?? loadHostHttpProxy)().then((module) => {
			this.probedHost = module !== void 0;
			return module;
		}, () => {
			this.modulePromise = void 0;
			this.probedHost = false;
		});
		return this.modulePromise;
	}
	/** The settled probe result, or undefined while it is still in flight. */
	cachedHostAvailable() {
		return this.probedHost;
	}
};
// src/semantics.ts
function cleanHosts(hosts) {
	return hosts.map((host) => host.trim()).filter(Boolean);
}
/**
* Derive the desired global state from one snapshot. Pure: the caller
* supplies the (possibly cached) system detection and host availability.
*/
function computeDesiredGlobalState(global, systemInfo, hostAvailable) {
	const noProxy = cleanHosts(global.noProxy ?? []);
	let state;
	if (!hostAvailable) state = { kind: "host-missing" };
	else if (!global.enabled) state = { kind: "off" };
	else if (global.mode === "system") state = systemInfo === null ? { kind: "system-unavailable" } : {
		kind: "system",
		url: systemInfo.url
	};
	else {
		const url = global.url.trim();
		if (url === "") state = {
			kind: "manual-invalid",
			reason: "全局代理地址为空"
		};
		else try {
			state = {
				kind: "manual",
				url: parseProxyUrl(url).href.replace(/\/$/, "")
			};
		} catch (error) {
			state = {
				kind: "manual-invalid",
				reason: error.message
			};
		}
	}
	const want = state.kind === "manual" ? {
		kind: "install",
		url: state.url,
		noProxy
	} : state.kind === "system" ? {
		kind: "install",
		url: state.url,
		noProxy
	} : state.kind === "manual-invalid" ? {
		kind: "manual-invalid",
		reason: state.reason
	} : state.kind === "host-missing" ? { kind: "host-missing" } : state.kind === "system-unavailable" ? { kind: "system-unavailable" } : { kind: "off" };
	return {
		key: JSON.stringify([state, want.kind === "install" ? want.noProxy : []]),
		state,
		want
	};
}
/**
* Resolve one entry mode against the global state — one cell of the
* truth table. `system` entries use the detected proxy in every state
* except host-missing, where everything is direct.
*/
function resolveEntryRoute(mode, state, systemInfo) {
	switch (mode) {
		case "direct": return { kind: "direct" };
		case "system":
			if (state.kind === "host-missing" || systemInfo === null) return { kind: "direct" };
			return {
				kind: "proxy",
				url: systemInfo.url
			};
		case "follow-global":
			if (state.kind === "manual" || state.kind === "system") return {
				kind: "proxy",
				url: state.url
			};
			return { kind: "direct" };
		case "global-url":
			if (state.kind === "manual") return {
				kind: "proxy",
				url: state.url
			};
			if (state.kind === "off") return {
				kind: "direct",
				hint: "全局手动代理未开启"
			};
			if (state.kind === "system" || state.kind === "system-unavailable") return {
				kind: "direct",
				hint: "需手动模式"
			};
			if (state.kind === "manual-invalid") return {
				kind: "direct",
				hint: state.reason
			};
			return { kind: "direct" };
	}
}
function normalizeMode(raw, enabled) {
	if (enabled === false) return "follow-global";
	if (raw === "proxy" || raw === "global-url") return "global-url";
	if (raw === "direct" || raw === "system" || raw === "follow-global") return raw;
	return "follow-global";
}
function asRecord(raw) {
	return raw !== null && typeof raw === "object" ? raw : {};
}
/**
* Normalize one legacy provider entry (and its model exceptions) into
* the semantics vocabulary. Disabled model exceptions drop out so the
* provider mode applies, matching the legacy route builder.
*/
function normalizeLegacyProvider(raw) {
	const entry = asRecord(raw);
	const result = { mode: normalizeMode(entry.mode, entry.enabled) };
	if (typeof entry.url === "string" && entry.url !== "") result.url = entry.url;
	const models = asRecord(entry.models);
	const normalizedModels = {};
	for (const [modelId, modelRaw] of Object.entries(models)) {
		const model = asRecord(modelRaw);
		if (model.enabled === false) continue;
		const normalized = { mode: normalizeMode(model.mode, true) };
		if (typeof model.url === "string" && model.url !== "") normalized.url = model.url;
		normalizedModels[modelId] = normalized;
	}
	if (Object.keys(normalizedModels).length > 0) result.models = normalizedModels;
	return result;
}
/** Whether any normalized entry (or the global section) needs detection. */
function needsSystemDetection(providers, global) {
	if (global.enabled && global.mode === "system") return true;
	return Object.values(providers).some((entry) => entry.mode === "system" || Object.values(entry.models ?? {}).some((model) => model.mode === "system"));
}
// src/provider-routes.ts
/** Route-table key for one model exception; NUL keeps slash-bearing model ids unambiguous. */
function modelRouteKey(provider, model) {
	return provider + "\0" + model;
}
/**
* Build the routes for every enabled provider entry and every enabled
* per-model exception (provider-level `enabled: false` does not disable them).
* @param providers - the `providers` section.
* @param pool - the shared dispatcher pool dispatchers are drawn from.
* @returns the table, plus one issue per entry that could not be used (it stays on the global route).
*/
function createRouteTable(providers, pool) {
	const routes = /* @__PURE__ */ new Map();
	const route = (poolKey, label) => ({
		label,
		getDispatcher: () => pool.get(poolKey)
	});
	const issues = [];
	const addRoute = (routeKey, cfg, issue) => {
		if (cfg.mode === "direct") {
			routes.set(routeKey, route("", "直连"));
			return;
		}
		let url;
		try {
			url = parseProxyUrl(cfg.url ?? "");
		} catch (error) {
			issues.push({
				...issue,
				message: error.message
			});
			return;
		}
		routes.set(routeKey, route(url.href, redactProxyUrl(url)));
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
	let closed = false;
	return {
		table: {
			routes,
			async close() {
				if (closed) return;
				closed = true;
				routes.clear();
			}
		},
		issues
	};
}
// src/dispatcher-pool.ts
/** Loopback hosts that must never be proxied through a pool dispatcher. */
const POOL_LOOPBACK_NO_PROXY = "127.0.0.1,localhost,::1,[::1]";
const WARN_INTERVAL_MS = 3e4;
async function loadHostFactory() {
	try {
		const mod = await import("@deepseek-ai/dsh-http-proxy");
		return (env) => mod.createRouteDispatcher(env);
	} catch {
		return;
	}
}
/** Pool key: canonical URL text, so equivalent spellings share one dispatcher. */
function canonicalPoolKey(url) {
	if (url === "") return url;
	try {
		return new URL(url).href;
	} catch {
		return url;
	}
}
function envLookup(values) {
	return { get: (name) => name in values ? { value: values[name] } : void 0 };
}
var DispatcherPool = class {
	options;
	cache = /* @__PURE__ */ new Map();
	created = /* @__PURE__ */ new Set();
	factoryPromise;
	closed = false;
	lastWarnAt = Number.NEGATIVE_INFINITY;
	constructor(options = {}) {
		this.options = options;
	}
	/**
	* The dispatcher for `url` ('' = direct). Resolves undefined when
	* creation fails or the host factory is missing; failures are not
	* cached, so a later call retries.
	*/
	get(url) {
		if (this.closed) return Promise.resolve(void 0);
		const key = canonicalPoolKey(url);
		let pending = this.cache.get(key);
		if (pending === void 0) {
			pending = this.create(url);
			this.cache.set(key, pending);
			pending.catch(() => {
				if (this.cache.get(key) === pending) this.cache.delete(key);
			});
		}
		return pending.then((dispatcher) => dispatcher, () => {
			this.warnThrottled(url);
		});
	}
	/**
	* Close every dispatcher created so far (plugin unload). Creations
	* still in flight when close() starts are drained too: the loop
	* repeats until both the cache and the created set stay empty.
	*/
	async close() {
		this.closed = true;
		for (;;) {
			const pending = [...this.cache.values()];
			this.cache.clear();
			await Promise.allSettled(pending);
			const created = [...this.created];
			this.created.clear();
			await Promise.allSettled(created.map((dispatcher) => dispatcher.close?.()));
			if (this.cache.size === 0 && this.created.size === 0) break;
		}
	}
	async create(url) {
		const factory = await this.factory();
		if (factory === void 0) throw new Error("宿主代理包不可用");
		const dispatcher = await factory(envLookup(url === "" ? {} : {
			http_proxy: url,
			HTTP_PROXY: url,
			https_proxy: url,
			HTTPS_PROXY: url,
			no_proxy: POOL_LOOPBACK_NO_PROXY,
			NO_PROXY: POOL_LOOPBACK_NO_PROXY
		}));
		this.created.add(dispatcher);
		return dispatcher;
	}
	factory() {
		this.factoryPromise ??= (this.options.loadFactory ?? loadHostFactory)().then((factory) => {
			if (factory === void 0) this.factoryPromise = void 0;
			return factory;
		}, (error) => {
			this.factoryPromise = void 0;
			throw error;
		});
		return this.factoryPromise;
	}
	warnThrottled(url) {
		const now = (this.options.now ?? Date.now)();
		if (now - this.lastWarnAt < WARN_INTERVAL_MS) return;
		this.lastWarnAt = now;
		let label = "直连";
		if (url !== "") try {
			label = redactProxyUrl(new URL(url));
		} catch {
			label = "代理";
		}
		this.options.warn?.(`代理连接池创建失败，该路由回落全局路线：${label}`);
	}
};
// src/disposable-stack.ts
/**
* An ordered registry of cleanup callbacks ("disposables") released together.
*
* Disposal runs in reverse registration order, every registered callback runs
* even when an earlier one throws or rejects, and `dispose()` is idempotent —
* calling it again returns the same settled disposal without re-running anything.
* Registering after disposal runs the callback immediately so a late resource
* is never silently leaked.
*/
var DisposableStack = class {
	#disposers = [];
	#disposePromise;
	register(dispose) {
		if (this.#disposePromise !== void 0) {
			Promise.resolve().then(dispose).catch(() => {});
			return;
		}
		this.#disposers.push(dispose);
	}
	dispose() {
		this.#disposePromise ??= (async () => {
			const pending = [...this.#disposers].reverse();
			this.#disposers.length = 0;
			for (const dispose of pending) try {
				await dispose();
			} catch {}
		})();
		return this.#disposePromise;
	}
};
// src/config.ts
/**
* Plugin configuration Schema: the runtime validation half and the
* single source for the generated reference (docs/config-reference.md,
* design G5). Canonical modes are follow-global / global-url / direct /
* system; the legacy `proxy` enum value and the `enabled` fields stay
* one release as a migration bridge (semantics.normalizeLegacyProvider
* reads them) and are marked 已废弃 in their descriptions. Provider and
* model `url` fields are deleted from the Schema: the global URL is the
* only manual URL. Both sections are volatile: a Settings edit fires
* `loader/volatile-update` instead of remounting. The public type
* surface lives in types.ts.
*/
const GlobalProxyConfig = Schema.object({
	enabled: Schema.boolean().default(false).description("启用全局代理"),
	mode: Schema.union([
		"global-url",
		"system",
		"proxy"
	]).default("global-url").description("global-url：手动代理（使用下方 url 地址）；system：自动检测系统代理；proxy：旧手动模式值，已废弃"),
	url: Schema.string().default("").description("全局代理地址，例如 http://127.0.0.1:7890"),
	noProxy: Schema.array(String).default([]).description("不走代理的主机名（本机回环地址始终直连）")
});
const ModelProxyConfig = Schema.object({
	enabled: Schema.boolean().default(true).description("启用此模型的单独代理设置；改用 mode 选择 follow-global，enabled 字段已废弃"),
	mode: Schema.union([
		"follow-global",
		"global-url",
		"direct",
		"system",
		"proxy"
	]).default("global-url").description("follow-global：跟随提供商层策略；global-url：使用全局手动代理地址；direct：强制直连；system：使用系统代理；proxy：旧值表示 global-url，已废弃")
});
const ProviderProxyConfig = Schema.object({
	enabled: Schema.boolean().default(true).description("启用此提供商的单独代理设置；改用 mode 选择 follow-global，enabled 字段已废弃"),
	mode: Schema.union([
		"follow-global",
		"global-url",
		"direct",
		"system",
		"proxy"
	]).default("global-url").description("follow-global：跟随全局策略；global-url：使用全局手动代理地址（全局关闭时按直连）；direct：强制直连；system：使用系统代理；proxy：旧值表示 global-url，已废弃"),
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
/** Normalize every legacy provider entry once per snapshot (design G3). */
function normalizeProviders(providers) {
	return Object.fromEntries(Object.entries(providers).map(([id, entry]) => [id, normalizeLegacyProvider(entry)]));
}
function effectiveProviders(providers, state, systemInfo) {
	const hints = [];
	const effectiveEntry = (provider, entry, model) => {
		const route = resolveEntryRoute(entry.mode, state, systemInfo);
		if (route.hint !== void 0) hints.push(model === void 0 ? {
			provider,
			message: route.hint
		} : {
			provider,
			model,
			message: route.hint
		});
		return route.kind === "proxy" ? {
			enabled: true,
			mode: "proxy",
			url: route.url ?? ""
		} : {
			enabled: true,
			mode: "direct",
			url: ""
		};
	};
	return {
		providers: Object.fromEntries(Object.entries(providers).map(([id, entry]) => {
			const models = entry.models === void 0 ? void 0 : Object.fromEntries(Object.entries(entry.models).map(([modelId, model]) => [modelId, effectiveEntry(id, model, modelId)]));
			return [id, {
				...effectiveEntry(id, entry),
				...models === void 0 ? {} : { models }
			}];
		})),
		hints
	};
}
function apply(context, config) {
	const ctx = context;
	const logger = ctx.logger("dsh-proxy");
	const launchEnv = { ...process.env };
	const detect = () => detectSystemProxy({ env: launchEnv });
	const pool = new DispatcherPool({ warn: (message) => {
		logger.warn(message);
	} });
	const controller = new GlobalController({
		info: (message) => {
			logger.info(message);
		},
		warn: (message) => {
			logger.warn(message);
		}
	});
	let table = createRouteTable({}, pool).table;
	const retired = /* @__PURE__ */ new Map();
	const stack = new DisposableStack();
	let lastProviders;
	const updateProviders = (providers) => {
		if (providers === lastProviders) return;
		lastProviders = providers;
		const { table: next, issues } = createRouteTable(providers, pool);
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
		retired.set(timer, previous);
	};
	let generation = 0;
	let stopped = false;
	let resolvedKey = "";
	/**
	* One snapshot per reconciliation: normalize once, detect once (TTL
	* cached), derive the desired global state and the effective routes,
	* then let the controller dedup by desired key and the content key
	* below dedup the route rebuild. Volatile config events force the
	* rebuild path; the controller still dedups its own transition.
	*/
	const reconcile = (force = false) => {
		const settings = snapshot(config);
		const current = ++generation;
		const normalized = normalizeProviders(settings.providers);
		const finish = (hostAvailable, systemInfo) => {
			if (stopped || current !== generation) return;
			const desired = computeDesiredGlobalState(settings.global, systemInfo, hostAvailable);
			const { providers: effective, hints } = effectiveProviders(normalized, desired.state, systemInfo);
			const key = desired.key + "\n" + JSON.stringify(effective);
			controller.transition(desired).catch((error) => {
				logger.warn(`全局代理安装失败：${redactUrlCredentials(error instanceof Error ? error.message : String(error))}`);
			});
			if (!force && key === resolvedKey) return;
			resolvedKey = key;
			for (const hint of hints) logger.warn(hint.model === void 0 ? `提供商 ${hint.provider} 的代理未生效：${hint.message}` : `提供商 ${hint.provider} 模型 ${hint.model} 的代理未生效：${hint.message}`);
			updateProviders(effective);
		};
		const cached = controller.cachedHostAvailable();
		if (cached === void 0) controller.hostAvailable().then(() => {
			if (!stopped) reconcile(force);
		});
		const hostAvailable = cached ?? true;
		if (hostAvailable && needsSystemDetection(normalized, settings.global)) {
			detect().then((systemInfo) => finish(hostAvailable, systemInfo), (error) => {
				logger.warn(`系统代理检测失败：${redactUrlCredentials(String(error))}`);
				finish(hostAvailable, null);
			});
			return;
		}
		finish(hostAvailable, null);
	};
	ctx.effect(() => {
		reconcile();
		const stop = ctx.on("loader/volatile-update", () => {
			reconcile(true);
		});
		const poll = setInterval(() => {
			reconcile();
		}, 3e4);
		poll.unref?.();
		stack.register(() => stop());
		stack.register(() => clearInterval(poll));
		stack.register(async () => {
			const pending = [...retired.values()];
			for (const timer of retired.keys()) clearTimeout(timer);
			retired.clear();
			await Promise.allSettled(pending.map((routeTable) => routeTable.close()));
		});
		stack.register(() => controller.close());
		stack.register(() => pool.close());
		stack.register(() => table.close());
		return async () => {
			stopped = true;
			await stack.dispose();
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
				if (route === void 0) return next();
				const routed = async function* () {
					const dispatcher = await route.getDispatcher();
					yield* dispatcher === void 0 ? next() : router.wrap(dispatcher, next);
				};
				return routed();
			}, { global: true });
			const llm = llmCtx.llm;
			const original = llm.discoverModels;
			let patched;
			if (typeof original === "function") {
				patched = function discoverModels(settingsNs, request, signal) {
					const route = request?.provider === void 0 ? void 0 : table.routes.get(request.provider);
					const call = () => original.call(this, settingsNs, request, signal);
					if (route === void 0) return call();
					return route.getDispatcher().then((dispatcher) => dispatcher === void 0 ? call() : router.run(dispatcher, call));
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
