# 小团形象素材

小团的主色为樱花粉，另有高亮柠檬黄和鸢尾紫两种配色。默认头像仍为 `idle.png`。

| 文件 | 用途 |
| --- | --- |
| [idle.png](idle.png) | 透明背景的常态头像，用于新对话、历史消息和回答结束时 |
| [reading.png](reading.png) | 浅色背景的横版阅读插画，保留完整书本构图 |
| [lemon.png](lemon.png) | 高亮柠檬黄配色 |
| [iris.png](iris.png) | 鸢尾紫配色 |

## 配色与加载

在「设置 → 小团配色」中选择头像。账号偏好 `xiaotuanColor` 可取 `pink`（默认）、`lemon`、`iris`。聊天和讲解面板在待机、思考、回答时都沿用选中的颜色。阅读插画单独保留。

图片优先从 `oss://yuka-javaweb/11408/xiaotuan/` 加载。若请求失败，组件会尝试本目录中的同色图片，再失败则显示星光图标。替换素材时同步更新 OSS 和本地文件，文件名映射见 [xiaotuan.ts](../../features/ai-tutor/xiaotuan.ts)。
