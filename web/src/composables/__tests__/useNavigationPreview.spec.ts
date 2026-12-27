import { effectScope } from 'vue'
import { createMemoryHistory, createRouter, isNavigationFailure } from 'vue-router'
import { describe, expect, it } from 'vitest'
import { useNavigationPreview } from '../useNavigationPreview'

function page() {
  let resolve!: (component: object) => void
  let reject!: (error: Error) => void
  let start!: () => void
  const started = new Promise<void>((done) => { start = done })
  const loaded = new Promise<object>((done, fail) => { resolve = done; reject = fail })
  return {
    started,
    load() { start(); return loaded },
    finish() { resolve({}) },
    fail() { reject(new Error('offline')) },
  }
}

async function setup() {
  const first = page()
  const second = page()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/today', component: {} },
      { path: '/first', component: first.load },
      { path: '/second', component: second.load },
      { path: '/blocked', component: {}, beforeEnter: () => false },
    ],
  })
  await router.push('/today')
  const scope = effectScope()
  const pending = scope.run(() => useNavigationPreview(router))!
  return { scope, router, first, second, pending }
}

describe('navigation preview', () => {
  it('moves ahead of a lazy page without changing the confirmed route', async () => {
    const { scope, router, first, pending } = await setup()
    const result = router.push('/first')
    await first.started
    expect(pending.value?.path).toBe('/first')
    expect(router.currentRoute.value.path).toBe('/today')
    first.finish()
    await result
    expect(pending.value).toBeNull()
    expect(router.currentRoute.value.path).toBe('/first')
    scope.stop()
  })

  it('ignores the late cancellation of an older route and clears failed loads', async () => {
    const { scope, router, first, second, pending } = await setup()
    const a = router.push('/first')
    await first.started
    const b = router.push('/second')
    await second.started
    first.finish()
    expect(isNavigationFailure(await a)).toBe(true)
    expect(pending.value?.path).toBe('/second')
    second.fail()
    await expect(b).rejects.toThrow('offline')
    expect(pending.value).toBeNull()
    expect(router.currentRoute.value.path).toBe('/today')
    scope.stop()
  })

  it('clears a refused navigation and releases the hooks with the shell', async () => {
    const { scope, router, first, pending } = await setup()
    expect(isNavigationFailure(await router.push('/blocked'))).toBe(true)
    expect(pending.value).toBeNull()
    scope.stop()
    const result = router.push('/first')
    await first.started
    expect(pending.value).toBeNull()
    first.finish()
    await result
  })
})
