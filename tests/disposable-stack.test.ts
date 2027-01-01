import { describe, expect, it } from "vitest"
import { DisposableStack } from "../src/disposable-stack.ts"

describe("DisposableStack", () => {
  it("disposes in reverse registration order", async () => {
    const stack = new DisposableStack()
    const order: string[] = []
    stack.register(() => { order.push("first") })
    stack.register(async () => { order.push("second") })
    stack.register(() => { order.push("third") })
    await stack.dispose()
    expect(order).toEqual(["third", "second", "first"])
  })

  it("is idempotent: repeated dispose runs each disposer once", async () => {
    const stack = new DisposableStack()
    let runs = 0
    stack.register(() => { runs++ })
    await stack.dispose()
    await stack.dispose()
    expect(runs).toBe(1)
  })

  it("runs every disposer even when some throw or reject", async () => {
    const stack = new DisposableStack()
    const order: string[] = []
    stack.register(() => { order.push("a") })
    stack.register(() => { order.push("b"); throw new Error("sync boom") })
    stack.register(async () => { order.push("c"); throw new Error("async boom") })
    stack.register(() => { order.push("d") })
    await expect(stack.dispose()).resolves.toBeUndefined()
    expect(order).toEqual(["d", "c", "b", "a"])
  })
})
