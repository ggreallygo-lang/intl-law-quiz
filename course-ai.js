/* Placeholder syllabus bundle for Course 2 (AI Engineering). Overwritten by scripts/build-courses.mjs after Batch 3-4 delivery. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.COURSE_AI = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  return {
    version: 'ai-eng-placeholder-v1',
    bank: {
      id: 'ai-eng-v1',
      courseId: 'ai-eng-v1',
      name: 'AI 原理与工程应用系统课',
      source: 'docs/Gemini-课程与题库生成任务书.md',
      builtin: true,
      tier: 'primary',
      domain: 'cs-ai',
      subtitle: '主修课程 2 · Transformer 推理、结构化 Prompt、RAG、MCP/Agent 与评测治理',
      defaultOrderTs: 1900000,
      contentRevision: 1,
      count: 0,
      createdAt: 0,
      updatedAt: 0
    },
    lessons: [
      { id: 'module-1', number: 1, title: '大模型底层机制与推理控制', summary: 'Next-Token 预测与幻觉、Tokenization、Lost in the Middle、采样参数、推理模型', markdown: '', categories: ['大模型底层机制与推理控制'], questionIds: [] },
      { id: 'module-2', number: 2, title: '提示词工程与结构化输出', summary: 'System/User 分层防注入、Few-Shot、CoT、Structured Outputs 与 JSON Schema', markdown: '', categories: ['提示词工程与结构化输出'], questionIds: [] },
      { id: 'module-3', number: 3, title: 'RAG 检索增强全链路', summary: 'Fine-tuning vs RAG、版面还原、Chunk/Parent-Child、RRF、Rerank、Metadata 硬过滤', markdown: '', categories: ['RAG 检索增强全链路'], questionIds: [] },
      { id: 'module-4', number: 4, title: 'Tool Calling、MCP 与编排架构', summary: 'Tool Schema 与幂等性、MCP 标准协议、DAG Workflow vs ReAct Agent、防失控护栏', markdown: '', categories: ['Tool Calling、MCP 与编排架构'], questionIds: [] },
      { id: 'module-5', number: 5, title: 'API 工程、私有化部署与评测体系', summary: 'TTFT vs TPS、多模态分辨率成本、Prompt Caching、429 退避、Ollama/vLLM 与 Eval', markdown: '', categories: ['API 工程、私有化部署与评测体系'], questionIds: [] },
      { id: 'module-6', number: 6, title: 'AI 安全边界、隐私治理与人机协同', summary: 'ZDR 合规边界、脱敏网关闭环、代码与模型职责边界、Fail-Closed 与 HITL 留痕', markdown: '', categories: ['AI 安全边界、隐私治理与人机协同'], questionIds: [] }
    ],
    questions: []
  };
});
