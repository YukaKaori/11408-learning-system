# 11408 项目文档

**从[项目开发与毕业设计计划报告](roadmap.md)开始。** 这是唯一的开发计划。每次开发先看[第 2 节的当前任务和依赖](roadmap.md#schedule)，完成后更新[第 8 节的验收记录](roadmap.md#verification)。后续调整范围、实验方案和交付顺序都在原文维护。

## 技术与业务参考

| 文档 | 适用范围 |
| --- | --- |
| [架构规范](architecture.md) | 模块与数据约束、错误码、11408 和在线考试的工程决策 |
| [业务模型](product-domain.md) | 四科、考点、试卷及各模块的产品规则 |
| [开发指南](DEVELOPMENT_GUIDE.md) | 开发、迁移、测试、交付和交接方式 |
| [AI 引擎](ai-engine.md) | 模型接口、流式响应、学习上下文和讲解流程 |
| [设计系统](design-system.md) · [液态玻璃规范](liquid-material-system.md) | 组件、状态、材质边界和无障碍要求 |
| [内容编写](../content/README.md) · [题库覆盖](../content/COVERAGE.md) | 题包维护、题量及各科组卷能力 |

## 历史记录

阶段交接、交付报告、审计和已完成的迁移记录保留当时的事实。旧文中的 Phase 编号、原计划文件名和“下一步”只适用于当时的版本。早期平台的领域定义见[归档说明](archive/README.md)。

合并前的计划原文保留在 Git 提交 `0fb3816` 中。在仓库根目录运行 `git ls-tree -r --name-only 0fb3816 -- docs` 查找旧路径，再用 `git show 0fb3816:docs/roadmap.md` 等命令查看对应文件。
