import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const LearningRoadmap = require('../learning-roadmap.js');
const Registry = require('../courses-registry.js');
const DB = require('../db.js');
const Exam = require('../exam.js');

describe('learning-roadmap.js — v63 优先级分层与实战主线', () => {
  it('LR1: 13 个 TRACK_STAGES 节点在 CoursesRegistry 中全部可解析（无悬空 courseId/lessonId）', () => {
    const nodes = LearningRoadmap.getAllTrackNodes();
    assert.strictEqual(nodes.length, 13);

    const dangling = [];
    nodes.forEach(n => {
      const course = Registry.byCourseId(n.courseId);
      if (!course) { dangling.push(`无课程: ${n.courseId}`); return; }
      if (!(course.lessons || []).some(l => l.id === n.lessonId)) {
        dangling.push(`无模块: ${n.courseId}#${n.lessonId}`);
      }
    });
    assert.deepStrictEqual(dangling, []);
  });

  it('LR2: filterQuestionsByPriority 对含 lessonId 的 CS 课与无 lessonId 的财务拓展课均准确非空', () => {
    const cs = Registry.byCourseId('cs-basics-v1');
    const fin = Registry.byCourseId('ai-finance-120-v1');
    assert.ok(cs && fin);

    // CS 课题目自带 lessonId，走直接映射
    const csP0 = LearningRoadmap.filterQuestionsByPriority(cs.questions, 'P0', cs);
    const csAll = LearningRoadmap.filterQuestionsByPriority(cs.questions, 'all', cs);
    assert.ok(csP0.length > 0, 'CS 课 P0 过滤结果不应为空');
    assert.strictEqual(csAll.length, cs.questions.length);
    assert.ok(csP0.length < cs.questions.length, 'P0 应少于全量');
    // CS 的 P0 模块为 M1/M2/M4/M5
    const csP0Lessons = new Set(csP0.map(q => q.lessonId));
    ['module-1', 'module-2', 'module-4', 'module-5'].forEach(id => assert.ok(csP0Lessons.has(id), `CS P0 应含 ${id}`));
    assert.ok(!csP0Lessons.has('module-3'), 'CS M3 是 P1，不应进 P0');

    // 财务拓展课题目无 lessonId，走 questionIds / categories 匹配
    assert.ok(fin.questions.every(q => !q.lessonId), '财务拓展课题目不应带 lessonId');
    const finP0 = LearningRoadmap.filterQuestionsByPriority(fin.questions, 'P0', fin);
    assert.ok(finP0.length > 0, '财务拓展课 P0 过滤结果不应为空');
    assert.ok(finP0.length < fin.questions.length);
    // 财务 P0 模块为 M6/M7/M8
    const finP0Ids = new Set(finP0.map(q => q.id));
    fin.lessons.filter(l => ['module-6', 'module-7', 'module-8'].includes(l.id)).forEach(l => {
      const hit = (l.questionIds || []).filter(qid => finP0Ids.has(qid));
      assert.ok(hit.length > 0, `财务 ${l.id} 应有 P0 题`);
    });

    // P0P1 是 P0 的超集
    const finP0P1 = LearningRoadmap.filterQuestionsByPriority(fin.questions, 'P0P1', fin);
    assert.ok(finP0P1.length >= finP0.length);
  });

  it('LR3: calcTrackProgress 全通关必须恰好 100%（回归：旧公式分子误用 labN/labTotal 最高只到 36%）', () => {
    const nodes = LearningRoadmap.getAllTrackNodes();
    const total = nodes.length;
    let labTotal = 0;
    nodes.forEach(n => { labTotal += (LearningRoadmap.getModuleMeta(n.courseId, n.lessonId).labs || []).length; });

    assert.strictEqual(total, 13);
    assert.ok(labTotal > 0, '主线应含实操打卡项');

    // 全通关：13/13 已读 + labTotal/labTotal 已打卡 → 必须 100%
    assert.strictEqual(LearningRoadmap.calcTrackProgress(total, total, labTotal, labTotal), 100);
    // 零进度 → 0
    assert.strictEqual(LearningRoadmap.calcTrackProgress(0, total, 0, labTotal), 0);
    // 旧公式在全通关时只有 36%，这里断言新实现不是那个值
    assert.notStrictEqual(LearningRoadmap.calcTrackProgress(total, total, labTotal, labTotal), 36);
    // 单调性：进度越多百分比不降
    const half = Math.floor(labTotal / 2);
    assert.ok(
      LearningRoadmap.calcTrackProgress(total, total, labTotal, labTotal) >=
      LearningRoadmap.calcTrackProgress(Math.ceil(total / 2), total, half, labTotal)
    );
    // 脏数据夹紧：超量完成不得超过 100
    assert.strictEqual(LearningRoadmap.calcTrackProgress(999, total, 999, labTotal), 100);
    // 除零保护
    assert.strictEqual(LearningRoadmap.calcTrackProgress(0, 0, 0, 0), 0);
    // 无实操项时退化为纯精讲进度
    assert.strictEqual(LearningRoadmap.calcTrackProgress(13, 13, 0, 0), 100);
    assert.strictEqual(LearningRoadmap.calcTrackProgress(7, 13, 0, 0), Math.round(7 / 13 * 100));
  });
});

describe('db.js — v63 打卡与已读进备份并集合并', () => {
  function baseDump(meta) {
    return {
      app: 'card-quiz',
      banks: [{ id: 'cs-basics-v1', courseId: 'cs-basics-v1', name: '计算机与工程基础实战', builtin: true, count: 1 }],
      questions: [],
      progress: [],
      sessions: [],
      goals: [],
      meta: meta || []
    };
  }

  it('DB-V63-1: planMerge 合并 lab-checks（两端打卡取并集，按 updatedAt 取新）', () => {
    const dump = baseDump([{ key: 'lab-checks', value: {
      'cs-m1-1': { done: true, updatedAt: 200 },
      'cs-m1-2': { done: true, updatedAt: 100 }
    }, updatedAt: 200 }]);
    const local = {
      banks: [], questions: [], progress: [], sessions: [], goals: [],
      meta: [{ key: 'lab-checks', value: {
        'cs-m1-2': { done: false, updatedAt: 300 },   // 本机更新，取消勾选
        'cs-m2-1': { done: true, updatedAt: 50 }     // 本机独有
      }, updatedAt: 300 }]
    };

    const plan = DB.planMerge(dump, local);
    const row = plan.meta.find(m => m.key === 'lab-checks');
    assert.ok(row, '合并结果必须含 lab-checks');
    assert.strictEqual(row.value['cs-m1-1'].done, true, '备份独有打卡应保留');
    assert.strictEqual(row.value['cs-m1-2'].done, false, '本机更新的打卡应胜出');
    assert.strictEqual(row.value['cs-m2-1'].done, true, '本机独有打卡应保留');
  });

  it('DB-V63-2: planMerge 合并 course-read-sets（按课程取并集，绝不覆盖丢失）', () => {
    const dump = baseDump([{ key: 'course-read-sets', value: {
      'cs-basics-v1': ['module-1', 'module-2'],
      'ai-eng-v1': ['module-1']
    }, updatedAt: 1 }]);
    const local = {
      banks: [], questions: [], progress: [], sessions: [], goals: [],
      meta: [{ key: 'course-read-sets', value: {
        'cs-basics-v1': ['module-2', 'module-4'],
        'ai-finance-120-v1': ['module-6']
      }, updatedAt: 2 }]
    };

    const plan = DB.planMerge(dump, local);
    const row = plan.meta.find(m => m.key === 'course-read-sets');
    assert.ok(row);
    assert.deepStrictEqual(row.value['cs-basics-v1'].sort(), ['module-1', 'module-2', 'module-4']);
    assert.deepStrictEqual(row.value['ai-eng-v1'], ['module-1']);
    assert.deepStrictEqual(row.value['ai-finance-120-v1'], ['module-6']);
  });

  it('DB-V63-3: 旧版备份无 lab-checks / course-read-sets 时不报错、也不产生空 meta', () => {
    const dump = baseDump([{ key: 'exam', name: '测验', date: '2026-12-31', updatedAt: 1 }]);
    const local = { banks: [], questions: [], progress: [], sessions: [], goals: [], meta: [] };

    const plan = DB.planMerge(dump, local);
    assert.ok(!plan.meta.some(m => m.key === 'lab-checks'), '无数据时不应写入空 lab-checks');
    assert.ok(!plan.meta.some(m => m.key === 'course-read-sets'), '无数据时不应写入空 course-read-sets');
    assert.ok(plan.meta.some(m => m.key === 'exam'), '原有 meta 必须保留');
  });

  it('DB-V63-4: lab-checks 时间戳相等时 done:true 优先（回归：旧 >= 会让平局的 false 盖掉 true）', () => {
    const dump = baseDump([{ key: 'lab-checks', value: {
      'cs-m1-1': { done: false, updatedAt: 500 },   // 平局且未勾——不应盖掉本机已勾
      'cs-m1-2': { done: true, updatedAt: 500 }     // 平局且已勾——应保留
    }, updatedAt: 500 }]);
    const local = {
      banks: [], questions: [], progress: [], sessions: [], goals: [],
      meta: [{ key: 'lab-checks', value: {
        'cs-m1-1': { done: true, updatedAt: 500 },
        'cs-m1-2': { done: true, updatedAt: 500 }
      }, updatedAt: 500 }]
    };

    const plan = DB.planMerge(dump, local);
    const row = plan.meta.find(m => m.key === 'lab-checks');
    assert.strictEqual(row.value['cs-m1-1'].done, true, '平局时已勾必须保留，不能被备份的未勾盖掉');
    assert.strictEqual(row.value['cs-m1-2'].done, true);
  });

  it('DB-V63-5: lab-checks 时间戳不等时仍按 LWW（允许「取消勾选」跨设备同步）', () => {
    const dump = baseDump([{ key: 'lab-checks', value: {
      'cs-m2-1': { done: true, updatedAt: 100 }     // 备份较旧
    }, updatedAt: 100 }]);
    const local = {
      banks: [], questions: [], progress: [], sessions: [], goals: [],
      meta: [{ key: 'lab-checks', value: {
        'cs-m2-1': { done: false, updatedAt: 900 }   // 本机较新的取消勾选
      }, updatedAt: 900 }]
    };

    const plan = DB.planMerge(dump, local);
    const row = plan.meta.find(m => m.key === 'lab-checks');
    assert.strictEqual(row.value['cs-m2-1'].done, false, '本机更新的取消勾选应胜出');
  });
});

describe('exam.js — v63 bucketSort 兼容 db.js 真实进度格式', () => {
  it('E-V63: prioritizeWeak 传入 { practice: { correct, wrong } } 真实格式时优先抽中错题', () => {
    const pool = [];
    for (let i = 1; i <= 30; i++) {
      pool.push({
        id: 'q-' + i, type: 'single', stem: '题 ' + i,
        options: [{ key: 'A', text: '1' }, { key: 'B', text: '2' }],
        answer: ['A']
      });
    }

    const pMap = new Map();
    // q-1..q-27：全对（practice 真实格式）
    for (let i = 1; i <= 27; i++) {
      pMap.set('q-' + i, { qid: 'q-' + i, practice: { correct: 5, wrong: 0 }, exam: { correct: 0, wrong: 0 } });
    }
    // q-28：db.js 真实格式下的错题（老实现读 p.seen / p.wrong 会误判为未做题）
    pMap.set('q-28', { qid: 'q-28', practice: { correct: 0, wrong: 2 }, exam: { correct: 0, wrong: 1 } });
    // q-29、q-30：未做过

    const built = Exam.buildPaper(pool, { preset: 'quick', prioritizeWeak: true, progressMap: pMap });
    assert.strictEqual(built.totalCount, 15);
    const ids = built.list.map(q => q.id);
    assert.ok(ids.includes('q-28'), '真实格式的错题必须优先入选');

    // 兼容旧测试用的 seen/right/wrong 字段
    const legacy = new Map();
    for (let i = 1; i <= 27; i++) legacy.set('q-' + i, { qid: 'q-' + i, seen: 5, right: 5, wrong: 0 });
    legacy.set('q-28', { qid: 'q-28', seen: 3, right: 0, wrong: 3 });
    const built2 = Exam.buildPaper(pool, { preset: 'quick', prioritizeWeak: true, progressMap: legacy });
    assert.ok(built2.list.map(q => q.id).includes('q-28'), '旧格式错题仍需优先入选');
  });
});
