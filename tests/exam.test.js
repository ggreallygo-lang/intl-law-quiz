import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Exam = require('../exam.js');
const Scoring = require('../scoring.js');

function makePool() {
  const pool = [];
  for (let i = 1; i <= 25; i++) {
    pool.push({
      id: 's-' + i, type: 'single', stem: '单选题 ' + i,
      options: [{ key: 'A', text: '错1' }, { key: 'B', text: '对答案' }, { key: 'C', text: '错2' }, { key: 'D', text: '错3' }],
      answer: ['B']
    });
  }
  for (let i = 1; i <= 6; i++) {
    pool.push({
      id: 'm-' + i, type: 'multiple', stem: '多选题 ' + i,
      options: [{ key: 'A', text: '对1' }, { key: 'B', text: '对2' }, { key: 'C', text: '错' }],
      answer: ['A', 'B']
    });
  }
  for (let i = 1; i <= 5; i++) {
    pool.push({ id: 'j-' + i, type: 'judge', stem: '判断题 ' + i, options: [], answer: i % 2 === 1 });
  }
  for (let i = 1; i <= 4; i++) {
    pool.push({ id: 'f-' + i, type: 'fill', stem: '填空题 ' + i, options: [], answer: '429' });
  }
  return pool;
}

describe('exam.js — 三档模拟考组卷、动态加权与选项真乱序', () => {
  it('E1: 三档预设题数与时长计算正确（含全范围 ceil(n*1.2)）', () => {
    const pool = makePool(); // 40 题
    const q15 = Exam.buildPaper(pool, { preset: 'quick' });
    assert.strictEqual(q15.totalCount, 15);
    assert.strictEqual(q15.minutes, 15);

    const q30 = Exam.buildPaper(pool, { preset: 'standard' });
    assert.strictEqual(q30.totalCount, 30);
    assert.strictEqual(q30.minutes, 35);

    const qFull = Exam.buildPaper(pool, { preset: 'full' });
    assert.strictEqual(qFull.totalCount, 40);
    assert.strictEqual(qFull.minutes, Math.ceil(40 * 1.2)); // 48
    assert.strictEqual(qFull.maxScore, 25 * 2 + 6 * 3 + 5 * 1 + 4 * 2); // 50 + 18 + 5 + 8 = 81
  });

  it('E2: 动态得分率 >= 60% 及格（如 15 题总分 30 分中拿 18 分以上必及格，旧版写死 60 分已修复）', () => {
    const results = [
      { objective: true, got: 2, ok: true, meta: { per: 2, label: '单选题' }, q: { type: 'single' } },
      { objective: true, got: 3, ok: true, meta: { per: 3, label: '多选题' }, q: { type: 'multiple' } },
      { objective: true, got: 1, ok: true, meta: { per: 1, label: '判断题' }, q: { type: 'judge' } },
      { objective: true, got: 0, ok: false, meta: { per: 2, label: '填空题' }, q: { type: 'fill' } }
    ];
    const sum = Exam.scoreSummary(results); // 6 / 8 = 75%
    assert.strictEqual(sum.totalScore, 6);
    assert.strictEqual(sum.maxScore, 8);
    assert.strictEqual(sum.pct, 75);
    assert.strictEqual(sum.pass, true);

    const failSum = Exam.scoreSummary([
      { objective: true, got: 2, ok: true, meta: { per: 2, label: '单选题' }, q: { type: 'single' } },
      { objective: true, got: 0, ok: false, meta: { per: 2, label: '单选题' }, q: { type: 'single' } }
    ]); // 2 / 4 = 50%
    assert.strictEqual(failSum.pass, false);
  });

  it('E3: buildDisplayOptions 视觉字母恒定 A/B/C/D，判分映射回 origKey，不污染原题且不洗牌判断题', () => {
    const orig = {
      id: 'q1',
      type: 'single',
      options: [
        { key: 'A', text: '文本A' },
        { key: 'B', text: '文本B（正确）' },
        { key: 'C', text: '文本C' },
        { key: 'D', text: '文本D' }
      ],
      answer: ['B']
    };
    const disp = Exam.buildDisplayOptions(orig, true, () => 0.1);
    assert.deepStrictEqual(disp.map(o => o.displayKey), ['A', 'B', 'C', 'D']);
    // 原题目未被改动
    assert.deepStrictEqual(orig.options.map(o => o.key), ['A', 'B', 'C', 'D']);
    assert.strictEqual(orig.options[1].text, '文本B（正确）');

    const rightOpt = disp.find(o => o.origKey === 'B');
    assert.ok(rightOpt);
    assert.strictEqual(rightOpt.text, '文本B（正确）');
    assert.strictEqual(Scoring.isRight(orig, rightOpt.origKey), true);

    const mappedAns = Exam.mapOrigKeysToDisplay(disp, orig.answer);
    assert.strictEqual(mappedAns.length, 1);
    assert.strictEqual(mappedAns[0].displayKey, rightOpt.displayKey);

    // 判断题不洗牌
    const judgeQ = { id: 'j1', type: 'judge', options: [{ key: 'A', text: '对' }, { key: 'B', text: '错' }], answer: true };
    const judgeDisp = Exam.buildDisplayOptions(judgeQ, true, () => 0.9);
    assert.strictEqual(judgeDisp[0].text, '对');
  });

  it('E4: prioritizeWeak 优先抽取错题与未做题', () => {
    const pool = makePool().slice(0, 10);
    const pMap = new Map();
    for (let i = 1; i <= 8; i++) pMap.set('s-' + i, { qid: 's-' + i, seen: 3, right: 3, wrong: 0 });
    pMap.set('s-9', { qid: 's-9', seen: 2, right: 0, wrong: 2 });
    // s-10 为未做题
    const built = Exam.buildPaper(pool, { preset: 'quick', prioritizeWeak: true, progressMap: pMap });
    // 只有 10 道，全选时应该都包含；如果限定池更大、target 更小，s-9 和 s-10 必须都在前面
    const bigger = [];
    for (let i = 1; i <= 30; i++) {
      bigger.push({ id: 'b-' + i, type: 'single', stem: '大池 ' + i, options: [{ key: 'A', text: '1' }, { key: 'B', text: '2' }], answer: ['A'] });
      if (i <= 28) pMap.set('b-' + i, { qid: 'b-' + i, seen: 5, right: 5, wrong: 0 });
    }
    pMap.set('b-29', { qid: 'b-29', seen: 3, right: 0, wrong: 3 }); // 错题
    // b-30 未做
    const sub = Exam.buildPaper(bigger, { preset: 'quick', prioritizeWeak: true, progressMap: pMap });
    const ids = new Set(sub.list.map(q => q.id));
    assert.ok(ids.has('b-29'), '错题应优先入选');
    assert.ok(ids.has('b-30'), '未做题应优先入选');
  });

  it('E5: 多选 mapOrigKeysToDisplay 强制按视觉字母升序排列（绝不出现 DA）', () => {
    const disp = [
      { displayKey: 'A', origKey: 'C', text: '第三项' },
      { displayKey: 'B', origKey: 'B', text: '干扰项' },
      { displayKey: 'C', origKey: 'D', text: '干扰项2' },
      { displayKey: 'D', origKey: 'A', text: '第一项' }
    ];
    // 原始答案 ['A', 'C']，若未排序直接按原顺序可能变成 DA
    const mapped = Exam.mapOrigKeysToDisplay(disp, ['A', 'C']);
    assert.deepStrictEqual(mapped.map(o => o.displayKey), ['A', 'D']);

    // restoreDisplayOptions 按存储的 origKey 快照精确还原一致视图
    const origQ = {
      id: 'm-1', type: 'multiple',
      options: [{ key: 'A', text: '第一项' }, { key: 'B', text: '干扰项' }, { key: 'C', text: '第三项' }, { key: 'D', text: '干扰项2' }],
      answer: ['A', 'C']
    };
    const restored = Exam.restoreDisplayOptions(origQ, ['C', 'B', 'D', 'A']);
    assert.deepStrictEqual(restored.map(o => o.displayKey), ['A', 'B', 'C', 'D']);
    assert.deepStrictEqual(restored.map(o => o.origKey), ['C', 'B', 'D', 'A']);
  });

  it('E6: projectQuestionForDisplay 把题干选项与用户已选字母同步投影为屏幕实际字母供 AI 使用', () => {
    const origQ = {
      id: 's-1', type: 'single', stem: '测试题干',
      options: [{ key: 'A', text: '错1' }, { key: 'B', text: '对答案' }, { key: 'C', text: '错2' }],
      answer: ['B']
    };
    const disp = [
      { displayKey: 'A', origKey: 'B', text: '对答案' },
      { displayKey: 'B', origKey: 'C', text: '错2' },
      { displayKey: 'C', origKey: 'A', text: '错1' }
    ];
    // 用户在屏幕上点击了第 3 项 C（底层 origKey='A'）
    const proj = Exam.projectQuestionForDisplay(origQ, disp, 'A');
    assert.deepStrictEqual(proj.question.answer, ['A']); // 屏幕 A 才是对答案
    assert.strictEqual(proj.question.options[0].key, 'A');
    assert.strictEqual(proj.question.options[0].text, '对答案');
    assert.strictEqual(proj.userAnswer, 'C'); // 用户选的是屏幕 C
  });
});
