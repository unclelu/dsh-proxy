window.__ModuleLoader__.load({
	id: "@copylee/dsh-proxy",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		// \0rolldown/runtime.js
		var __create = Object.create;
		var __defProp = Object.defineProperty;
		var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
		var __getOwnPropNames = Object.getOwnPropertyNames;
		var __getProtoOf = Object.getPrototypeOf;
		var __hasOwnProp = Object.prototype.hasOwnProperty;
		var __copyProps = (to, from, except, desc) => {
			if (from && typeof from === "object" || typeof from === "function") {
				for (let key of __getOwnPropNames(from)) if (!__hasOwnProp.call(to, key) && key !== except) {
					desc = __getOwnPropDesc(from, key);
					__defProp(to, key, {
						get: desc && desc.get && !desc.configurable ? desc.get : () => from[key],
						enumerable: !desc || desc.enumerable
					});
				}
			}
			return to;
		};
		var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(isNodeMode || !mod || !mod.__esModule || !__hasOwnProp.call(mod, "default") ? __defProp(target, "default", {
			value: mod,
			enumerable: true
		}) : target, mod));
		let react = require("react");
		react = __toESM(react, 1);
		// src/client/accent.ts
		/**
		* The accent colour shared by the copylee DSH plugins (docs/ui-spec.md).
		*
		* One choice — terracotta orange by default, blue or black — is kept in the
		* browser under a key every plugin reads, and painted as two CSS variables on
		* `<body>`, where the Host keeps its own theme variables. A plugin's styles
		* only ever write `var(--cl-accent)` / `var(--cl-accent-ink)`, so changing the
		* colour in any plugin's settings recolours all of them at once.
		*
		* This file is identical in every plugin; change it in all of them together.
		*/
		const ACCENTS = {
			orange: {
				name: "陶土橙",
				accent: "#D97757",
				ink: "#FFFFFF"
			},
			blue: {
				name: "蓝色",
				accent: "#3D63E6",
				ink: "#FFFFFF"
			},
			black: {
				name: "黑色",
				accent: "var(--dsw-alias-label-primary, #1F1E1D)",
				ink: "var(--dsw-alias-bg-base, #FFFFFF)"
			}
		};
		const ACCENT_IDS = Object.keys(ACCENTS);
		const DEFAULT_ACCENT = "orange";
		/** Use these in styles; the fallbacks cover the moment before the first paint. */
		const ACCENT = `var(--cl-accent, ${ACCENTS[DEFAULT_ACCENT].accent})`;
		const ACCENT_INK = `var(--cl-accent-ink, ${ACCENTS[DEFAULT_ACCENT].ink})`;
		const KEY = "copylee.dsh.accent";
		const EVENT = "copylee-dsh-accent";
		function isAccent(value) {
			return typeof value === "string" && Object.hasOwn(ACCENTS, value);
		}
		/** The choice made in this browser, or null while none has been made. */
		function storedAccent() {
			try {
				const stored = localStorage.getItem(KEY);
				return isAccent(stored) ? stored : null;
			} catch {
				return null;
			}
		}
		function readAccent() {
			return storedAccent() ?? "orange";
		}
		function paint() {
			const colors = ACCENTS[readAccent()];
			document.body?.style.setProperty("--cl-accent", colors.accent);
			document.body?.style.setProperty("--cl-accent-ink", colors.ink);
		}
		/** Choose the accent for every plugin. */
		function writeAccent(accent) {
			try {
				localStorage.setItem(KEY, accent);
			} catch {}
			paint();
			window.dispatchEvent(new Event(EVENT));
		}
		/** Paint the current accent and keep it current. Returns the undo for plugin disposal. */
		function installAccent() {
			if (typeof document === "undefined") return () => {};
			paint();
			if (document.body === null) document.addEventListener("DOMContentLoaded", paint, { once: true });
			window.addEventListener(EVENT, paint);
			window.addEventListener("storage", paint);
			return () => {
				document.removeEventListener("DOMContentLoaded", paint);
				window.removeEventListener(EVENT, paint);
				window.removeEventListener("storage", paint);
			};
		}
		function useAccent() {
			const [accent, setAccent] = react.useState(readAccent);
			react.useEffect(() => {
				const sync = () => setAccent(readAccent());
				window.addEventListener(EVENT, sync);
				window.addEventListener("storage", sync);
				return () => {
					window.removeEventListener(EVENT, sync);
					window.removeEventListener("storage", sync);
				};
			}, []);
			return [accent, writeAccent];
		}
		/** A row of round swatches: one of them is always chosen. */
		function AccentPicker({ label = "强调色", hint = "", names }) {
			const [accent, choose] = useAccent();
			const h = react.createElement;
			const name = (id) => names?.[id] ?? ACCENTS[id].name;
			return h("div", { style: {
				display: "flex",
				alignItems: "center",
				gap: 10,
				fontSize: 13,
				flexWrap: "wrap"
			} }, h("span", { style: { fontWeight: 500 } }, label), h("span", {
				role: "radiogroup",
				"aria-label": label,
				style: {
					display: "inline-flex",
					gap: 8
				}
			}, ...ACCENT_IDS.map((id) => h("button", {
				key: id,
				type: "button",
				role: "radio",
				"aria-checked": accent === id,
				"aria-label": name(id),
				title: name(id),
				onClick: () => choose(id),
				style: {
					width: 18,
					height: 18,
					padding: 0,
					borderRadius: "50%",
					cursor: "pointer",
					background: ACCENTS[id].accent,
					border: "2px solid var(--dsw-alias-bg-base, #fff)",
					boxShadow: accent === id ? "0 0 0 2px var(--dsw-alias-label-primary, #1F1E1D)" : "0 0 0 1px var(--dsw-alias-border-l2, rgba(127,127,127,.35))"
				}
			}))), h("span", { style: {
				fontSize: 12,
				color: "var(--dsw-alias-label-tertiary, #888)"
			} }, hint ? `${name(accent)} · ${hint}` : name(accent)));
		}
		// src/client/model-picker.ts
		const h$3 = react.createElement;
		/**
		* Editable model-id suggestions with lazy catalog loading. Mirrors the
		* provider picker's floating menu; adds Home/End from the mode Select and
		* submit semantics for adding an exception.
		*/
		function ModelPicker({ value, options, taken, disabled, label, placeholder, loading, loadFailed, footerText, loadingText, failedText, emptyText, takenText, onChange, onSubmit, onOpen }) {
			const id = react.useId();
			const input = react.useRef(null);
			const list = react.useRef(null);
			const [open, setOpen] = react.useState(false);
			const [active, setActive] = react.useState(-1);
			const [pos, setPos] = react.useState({});
			const query = value.trim().toLowerCase();
			const filtered = options.filter((row) => row.id.toLowerCase().includes(query) || row.name.toLowerCase().includes(query));
			const visible = open && !disabled;
			const selectable = filtered.map((row, i) => taken.has(row.id) ? -1 : i).filter((i) => i >= 0);
			const place = react.useCallback(() => {
				const r = input.current?.getBoundingClientRect();
				if (!r) return;
				const below = window.innerHeight - r.bottom - 12;
				const above = r.top - 12;
				const up = below < Math.min(filtered.length * 34 + 8, 220) && above > below;
				const width = Math.min(Math.max(r.width, 200), 440, window.innerWidth - 16);
				setPos({
					left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)),
					width,
					maxHeight: Math.max(0, Math.min(280, (up ? above : below) - 4)),
					...up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }
				});
			}, [filtered.length]);
			react.useEffect(() => {
				if (!visible) return;
				place();
				const pointer = (e) => {
					if (!list.current?.contains(e.target) && !input.current?.contains(e.target)) setOpen(false);
				};
				const scroll = (e) => {
					if (!list.current?.contains(e.target)) place();
				};
				document.addEventListener("pointerdown", pointer, true);
				window.addEventListener("scroll", scroll, true);
				window.addEventListener("resize", place);
				return () => {
					document.removeEventListener("pointerdown", pointer, true);
					window.removeEventListener("scroll", scroll, true);
					window.removeEventListener("resize", place);
				};
			}, [visible, place]);
			react.useEffect(() => {
				if (visible && active >= 0) list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
			}, [visible, active]);
			const openMenu = () => {
				if (disabled) return;
				place();
				setOpen(true);
				onOpen();
			};
			const choose = (index) => {
				const row = filtered[index];
				if (disabled || row === void 0 || taken.has(row.id)) return;
				onChange(row.id);
				setOpen(false);
				setActive(-1);
				input.current?.focus();
			};
			const move = (dir) => {
				if (selectable.length === 0) {
					setActive(-1);
					return;
				}
				const at = selectable.indexOf(active);
				setActive(at < 0 ? dir > 0 ? selectable[0] : selectable[selectable.length - 1] : selectable[(at + dir + selectable.length) % selectable.length]);
			};
			const statusText = loading && filtered.length === 0 ? loadingText : loadFailed && filtered.length === 0 ? failedText : !loading && filtered.length === 0 ? emptyText : void 0;
			return h$3("div", { style: {
				flex: "1 1 150px",
				minWidth: 0
			} }, h$3("input", {
				ref: input,
				className: "dshp-select",
				value,
				disabled,
				placeholder,
				spellCheck: false,
				autoComplete: "off",
				role: "combobox",
				"aria-label": label,
				"aria-autocomplete": "list",
				"aria-expanded": visible,
				"aria-controls": visible ? `${id}-list` : void 0,
				"aria-activedescendant": visible && active >= 0 ? `${id}-${active}` : void 0,
				style: {
					cursor: "text",
					fontFamily: "var(--ds-font-family-code, monospace)"
				},
				onFocus: openMenu,
				onClick: openMenu,
				onBlur: () => {
					setOpen(false);
					setActive(-1);
				},
				onChange: (e) => {
					onChange(e.target.value);
					setActive(-1);
					setOpen(true);
					onOpen();
				},
				onKeyDown: (e) => {
					if (e.nativeEvent.isComposing) return;
					if (e.key === "Escape") {
						e.preventDefault();
						setOpen(false);
						setActive(-1);
					} else if (e.key === "Tab") setOpen(false);
					else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
						e.preventDefault();
						place();
						setOpen(true);
						onOpen();
						move(e.key === "ArrowDown" ? 1 : -1);
					} else if (e.key === "Home" || e.key === "End") {
						if (!visible) return;
						e.preventDefault();
						setActive(selectable.length === 0 ? -1 : e.key === "Home" ? selectable[0] : selectable[selectable.length - 1]);
					} else if (e.key === "Enter") {
						e.preventDefault();
						const highlighted = visible && active >= 0 ? filtered[active] : void 0;
						if (highlighted !== void 0 && highlighted.id !== value) choose(active);
						else onSubmit(value);
					}
				}
			}), visible ? h$3("div", {
				ref: list,
				id: `${id}-list`,
				role: "listbox",
				"aria-label": label,
				className: "dshp-menu",
				style: pos
			}, statusText !== void 0 ? h$3("div", {
				className: "dshp-option",
				style: {
					color: "var(--dsw-alias-label-tertiary, #888)",
					cursor: "default"
				}
			}, statusText) : null, ...filtered.map((row, i) => {
				const isTaken = taken.has(row.id);
				return h$3("div", {
					key: row.id,
					id: `${id}-${i}`,
					role: "option",
					"aria-selected": row.id === value,
					"aria-disabled": isTaken || void 0,
					"data-index": i,
					"data-active": !isTaken && i === active,
					className: "dshp-option",
					style: isTaken ? {
						opacity: .45,
						cursor: "default"
					} : void 0,
					onPointerMove: () => {
						if (!isTaken) setActive(i);
					},
					onPointerDown: (e) => e.preventDefault(),
					onClick: () => choose(i)
				}, h$3("span", {
					style: {
						flex: 1,
						overflow: "hidden",
						textOverflow: "ellipsis",
						whiteSpace: "nowrap",
						fontFamily: "var(--ds-font-family-code, monospace)"
					},
					title: row.id
				}, row.name === row.id ? row.id : `${row.id} · ${row.name}`), isTaken ? h$3("span", { style: {
					fontSize: 11,
					color: "var(--dsw-alias-label-tertiary, #888)"
				} }, takenText) : row.id === value ? h$3("span", { "aria-hidden": true }, "✓") : null);
			}), footerText === void 0 ? null : h$3("div", { style: {
				padding: "6px 8px 2px",
				fontSize: 11,
				color: "var(--dsw-alias-label-tertiary, #888)"
			} }, footerText)) : null);
		}
		// src/client/provider-picker.ts
		const h$2 = react.createElement;
		/** Editable provider suggestions, using the same floating menu as proxy modes. */
		function ProviderPicker({ value, options, disabled, label, placeholder, onChange }) {
			const id = react.useId();
			const input = react.useRef(null);
			const list = react.useRef(null);
			const [open, setOpen] = react.useState(false);
			const [active, setActive] = react.useState(-1);
			const [pos, setPos] = react.useState({});
			const query = value.trim().toLowerCase();
			const filtered = options.filter((row) => row.id.toLowerCase().includes(query) || row.name.toLowerCase().includes(query));
			const visible = open && !disabled && filtered.length > 0;
			const place = react.useCallback(() => {
				const r = input.current?.getBoundingClientRect();
				if (!r) return;
				const below = window.innerHeight - r.bottom - 12;
				const above = r.top - 12;
				const up = below < Math.min(filtered.length * 34 + 8, 220) && above > below;
				const width = Math.min(Math.max(r.width, 200), 440, window.innerWidth - 16);
				setPos({
					left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)),
					width,
					maxHeight: Math.max(0, Math.min(280, (up ? above : below) - 4)),
					...up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }
				});
			}, [filtered.length]);
			react.useEffect(() => {
				if (!visible) return;
				place();
				const pointer = (e) => {
					if (!list.current?.contains(e.target) && !input.current?.contains(e.target)) setOpen(false);
				};
				const scroll = (e) => {
					if (!list.current?.contains(e.target)) place();
				};
				document.addEventListener("pointerdown", pointer, true);
				window.addEventListener("scroll", scroll, true);
				window.addEventListener("resize", place);
				return () => {
					document.removeEventListener("pointerdown", pointer, true);
					window.removeEventListener("scroll", scroll, true);
					window.removeEventListener("resize", place);
				};
			}, [visible, place]);
			react.useEffect(() => {
				if (visible && active >= 0) list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
			}, [visible, active]);
			const choose = (index) => {
				if (disabled || !filtered[index]) return;
				onChange(filtered[index].id);
				setOpen(false);
				setActive(-1);
				input.current?.focus();
			};
			return h$2("div", { style: {
				flex: 1,
				minWidth: 0
			} }, h$2("input", {
				ref: input,
				className: "dshp-select",
				value,
				disabled,
				placeholder,
				spellCheck: false,
				autoComplete: "off",
				role: "combobox",
				"aria-label": label,
				"aria-autocomplete": "list",
				"aria-expanded": visible,
				"aria-controls": visible ? `${id}-list` : void 0,
				"aria-activedescendant": visible && active >= 0 ? `${id}-${active}` : void 0,
				style: { cursor: "text" },
				onFocus: () => {
					place();
					setOpen(true);
				},
				onClick: () => {
					place();
					setOpen(true);
				},
				onBlur: () => {
					setOpen(false);
					setActive(-1);
					if (value.trim() !== value) onChange(value.trim());
				},
				onChange: (e) => {
					onChange(e.target.value);
					setActive(-1);
					setOpen(true);
				},
				onKeyDown: (e) => {
					if (e.nativeEvent.isComposing) return;
					if (e.key === "Escape") {
						e.preventDefault();
						setOpen(false);
						setActive(-1);
					} else if (e.key === "Tab") setOpen(false);
					else if (["ArrowDown", "ArrowUp"].includes(e.key) && filtered.length) {
						e.preventDefault();
						place();
						setOpen(true);
						setActive((i) => i < 0 ? e.key === "ArrowDown" ? 0 : filtered.length - 1 : (i + (e.key === "ArrowDown" ? 1 : -1) + filtered.length) % filtered.length);
					} else if (e.key === "Enter" && visible && active >= 0) {
						e.preventDefault();
						choose(active);
					}
				}
			}), visible ? h$2("div", {
				ref: list,
				id: `${id}-list`,
				role: "listbox",
				"aria-label": label,
				className: "dshp-menu",
				style: pos
			}, ...filtered.map((row, i) => h$2("div", {
				key: row.id,
				id: `${id}-${i}`,
				role: "option",
				"aria-selected": row.id === value,
				"data-index": i,
				"data-active": i === active,
				className: "dshp-option",
				onPointerMove: () => setActive(i),
				onPointerDown: (e) => e.preventDefault(),
				onClick: () => choose(i)
			}, h$2("span", {
				style: {
					flex: 1,
					overflow: "hidden",
					textOverflow: "ellipsis",
					whiteSpace: "nowrap"
				},
				title: row.id
			}, row.name === row.id ? row.id : `${row.name} · ${row.id}`), row.id === value ? h$2("span", { "aria-hidden": true }, "✓") : null))) : null);
		}
		// src/client/select.ts
		const h$1 = react.createElement;
		/** Menu appearance and fixed-position behavior follow dsh-free-search. */
		const selectCss = `
.dshp-select{box-sizing:border-box;width:100%;height:36px;padding:0 12px;display:flex;align-items:center;gap:8px;text-align:left;border:1px solid var(--dsw-alias-border-l4,rgba(127,127,127,.3));border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-layer-3,transparent);color:inherit;font:inherit;font-size:13px;cursor:pointer}
.dshp-select:hover{border-color:var(--dsw-alias-border-l3,#888)}
.dshp-select:focus-visible,.dshp-select[aria-expanded=true]{outline:2px solid var(--cl-accent,#D97757);outline-offset:2px}
.dshp-select:disabled{opacity:.5;cursor:default}
.dshp-menu{position:fixed;z-index:1100;box-sizing:border-box;padding:4px;overflow-y:auto;overscroll-behavior:contain;border-radius:var(--dsw-radius-lg,12px);background:var(--dsw-menu-surface-fill,var(--dsw-alias-bg-layer-1,#fff));color:var(--dsw-alias-label-primary,#222);backdrop-filter:var(--dsw-menu-backdrop-filter,none);box-shadow:var(--dsw-elevation-prominent,0 10px 32px rgba(0,0,0,.16),0 0 0 .5px rgba(0,0,0,.1))}
.dshp-option{display:flex;align-items:center;gap:8px;min-height:34px;padding:6px 8px;box-sizing:border-box;border-radius:var(--dsw-radius-md,8px);font-size:13px;line-height:20px;cursor:pointer;user-select:none}
.dshp-option[data-active=true]{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}
`;
		function Select({ options, value, disabled, label, onChange }) {
			const id = react.useId();
			const trigger = react.useRef(null);
			const list = react.useRef(null);
			const [open, setOpen] = react.useState(false);
			const [active, setActive] = react.useState(0);
			const [pos, setPos] = react.useState({});
			const selected = options.findIndex((option) => option.value === value);
			const place = react.useCallback(() => {
				const r = trigger.current?.getBoundingClientRect();
				if (!r) return;
				const below = window.innerHeight - r.bottom - 12;
				const above = r.top - 12;
				const up = below < Math.min(options.length * 34 + 8, 220) && above > below;
				const width = Math.min(Math.max(r.width, 180), 440, window.innerWidth - 16);
				setPos({
					left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)),
					width,
					maxHeight: Math.max(0, Math.min(360, (up ? above : below) - 4)),
					...up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }
				});
			}, [options.length]);
			const close = (refocus = false) => {
				setOpen(false);
				if (refocus) trigger.current?.focus();
			};
			const choose = (index) => {
				if (!disabled && options[index]) onChange(options[index].value);
				close(true);
			};
			const show = () => {
				if (!disabled) {
					place();
					setActive(Math.max(0, selected));
					setOpen(true);
				}
			};
			react.useEffect(() => {
				if (disabled) setOpen(false);
			}, [disabled]);
			react.useEffect(() => {
				if (!open) return;
				const pointer = (e) => {
					if (!list.current?.contains(e.target) && !trigger.current?.contains(e.target)) setOpen(false);
				};
				const scroll = (e) => {
					if (!list.current?.contains(e.target)) place();
				};
				document.addEventListener("pointerdown", pointer, true);
				window.addEventListener("scroll", scroll, true);
				window.addEventListener("resize", place);
				return () => {
					document.removeEventListener("pointerdown", pointer, true);
					window.removeEventListener("scroll", scroll, true);
					window.removeEventListener("resize", place);
				};
			}, [open, place]);
			react.useEffect(() => {
				list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
			}, [active, open]);
			return h$1("div", { style: { minWidth: 0 } }, h$1("button", {
				ref: trigger,
				type: "button",
				className: "dshp-select",
				disabled,
				role: "combobox",
				"aria-label": label,
				"aria-haspopup": "listbox",
				"aria-expanded": open,
				"aria-controls": open ? `${id}-list` : void 0,
				"aria-activedescendant": open ? `${id}-${active}` : void 0,
				onBlur: () => close(),
				onClick: () => open ? close() : show(),
				onKeyDown: (e) => {
					if (disabled) return;
					if (!open) {
						if ([
							"ArrowDown",
							"ArrowUp",
							"Enter",
							" "
						].includes(e.key)) {
							e.preventDefault();
							show();
						}
					} else if (e.key === "Escape") {
						e.preventDefault();
						close(true);
					} else if (e.key === "Tab") close();
					else if ([
						"ArrowDown",
						"ArrowUp",
						"Home",
						"End"
					].includes(e.key)) {
						e.preventDefault();
						setActive((i) => e.key === "Home" ? 0 : e.key === "End" ? options.length - 1 : (i + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
					} else if (["Enter", " "].includes(e.key)) {
						e.preventDefault();
						choose(active);
					}
				}
			}, h$1("span", { style: {
				flex: 1,
				minWidth: 0,
				overflow: "hidden",
				textOverflow: "ellipsis",
				whiteSpace: "nowrap"
			} }, options[selected]?.label), h$1("svg", {
				width: 14,
				height: 14,
				viewBox: "0 0 16 16",
				"aria-hidden": true,
				style: { transform: open ? "rotate(180deg)" : void 0 }
			}, h$1("path", {
				d: "M4 6l4 4 4-4",
				fill: "none",
				stroke: "currentColor",
				strokeWidth: 1.6
			}))), open ? h$1("div", {
				ref: list,
				id: `${id}-list`,
				role: "listbox",
				"aria-label": label,
				className: "dshp-menu",
				style: pos
			}, ...options.map((option, i) => h$1("div", {
				key: option.value,
				id: `${id}-${i}`,
				role: "option",
				"aria-selected": i === selected,
				"data-index": i,
				"data-active": i === active,
				className: "dshp-option",
				onPointerMove: () => setActive(i),
				onPointerDown: (e) => e.preventDefault(),
				onClick: () => choose(i)
			}, h$1("span", { style: { flex: 1 } }, option.label), h$1("span", { style: { width: 14 } }, i === selected ? h$1("svg", {
				width: 14,
				height: 14,
				viewBox: "0 0 16 16",
				"aria-hidden": true
			}, h$1("path", {
				d: "M3.5 8.5 6.5 11.5 12.5 4.5",
				fill: "none",
				stroke: "currentColor",
				strokeWidth: 1.7,
				strokeLinecap: "round",
				strokeLinejoin: "round"
			})) : null)))) : null);
		}
		// src/client/locales.ts
		/** Settings page copy. */
		const zh = {
			nav: "网络代理",
			title: "网络代理",
			subtitle: "为 DeepSeek Harness 配置全局代理，或为某个模型提供商单独配置代理。保存后立即生效，无需重启。",
			globalTitle: "全局代理",
			globalHint: "开启后，模型请求、联网搜索、网页抓取、HTTP MCP 以及 Agent 启动的命令都走这个代理。关闭时沿用启动时的 HTTP(S)_PROXY 环境变量。",
			enabled: "启用",
			proxyMode: "代理方式",
			off: "关闭（沿用启动设置）",
			system: "系统代理（自动检测）",
			manual: "手动代理",
			detected: "检测到系统代理：",
			notDetected: "未检测到可用的系统 HTTP(S) 代理；将沿用启动设置。",
			detectFailed: "系统代理检测失败，请稍后重试。",
			detectForbidden: "当前连接无权查询系统代理（远程访问需登录会话）。",
			refresh: "重新检测",
			proxyUrl: "代理地址",
			proxyUrlPlaceholder: "http://127.0.0.1:7890",
			noProxy: "不走代理的主机",
			noProxyHint: "每行一个或用逗号分隔，例如 internal.example.com；会同时匹配子域名。本机地址始终直连。",
			providersTitle: "按提供商代理",
			providersHint: "只影响该提供商的模型请求（含“获取可用模型”），优先级高于全局代理。展开一行可给个别模型设置例外路由，模型例外优先于提供商级设置。",
			followGlobal: "跟随全局",
			useProxy: "使用代理",
			direct: "直连",
			noProviders: "还没有已配置的模型提供商。可以在下方输入提供商 id 添加（例如 deepseek-official、anthropic）。",
			addProvider: "添加提供商 id",
			addProviderPlaceholder: "例如 anthropic、openai、my-gateway",
			add: "添加",
			accent: "强调色",
			accentOrange: "陶土橙",
			accentBlue: "蓝色",
			accentBlack: "黑色",
			save: "保存",
			discard: "放弃修改",
			saving: "正在保存…",
			saved: "已保存，已对后续请求生效。",
			loading: "正在加载…",
			loadFailed: "加载失败：",
			saveFailed: "保存失败：",
			readOnly: "当前配置是只读的（可能被启动参数或全局补丁覆盖），无法在这里修改。",
			notMounted: "没有找到 dsh-proxy 插件条目，请确认插件已安装并启用。",
			invalid: "地址无效：",
			unsaved: "有未保存的修改",
			modelException: "个模型例外",
			modelExceptions: "个模型例外",
			model: "个模型",
			models: "个模型",
			followProvider: "跟随提供商",
			directHint: "不使用任何代理",
			modelExceptionsHint: "未设例外的模型跟随本行提供商的代理设置；模型 id 精确匹配，区分大小写。",
			noModelExceptions: "暂无模型例外。",
			addModelException: "添加例外",
			deleteModelException: "删除模型例外",
			modelAlreadySet: "已单独设置",
			modelNotInCatalog: "未在当前目录中找到",
			modelId: "模型 id",
			modelCatalogLoading: "正在加载模型目录…",
			modelCatalogFailed: "未能加载模型目录，可直接输入模型 id",
			modelCatalogEmpty: "该提供商暂无可列出的模型，可直接输入模型 id",
			modelCatalogFooter: "输入关键字缩小范围，也可直接输入完整 id 添加",
			providerFilterPlaceholder: "筛选提供商或模型",
			noProviderMatches: "没有匹配的提供商",
			expandProvider: "展开模型例外",
			collapseProvider: "收起模型例外"
		};
		const en = {
			nav: "Network proxy",
			title: "Network proxy",
			subtitle: "Set a global proxy for DeepSeek Harness, or a proxy for one model provider. Changes apply immediately, no restart needed.",
			globalTitle: "Global proxy",
			globalHint: "When on, model requests, web search, web fetch, HTTP MCP and commands the agent runs all use this proxy. When off, the HTTP(S)_PROXY variables from launch apply.",
			enabled: "Enabled",
			proxyMode: "Proxy mode",
			off: "Off (use launch settings)",
			system: "System proxy (auto-detect)",
			manual: "Manual proxy",
			detected: "Detected system proxy: ",
			notDetected: "No system HTTP(S) proxy detected; launch settings apply.",
			detectFailed: "System proxy detection failed. Please retry later.",
			detectForbidden: "This connection cannot query the system proxy (remote access requires a signed-in session).",
			refresh: "Detect again",
			proxyUrl: "Proxy URL",
			proxyUrlPlaceholder: "http://127.0.0.1:7890",
			noProxy: "Hosts that bypass the proxy",
			noProxyHint: "One per line or comma-separated, e.g. internal.example.com; subdomains match too. Loopback is always direct.",
			providersTitle: "Per-provider proxy",
			providersHint: "Affects only that provider's model requests (including \"Fetch available models\") and takes precedence over the global proxy. Expand a row to give individual models their own route; a model exception wins over the provider setting.",
			followGlobal: "Follow global",
			useProxy: "Use proxy",
			direct: "Direct",
			noProviders: "No model providers are configured yet. Add a provider id below (e.g. deepseek-official, anthropic).",
			addProvider: "Add provider id",
			addProviderPlaceholder: "e.g. anthropic, openai, my-gateway",
			add: "Add",
			accent: "Accent colour",
			accentOrange: "Terracotta",
			accentBlue: "Blue",
			accentBlack: "Black",
			save: "Save",
			discard: "Discard changes",
			saving: "Saving…",
			saved: "Saved. Applies to the next request.",
			loading: "Loading…",
			loadFailed: "Failed to load: ",
			saveFailed: "Failed to save: ",
			readOnly: "This configuration is read-only here (a launch flag or home patch overrides it).",
			notMounted: "No dsh-proxy plugin entry was found. Make sure the plugin is installed and enabled.",
			invalid: "Invalid URL: ",
			unsaved: "Unsaved changes",
			modelException: "model exception",
			modelExceptions: "model exceptions",
			model: "model",
			models: "models",
			followProvider: "Follow provider",
			directHint: "No proxy",
			modelExceptionsHint: "Models without an exception follow this provider’s setting above. Model ids match exactly and are case-sensitive.",
			noModelExceptions: "No model exceptions yet.",
			addModelException: "Add exception",
			deleteModelException: "Delete model exception",
			modelAlreadySet: "Set separately",
			modelNotInCatalog: "Not in the current catalog",
			modelId: "Model id",
			modelCatalogLoading: "Loading the model catalog…",
			modelCatalogFailed: "Could not load the model catalog; type a model id directly",
			modelCatalogEmpty: "This provider has no listable models; type a model id directly",
			modelCatalogFooter: "Type to narrow the list, or enter a full model id",
			providerFilterPlaceholder: "Filter providers or models",
			noProviderMatches: "No matching providers",
			expandProvider: "Expand model exceptions",
			collapseProvider: "Collapse model exceptions"
		};
		// src/client/nav-icon.ts
		/**
		* Give the "网络代理" row in the DSH settings navigation a network icon
		* instead of the shell's fallback gear.
		*
		* The settings shell renders the optional `settings.section.icon` slot
		* beside each section label, addressed by the matching `settings.section`
		* id — the registration id must equal the section id (`dsh-proxy`). The
		* shell supplies the requested square size and whether the section is
		* selected; `currentColor` inherits the row colour, which the shell
		* already switches for the active row. On a shell without that slot the
		* registration simply never renders and the default glyph stays.
		*/
		/** Render the plugin's nav icon at the shell-requested size. */
		function navIcon({ size }) {
			const h = react.createElement;
			return h("svg", {
				width: size,
				height: size,
				viewBox: "0 0 24 24",
				fill: "none",
				stroke: "currentColor",
				strokeWidth: 2,
				strokeLinecap: "round",
				strokeLinejoin: "round",
				"aria-hidden": true
			}, h("rect", {
				x: 16,
				y: 16,
				width: 6,
				height: 6,
				rx: 1
			}), h("rect", {
				x: 2,
				y: 16,
				width: 6,
				height: 6,
				rx: 1
			}), h("rect", {
				x: 9,
				y: 2,
				width: 6,
				height: 6,
				rx: 1
			}), h("path", { d: "M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3" }), h("path", { d: "M12 12V8" }));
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
		/**
		* How the global manual URL participates in validation display: only a
		* valid manual URL is "effective"; an invalid one is a hint that never
		* blocks saving; every other state is silent on the URL field.
		*/
		function validateParticipation(state) {
			if (state.kind === "manual") return "effective";
			if (state.kind === "manual-invalid") return "hint";
			return "silent";
		}
		// src/client/model.ts
		function draftEntry(raw) {
			const url = typeof raw.url === "string" ? raw.url : "";
			const choice = !(raw.enabled !== false) || raw.mode === "follow-global" ? "global" : raw.mode === "direct" ? "direct" : raw.mode === "system" ? "system" : raw.mode === "proxy" || raw.mode === "global-url" ? "proxy" : "global";
			const models = {};
			if (isObject(raw.models)) for (const [modelId, modelRaw] of Object.entries(raw.models)) {
				if (!isObject(modelRaw)) continue;
				const modelDraft = draftEntry(modelRaw);
				modelDraft.models = {};
				models[modelId] = modelDraft;
			}
			return {
				choice,
				url,
				models
			};
		}
		/** Read a stored (possibly partial or foreign) section into the form. */
		function draftFrom(value) {
			const section = isObject(value) ? value : {};
			const global = isObject(section.global) ? section.global : {};
			const providers = isObject(section.providers) ? section.providers : {};
			const draft = {
				global: {
					enabled: global.enabled === true,
					...global.mode === "system" ? { mode: "system" } : {},
					url: typeof global.url === "string" ? global.url : "",
					noProxyText: Array.isArray(global.noProxy) ? global.noProxy.filter((item) => typeof item === "string").join("\n") : ""
				},
				providers: {}
			};
			for (const [id, raw] of Object.entries(providers)) {
				if (!isObject(raw)) continue;
				draft.providers[id] = draftEntry(raw);
			}
			return draft;
		}
		/** Internal draft choice → stored canonical mode (design G5/D6). */
		function canonicalMode(choice) {
			return choice === "direct" ? "direct" : choice === "system" ? "system" : "global-url";
		}
		function modelsFrom(models) {
			const out = {};
			for (const [modelId, entry] of Object.entries(models)) {
				if (entry.choice === "global") continue;
				out[modelId] = { mode: canonicalMode(entry.choice) };
			}
			return Object.keys(out).length > 0 ? out : void 0;
		}
		/** Build the section to store, canonical values only (design G5/D6). A follow-global entry typed with a URL is kept explicit so the provider's presence (and its model exceptions) is not lost; the URL itself is no longer stored. */
		function settingsFrom(draft) {
			const providers = {};
			for (const [id, entry] of Object.entries(draft.providers)) {
				const url = entry.url.trim();
				const models = modelsFrom(entry.models ?? {});
				if (entry.choice === "global") {
					if (url !== "" || models !== void 0) providers[id] = {
						mode: "follow-global",
						...models === void 0 ? {} : { models }
					};
				} else providers[id] = {
					mode: canonicalMode(entry.choice),
					...models === void 0 ? {} : { models }
				};
			}
			return {
				global: {
					enabled: draft.global.enabled,
					...draft.global.mode === "system" ? { mode: "system" } : {},
					url: draft.global.url.trim(),
					noProxy: splitHosts(draft.global.noProxyText)
				},
				providers
			};
		}
		/** Split a NO_PROXY text box on commas, whitespace and newlines. */
		function splitHosts(text) {
			return [...new Set(text.split(/[\s,;]+/).map((item) => item.trim()).filter(Boolean))];
		}
		/**
		* Validate what would be applied.
		* @returns field key → message; empty when savable. Proxy URL problems
		* are hints now, never save errors (BUG-12 single source in semantics):
		* the truth table routes such entries direct instead of blocking.
		*/
		function validate(draft) {
			return {};
		}
		/**
		* Non-blocking hint for the global URL field, from the same semantics
		* the server routes with: only an invalid manual URL produces a hint.
		*/
		function globalHint(draft) {
			const desired = computeDesiredGlobalState({
				enabled: draft.global.enabled,
				mode: draft.global.mode,
				url: draft.global.url,
				noProxy: splitHosts(draft.global.noProxyText)
			}, null, true);
			if (desired.state.kind === "manual-invalid") return desired.state.reason;
			if (validateParticipation(desired.state) === "effective") return void 0;
			if (!hasProxyChoice(draft.providers)) return void 0;
			return resolveEntryRoute("global-url", desired.state, null).hint;
		}
		function hasProxyChoice(providers) {
			for (const entry of Object.values(providers)) {
				if (entry.choice === "proxy") return true;
				if (hasProxyChoice(entry.models)) return true;
			}
			return false;
		}
		/**
		* The providers the page lists: the ones currently registered (configured on
		* the Models page) and any id the section already names. Catalog providers
		* that are only declared are offered as suggestions instead, so the list does
		* not fill with every provider the installed catalog knows.
		*/
		function providerRows(registered, declared, configured) {
			const names = /* @__PURE__ */ new Map();
			for (const item of declared) names.set(item.provider, item.displayName ?? item.provider);
			const rows = /* @__PURE__ */ new Map();
			for (const item of registered) rows.set(item.id, {
				id: item.id,
				name: names.get(item.id) ?? item.name ?? item.id
			});
			for (const id of configured) if (!rows.has(id)) rows.set(id, {
				id,
				name: names.get(id) ?? id
			});
			const suggestions = [...names].filter(([id]) => !rows.has(id)).map(([id, name]) => ({
				id,
				name
			}));
			return {
				rows: [...rows.values()],
				suggestions
			};
		}
		/**
		* A provider id a user may type (design G5/BUG-10): after trimming,
		* 1-64 chars, letters/digits/._- with no whitespace or control
		* characters; case is allowed (route matching stays exact).
		*/
		function isProviderId(text) {
			const id = text.trim();
			return id.length >= 1 && id.length <= 64 && /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(id);
		}
		function isObject(value) {
			return typeof value === "object" && value !== null && !Array.isArray(value);
		}
		// src/client/index.ts
		/**
		* Browser half: the "Network proxy" section in Settings. It reads the
		* plugin's own entry (`dsh-proxy`) through `remote.settings.describe()`,
		* lists providers through `remote.llm`, and writes with
		* `remote.settings.mutate()`. The host applies the edit as a volatile update,
		* so it reaches the next request without a restart.
		*
		* Built by tsdown into `client/client.js` in the ModuleLoader format; React is
		* the only import taken from the host's module table.
		*/
		/** The Loader entry id this page edits; see cordis.patch.yml. */
		const ENTRY_ID = "dsh-proxy";
		const NS = "settings.dshProxy";
		const h = react.createElement;
		const S = {
			page: {
				display: "grid",
				gap: 20,
				maxWidth: 880,
				paddingBottom: 32,
				color: "var(--dsw-alias-label-primary, inherit)"
			},
			title: {
				margin: 0,
				fontSize: 20,
				fontWeight: 600
			},
			subtitle: {
				margin: "6px 0 0",
				fontSize: 13,
				lineHeight: 1.6,
				color: "var(--dsw-alias-label-secondary, #666)"
			},
			card: {
				display: "grid",
				gap: 14,
				padding: 16,
				borderRadius: "var(--dsw-radius-lg, 12px)",
				border: "1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.25))"
			},
			cardTitle: {
				margin: 0,
				fontSize: 15,
				fontWeight: 600
			},
			hint: {
				margin: 0,
				fontSize: 12,
				lineHeight: 1.55,
				color: "var(--dsw-alias-label-tertiary, #888)"
			},
			label: {
				display: "grid",
				gap: 6,
				fontSize: 13,
				fontWeight: 500
			},
			input: {
				boxSizing: "border-box",
				width: "100%",
				padding: "8px 10px",
				fontSize: 13,
				borderRadius: "var(--dsw-radius-md, 8px)",
				border: "1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.3))",
				background: "transparent",
				color: "inherit",
				fontFamily: "var(--ds-font-family-code, monospace)"
			},
			row: {
				display: "grid",
				gridTemplateColumns: "28px minmax(100px, 1fr) 200px minmax(160px, 1.4fr)",
				gap: 10,
				alignItems: "center",
				padding: "8px 0",
				borderTop: "1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.15))"
			},
			providerName: {
				fontSize: 13,
				fontWeight: 500,
				overflow: "hidden",
				textOverflow: "ellipsis"
			},
			providerId: {
				fontSize: 11,
				color: "var(--dsw-alias-label-tertiary, #888)",
				fontFamily: "var(--ds-font-family-code, monospace)"
			},
			error: {
				fontSize: 12,
				color: "var(--dsw-alias-state-error-primary, #d33)"
			},
			ok: {
				fontSize: 12,
				color: "var(--dsw-alias-state-success-primary, #2a2)"
			},
			toggle: {
				display: "flex",
				gap: 8,
				alignItems: "center",
				fontSize: 13,
				cursor: "pointer"
			},
			actions: {
				display: "flex",
				gap: 10,
				alignItems: "center",
				flexWrap: "wrap"
			},
			primary: {
				padding: "7px 16px",
				fontSize: 13,
				borderRadius: "var(--dsw-radius-md, 8px)",
				border: `1px solid ${ACCENT}`,
				background: ACCENT,
				color: ACCENT_INK,
				cursor: "pointer"
			},
			secondary: {
				padding: "7px 14px",
				fontSize: 13,
				borderRadius: "var(--dsw-radius-md, 8px)",
				border: "1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.3))",
				background: "transparent",
				color: "inherit",
				cursor: "pointer"
			},
			addRow: {
				display: "flex",
				gap: 8,
				flexWrap: "wrap"
			},
			expandButton: {
				width: 28,
				height: 28,
				padding: 0,
				display: "inline-flex",
				alignItems: "center",
				justifyContent: "center",
				border: "none",
				background: "transparent",
				color: "inherit",
				cursor: "pointer",
				borderRadius: "var(--dsw-radius-md, 8px)"
			},
			badge: {
				fontSize: 11,
				color: "var(--dsw-alias-label-tertiary, #888)",
				whiteSpace: "nowrap"
			},
			cardHeader: {
				display: "flex",
				gap: 10,
				alignItems: "center",
				justifyContent: "space-between",
				flexWrap: "wrap"
			},
			panel: {
				display: "grid",
				gap: 2,
				margin: "2px 0 10px 16px",
				padding: "10px 12px",
				borderRadius: "var(--dsw-radius-md, 8px)",
				background: "rgba(127,127,127,.05)"
			},
			exceptionRow: {
				display: "grid",
				gridTemplateColumns: "minmax(0, 1.1fr) minmax(0, 1fr) minmax(0, 1.3fr) 28px",
				gap: 10,
				alignItems: "center",
				padding: "6px 0"
			},
			modelId: {
				fontSize: 12,
				fontFamily: "var(--ds-font-family-code, monospace)",
				overflow: "hidden",
				textOverflow: "ellipsis",
				whiteSpace: "nowrap"
			},
			tag: {
				fontSize: 11,
				color: "var(--dsw-alias-label-tertiary, #888)"
			},
			deleteButton: {
				width: 28,
				height: 28,
				padding: 0,
				border: "none",
				background: "transparent",
				color: "inherit",
				cursor: "pointer",
				fontSize: 15,
				borderRadius: "var(--dsw-radius-md, 8px)"
			}
		};
		function ProxySection({ api }) {
			const { t } = api;
			const [status, setStatus] = react.useState("loading");
			const [message, setMessage] = react.useState(null);
			const [writable, setWritable] = react.useState(false);
			const [view, setView] = react.useState(void 0);
			const [providers, setProviders] = react.useState([]);
			const [suggestions, setSuggestions] = react.useState([]);
			const [draft, setDraft] = react.useState(() => draftFrom(void 0));
			const [dirty, setDirty] = react.useState(false);
			const [saving, setSaving] = react.useState(false);
			const [newId, setNewId] = react.useState("");
			const [system, setSystem] = react.useState(null);
			const [detectError, setDetectError] = react.useState(false);
			const [detectForbidden, setDetectForbidden] = react.useState(false);
			const [expanded, setExpanded] = react.useState({});
			const [providerFilter, setProviderFilter] = react.useState("");
			const [modelInputs, setModelInputs] = react.useState({});
			const [newModelChoices, setNewModelChoices] = react.useState({});
			const [catalogs, setCatalogs] = react.useState({});
			const refreshSystem = react.useCallback(async () => {
				try {
					setSystem(await api.detect());
					setDetectError(false);
					setDetectForbidden(false);
				} catch (error) {
					setDetectError(true);
					setDetectForbidden(error instanceof Error && error.message === DETECT_FORBIDDEN);
				}
			}, [api]);
			const detectText = detectForbidden ? t("detectForbidden") : t("detectFailed");
			const globalProxyText = draft.global.mode === "system" ? detectError ? detectText : system ? `${t("detected")}${system.url}` : t("notDetected") : draft.global.url;
			const needsSystem = draft.global.enabled && draft.global.mode === "system" || Object.values(draft.providers).some((entry) => entry.choice === "system" || Object.values(entry.models).some((model) => model.choice === "system"));
			react.useEffect(() => {
				if (!needsSystem) return;
				refreshSystem();
				const timer = setInterval(() => {
					refreshSystem();
				}, 3e4);
				return () => clearInterval(timer);
			}, [needsSystem, refreshSystem]);
			const dirtyRef = react.useRef(false);
			const load = react.useCallback(async (resetDraft) => {
				try {
					const result = await api.load();
					setWritable(result.writable);
					setView(result.view);
					setProviders(result.providers);
					setSuggestions(result.suggestions);
					if (resetDraft || !dirtyRef.current) {
						setDraft(draftFrom(result.view?.value));
						setDirty(false);
						dirtyRef.current = false;
					}
					setStatus("ready");
				} catch (error) {
					setStatus("error");
					setMessage({
						kind: "error",
						text: t("loadFailed") + error.message
					});
				}
			}, [api, t]);
			react.useEffect(() => {
				load(true);
				return api.subscribe(() => {
					load(false);
				});
			}, [api, load]);
			const errors = validate(draft);
			const hint = globalHint(draft);
			const edit = (update) => {
				setDraft((previous) => {
					const next = structuredClone(previous);
					update(next);
					return next;
				});
				setDirty(true);
				dirtyRef.current = true;
				setMessage(null);
			};
			const loadCatalog = react.useCallback(async (providerId) => {
				const current = catalogs[providerId];
				if (current?.status === "ready" || current?.status === "loading") return;
				setCatalogs((previous) => ({
					...previous,
					[providerId]: {
						status: "loading",
						models: []
					}
				}));
				try {
					const result = await api.listModels(providerId);
					setCatalogs((previous) => ({
						...previous,
						[providerId]: result.error === void 0 ? {
							status: "ready",
							models: result.models
						} : {
							status: "error",
							models: [],
							error: result.error
						}
					}));
				} catch (error) {
					const message = error instanceof Error ? error.message : String(error);
					setCatalogs((previous) => ({
						...previous,
						[providerId]: {
							status: "error",
							models: [],
							error: message === DETECT_FORBIDDEN ? t("detectForbidden") : message
						}
					}));
				}
			}, [
				api,
				catalogs,
				t
			]);
			const addModelException = (providerId, raw) => {
				const modelId = raw.trim();
				if (modelId === "") return;
				const existing = draft.providers[providerId]?.models[modelId];
				if (existing !== void 0 && existing.choice !== "global") return;
				const choice = newModelChoices[providerId] ?? "direct";
				edit((next) => {
					const provider = next.providers[providerId] ?? {
						choice: "global",
						url: "",
						models: {}
					};
					next.providers[providerId] = provider;
					provider.models[modelId] = {
						choice,
						url: "",
						models: {}
					};
				});
				setModelInputs((previous) => ({
					...previous,
					[providerId]: ""
				}));
			};
			const save = async () => {
				if (view === void 0 || Object.keys(errors).length > 0) return;
				setSaving(true);
				try {
					await api.save(draft, view.revision);
					setMessage({
						kind: "ok",
						text: t("saved")
					});
					setDirty(false);
					dirtyRef.current = false;
					await load(true);
				} catch (error) {
					setMessage({
						kind: "error",
						text: t("saveFailed") + error.message
					});
				} finally {
					setSaving(false);
				}
			};
			if (status === "loading") return h("div", { style: S.page }, t("loading"));
			const disabled = !writable || view === void 0 || saving;
			const shown = [...providers];
			for (const id of Object.keys(draft.providers)) if (!shown.some((row) => row.id === id)) shown.push({
				id,
				name: id
			});
			const choiceOf = (id) => draft.providers[id]?.choice ?? "global";
			const filterText = providerFilter.trim().toLowerCase();
			const filteredShown = filterText === "" ? shown : shown.filter((row) => {
				if (row.name.toLowerCase().includes(filterText) || row.id.toLowerCase().includes(filterText)) return true;
				return Object.keys(draft.providers[row.id]?.models ?? {}).some((modelId) => modelId.toLowerCase().includes(filterText));
			});
			return h("div", { style: S.page }, h("style", null, selectCss), h("div", null, h("h2", { style: S.title }, t("title")), h("p", { style: S.subtitle }, t("subtitle"))), view === void 0 ? h("div", { style: S.error }, t("notMounted")) : null, view !== void 0 && !writable ? h("div", { style: S.error }, t("readOnly")) : null, h("section", { style: S.card }, h("h3", { style: S.cardTitle }, t("globalTitle")), h("p", { style: S.hint }, t("globalHint")), h("div", { style: S.label }, t("proxyMode"), h(Select, {
				label: t("proxyMode"),
				disabled,
				value: !draft.global.enabled ? "off" : draft.global.mode === "system" ? "system" : "proxy",
				options: [
					{
						value: "off",
						label: t("off")
					},
					{
						value: "system",
						label: t("system")
					},
					{
						value: "proxy",
						label: t("manual")
					}
				],
				onChange: (value) => edit((next) => {
					next.global.enabled = value !== "off";
					next.global.mode = value === "system" ? "system" : "proxy";
				})
			})), draft.global.enabled && draft.global.mode === "system" ? h("div", { style: S.actions }, h("span", {
				style: detectError ? S.error : S.hint,
				role: "status"
			}, detectError ? detectText : system ? `${t("detected")}${system.url} (${system.source})` : t("notDetected")), h("button", {
				type: "button",
				style: S.secondary,
				onClick: () => {
					refreshSystem();
				}
			}, t("refresh"))) : null, draft.global.mode !== "system" ? h("label", { style: S.label }, t("proxyUrl"), h("input", {
				style: S.input,
				value: draft.global.url,
				placeholder: t("proxyUrlPlaceholder"),
				disabled,
				spellCheck: false,
				onChange: (event) => {
					const value = event.target.value;
					edit((next) => {
						next.global.url = value;
					});
				}
			}), hint === void 0 ? null : h("span", { style: S.error }, hint)) : null, h("label", { style: S.label }, t("noProxy"), h("textarea", {
				style: {
					...S.input,
					minHeight: 64,
					resize: "vertical"
				},
				value: draft.global.noProxyText,
				disabled,
				spellCheck: false,
				onChange: (event) => {
					const value = event.target.value;
					edit((next) => {
						next.global.noProxyText = value;
					});
				}
			}), h("span", { style: S.hint }, t("noProxyHint")))), h("section", { style: S.card }, h("div", { style: S.cardHeader }, h("h3", { style: S.cardTitle }, t("providersTitle")), h("input", {
				style: {
					...S.input,
					width: 220
				},
				value: providerFilter,
				placeholder: t("providerFilterPlaceholder"),
				disabled,
				spellCheck: false,
				"aria-label": t("providerFilterPlaceholder"),
				onChange: (event) => setProviderFilter(event.target.value)
			})), h("p", { style: S.hint }, t("providersHint")), shown.length === 0 ? h("p", { style: S.hint }, t("noProviders")) : null, shown.length > 0 && filteredShown.length === 0 ? h("p", { style: S.hint }, t("noProviderMatches")) : null, ...filteredShown.map((row) => {
				const models = draft.providers[row.id]?.models ?? {};
				const isOpen = expanded[row.id] === true;
				const exceptionCount = Object.values(models).filter((model) => model.choice !== "global").length;
				const catalog = catalogs[row.id];
				const taken = new Set(Object.entries(models).filter(([, model]) => model.choice !== "global").map(([modelId]) => modelId));
				const newModelText = modelInputs[row.id] ?? "";
				const newModelId = newModelText.trim();
				const catalogErrorText = catalog?.error === void 0 ? t("modelCatalogFailed") : catalog.error === t("detectForbidden") ? catalog.error : `${t("modelCatalogFailed")}（${catalog.error}）`;
				return h(react.Fragment, { key: row.id }, h("div", { style: S.row }, h("button", {
					type: "button",
					style: S.expandButton,
					disabled,
					"aria-expanded": isOpen,
					"aria-label": isOpen ? t("collapseProvider") : t("expandProvider"),
					onClick: () => setExpanded((previous) => ({
						...previous,
						[row.id]: !previous[row.id]
					}))
				}, h("svg", {
					width: 14,
					height: 14,
					viewBox: "0 0 24 24",
					fill: "none",
					style: {
						transform: isOpen ? "rotate(180deg)" : "none",
						transition: "transform .15s"
					}
				}, h("path", {
					d: "M6 9l6 6 6-6",
					stroke: "currentColor",
					strokeWidth: 2,
					strokeLinecap: "round",
					strokeLinejoin: "round"
				}))), h("div", null, h("div", {
					style: S.providerName,
					title: row.name
				}, row.name, exceptionCount > 0 ? h("span", { style: {
					...S.badge,
					marginLeft: 8
				} }, `${exceptionCount} ${t(exceptionCount === 1 ? "modelException" : "modelExceptions")}`) : null), h("div", { style: S.providerId }, row.id)), h(Select, {
					label: `${row.name} ${t("proxyMode")}`,
					value: choiceOf(row.id),
					disabled,
					options: [
						{
							value: "global",
							label: t("followGlobal")
						},
						{
							value: "system",
							label: t("system")
						},
						{
							value: "proxy",
							label: t("useProxy")
						},
						{
							value: "direct",
							label: t("direct")
						}
					],
					onChange: (value) => {
						const choice = value;
						edit((next) => {
							next.providers[row.id] = {
								choice,
								url: next.providers[row.id]?.url ?? "",
								models: next.providers[row.id]?.models ?? {}
							};
						});
					}
				}), h("div", null, choiceOf(row.id) === "proxy" ? h("span", { style: S.hint }, globalProxyText) : null, choiceOf(row.id) === "system" ? h("span", { style: detectError ? S.error : S.hint }, detectError ? detectText : system ? `${t("detected")}${system.url}` : t("notDetected")) : null, errors[row.id] === void 0 ? null : h("div", { style: S.error }, t("invalid") + errors[row.id]))), isOpen ? h("div", { style: S.panel }, h("p", { style: S.hint }, t("modelExceptionsHint")), ...Object.entries(models).sort(([a], [b]) => a.localeCompare(b)).map(([modelId, entry]) => {
					const modelError = errors[`${row.id}/${modelId}`];
					const notInCatalog = catalog?.status === "ready" && !catalog.models.some((item) => item.id === modelId);
					return h(react.Fragment, { key: modelId }, h("div", { style: S.exceptionRow }, h("div", {
						style: S.modelId,
						title: modelId
					}, modelId, notInCatalog ? h("span", { style: {
						...S.tag,
						marginLeft: 8
					} }, t("modelNotInCatalog")) : null), h(Select, {
						label: `${modelId} ${t("proxyMode")}`,
						value: entry.choice,
						disabled,
						options: [
							{
								value: "global",
								label: t("followProvider")
							},
							{
								value: "system",
								label: t("system")
							},
							{
								value: "proxy",
								label: t("useProxy")
							},
							{
								value: "direct",
								label: t("direct")
							}
						],
						onChange: (value) => {
							const choice = value;
							edit((next) => {
								const provider = next.providers[row.id];
								if (provider === void 0) return;
								if (choice === "global") delete provider.models[modelId];
								else {
									const current = provider.models[modelId];
									provider.models[modelId] = {
										choice,
										url: current?.url ?? "",
										models: {}
									};
								}
							});
						}
					}), h("div", null, entry.choice === "proxy" ? h("span", { style: S.hint }, globalProxyText) : null, entry.choice === "system" ? h("span", { style: detectError ? S.error : S.hint }, detectError ? detectText : system ? `${t("detected")}${system.url}` : t("notDetected")) : null, entry.choice === "direct" ? h("span", { style: S.hint }, t("directHint")) : null, entry.choice === "global" ? h("span", { style: S.hint }, t("followProvider")) : null), h("button", {
						type: "button",
						style: S.deleteButton,
						disabled,
						"aria-label": `${t("deleteModelException")}: ${modelId}`,
						onClick: () => edit((next) => {
							const provider = next.providers[row.id];
							if (provider !== void 0) delete provider.models[modelId];
						})
					}, "×")), modelError === void 0 ? null : h("div", { style: {
						...S.error,
						marginLeft: 8
					} }, t("invalid") + modelError));
				}), Object.keys(models).length === 0 ? h("p", { style: S.hint }, t("noModelExceptions")) : null, h("div", { style: S.addRow }, h(ModelPicker, {
					value: newModelText,
					disabled,
					placeholder: t("modelId"),
					label: `${row.name} ${t("modelId")}`,
					options: catalog?.models ?? [],
					taken,
					loading: catalog?.status === "loading",
					loadFailed: catalog?.status === "error",
					footerText: catalog?.status === "ready" && catalog.models.length > 0 ? `${catalog.models.length} ${t(catalog.models.length === 1 ? "model" : "models")} · ${t("modelCatalogFooter")}` : void 0,
					loadingText: t("modelCatalogLoading"),
					failedText: catalogErrorText,
					emptyText: t("modelCatalogEmpty"),
					takenText: t("modelAlreadySet"),
					onChange: (text) => setModelInputs((previous) => ({
						...previous,
						[row.id]: text
					})),
					onSubmit: (text) => addModelException(row.id, text),
					onOpen: () => void loadCatalog(row.id)
				}), h(Select, {
					label: `${row.name} ${t("proxyMode")}`,
					disabled,
					value: newModelChoices[row.id] ?? "direct",
					options: [
						{
							value: "system",
							label: t("system")
						},
						{
							value: "proxy",
							label: t("useProxy")
						},
						{
							value: "direct",
							label: t("direct")
						}
					],
					onChange: (value) => setNewModelChoices((previous) => ({
						...previous,
						[row.id]: value
					}))
				}), h("button", {
					type: "button",
					style: S.secondary,
					disabled: disabled || newModelId === "" || taken.has(newModelId),
					onClick: () => addModelException(row.id, newModelText)
				}, t("addModelException")))) : null);
			}), h("div", { style: S.addRow }, h(ProviderPicker, {
				value: newId,
				placeholder: t("addProviderPlaceholder"),
				label: t("addProvider"),
				disabled,
				options: suggestions.filter((row) => !shown.some((item) => item.id === row.id)),
				onChange: setNewId
			}), h("button", {
				type: "button",
				style: S.secondary,
				disabled: disabled || !isProviderId(newId) || shown.some((row) => row.id === newId),
				onClick: () => {
					const id = newId;
					edit((next) => {
						next.providers[id] = {
							choice: "proxy",
							url: "",
							models: {}
						};
					});
					setNewId("");
				}
			}, t("add")))), h("div", { style: S.actions }, h("button", {
				type: "button",
				style: {
					...S.primary,
					opacity: disabled || !dirty || Object.keys(errors).length > 0 ? .5 : 1
				},
				disabled: disabled || !dirty || Object.keys(errors).length > 0,
				onClick: () => {
					save();
				}
			}, saving ? t("saving") : t("save")), h("button", {
				type: "button",
				style: S.secondary,
				disabled: !dirty || saving,
				onClick: () => {
					setDraft(draftFrom(view?.value));
					setDirty(false);
					dirtyRef.current = false;
					setMessage(null);
				}
			}, t("discard")), dirty ? h("span", { style: S.hint }, t("unsaved")) : null, message === null ? null : h("span", { style: message.kind === "ok" ? S.ok : S.error }, message.text)), h(AccentPicker, {
				label: t("accent"),
				names: {
					orange: t("accentOrange"),
					blue: t("accentBlue"),
					black: t("accentBlack")
				}
			}));
		}
		function unwrap(result) {
			if (result.ok) return result.value;
			throw new Error(result.error.message);
		}
		const DETECT_FORBIDDEN = "SYSTEM_PROXY_FORBIDDEN";
		function createApi(ctx, t) {
			return {
				t,
				async detect() {
					const response = await fetch("/api/dsh-proxy/proxy-status", {
						method: "POST",
						credentials: "same-origin"
					});
					if (response.status === 403) throw new Error(DETECT_FORBIDDEN);
					if (!response.ok) throw new Error("System proxy detection unavailable");
					return unwrap(await response.json()).system;
				},
				async listModels(provider) {
					const response = await fetch("/api/dsh-proxy/provider-models", {
						method: "POST",
						credentials: "same-origin",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ provider })
					});
					if (response.status === 403) throw new Error(DETECT_FORBIDDEN);
					const result = await response.json().catch(() => void 0);
					if (result === void 0) throw new Error("Model list unavailable");
					return unwrap(result);
				},
				async load() {
					const [described, registered, declared] = await Promise.all([
						ctx.remote.settings.describe(),
						ctx.remote.llm.listProviders().catch(() => ({
							ok: true,
							value: []
						})),
						ctx.remote.llm.listConfigurableProviders().catch(() => ({
							ok: true,
							value: []
						}))
					]);
					const settings = unwrap(described);
					const view = settings.namespaces.find((item) => item.ns === ENTRY_ID);
					const configured = Object.keys(draftFrom(view?.value).providers);
					const { rows, suggestions } = providerRows(registered.ok ? registered.value : [], declared.ok ? declared.value : [], configured);
					return {
						writable: settings.writable,
						view,
						providers: rows,
						suggestions
					};
				},
				async save(draft, revision) {
					const next = settingsFrom(draft);
					unwrap(await ctx.remote.settings.mutate(ENTRY_ID, [{
						op: "set",
						path: ["global"],
						value: next.global
					}, {
						op: "set",
						path: ["providers"],
						value: next.providers
					}], revision));
				},
				subscribe(listener) {
					return ctx.remote.$on?.("settings/document-updated", (ns) => {
						if (ns === "dsh-proxy") listener();
					}) ?? (() => {});
				}
			};
		}
		const inject = [
			"slots",
			"locale",
			"remote",
			"remote:settings",
			"remote:llm"
		];
		function apply(ctx) {
			ctx.effect(() => installAccent(), "dsh-proxy: accent colour");
			let t = (key) => zh[key];
			if (ctx.locale !== void 0) {
				const locale = ctx.locale;
				ctx.effect(() => locale.register(NS, {
					zh,
					en
				}), "dsh-proxy: dictionaries");
				const bound = locale.bind(NS);
				t = (key) => bound(key);
			} else if (typeof navigator !== "undefined" && !navigator.language.startsWith("zh")) t = (key) => en[key];
			const api = createApi(ctx, t);
			ctx.slots.inject("settings.section", () => ctx.slots.register({
				name: "settings.section",
				id: "dsh-proxy",
				order: 60,
				label: () => t("nav")
			}, () => h(ProxySection, { api })));
			ctx.slots.inject("settings.section.icon", () => ctx.slots.register({
				name: "settings.section.icon",
				id: "dsh-proxy"
			}, navIcon));
		}
		exports.ENTRY_ID = ENTRY_ID;
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
