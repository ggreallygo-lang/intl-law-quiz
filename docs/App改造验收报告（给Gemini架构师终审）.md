# LEXA（计算机基础 + AI 工程学习空间）App 改造完成汇报 · 请架构师终审

> **给 Gemini 架构师**：这是针对你上一版审定方案与 3 阶段 Checklist 的完整落地汇报。目前本地全部自动化测试与真实浏览器端到端验证均已通过（暂未 `git push`）。请你核查以下模块边界、数据迁移、交互逻辑与潜在遗漏，确认无误后我们再接入课程题库并推上 GitHub Pages。

---

## 一、仓库清理与工程底座（阶段 0 & 阶段 1）

1. **旧国际法资产彻底清除**：
   - 已删除全部 15 份 `*_国际法真题_*.md`（含 `00247` 及 `201604`～`202504`）、`recovery-data.json`、`law-cards.js`、`review-cards.js`、`document-import.js`、`study-hero.png`、`ai-finance.js`、`ai-finance-ui.js` 及历史目录 `第1批`～`第3批`。
   - UI 中已移除“从线上仓库恢复国际法题库”入口，全代码库运行时资源无任何国际法业务引用。
2. **文档与脚本工具链落地**：
   - 已按你提出的 4 条审核意见更新 [Gemini-课程与题库生成任务书.md](./Gemini-%E8%AF%BE%E7%A8%8B%E4%B8%8E%E9%A2%98%E5%BA%93%E7%94%9F%E6%88%90%E4%BB%BB%E5%8A%A1%E4%B9%A6.md)（严格隔离模块 1 `.env` 与模块 5 `.gitignore`/Git 泄密补救、厘清模块 3 协议鉴权 vs 模块 6 架构安全、补入 CRLF/LF、中文/空格路径、SSE 流式、SQL `NULL` 三值逻辑、`Tool Schema`/幂等性、`TTFT/TPS`/多模态分辨率成本 5 个常识点、新增“解析禁止写死选 A/B/C/D”红线）。
   - 新增 [scripts/build-courses.mjs](../scripts/build-courses.mjs)（`inCodeFence` 感知解析 Markdown 编译为 `course-cs.js` / `course-ai.js` UMD 包）。
   - 新增 [scripts/check-course.mjs](../scripts/check-course.mjs)（检查零孤儿题、ID/题干去重、单选字母均衡 15%～35%、最长选项即正确 ≤ 35%、判断 40%～60%、无外链 `[text](url)`、无解析硬编码字母引用）。
   - 新增 [scripts/check-sw.mjs](../scripts/check-sw.mjs)（强制校验 `index.html` 本地资源与 `sw.js` `CORE`/`SHELL` 清单 100% 一致，磁盘文件全部存在，且 `navigate` 必须是网络优先策略）。
3. **测试体系**：
   - `tests/package.json` 保留 `"type": "module"`（根目录 `package.json` 保持 UMD/CJS 兼容），全量使用 Node 原生 `node:test`。

---

## 二、核心模块设计与实现细节（阶段 2）

| 模块文件 | 核心职责与关键边界设计 | 所在行数 |
| :--- | :--- | :--- |
| `rich-text.js` | **纯函数安全渲染**：剥离围栏代码块 ```` ``` ```` 与行内代码 `` `...` `` → 全量 HTML 转义防 XSS → 仅在纯文本做严格边界 `**加粗**` 替换（排除 Python `**kwargs` / `f(**a,**b)` / 算术 `2 ** 3`）→ 还原占位符并剔除 `NUL` 注入字符 | 99 行 |
| `domain-config.js` | **多学科统一配置**：收敛 `cs-ai`、`finance`、`general` 三套 AI 判题/解析 System Prompt 与「举一反三」关键词表，彻底取代原 `ai.js` 硬编码与 `app.js` `TOPIC_TERMS` | 92 行 |
| `scoring.js` | **增强填空判分**：支持 `\|` 分隔多同义答案（如 `UTF-8\|utf8`）、支持 `caseSensitive: true`；对技术字符（`0.0.0.0`、`../`、`git status`）保留关键符号与分词边界，同时继续兼容自然语言宽容比对 | 201 行 |
| `parser.js` | **围栏代码块保护 + 结构化导入**：`cleanText` 与 `splitIntoBlocks` 全链路跟踪 ```` ``` ```` / `~~~~` 围栏状态（代码块内部 `#`、`- `、`A.` 不再误切题）；新增结构化 `#### QID` + `- **题型/难度/知识点/题干/选项/答案/解析**` 解析器，浏览器粘贴导入 Gemini 批次同样可用 | 1283 行 |
| `db.js` | **零版本迁移的多课程同步**：保持 `DB_VERSION = 5`；用 `syncBuiltinCourses()` 取代旧 `ensureBuiltinCourse()`：<br>1. 0 题占位课程（待导入阶段）跳过写库，防止触发 `validateBackup` 空题库校验异常；<br>2. **绝对幂等**：未变更时不触发写事务、**绝不改写 `bank.updatedAt`**；<br>3. 仅当题目 `semanticRev` 升级且未被 `userEdited` 时覆盖内容，同时在同一事务对已有 `progress` 做 **SM-2 软重置**（`reps=0, interval=0`）并挂载 `revisedNotice` 提示；<br>4. 删除内置课写入 `meta['dismissed-builtins']` 墓碑，且修复了删除所有题库后 `autoBackupCheck()` 被 `meta` 墓碑触发误报错或被旧 `localStorage` 自动备份复活的真 Bug；<br>5. `dumpAll()` 声明 `backupFormatVersion: 2`，`validateBackup`/`restoreAll`/`planMerge` 自动兼容补齐老备份缺失的 `tier`/`domain` 字段并双向合并墓碑 | 1892 行 |
| `exam.js` | **通用模拟考 + 选项真乱序**：<br>1. 三档预设：`随堂速测`（15 题/15 分）、`标准模考`（30 题/35 分）、`全范围通关`（全量/`ceil(n*1.2)` 分）；支持“优先抽错题与未做题”；<br>2. 权重：`judge=1, single=2, fill=2, multiple=3, term=4, essay=8`，统一 `score / maxScore >= 60%` 判及格；<br>3. `buildDisplayOptions()` + `mapOrigKeysToDisplay()` 实现视觉 `A/B/C/D` 顺序与真实 `origKey` 解耦映射（判断题恒定不洗牌） | 302 行 |
| `courses-registry.js` + `course-*.js` | 拆出主修课程占位包 `course-cs.js` / `course-ai.js`（各带 6 模块路线图）与拓展课 `course-finance.js`：<br>- **完整冻结 `ai-finance-120-v1` 与 `ai-finance-Q001..Q120` ID**，修复 19 道孤儿题映射、修正模块 4/5 `MCP与部署评测` 归属、移除模块 5 末尾悬空 `# 第三部分` 标题、清理 3 处外链语法，降级为 `tier: 'secondary'` | 4450 行 |
| `course-ui.js` | 通用多课程精讲适配器：用真实 `Set` 按 `courseId` 持久化阅读进度、每次实时调用 `DB.listQuestions`、修复「模块精讲 → 练本模块 → 返回」面包屑直达原模块、支持尚未导入题目的主修课预览路线图 | 303 行 |

---

## 三、首页信息架构、刷题联动与 PWA 缓存（阶段 3）

- **两层首页**：顶部展示两门主修课程（`主修` 标签 / 待导入路线图卡）；下方是默认折叠的「📦 拓展与自定义题库」手风琴（容纳 `ai-finance-120-v1` 及用户自建库；用户新导入题库时自动展开一次）。
- **跨库隔离**：「🔀 跨库刷题」默认仅勾选 `tier === 'primary'` 题库；拓展与自建库必须手工勾选“同时包含拓展与自建题库”才显示与混入。
- **选项乱序默认值与反馈闭环**：刷题与模拟考默认开启选项乱序（可在设置页切回原序），界面视觉字母始终 `A/B/C/D`，提交时按 `origKey` 判分并在 `ansBanner` 与回看态中反显当前屏幕上的对应显示字母；命中 `prog.revisedNotice` 时在题干上方展示勘误重学条，首次作答持久化后自动清除。
- **PWA 升级与缓存一致性**：[sw.js](../sw.js) 缓存名升为 `card-quiz-v59-cs-ai`，`CORE` 收纳全部 22 项核心壳资源，`navigate` 请求切为网络优先（在线取最新、断网回退缓存）；`index.html` 与 `manifest.webmanifest` 已全部切换新品牌文案。

---

## 四、本地全量验证实测结果

在最近一次代码变更后全部执行并通过（Windows Node v22.0.0 + Microsoft Edge 无头浏览器本地 HTTP 服务）：

1. **单元测试（`node --test tests/*.test.js`）**：**73/74 通过，0 失败**（1 条跳过为已移除的旧法律外置扫描目录预期跳过；涵盖旧版 `scoring` / `parser` / `weakPack` 全部回归 + 新增 `rich-text` / 围栏 `parser` / `db` 同步与墓碑 / `exam` 预设与洗牌 / 编译质检流单测）。
2. **脚本检查**：
   - `node scripts/check-sw.mjs`：通过（`CACHE=card-quiz-v59-cs-ai, CORE=22, SHELL=26`）。
   - `node scripts/check-course.mjs course-cs.js course-ai.js course-finance.js`：`ai-finance-120-v1` 通过（8 模块 / 115 题 / 0 孤儿题）；两门主课处于 0 题路线图占位状态。
3. **Playwright 真实浏览器端到端测试（390×844 手机端 + 1280×800 桌面端）**：全部通过，**0 Console Error / 0 Uncaught Exception / 0 横向溢出**：
   - 验证首屏两门主课、拓展区默认折叠、二次刷新 `bank.updatedAt` 保持不变；
   - 验证精讲跳过阅读只计 `1 / 8`、练题后点击「‹ 返回模块」直达对应模块；
   - 验证老备份恢复与 `ai-finance-Q001` 进度无损迁移、删除拓展库刷新不复活、在设置页“恢复已隐藏的内置课程”后恢复、并在删空题库时 `autoBackupCheck` 不误报不复活；
   - 验证粘贴导入含 Python `**kwargs` 代码块、`UTF-8|utf8` 填空及 15 道模拟题后安全渲染与 `随堂速测` 全对 **100% 及格**。

---

## 五、请架构师终审确认的问题

1. 按上述实现，**主修与拓展隔离、旧数据升级安全、选项乱序映射、Service Worker 离线/升级策略**是否仍有隐蔽边界漏洞？
2. 是否允许当前 App 代码先行提交并准备进入“4 批课程正文与题库生成 → 编译入库 → 线上发布”阶段？
