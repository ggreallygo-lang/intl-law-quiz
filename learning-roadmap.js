/*
 * learning-roadmap.js — 优先级分层、餐饮/信息化财务实战主线、外部直达资源与 15 分钟打卡配置（UMD）
 *
 * 设计原则：
 *   1. 不修改 course-cs.js / course-ai.js / course-finance.js 编译产物；
 *   2. 统一使用 "courseId#lessonId"（如 "cs-basics-v1#module-4"）跨库精确定位；
 *   3. 外部实操全部指向免费中文成熟平台，不在 App 内重复造轮子。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LearningRoadmap = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const PRIORITY_META = {
    P0: { id: 'P0', label: 'P0 落地必备', short: 'P0 必拿', desc: '必须吃透、能排错、能讲清原理' },
    P1: { id: 'P1', label: 'P1 懂边界', short: 'P1 边界', desc: '听懂概念、会选型、能指挥 AI 验收' },
    P2: { id: 'P2', label: 'P2 进阶选修', short: 'P2 选修', desc: '跑通首个业务工具后再看，现阶段可跳过' }
  };

  // 全部 20 个模块的优先级、防死磕提示、外部免费中文直达资源与 15 分钟本地实战打卡
  const MODULES = {
    // ==================== 主修 1：计算机与工程基础实战 ====================
    'cs-basics-v1#module-1': {
      priority: 'P0',
      scopeTip: '吃透相对/绝对路径、含空格路径加引号、.env 密钥隔离与终端运行脚本即可。',
      resources: [
        { title: '廖雪峰 Python 教程（语法速过）', url: 'https://liaoxuefeng.com/books/python/introduction/index.html', tip: '只学变量、列表/字典、循环、文件读写与看懂报错，不啃全套大课' }
      ],
      labs: [
        { id: 'cs-m1-1', text: '在 Windows Terminal 中用 cd 切换到测试数据目录，成功运行一个最小 Python 脚本。' },
        { id: 'cs-m1-2', text: '新建 .env 文件存放模拟配置，确认脚本能读取且源码中零明文密钥。' }
      ]
    },
    'cs-basics-v1#module-2': {
      priority: 'P0',
      scopeTip: '重点吃透 UTF-8 / UTF-8 with BOM（解决 Excel 打开 CSV 乱码）与 CSV/JSON；复杂正则交给 AI 写并拿样本测，不必手背。',
      resources: [
        { title: 'B 站检索：蚂蚁学 Python Pandas 财务对账', url: 'https://search.bilibili.com/all?keyword=%E8%9A%82%E8%9A%81%E5%AD%A6Python%20Pandas%20%E8%B4%A2%E5%8A%A1%E5%AF%B9%E8%B4%A6', tip: '只练读写 CSV/Excel、去重、合并与编码修复，不学爬虫' }
      ],
      labs: [
        { id: 'cs-m2-1', text: '找一份含中文的模拟外卖/POS 流水 CSV，用 Python 导出为 utf-8-sig 并在 Excel 双击验证无乱码。' },
        { id: 'cs-m2-2', text: '构造一份合法 JSON 订单样例，用脚本正确解析并打印出订单总金额。' }
      ]
    },
    'cs-basics-v1#module-3': {
      priority: 'P1',
      scopeTip: '重点看懂 HTTP 请求结构与 401/403/429/502 状态码排错方向，能指挥 AI 调接口即可。',
      resources: [],
      labs: [
        { id: 'cs-m3-1', text: '用脚本或浏览器发起一次公开测试 API 请求，观察返回的 HTTP 状态码与 JSON 结构。' },
        { id: 'cs-m3-2', text: '用 4 句话记下 401、403、429、502 报错各自的第一步排查动作。' }
      ]
    },
    'cs-basics-v1#module-4': {
      priority: 'P0',
      scopeTip: '核心地基！必须吃透 LEFT JOIN 一对多数据膨胀、NULL 三值逻辑、WHERE vs HAVING，以及 Decimal/整型分防浮点算错账。',
      resources: [
        { title: 'SQL 之母（纯中文 30 关互动闯关）', url: 'https://sqlmother.yupi.icu/', tip: '通关核心查询与 JOIN 即可，不装 MySQL 服务器、不刷偏门算法题' },
        { title: 'DuckDB 中文文档（直查本地 CSV）', url: 'https://duckdb.org.cn/', tip: '配合 DBeaver 社区版直接用 SQL 查本地外卖/采购表' }
      ],
      labs: [
        { id: 'cs-m4-1', text: '用 DuckDB/SQL 对两张模拟表（堂食订单表 + 外卖结算表）跑通 LEFT JOIN 汇总，检查是否出现一对多膨胀。' },
        { id: 'cs-m4-2', text: '用 Python Decimal 复算 0.1 + 0.2 与一份流水合计，验证与手工核对差额为 0.00。' }
      ]
    },
    'cs-basics-v1#module-5': {
      priority: 'P0',
      scopeTip: '重点吃透 Git 日常备份、.gitignore 防泄露表格/密钥、Traceback 从下往上读报错；Docker 多容器编排现阶段懂概念即可。',
      resources: [
        { title: 'Learn Git Branching（纯中文互动通关）', url: 'https://learngitbranching.js.org/?locale=zh_CN', tip: '1 小时搞懂提交与分支；日常强记 status/add/commit/push 即可' }
      ],
      labs: [
        { id: 'cs-m5-1', text: '检查实战项目的 .gitignore，确认已屏蔽 .env 以及真实业务表格（*.xlsx / *.csv）。' },
        { id: 'cs-m5-2', text: '故意在脚本中制造一次报错，练习从 Traceback 最底行向上定位真实出错代码行。' }
      ]
    },
    'cs-basics-v1#module-6': {
      priority: 'P1',
      scopeTip: '【P0 红线】严禁在前端网页代码里暴露 API Key；其余 CORS、浏览器存储与 RBAC 听懂边界即可。',
      resources: [
        { title: 'B 站检索：Streamlit 中文速成 1 小时', url: 'https://search.bilibili.com/all?keyword=Streamlit%20%E4%B8%AD%E6%96%87%E9%80%9F%E6%88%90', tip: '零前端代码把 Python 财务脚本变成免费公开网页工具' },
        { title: 'B 站检索：Cloudflare Workers 代理隐藏 API Key', url: 'https://search.bilibili.com/all?keyword=Cloudflare%20Workers%20%E4%BB%A3%E7%90%86%20API%20Key', tip: '纯静态前端安全调用大模型时的免费免运维方案' }
      ],
      labs: [
        { id: 'cs-m6-1', text: '审查公开前端源码，确认零明文 API Key 暴露在浏览器端。' },
        { id: 'cs-m6-2', text: '画出未来公开餐饮小 App 的极简数据流图（含「一键加载脱敏示例数据」按钮）。' }
      ]
    },

    // ==================== 主修 2：AI 原理与工程应用系统课 ====================
    'ai-eng-v1#module-1': {
      priority: 'P0',
      scopeTip: '必须吃透“数字被切碎导致算术幻觉”与 Temperature 控制，这是财务绝不能让大模型直接算账的根本原因。',
      resources: [],
      labs: [
        { id: 'ai-m1-1', text: '拿一道带多位小数的餐饮日结加总题，对比大模型直算与 Python 代码计算的结果差异。' },
        { id: 'ai-m1-2', text: '对比 Temperature=0 与高温度在提取单据字段时的输出稳定性。' }
      ]
    },
    'ai-eng-v1#module-2': {
      priority: 'P0',
      scopeTip: '核心实战技能！重点掌握系统提示词分层、定界符防注入，以及 Strict JSON Schema（缺失字段允许 null 防瞎编）。',
      resources: [
        { title: 'Datawhale《面向开发者的 LLM 入门教程》（中文开源）', url: 'https://github.com/datawhalechina/llm-cookbook', tip: '吴恩达系列课纯中文版，跳过泛泛聊天，直看结构化输出与系统搭建' }
      ],
      labs: [
        { id: 'ai-m2-1', text: '拿一条脱敏的餐饮手写采购单/微信报菜价文本，要求模型输出严格 JSON（未知字段强制填 null）。' },
        { id: 'ai-m2-2', text: '用定界符隔离原始单据文本与系统指令，测试单据中的异常备注是否会破坏输出格式。' }
      ]
    },
    'ai-eng-v1#module-3': {
      priority: 'P2',
      scopeTip: '现阶段战略延后：只需知道“财税制度问答用 RAG 不用微调”即可，混合检索公式与 Rerank 调优等跑通首个餐饮工具后再看。',
      resources: [],
      labs: []
    },
    'ai-eng-v1#module-4': {
      priority: 'P1',
      scopeTip: '重点懂「确定性 Workflow vs Agent」选型、HITL 人工确认卡点与写操作幂等；MCP 底层协议与复杂 Multi-Agent 现阶段不必死磕。',
      resources: [],
      labs: [
        { id: 'ai-m4-1', text: '把“单据提取 → 代码验算 → 异常标红 → 人工确认”拆成确定性 Workflow 步骤清单，标明 HITL 卡点。' },
        { id: 'ai-m4-2', text: '写下防重复入账方案：若采购单导入脚本中途断网重跑一次，如何用唯一单号/幂等键防双倍记账。' }
      ]
    },
    'ai-eng-v1#module-5': {
      priority: 'P1',
      scopeTip: '重点懂 Input/Output 计费差异、图片分辨率成本与 429 指数退避重试；vLLM 私有化部署与 INT4 显存公式现阶段直接跳过。',
      resources: [],
      labs: []
    },
    'ai-eng-v1#module-6': {
      priority: 'P0',
      scopeTip: '信息化财务面试灵魂考点！吃透「确定性代码管计算 + 大模型管语义」红线、ZDR 隐私边界、本地脱敏还原闭环与可审计日志。',
      resources: [
        { title: 'Datawhale《面向开发者的 LLM 入门教程》安全与工程篇', url: 'https://github.com/datawhalechina/llm-cookbook', tip: '结合本模块梳理企业数据脱敏网关与人工复核留痕' }
      ],
      labs: [
        { id: 'ai-m6-1', text: '对一份真实餐饮单据样本做「商户名/人名占位符脱敏 → AI 处理 → 本地映射还原」全流程演练。' },
        { id: 'ai-m6-2', text: '写一段 Python 复核代码：验算 AI 提取的 数量 × 单价 == 金额，偏差项自动标红拦截。' }
      ]
    },

    // ==================== 拓展课：AI 财务实战（M6-M8 提权为 P0） ====================
    'ai-finance-120-v1#module-1': { priority: 'P2', scopeTip: '与主修 AI 课 M1 重叠，仅作考前拓展参考。', resources: [], labs: [] },
    'ai-finance-120-v1#module-2': { priority: 'P2', scopeTip: '与主修 AI 课 M2 重叠，仅作考前拓展参考。', resources: [], labs: [] },
    'ai-finance-120-v1#module-3': { priority: 'P2', scopeTip: '与主修 AI 课 M3 重叠，现阶段可跳过。', resources: [], labs: [] },
    'ai-finance-120-v1#module-4': { priority: 'P2', scopeTip: '与主修 AI 课 M4 重叠，仅作拓展参考。', resources: [], labs: [] },
    'ai-finance-120-v1#module-5': { priority: 'P2', scopeTip: '与主修 AI 课 M5/M6 重叠，仅作拓展参考。', resources: [], labs: [] },
    'ai-finance-120-v1#module-6': {
      priority: 'P0',
      scopeTip: '直接对接餐饮多渠道收银/外卖对账实战！重点掌握异构表头映射与总额勾稽防错断言。',
      resources: [
        { title: 'B 站检索：Python openpyxl 财务多表合并核对', url: 'https://search.bilibili.com/all?keyword=Python%20openpyxl%20%E8%B4%A2%E5%8A%A1%E5%A4%9A%E8%A1%A8%E5%90%88%E5%B9%B6', tip: '把手工 VLOOKUP 变成带自动标红与断言报错的脚本' }
      ],
      labs: [
        { id: 'fin-m6-1', text: '在对账脚本中加入至少 1 条总额勾稽断言（清洗前后订单总额差额必须为 0），不为 0 时报错终止。' },
        { id: 'fin-m6-2', text: '用 Python 字典把美团/微信/堂食 POS 的异构表头统一映射成标准流水表。' }
      ]
    },
    'ai-finance-120-v1#module-7': {
      priority: 'P0',
      scopeTip: '财务内控与外审留痕核心模块，直接支撑餐饮单据合规预处理与面试内控问答。',
      resources: [],
      labs: [
        { id: 'fin-m7-1', text: '整理一份餐饮业务数据发外部 AI 前的「三不发」脱敏核对表（公司抬头、银行卡/税号、员工供应商隐私）。' },
        { id: 'fin-m7-2', text: '为单据处理脚本增加轻量审计日志输出（记录处理时间、原始文件名、异常条数、复核状态）。' }
      ]
    },
    'ai-finance-120-v1#module-8': {
      priority: 'P0',
      scopeTip: '信息化财务求职与财务 BP 经营分析直通车，帮你把餐饮脚本沉淀成可讲清业务价值的面试作品。',
      resources: [
        { title: 'B 站检索：Streamlit 数据看板实战', url: 'https://search.bilibili.com/all?keyword=Streamlit%20%E6%95%B0%E6%8D%AE%E7%9C%8B%E6%9D%BF', tip: '把单店毛利与食材损耗异动封装成可视化诊断页' }
      ],
      labs: [
        { id: 'fin-m8-1', text: '用脱敏餐饮数据梳理出「单店毛利率 + 平台扣点率 + 食材损耗率」三项指标的异常波动预警阈值。' },
        { id: 'fin-m8-2', text: '用 4 段式结构（业务痛点 → 技术选型克制 → 工程交付 → 量化结果）写一版 200 字项目复盘草稿。' }
      ]
    }
  };

  // 首页「实战主线驾驶舱」三阶段定义（共 13 个核心节点）
  const TRACK_STAGES = [
    {
      id: 'stage-1',
      badge: '阶段 1',
      title: '数据清洗与确定性对账',
      milestone: '交付物：餐饮多渠道收银/外卖流水清洗与差异对账脚本（替代手工 VLOOKUP）',
      nodes: [
        { courseId: 'cs-basics-v1', lessonId: 'module-1', shortTitle: 'CS1 路径与终端' },
        { courseId: 'cs-basics-v1', lessonId: 'module-2', shortTitle: 'CS2 编码与CSV' },
        { courseId: 'cs-basics-v1', lessonId: 'module-4', shortTitle: 'CS4 SQL与精度' },
        { courseId: 'ai-finance-120-v1', lessonId: 'module-6', shortTitle: '财务6 对账断言' }
      ]
    },
    {
      id: 'stage-2',
      badge: '阶段 2',
      title: 'AI 结构化提取与内控红线',
      milestone: '交付物：餐饮采购/报销非标单据预处理（AI 提取 JSON + 代码验算 + 人工复核）',
      nodes: [
        { courseId: 'cs-basics-v1', lessonId: 'module-5', shortTitle: 'CS5 Git与排错' },
        { courseId: 'ai-eng-v1', lessonId: 'module-1', shortTitle: 'AI1 算术幻觉' },
        { courseId: 'ai-eng-v1', lessonId: 'module-2', shortTitle: 'AI2 结构化输出' },
        { courseId: 'ai-eng-v1', lessonId: 'module-6', shortTitle: 'AI6 脱敏与红线' },
        { courseId: 'ai-finance-120-v1', lessonId: 'module-7', shortTitle: '财务7 审计留痕' }
      ]
    },
    {
      id: 'stage-3',
      badge: '阶段 3',
      title: '轻量公开 App 与信息化求职',
      milestone: '交付物：带脱敏示例数据的公开餐饮财务小 App + 信息化财务面试作品集',
      nodes: [
        { courseId: 'cs-basics-v1', lessonId: 'module-3', shortTitle: 'CS3 HTTP与API' },
        { courseId: 'cs-basics-v1', lessonId: 'module-6', shortTitle: 'CS6 Web与安全' },
        { courseId: 'ai-eng-v1', lessonId: 'module-4', shortTitle: 'AI4 编排与HITL' },
        { courseId: 'ai-finance-120-v1', lessonId: 'module-8', shortTitle: '财务8 BP与协同' }
      ]
    }
  ];

  function moduleKey(courseId, lessonId) {
    return String(courseId || '') + '#' + String(lessonId || '');
  }

  function getModuleMeta(courseId, lessonId) {
    const hit = MODULES[moduleKey(courseId, lessonId)];
    if (hit) return hit;
    return { priority: 'P1', scopeTip: '', resources: [], labs: [] };
  }

  function getPriorityInfo(priority) {
    return PRIORITY_META[priority] || PRIORITY_META.P1;
  }

  function getModulePriority(courseId, lessonId) {
    return getModuleMeta(courseId, lessonId).priority;
  }

  // 解析单道题的优先级：优先按 lessonId；无 lessonId（如拓展课）按课程 lessons[].questionIds / categories 匹配
  function getQuestionPriority(q, course) {
    if (!q) return 'P1';
    const courseId = (course && course.bank && (course.bank.courseId || course.bank.id)) || q.bankId;
    if (!courseId) return 'P1';
    if (q.lessonId) return getModulePriority(courseId, q.lessonId);
    if (course && Array.isArray(course.lessons)) {
      for (let i = 0; i < course.lessons.length; i++) {
        const l = course.lessons[i];
        const byId = Array.isArray(l.questionIds) && (l.questionIds.indexOf(q.id) >= 0 || (q.builtinQuestionId && l.questionIds.indexOf(q.builtinQuestionId) >= 0));
        const byCat = Array.isArray(l.categories) && q.chapter && l.categories.indexOf(q.chapter) >= 0;
        if (byId || byCat) return getModulePriority(courseId, l.id);
      }
    }
    return 'P1';
  }

  function filterQuestionsByPriority(questions, mode, courseResolver) {
    if (!mode || mode === 'all') return (questions || []).slice();
    const allow = mode === 'P0' ? { P0: 1 } : { P0: 1, P1: 1 };
    return (questions || []).filter(function (q) {
      const course = typeof courseResolver === 'function' ? courseResolver(q) : courseResolver;
      const p = getQuestionPriority(q, course);
      return !!allow[p];
    });
  }

  function getAllTrackNodes() {
    const out = [];
    TRACK_STAGES.forEach(function (st) {
      st.nodes.forEach(function (n) {
        out.push(Object.assign({ stageId: st.id, stageTitle: st.title }, n));
      });
    });
    return out;
  }

  /**
   * 主线总进度百分比（纯函数，供首页驾驶舱与单测共用）。
   * 口径：精讲条目与实操条目等权，全部完成必须恰好等于 100。
   * @param {number} readCount 已读节点数
   * @param {number} totalNodes 主线节点总数
   * @param {number} labDone 已勾打卡项数
   * @param {number} labTotal 打卡项总数
   */
  function calcTrackProgress(readCount, totalNodes, labDone, labTotal) {
    const r = Math.max(0, +readCount || 0);
    const t = Math.max(0, +totalNodes || 0);
    const ld = Math.max(0, +labDone || 0);
    const lt = Math.max(0, +labTotal || 0);
    const denom = t + lt;
    if (!denom) return 0;
    // 夹到 0~100，防止外部传入脏数据把进度条撑破
    return Math.max(0, Math.min(100, Math.round(((r + ld) / denom) * 100)));
  }

  return {
    PRIORITY_META: PRIORITY_META,
    MODULES: MODULES,
    TRACK_STAGES: TRACK_STAGES,
    moduleKey: moduleKey,
    getModuleMeta: getModuleMeta,
    getPriorityInfo: getPriorityInfo,
    getModulePriority: getModulePriority,
    getQuestionPriority: getQuestionPriority,
    filterQuestionsByPriority: filterQuestionsByPriority,
    getAllTrackNodes: getAllTrackNodes,
    calcTrackProgress: calcTrackProgress
  };
});
