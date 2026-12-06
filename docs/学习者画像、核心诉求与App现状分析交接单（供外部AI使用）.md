# 学习者画像、核心诉求与 App 现状分析交接单（供外部 AI 顾问/架构师分析）

> **致接收本交接单的 AI**：请完整阅读以下学习者的真实背景、业务场景、职业目标与当前 App 现有能力盘点，再给出你的系统诊断、学习分层建议、外部免费/高性价比学习资源路线、餐饮流程优化联动方案，以及面向学习者与当前 App 的具体改进规划。

---

## 一、学习者背景与核心诉求

### 1. 当前起点
- **职业身份与起点**：零编程与零计算机科班背景的财务人员，刚入门 AI，目前正在通过自建/定制的练习与精讲 App 从零学习计算机基础与 AI 工程应用。
- **核心学习动机**：**不是为了纯应试刷题**，而是希望**“一边学 AI，一边直接为财务日常工作赋能”**，并同步向复合型工程/工具能力进阶。

### 2. 真实待解决的业务落地场景（近期实战载体）
- **帮朋友的餐饮公司具体优化流程**（无论用传统自动化脚本、数据处理工具还是 AI 结合）：
  - 餐饮行业典型高频财务与运营痛点（待结合设计）：如多渠道收银/外卖平台流水对账、原材料/食材采购与消耗台账核对、门店单店毛利与成本分析、发票/报销单据预处理等。
  - 学习者需要知道：**面对真实餐饮公司流程优化，学到什么程度的计算机和 AI 知识就能立刻派上用场？如何从零拆解并做出能跑起来的小工具或新流程？**

### 3. 中长期职业与作品目标
- **面试与岗位转型目标**：未来计划面试 **“信息化财务 / 财务数字化 / AI 财务”** 相关岗位。
- **开放项目（App）目标**：除了在内部帮餐饮公司落地流程优化之外，未来还希望能够基于所学**独立或配合 AI 工具开发并公开发布（开放）相关的实用 App / 工具项目**，作为自身实力证明与面试核心作品集。

---

## 二、需要你（外部 AI）重点分析与解答的 5 个问题

1. **核心知识点分层（“打牢基础” vs “了解即可”）**
   - 站在“零基础财务入门 → 帮餐饮公司优化真实流程 → 未来面试信息化财务 & 自己开发开放相关 App”的全链路视角：
     - 计算机基础与 AI 工程中，**哪些核心能力必须打好扎实基础（达到能自己动手/写对配置/排错/讲清原理）**？
     - 哪些知识点**只需了解概念边界、知道什么场景找对应工具或让 AI 写代码即可（不必深抠底层理论）**？
     - 哪些看似热门但对本目标性价比低的内容可以战略性延后或跳过？

2. **这套分层逻辑如何在当前 App 里直观体现？**
   - 学习者希望“打基础 vs 了解就行”的重点区分**能在正在使用的这个学习 App 中有所体现**（而不是所有模块与题目权重看起来一模一样）。
   - 请结合下方第四节提供的 App 现状，给出具体的产品改造/分层设计建议（例如标签体系、学习顺序解锁、实战任务卡、餐饮赋能专栏或路径视图等）。

3. **只靠在本 App 刷题和看精讲不够，“应该去哪里学必须打好的基础”？**
   - 请为一位零基础财务学习者推荐真正靠谱、门槛平滑、重实战的**外部系统学习渠道/教程/动手练习方式**（例如：基础命令行/Git、SQL 与数据清洗、Python 实用脚本、面向非科班的 AI/Prompt/工作流编排、轻量 Web/App 公开部署等），并说明**外部实操学什么 + 回到本 App 巩固测验什么**的分工配合。

4. **如何闭环打通“学习 → 餐饮公司流程优化 → 开放 App → 信息化财务面试”？**
   - 给出一套循序渐进的结合打法：怎样把刚开始学到的基础，快速转化成帮餐饮公司提效的第一批小成果，再逐步封装沉淀成可演示、可开源/可开放访问的财务/餐饮小 App，并最终提炼成信息化财务岗位面试官认可的项目表达。

5. **个性化阶段学习计划定制**
   - 请直接输出一份面向该学习者、可落地的**分阶段定制学习计划**（明确各阶段目标、每周建议时间分配、本 App 对应模块学习顺序、外部实操/视频或练习配合内容，以及每个阶段结束时在“餐饮公司优化/工具开发”上应交付的可见里程碑）。

---

## 三、当前 App（LEXA · 计算机与 AI 学习空间）现状盘点

### 1. 应用形态与技术架构
- **项目名称**：`LEXA · 计算机与 AI 学习空间`（由原备考刷题 App 彻底重构转型而来，已清理所有法律旧题库）。
- **部署与技术栈**：纯原生 `HTML + CSS + JavaScript`（零前端构建打包、零第三方运行时依赖），静态托管于 GitHub Pages；客户端离线优先架构，数据存于浏览器本地 `IndexedDB` + `localStorage`，配备 Service Worker 离线缓存（`CACHE = 'card-quiz-v62-cs-ai'`）。
- **关键局限（必须知晓）**：
  - 当前是**纯前端静态 PWA**，无云端账号后端；每台设备（电脑/手机）打开同一 GitHub Pages 网址均可加载内置课程与最新版代码，但**各设备间的做题记录依赖导出/合并恢复 `.json` 备份，无法自动云同步**。
  - 若未来需要“开放带账号/接口/真实餐饮业务数据处理的线上 App”，需要补充轻量后端或 Serverless API 架构知识（也是课程一模块 6 与课程二模块 4/5/6 所铺垫的方向）。

### 2. App 当前已具备的功能
- **双层首页看板**：顶部突出 2 门「主修课」（统计看板默认只统计主修课进度）；原 AI 财务题库作为「拓展与自定义题库」默认折叠在下方，不干扰主修心智，但可随时展开练习。
- **先学再练精讲系统（`course-ui.js`）**：每门课按模块展示「精讲正文」（一句话本质定位 + 核心对照表 + 1～2 个高频踩坑/排错案例），记录各模块独立阅读进度（`Set` 持久化），模块页底部一键进入该模块配套练习。
- **三大训练与复习机制**：
  - **背题模式（SM-2 间隔重复）**：按遗忘曲线提示到期卡片；
  - **刷题模式**：选项每次动态真乱序（防“背字母位置”）、逐题即时看解析（解析已强制去字母化）、支持代码围栏与表格安全渲染；
  - **考试模式**：支持快速小测/标准测验/全范围摸底三档组卷，按模块输出正确率诊断；另有「错题本」「弱项专项包（60% 弱章 + 40% 错题）」「考前冲刺」「主修跨库综合练」。
- **内置可选 AI 助手（`ai.js`）**：用户可在设置中自行配置兼容 OpenAI 格式的 API Key 与网关地址，用于在刷题时触发「AI 实时解析 / 简答或填空 AI 判题」。
- **外部导入扩展**：支持 `.md` / `.txt` 拖拽、粘贴、超长文自动切片以及批量导出/恢复备份。

### 3. 当前已内置的课程与题库内容清单（共 20 个模块 · 283 题）

> **注意**：当前两门全新主修课（共 168 题）**全部已生成并经自动化质检通过**（单选 A/B/C/D 严格均衡在 25%、最长选项即正确率仅 8.3%～12.5%、0 字母泄露、每题均带原理精讲与解析）。

#### 主修课程 1：《计算机与工程基础实战》（`cs-basics-v1`，共 6 模块 · 84 题）
- 难度分布：`基础` 31 题 / `实战` 53 题；题型：单选 48 / 多选 14 / 判断 12 / 填空 10。
1. **模块 1：操作系统、文件路径与命令行（CLI）**（14 题）——绝对/相对路径、含空格路径引号、CRLF/LF、PATH 环境变量、`.env` 与源码分离、端口占用排查
2. **模块 2：字符编码、文本数据格式与正则表达式**（14 题）——ASCII / UTF-8 / UTF-8 with BOM（Excel 打开 CSV 乱码修复）/ GBK、CSV/JSON/XML/YAML/Markdown 对比、正则贪婪与非贪婪
3. **模块 3：计算机网络、HTTP 与 API 协议**（14 题）——`localhost`/`127.0.0.1` vs `0.0.0.0`、DNS、REST Method/Headers/Query/Body、SSE 流式、Webhook、HTTP 状态码（`401` vs `403`/`429`/`502`/`504`）、终端代理
4. **模块 4：数据库、SQL 思维与数值精度**（14 题）——主键/外键/索引、SQLite vs DuckDB（直查 CSV/Parquet）、`WHERE` vs `HAVING`、`JOIN` 一对多膨胀（Fan-out）、窗口函数、`NULL` 三值逻辑、`0.1 + 0.2 !== 0.3` 与 `Decimal`/整型分存储
5. **模块 5：开发工程化、Git 与容器基础**（14 题）——Git 三区工作流、`.gitignore` 边界与密钥误推后首要轮换止损、`venv`/`uv` 虚拟环境与锁文件、Traceback 从下往上读、Docker Image/Container/Volume 与 `docker-compose`
6. **模块 6：Web 架构、浏览器存储与安全基础**（14 题）——前后端安全边界、严禁前端暴露 API Key（必须后端代理）、`HttpOnly` Cookie / `localStorage` / `IndexedDB`、同源策略与 CORS、HTTPS 与 RBAC 最小权限

#### 主修课程 2：《AI 原理与工程应用系统课》（`ai-eng-v1`，共 6 模块 · 84 题）
- 难度分布：`基础` 30 题 / `实战` 54 题；题型：单选 48 / 多选 14 / 判断 12 / 填空 10。
1. **模块 1：大模型底层机制与推理控制**（14 题）——自回归概率预测本质、Tokenization（数字被切碎导致算术幻觉）、Lost in the Middle、`Temperature`/`Top-P`/`Seed`、通用模型 vs 推理模型
2. **模块 2：提示词工程与结构化输出**（14 题）——System/User 权限分层、定界符防御提示词注入、Few-Shot 边界反例、CoT、Prompt Chaining、Structured Outputs（Strict JSON Schema）与允许 `null` 防幻觉
3. **模块 3：RAG 检索增强全链路**（14 题）——微调 vs RAG、PDF 版面解析与表格还原、Chunk/Overlap/Parent-Child、Dense + BM25 + RRF 混合检索、Rerank 精排、Metadata 前置硬过滤与无据拒答
4. **模块 4：Tool Calling、MCP 与编排架构**（14 题）——Function Calling 宿主执行闭环、Tool Schema/Description 优化、写操作幂等键、MCP 标准化、确定性 DAG Workflow vs ReAct Agent、预算熔断与 HITL 人工确认、Multi-Agent 避坑
5. **模块 5：API 工程、私有化部署与评测体系**（14 题）——Output vs Input 计费差异、TTFT vs TPS、图片分辨率 Token 成本、Prompt Caching 前缀顺序、Batch API、`429` 指数退避+抖动与断点续传、Ollama vs vLLM、INT4 显存估算、黄金测试集与 LLM-as-a-Judge Rubric
6. **模块 6：AI 安全边界、隐私治理与人机协同**（14 题）——消费级网页端 vs ZDR 企业 API、本地脱敏网关闭环（占位符映射还原）、确定性代码管计算+大模型管语义红线、正则回源核对与 Self-Consistency 分歧拦截、Fail-Closed 与可审计日志

#### 折叠拓展课：《AI 财务实战（拓展课）》（`ai-finance-120-v1`，保留在折叠区，共 8 模块 · 115 题）
- 难度分布：`了解` 24 题 / `必备` 91 题；题型：单选 100 / 判断 15。
1. 模块 1：大模型底层机制与推理控制（8 题）
2. 模块 2：高阶提示词工程与结构化输出（15 题）
3. 模块 3：RAG 检索增强全链路深度解析（8 题）
4. 模块 4：Workflow 工作流、Agent 智能体与 MCP 生态（9 题）
5. 模块 5：数据安全、API 工程、本地私有化部署与 AI 评测（16 题）
6. 模块 6：数电发票 XML 解析、多表对账清洗与 Python/Excel 脚本防错断言（8 题）
7. 模块 7：财税合规初审（2026 现行口径）、数据脱敏还原与外审留痕（16 题）
8. 模块 8：信息化财务高频协同与轻量财务 BP 经营分析（35 题）

### 4. 当前 App 围绕学习者新诉求尚存在的明显缺口（供分析参考）
1. **缺少“优先级权重体系”**：主修课每题目前只有 `基础` / `实战` 两种标签，尚无法一眼区分“零基础必须吃透的核心基础（如路径、CSV 编码、SQL NULL/JOIN、浮点精度、Git/密钥安全、Prompt/ZDR/Code+LLM 红线）”与“现阶段只需听懂概念、不用死磕的进阶/底层工程知识（如 vLLM 显存公式、Docker 多容器编排细节、MCP 底层协议细节）”。
2. **缺少“动手实操作业/小任务卡”**：目前停留在“看图文精讲 → 做客观题”，没有配套“15 分钟可在自己电脑跑通的实战任务清单”（例如：用 DuckDB 一条 SQL 查一份餐饮采购 CSV、写一段 Python 把银行 UTF-8 流水转 `utf-8-sig` 给 Excel 用、在桌面小表里跑通 `Decimal` 汇总）。
3. **缺少“餐饮业 + 财务”场景模板库与项目孵化脚手架**：目前财务拓展课偏传统数电票/常规企业财务 BP，尚未专门针对**餐饮公司特有痛点**（日结营业款与微信/支付宝/美团抖音核销对账、食材出入库损耗与成本率拆解、门店报销单与供应链结算）建立实战案例与入门 App 原型导向。

---

## 四、仓库路径与 GitHub 推送交接信息（供具备推送权限的 AI 智能体直接使用）

- **本地项目根目录**：`E:\WorkBuddy-Outputs\intl-law-quiz-github-main`（统一正斜杠 `E:/WorkBuddy-Outputs/intl-law-quiz-github-main`）
- **远程仓库（GitHub）**：`origin` = `https://github.com/ggreallygo-lang/intl-law-quiz.git`
- **当前分支**：`main`
- **本地领先 `origin/main` 的提交**（全部已完成本地自动化质检与单元测试/E2E 验证）：
  - `d857e31` `refactor: pivot app foundation to CS & AI engineering learning space`
  - `0591d57` `Compile Course 2 (AI Engineering M1-M6, 84 Qs) & fix builder version contract`
  - `c5e1316` `Compile Course 1 Batch 1 (CS M1-M3, 42 Qs) & fix escaped table pipes/code-fence indent`
  - `7fb29f2` `Compile complete Course 1 (CS Basics M1-M6, 84 Qs) & bump SW v62`
  - （含本交接文档记录的本地提交将在最后同步确认）
- **关键文件清单**：
  - 入口与页面：[index.html](file:///E:/WorkBuddy-Outputs/intl-law-quiz-github-main/index.html)、[styles.css](file:///E:/WorkBuddy-Outputs/intl-law-quiz-github-main/styles.css)、[sw.js](file:///E:/WorkBuddy-Outputs/intl-law-quiz-github-main/sw.js)（`CACHE = 'card-quiz-v62-cs-ai'`）、[manifest.webmanifest](file:///E:/WorkBuddy-Outputs/intl-law-quiz-github-main/manifest.webmanifest)
  - 核心逻辑：[app.js](file:///E:/WorkBuddy-Outputs/intl-law-quiz-github-main/app.js)、[db.js](file:///E:/WorkBuddy-Outputs/intl-law-quiz-github-main/db.js)、[exam.js](file:///E:/WorkBuddy-Outputs/intl-law-quiz-github-main/exam.js)、[scoring.js](file:///E:/WorkBuddy-Outputs/intl-law-quiz-github-main/scoring.js)、[parser.js](file:///E:/WorkBuddy-Outputs/intl-law-quiz-github-main/parser.js)、[rich-text.js](file:///E:/WorkBuddy-Outputs/intl-law-quiz-github-main/rich-text.js)、[markdown-lite.js](file:///E:/WorkBuddy-Outputs/intl-law-quiz-github-main/markdown-lite.js)、[ai.js](file:///E:/WorkBuddy-Outputs/intl-law-quiz-github-main/ai.js)、[domain-config.js](file:///E:/WorkBuddy-Outputs/intl-law-quiz-github-main/domain-config.js)、[courses-registry.js](file:///E:/WorkBuddy-Outputs/intl-law-quiz-github-main/courses-registry.js)、[course-ui.js](file:///E:/WorkBuddy-Outputs/intl-law-quiz-github-main/course-ui.js)
  - 课程数据文件：[course-cs.js](file:///E:/WorkBuddy-Outputs/intl-law-quiz-github-main/course-cs.js)、[course-ai.js](file:///E:/WorkBuddy-Outputs/intl-law-quiz-github-main/course-ai.js)、[course-finance.js](file:///E:/WorkBuddy-Outputs/intl-law-quiz-github-main/course-finance.js)
  - 课程源码批次存档：`docs/batches/` 下 `cs_batch1_m1_m3.md`、`cs_batch2_m4_m6.md`、`ai_batch3_m1_m3.md`、`ai_batch4_m4_m6.md`
  - 质检脚本：`scripts/build-courses.mjs`、`scripts/check-course.mjs`、`scripts/check-sw.mjs`、`npm test`
- **推送受阻原因与执行命令**：
  - 当前无头终端环境没有预存 GitHub HTTPS 凭据且禁用了交互弹窗（返回 `fatal: could not read Username for 'https://github.com': terminal prompts disabled`），也无 `gh` 登录态或 `~/.ssh` 私钥；但直连 `github.com` 网络正常（`git ls-remote origin HEAD` 正常返回远端提交 `f872c94`）。
  - 只要在有已登录 GitHub 账号/凭据的本地终端或具备推送能力的 AI 智能体里执行：
    ```powershell
    git -C E:\WorkBuddy-Outputs\intl-law-quiz-github-main push origin main
    ```
    即可立即更新 GitHub Pages（手机访问同一 GitHub Pages 网址刷新即可同步新版 App 与全部课程题库）。
