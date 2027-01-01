/**
 * An ordered registry of cleanup callbacks ("disposables") released together.
 *
 * Disposal runs in reverse registration order, every registered callback runs
 * even when an earlier one throws or rejects, and `dispose()` is idempotent —
 * calling it again returns the same settled disposal without re-running anything.
 * Registering after disposal runs the callback immediately so a late resource
 * is never silently leaked.
 */
export class DisposableStack {
  readonly #disposers: Array<() => void | Promise<void>> = []
  #disposePromise: Promise<void> | undefined

  register(dispose: () => void | Promise<void>): void {
    if (this.#disposePromise !== undefined) {
      void Promise.resolve().then(dispose).catch(() => { /* late cleanup errors have nowhere to go */ })
      return
    }
    this.#disposers.push(dispose)
  }

  dispose(): Promise<void> {
    this.#disposePromise ??= (async () => {
      const pending = [...this.#disposers].reverse()
      this.#disposers.length = 0
      for (const dispose of pending) {
        try { await dispose() } catch { /* keep releasing the remaining resources */ }
      }
    })()
    return this.#disposePromise
  }
}
