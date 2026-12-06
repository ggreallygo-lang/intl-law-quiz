/* Placeholder syllabus bundle for Course 1 (CS Fundamentals). Overwritten by scripts/build-courses.mjs after Batch 1-2 delivery. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.COURSE_CS = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  return {
    version: 'cs-basics-placeholder-v1',
    bank: {
      id: 'cs-basics-v1',
      courseId: 'cs-basics-v1',
      name: '计算机与工程基础实战',
      source: 'docs/Gemini-课程与题库生成任务书.md',
      builtin: true,
      tier: 'primary',
      domain: 'cs-ai',
      subtitle: '主修课程 1 · CLI 路径、编码格式、HTTP/API、SQL 精度、Git 与浏览器安全',
      defaultOrderTs: 2000000,
      contentRevision: 1,
      count: 0,
      createdAt: 0,
      updatedAt: 0
    },
    lessons: [
      { id: 'module-1', number: 1, title: '操作系统、文件路径与命令行（CLI）', summary: '绝对/相对路径、中文空格引号、CRLF/LF、PATH 与 .env 分离、端口排查', markdown: '', categories: ['操作系统、文件路径与命令行（CLI）'], questionIds: [] },
      { id: 'module-2', number: 2, title: '字符编码、文本数据格式与正则表达式', summary: 'UTF-8 / BOM / GBK 乱码修复、CSV/JSON/XML/YAML/Markdown、正则实战', markdown: '', categories: ['字符编码、文本数据格式与正则表达式'], questionIds: [] },
      { id: 'module-3', number: 3, title: '计算机网络、HTTP 与 API 协议', summary: 'localhost / 0.0.0.0、Headers、SSE 流式、401 vs 403 / 429 / 502、Webhook', markdown: '', categories: ['计算机网络、HTTP 与 API 协议'], questionIds: [] },
      { id: 'module-4', number: 4, title: '数据库、SQL 思维与数值精度', summary: 'SQLite vs DuckDB、JOIN Fan-out、NULL 三值逻辑、IEEE 754 浮点精度', markdown: '', categories: ['数据库、SQL 思维与数值精度'], questionIds: [] },
      { id: 'module-5', number: 5, title: '开发工程化、Git 与容器基础', summary: 'Git 工作流与 .gitignore 泄密补救、venv/uv、Traceback 排错、Docker 三件套', markdown: '', categories: ['开发工程化、Git 与容器基础'], questionIds: [] },
      { id: 'module-6', number: 6, title: 'Web 架构、浏览器存储与安全基础', summary: '前后端边界、API Key 严禁放前端、Cookie/localStorage/IndexedDB、CORS、RBAC', markdown: '', categories: ['Web 架构、浏览器存储与安全基础'], questionIds: [] }
    ],
    questions: []
  };
});
