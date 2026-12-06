import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const DB = require('../db.js');

function sampleCourse(overrides = {}) {
  return {
    version: 'cs-test-v1',
    bank: {
      id: 'cs-basics-v1',
      courseId: 'cs-basics-v1',
      name: '计算机与工程基础实战',
      builtin: true,
      tier: 'primary',
      domain: 'cs-ai',
      defaultOrderTs: 2000000,
      contentRevision: 1,
      ...(overrides.bank || {})
    },
    lessons: [],
    questions: overrides.questions || [
      {
        id: 'CS-M1-01',
        sourceId: 'CS-M1-01',
        type: 'single',
        stem: '初始题干',
        options: [{ key: 'A', text: '选项1' }, { key: 'B', text: '选项2' }],
        answer: ['A'],
        explanation: '解析',
        chapter: '模块1',
        chapterPath: ['模块1'],
        semanticRev: 1
      }
    ]
  };
}

describe('db.js — 多课程幂等同步、墓碑删除、勘误软重置与备份兼容', () => {
  it('DB1: 0 题占位课程跳过入库，不触发空题库异常', () => {
    const plan = DB.planBuiltinCourseSync({
      payload: sampleCourse({ questions: [] }),
      existingBanks: [],
      existingQuestions: []
    });
    assert.strictEqual(plan.status, 'empty_pending');
    assert.strictEqual(plan.bankToSave, null);
  });

  it('DB2: 首次建库使用 defaultOrderTs，二次同步完全幂等且不篡改 updatedAt', () => {
    const p1 = DB.planBuiltinCourseSync({
      payload: sampleCourse(),
      existingBanks: [],
      existingQuestions: [],
      now: 9999999
    });
    assert.strictEqual(p1.status, 'created');
    assert.strictEqual(p1.added, 1);
    assert.strictEqual(p1.bankToSave.updatedAt, 2000000);

    const existingQ = Object.assign({}, p1.questionsToAdd[0], { bankId: p1.bankToSave.id });
    const p2 = DB.planBuiltinCourseSync({
      payload: sampleCourse(),
      existingBanks: [p1.bankToSave],
      existingQuestions: [existingQ],
      now: 12345678
    });
    assert.strictEqual(p2.status, 'up_to_date');
    assert.strictEqual(p2.bankToSave, null);
  });

  it('DB3: 已删除的内置课命中 dismissed-builtins 墓碑，绝不静默复活', () => {
    const plan = DB.planBuiltinCourseSync({
      payload: sampleCourse(),
      existingBanks: [],
      existingQuestions: [],
      dismissedMap: { 'cs-basics-v1': 555555 }
    });
    assert.strictEqual(plan.status, 'dismissed');
    assert.strictEqual(plan.bankToSave, null);
  });

  it('DB4: 勘误升级 semanticRev 仅覆盖未人工编辑题目，并对其做 SM-2 软重置', () => {
    const bank = {
      id: 'cs-basics-v1', courseId: 'cs-basics-v1', name: '计算机', builtin: true,
      builtinVersion: 'cs-test-v1', contentRevision: 1, tier: 'primary', domain: 'cs-ai',
      createdAt: 2000000, updatedAt: 3333333, count: 2
    };
    const existingQuestions = [
      { id: 'CS-M1-01', sourceId: 'CS-M1-01', bankId: 'cs-basics-v1', stem: '旧题干', options: [{ key: 'A', text: 'x' }], answer: ['A'], chapter: '模块1', chapterPath: ['模块1'], semanticRev: 1 },
      { id: 'CS-M1-02', sourceId: 'CS-M1-02', bankId: 'cs-basics-v1', stem: '用户手动改过的题干', options: [{ key: 'A', text: 'y' }], answer: ['A'], chapter: '模块1', chapterPath: ['模块1'], semanticRev: 1, userEdited: true }
    ];
    const progressMap = new Map([
      ['CS-M1-01', { qid: 'CS-M1-01', bankId: 'cs-basics-v1', seen: 4, right: 3, wrong: 1, lapses: 1, reps: 3, interval: 6, ef: 2.5, dueAt: 888888 }]
    ]);

    const updatedPayload = sampleCourse({
      bank: { contentRevision: 2 },
      questions: [
        { id: 'CS-M1-01', sourceId: 'CS-M1-01', type: 'single', stem: '勘误后题干', options: [{ key: 'A', text: '新答案' }], answer: ['A'], explanation: '新解析', chapter: '模块1', chapterPath: ['模块1'], semanticRev: 2 },
        { id: 'CS-M1-02', sourceId: 'CS-M1-02', type: 'single', stem: '官方第2版', options: [{ key: 'A', text: 'z' }], answer: ['A'], explanation: 'e', chapter: '模块1', chapterPath: ['模块1'], semanticRev: 2 }
      ]
    });

    const plan = DB.planBuiltinCourseSync({
      payload: updatedPayload,
      existingBanks: [bank],
      existingQuestions,
      existingProgressMap: progressMap,
      now: 7777777
    });

    assert.strictEqual(plan.status, 'updated');
    assert.strictEqual(plan.updated, 2);
    assert.strictEqual(plan.progressReset, 1);
    const q1 = plan.questionsToPut.find(q => q.id === 'CS-M1-01');
    const q2 = plan.questionsToPut.find(q => q.id === 'CS-M1-02');
    assert.strictEqual(q1.stem, '勘误后题干');
    assert.strictEqual(q2.stem, '用户手动改过的题干'); // 尊重人工编辑
    assert.strictEqual(plan.bankToSave.updatedAt, 3333333); // 不破坏原排序时间

    const pReset = plan.progressToPut[0];
    assert.strictEqual(pReset.reps, 0);
    assert.strictEqual(pReset.interval, 0);
    assert.strictEqual(pReset.dueAt, 7777777);
    assert.ok(pReset.revisedNotice);
    assert.strictEqual(pReset.seen, 4);
    assert.strictEqual(pReset.wrong, 1);
  });

  it('DB5: validateBackup 与 planMerge 兼容无 tier/domain 的老备份，并合并 dismissed-builtins 墓碑', () => {
    const legacyBackup = {
      app: 'card-quiz',
      version: 1,
      banks: [
        { id: 'ai-finance-120-v1', name: 'AI 财务实战', builtin: true, count: 1, createdAt: 1, updatedAt: 1 },
        { id: 'custom-law-1', name: '旧自建题库', count: 1, createdAt: 2, updatedAt: 2 }
      ],
      questions: [
        { id: 'ai-finance-Q001', bankId: 'ai-finance-120-v1', type: 'single', stem: 'f', options: [{ key: 'A', text: '1' }], answer: ['A'] },
        { id: 'q-custom-1', bankId: 'custom-law-1', type: 'single', stem: 'l', options: [{ key: 'A', text: '1' }], answer: ['A'] }
      ],
      progress: [],
      sessions: [],
      goals: [],
      meta: [
        { key: 'dismissed-builtins', value: { 'ai-finance-120-v1': 500 }, updatedAt: 500 }
      ]
    };

    const validated = DB.validateBackup(legacyBackup);
    assert.strictEqual(validated.snapshot.banks[0].tier, 'secondary');
    assert.strictEqual(validated.snapshot.banks[0].domain, 'finance');
    assert.strictEqual(validated.snapshot.banks[1].tier, 'custom');
    assert.strictEqual(validated.snapshot.banks[1].domain, 'general');

    const merged = DB.planMerge(legacyBackup, {
      banks: [], questions: [], progress: [], sessions: [], goals: [],
      meta: [{ key: 'dismissed-builtins', value: { 'ai-finance-120-v1': 300, 'cs-basics-v1': 900 }, updatedAt: 900 }]
    });
    const dism = merged.meta.find(m => m.key === 'dismissed-builtins');
    assert.deepStrictEqual(dism.value, { 'ai-finance-120-v1': 500, 'cs-basics-v1': 900 });
  });

  it('DB6: contentRevision 升级可独立推送文字勘误与模块归属修复，semanticRev 不变时不软重置进度', () => {
    const bank = {
      id: 'ai-finance-120-v1', courseId: 'ai-finance-120-v1', name: 'AI 财务', builtin: true,
      builtinVersion: 'v1', contentRevision: 1, tier: 'secondary', domain: 'finance',
      createdAt: 100, updatedAt: 100, count: 1
    };
    const existingQuestions = [
      { id: 'ai-finance-Q057', sourceId: 'Q057', bankId: 'ai-finance-120-v1', stem: '带外链 [文档](https://x)', options: [{ key: 'A', text: '1' }], answer: ['A'], chapter: 'MCP与部署评测', chapterPath: ['M4'], semanticRev: 1 }
    ];
    const progressMap = new Map([
      ['ai-finance-Q057', { qid: 'ai-finance-Q057', bankId: 'ai-finance-120-v1', seen: 3, reps: 2, interval: 6, dueAt: 999999 }]
    ]);

    const upgraded = sampleCourse({
      version: 'v1',
      bank: { id: 'ai-finance-120-v1', courseId: 'ai-finance-120-v1', tier: 'secondary', domain: 'finance', contentRevision: 2 },
      questions: [
        { id: 'ai-finance-Q057', sourceId: 'Q057', type: 'single', stem: '带外链 文档', options: [{ key: 'A', text: '1' }], answer: ['A'], explanation: '已清理外链', chapter: '数电票', chapterPath: ['M6'], semanticRev: 1 }
      ]
    });

    const plan = DB.planBuiltinCourseSync({
      payload: upgraded, existingBanks: [bank], existingQuestions, existingProgressMap: progressMap, now: 500000
    });
    assert.strictEqual(plan.status, 'updated');
    assert.strictEqual(plan.updated, 1);
    assert.strictEqual(plan.progressReset, 0); // semanticRev 未变，不软重置
    assert.strictEqual(plan.questionsToPut[0].stem, '带外链 文档');
    assert.strictEqual(plan.questionsToPut[0].chapter, '数电票');
  });

  it('DB7: normalizeBankMetadata 对未注册的遗留 builtin 题库安全降级为 secondary 且不抛错', () => {
    const legacy = DB.normalizeBankMetadata({ id: 'old-law-v1', name: '00247 国际法', builtin: true, count: 10 });
    assert.strictEqual(legacy.tier, 'secondary');
    assert.strictEqual(legacy.domain, 'general');
  });
});
