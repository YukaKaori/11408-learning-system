import { onScopeDispose, shallowRef } from 'vue'
import type { RouteLocationNormalized, Router } from 'vue-router'

/** Let the marker move while the route chunk loads. Only a confirmed route
 * changes page content, link colour and aria-current. A cancelled older
 * navigation must never send the marker back during a newer one. */
export function useNavigationPreview(router: Router) {
  const pending = shallowRef<RouteLocationNormalized | null>(null)
  function finish(to: RouteLocationNormalized) {
    if (pending.value === to) pending.value = null
  }
  const offStart = router.beforeEach((to) => { pending.value = to })
  const offFinish = router.afterEach(finish)
  const offError = router.onError((_error, to) => finish(to))
  onScopeDispose(() => {
    offStart()
    offFinish()
    offError()
  })
  return pending
}
