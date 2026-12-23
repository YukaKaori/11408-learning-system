import type { XiaotuanColor } from '@/api/modules/preferences'
import pink from '@/assets/xiaotuan/idle.png'
import lemon from '@/assets/xiaotuan/lemon.png'
import iris from '@/assets/xiaotuan/iris.png'

export const xiaotuanColors = ['pink', 'lemon', 'iris'] as const

const base = 'https://yuka-javaweb.oss-cn-beijing.aliyuncs.com/11408/xiaotuan/'

// The public OSS object is always first. Vite's local URLs are only requested on error.
export const xiaotuanImages: Record<XiaotuanColor, readonly string[]> = {
  pink: [base + 'idle.png', pink],
  lemon: [base + 'lemon.png', lemon],
  iris: [base + 'iris.png', iris],
}
