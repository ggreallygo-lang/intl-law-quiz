/*
 * parser.test.js — parser.js（44KB，最易碎）+ scoring.js（判分，最要命）的回归测试
 *
 * 为什么补这两个：
 *   parser.js 是全项目最大最脆的模块（OCR 脏数据 + 十几种正则分支），之前零测试裸奔；
 *   scoring.js 的注释里明写了它修掉的两个真 bug（静默误判 / undefined 崩溃），
 *   没有测试锁住的话，这两类 bug 随时可能被人"顺手改回去"。
 *
 * 断言写法原则（吸取 weak.test.js 4/11 失败的教训）：
 *   每条断言都先跑探针脚本确认过真实行为，不靠猜格式。
 *   凡是"实现有意为之的护栏"，都在注释里写明出处行号，避免后人当成 bug 改掉。
 *
 * 运行：node --test tests/parser.test.js
 */
import { describe, test } from 'node:test';
import assert from 'node:assert';
import Parser from '../parser.js';
import Scoring from '../scoring.js';
import DB from '../db.js';

// ---------------------------------------------------------------- 测试夹具

const FIX = {
  single: `1. 国际法的渊源不包括
A. 国际条约
B. 国际习惯
C. 国内立法
D. 一般法律原则
答案：C`,

  multiple: `2. 下列属于国际法主体的有
A. 国家
B. 国际组织
C. 个人
D. 政党
答案：AB`,

  judge: `3. 国际法是国家之间的法律。
答案：正确`,

  fill: `4. 国际法调整的对象主要是（国家之间的关系）`,

  term: `国际法：调整国家之间关系的有约束力的原则、规则和制度的总称。`,

  essay: `36. 简述国际法的特征。
答：主体是国家；制定者是各国；强制力依靠国家单独或集体行动。`,
};

function one(text, opts) {
  const r = Parser.parseDocument(text, opts);
  return r.questions[0] || null;
}

// ================================================================ scoring.js

describe('scoring.js — normKeys 答案规范化', () => {
  test('S1: 各种形态的答案归一成排序大写 key 串', () => {
    assert.strictEqual(Scoring.normKeys(true), '1');
    assert.strictEqual(Scoring.normKeys(false), '0');
    assert.strictEqual(Scoring.normKeys('B'), 'B');
    assert.strictEqual(Scoring.normKeys(['C', 'A']), 'AC');
    assert.strictEqual(Scoring.normKeys('A、C'), 'AC');   // 顿号分隔
    assert.strictEqual(Scoring.normKeys('AC'), 'AC');     // 裸连写
    assert.strictEqual(Scoring.normKeys('对'), '1');
    assert.strictEqual(Scoring.normKeys('错'), '0');
    assert.strictEqual(Scoring.normKeys(5), '5');
  });

  test('S2: 脏输入不崩，统一返回空串', () => {
    assert.strictEqual(Scoring.normKeys(null), '');
    assert.strictEqual(Scoring.normKeys(undefined), '');
    assert.strictEqual(Scoring.normKeys(''), '');
    assert.strictEqual(Scoring.normKeys('   '), '');
    assert.strictEqual(Scoring.normKeys({}), '');
    assert.strictEqual(Scoring.normKeys(123.456), '123.456');
  });
});

describe('scoring.js — normText 文本答案规范化', () => {
  test('S3: 忽略空格/标点/全角半角/大小写', () => {
    assert.strictEqual(
      Scoring.normText('1648 年威斯特伐利亚公会'),
      Scoring.normText('1648年威斯特伐利亚公会')
    );
    assert.strictEqual(
      Scoring.normText('ＷＴＯ'),           // 全角
      Scoring.normText('wto')              // 半角小写
    );
    assert.strictEqual(Scoring.normText('A, B.'), Scoring.normText('ab'));
  });

  test('S4: null / undefined 返回空串不崩', () => {
    assert.strictEqual(Scoring.normText(null), '');
    assert.strictEqual(Scoring.normText(undefined), '');
  });
});

describe('scoring.js — isRight 判分（含两个历史 bug 的护栏）', () => {
  test('S5: 【静默误判护栏】答案是字符串 "AB"、只选了 A，必须判错', () => {
    // scoring.js 文件头记录的真 bug ①：旧实现用 'AB'.includes('A') === true，
    // 导致多选题只选一个选项也被判对，且不报错不留痕。
    const q = { type: 'multiple', answer: 'AB', options: [{ key: 'A' }, { key: 'B' }] };
    assert.strictEqual(Scoring.isRight(q, 'A'), false, '只选 A 不能算对');
    assert.strictEqual(Scoring.isRight(q, 'AB'), true);
    assert.strictEqual(Scoring.isRight(q, 'B、A'), true, '顺序无关');
    assert.strictEqual(Scoring.isRight(q, ['B', 'A']), true);
  });

  test('S6: 【脏数据护栏】正确答案缺失时一律判错，绝不静默判对', () => {
    // scoring.js 文件头记录的真 bug ② 的配套原则：宁可误判错，不能放过错题
    assert.strictEqual(Scoring.isRight({ type: 'single', answer: undefined }, 'A'), false);
    assert.strictEqual(Scoring.isRight({ type: 'single', answer: null }, 'A'), false);
    assert.strictEqual(Scoring.isRight({ type: 'single', answer: [] }, 'A'), false);
    assert.strictEqual(Scoring.isRight({ type: 'single', answer: '' }, 'A'), false);
    // 反例：用户没作答也不该判对
    assert.strictEqual(Scoring.isRight({ type: 'single', answer: 'A' }, undefined), false);
  });

  test('S7: 判断题 —— true/false 与 "1"/"0"/"对"/"错" 互通', () => {
    const t = { type: 'judge', answer: true };
    const f = { type: 'judge', answer: false };
    assert.strictEqual(Scoring.isRight(t, '1'), true);
    assert.strictEqual(Scoring.isRight(t, '对'), true);
    assert.strictEqual(Scoring.isRight(t, '0'), false);
    assert.strictEqual(Scoring.isRight(f, '0'), true);
    assert.strictEqual(Scoring.isRight(f, '错'), true);
    assert.strictEqual(Scoring.isRight(f, '1'), false);
  });

  test('S8: 填空题按文本比较（忽略空格标点全角）', () => {
    const q = { type: 'fill', answer: '1648年威斯特伐利亚公会' };
    assert.strictEqual(Scoring.isRight(q, '1648 年威斯特伐利亚公会'), true);
    assert.strictEqual(Scoring.isRight(q, '1648年威斯特伐利亚公会。'), true, '句末标点忽略');
    assert.strictEqual(Scoring.isRight(q, '1789年法国大革命'), false);
    assert.strictEqual(Scoring.isRight(q, ''), false);
  });

  test('S9: 自评题（名词解释/简答）恒判错 —— 不自动判分', () => {
    assert.strictEqual(Scoring.isRight({ type: 'term', definition: 'x' }, 'x'), false);
    assert.strictEqual(Scoring.isRight({ type: 'essay', answer: 'x' }, 'x'), false);
  });

  test('S10: 题目为 null 时不崩，返回 false', () => {
    assert.strictEqual(Scoring.isRight(null, 'A'), false);
    assert.strictEqual(Scoring.isRight(undefined, 'A'), false);
  });
});

describe('scoring.js — hasAnswer / isSelfAssess / answerKeys / answerText', () => {
  test('S11: hasAnswer 识别脏数据', () => {
    assert.strictEqual(Scoring.hasAnswer({ type: 'single', answer: 'A' }), true);
    assert.strictEqual(Scoring.hasAnswer({ type: 'single', answer: undefined }), false);
    assert.strictEqual(Scoring.hasAnswer({ type: 'term', definition: '定义内容' }), true);
    assert.strictEqual(Scoring.hasAnswer({ type: 'term' }), false);
    assert.strictEqual(Scoring.hasAnswer({ type: 'fill', answer: '答案' }), true);
    assert.strictEqual(Scoring.hasAnswer({ type: 'fill', answer: '   ' }), false);
    assert.strictEqual(Scoring.hasAnswer(null), false);
  });

  test('S12: isSelfAssess —— 填空超过阈值降级为自评', () => {
    assert.strictEqual(Scoring.isSelfAssess({ type: 'term' }), true);
    assert.strictEqual(Scoring.isSelfAssess({ type: 'essay' }), true);
    assert.strictEqual(Scoring.isSelfAssess({ type: 'single' }), false);
    assert.strictEqual(Scoring.isSelfAssess({ type: 'judge' }), false);
    const max = Scoring.FILL_INPUT_MAX;                    // 当前 30
    assert.strictEqual(Scoring.isSelfAssess({ type: 'fill', answer: 'x'.repeat(max) }), false,
      `答案长度等于阈值 ${max} 时仍可输入`);
    assert.strictEqual(Scoring.isSelfAssess({ type: 'fill', answer: 'x'.repeat(max + 1) }), true,
      `答案长度超过阈值 ${max} 时降级自评`);
  });

  test('S13: answerKeys —— 主观题返回空数组', () => {
    assert.deepStrictEqual(Scoring.answerKeys({ type: 'judge', answer: true }), []);
    assert.deepStrictEqual(Scoring.answerKeys({ type: 'fill', answer: 'x' }), []);
    assert.deepStrictEqual(Scoring.answerKeys({ type: 'essay', answer: 'x' }), []);
    assert.deepStrictEqual(Scoring.answerKeys({ type: 'term' }), []);
    assert.deepStrictEqual(Scoring.answerKeys({ type: 'single', answer: 'C' }), ['C']);
    assert.deepStrictEqual(Scoring.answerKeys({ type: 'multiple', answer: ['C', 'A'] }), ['A', 'C']);
    assert.deepStrictEqual(Scoring.answerKeys({ type: 'multiple', answer: 'A、C' }), ['A', 'C']);
    assert.deepStrictEqual(Scoring.answerKeys(null), []);
  });

  test('S14: answerText 展示层不被脏数据搞崩', () => {
    assert.strictEqual(Scoring.answerText({ type: 'judge', answer: true }), '对');
    assert.strictEqual(Scoring.answerText({ type: 'judge', answer: false }), '错');
    assert.strictEqual(Scoring.answerText({ type: 'term', definition: '定义' }), '定义');
    assert.strictEqual(Scoring.answerText({ type: 'single', answer: undefined }), '（缺答案）');
    assert.strictEqual(Scoring.answerText({ type: 'fill', answer: '' }), '（缺答案）');
    // 会带上选项文本
    const q = { type: 'single', answer: 'B', options: [{ key: 'A', text: '甲' }, { key: 'B', text: '乙' }] };
    assert.strictEqual(Scoring.answerText(q), 'B. 乙');
    assert.strictEqual(Scoring.answerText(null), '');
  });
});

// ================================================================ parser.js

describe('parser.js — classifySection 题型区识别', () => {
  test('P1: 标准题型标题', () => {
    assert.strictEqual(Parser.classifySection('一、单项选择题'), 'single');
    assert.strictEqual(Parser.classifySection('二、多项选择题'), 'multiple');
    assert.strictEqual(Parser.classifySection('三、判断题'), 'judge');
    assert.strictEqual(Parser.classifySection('四、名词解释'), 'term');
    assert.strictEqual(Parser.classifySection('五、简答题'), 'essay');
    assert.strictEqual(Parser.classifySection('六、论述题'), 'essay');
    assert.strictEqual(Parser.classifySection('七、案例分析题'), 'essay');
    assert.strictEqual(Parser.classifySection('八、填空题'), 'fill');
  });

  test('P2: 认不出的返回 null（宁可漏判，不误判）', () => {
    assert.strictEqual(Parser.classifySection(''), null);
    assert.strictEqual(Parser.classifySection(null), null);
    assert.strictEqual(Parser.classifySection('随便一段正文'), null);
  });
});

describe('parser.js — parseDocument 六种题型', () => {
  test('P3: 单选题（选项独立成行）', () => {
    const q = one(FIX.single);
    assert.ok(q, '应解析出题目');
    assert.strictEqual(q.type, 'single');
    assert.strictEqual(q.stem, '国际法的渊源不包括');
    assert.strictEqual(q.options.length, 4);
    assert.deepStrictEqual(q.answer, ['C']);
    assert.strictEqual(Scoring.hasAnswer(q), true);
    assert.strictEqual(Scoring.isRight(q, 'C'), true);
    assert.strictEqual(Scoring.isRight(q, 'A'), false);
  });

  test('P4: 多选题（答案连写 AB）', () => {
    const q = one(FIX.multiple);
    assert.strictEqual(q.type, 'multiple', '两个键应判为多选');
    assert.deepStrictEqual(q.answer, ['A', 'B']);
    assert.strictEqual(Scoring.isRight(q, 'AB'), true);
    assert.strictEqual(Scoring.isRight(q, 'A'), false, '少选一个必须判错');
  });

  test('P5: 判断题（答案是布尔，不是字符串）', () => {
    const q = one(FIX.judge);
    assert.strictEqual(q.type, 'judge');
    assert.strictEqual(q.answer, true, '判断题 answer 应是布尔值');
    assert.strictEqual(Scoring.isRight(q, '1'), true);
    assert.strictEqual(Scoring.answerText(q), '对');
  });

  test('P6: 填空题（尾括号即答案，题干补空位标记）', () => {
    const q = one(FIX.fill);
    assert.strictEqual(q.type, 'fill');
    assert.strictEqual(q.answer, '国家之间的关系');
    assert.ok(q.stem.indexOf('国际法调整的对象主要是') === 0, '题干应保留原文：' + q.stem);
    assert.ok(/[（(]\s*[）)]|＿|＿/.test(q.stem), '题干尾部应有空位标记：' + q.stem);
  });

  test('P7: 名词解释（冒号拆词与定义）', () => {
    const q = one(FIX.term);
    assert.strictEqual(q.type, 'term');
    assert.strictEqual(q.term, '国际法');
    assert.ok(q.definition && q.definition.length > 6, 'definition 应有内容');
    assert.strictEqual(Scoring.isSelfAssess(q), true, '名词解释恒为自评题');
    assert.strictEqual(Scoring.answerText(q), q.definition);
  });

  test('P8: 简答题（「答：」行作为答案）', () => {
    const q = one(FIX.essay);
    assert.strictEqual(q.type, 'essay');
    assert.strictEqual(q.stem, '简述国际法的特征。', '题号应被剥离');
    assert.ok(q.answer.indexOf('主体是国家') === 0, 'answer 应来自「答：」行：' + q.answer);
    assert.strictEqual(Scoring.isSelfAssess(q), true);
  });
});

describe('parser.js — 章节归属', () => {
  test('P9: 多级标题下 chapterPath 正确，且 outline 不含循环引用（入库前）', () => {
    const doc = Parser.parseDocument(`# 第一章 导论

## 第一节 概念

1. 甲题
A. x
B. y
答案：A`);
    assert.strictEqual(doc.name, '第一章 导论');
    assert.strictEqual(doc.questions.length, 1);
    const q = doc.questions[0];
    assert.ok(q.chapter, '应有章节名');
    assert.ok(Array.isArray(q.chapterPath) && q.chapterPath.length >= 1, '应有章节路径');

    // 已知行为（非 bug）：parseDocument 返回的 outline 节点带 parent 指针，构成环，
    // 直接 JSON.stringify 会抛错。入库走 DB.saveBank（内部调 sanitizeOutline）是安全的。
    // 这里锁住"sanitize 之后必须无环"，防止有人改坏 sanitizeOutline。
    assert.throws(() => JSON.stringify(doc.outline), TypeError,
      '未清洗的 outline 应含循环引用（这是入库前必须 sanitize 的原因）');
    const clean = DB.sanitizeOutline(doc.outline);
    assert.doesNotThrow(() => JSON.stringify(clean), 'sanitizeOutline 之后必须可序列化');
    assert.ok(clean[0] && clean[0].children, '应保留层级结构');
  });
});

describe('parser.js — 护栏（脏数据不入库）', () => {
  test('P10: 无答案的选择题不入库', () => {
    // parser.js:792-795 的 v5 护栏：无答案选择题 7/7 都是正文误判，且判分恒为错
    const doc = Parser.parseDocument(`6. 以下说法正确的是
A. 甲说法
B. 乙说法
C. 丙说法`);
    assert.strictEqual(doc.questions.length, 0, '无答案选择题应被拦下');
  });

  test('P11: 答案键不在选项内的题不入库（防跨区串号）', () => {
    // parser.js:796-799 的 v6 护栏
    const doc = Parser.parseDocument(`7. 某题
A. 甲
B. 乙
答案：Z`);
    assert.strictEqual(doc.questions.length, 0, '答案键越界应被拦下');
  });

  test('P12: 部分答案键越界时，只保留有效键', () => {
    const doc = Parser.parseDocument(`8. 某题
A. 甲
B. 乙
答案：ABZ`);
    assert.strictEqual(doc.questions.length, 1, '有一个有效键就该保留');
    assert.deepStrictEqual(doc.questions[0].answer, ['A', 'B'], '越界的 Z 应被剔除');
  });

  test('P13: 空输入 / 纯噪声不抛异常', () => {
    assert.doesNotThrow(() => Parser.parseDocument(''));
    assert.doesNotThrow(() => Parser.parseDocument(null));
    assert.doesNotThrow(() => Parser.parseDocument(undefined));
    assert.doesNotThrow(() => Parser.parseDocument('   \n\n\t  '));
    const empty = Parser.parseDocument('');
    assert.strictEqual(empty.questions.length, 0);
    assert.strictEqual(empty.name, '未命名题库');
  });

  test('P14: HTML 注释被剥离（否则转换脚本元信息会入库成名词解释）', () => {
    const doc = Parser.parseDocument('<!-- 源文件：xxx.pdf -->\n\n' + FIX.single);
    assert.strictEqual(doc.questions.length, 1);
    assert.ok(doc.questions[0].stem.indexOf('源文件') < 0, '注释不应进入题干');
  });
});

describe('parser.js — v6 真题试卷体（尾部集中答案区）', () => {
  // 两个护栏（踩过坑，改测试前务必看注释）：
  //   ① parseAnswerSection 要求「同一行出现 >=2 组 题号+字母键」才算答案行，
  //      所以答案区不能一行一个，必须是 "1. A 2. B 3. C ..." 这种紧凑排版。
  //   ② extractExamAnswers 要求客观题键总数 >= 5，否则按误检处理、原样返回。
  const PAPER = `一、单项选择题
1. 第一题
A. 甲
B. 乙
2. 第二题
A. 甲
B. 乙
3. 第三题
A. 甲
B. 乙
4. 第四题
A. 甲
B. 乙
5. 第五题
A. 甲
B. 乙

答案及评分参考
1. A 2. B 3. A 4. B 5. A`;

  test('P15: 答案区被识别并回填到对应题号', () => {
    const ex = Parser.extractExamAnswers(PAPER);
    assert.ok(ex.answers, '应识别出答案区');
    assert.strictEqual(ex.answers.get(1).keys.join(''), 'A');
    assert.strictEqual(ex.answers.get(2).keys.join(''), 'B');
    assert.strictEqual(ex.answers.get(5).keys.join(''), 'A');

    const doc = Parser.parseDocument(PAPER);
    assert.strictEqual(doc.questions.length, 5, '5 题都应入库');
    assert.deepStrictEqual(doc.questions[0].answer, ['A'], '第 1 题应回填 A');
    assert.deepStrictEqual(doc.questions[1].answer, ['B'], '第 2 题应回填 B');
    assert.strictEqual(doc.exam.matched, 5, 'matched 应为 5');
  });

  test('P16: 客观键不足 5 个时按误检处理，不剥离原文', () => {
    // parser.js:328 的护栏：objCount < 5 → 原样返回
    const tiny = `1. 甲题
A. x
B. y

答案及评分参考
1. A 2. B`;
    const ex = Parser.extractExamAnswers(tiny);
    assert.strictEqual(ex.answers, null, '只有 2 个键应判为误检');
    assert.ok(ex.body.indexOf('答案及评分参考') >= 0, '原文应完整保留');
  });

  test('P17: 关掉 examPaper 选项后不解析答案区', () => {
    const doc = Parser.parseDocument(PAPER, { examPaper: false });
    assert.strictEqual(doc.questions.length, 0, '题目区自身无答案，全部应被护栏拦下');
  });
});

describe('parser.js — cleanText 清洗', () => {
  test('P18: 自定义水印词被整行删除', () => {
    const r = Parser.cleanText('正常的一行\n某某教育网版权所有\n另一行', { words: ['某某教育网'] });
    assert.ok(r.text.indexOf('某某教育网') < 0, '水印行应被删除');
    assert.ok(r.text.indexOf('正常的一行') >= 0, '正常内容应保留');
    assert.ok(r.removedLines >= 1, 'removedLines 应 >= 1');
  });

  test('P19: 括号内的水印片段被剥离，题干正文保留', () => {
    const r = Parser.cleanText('1. 国际法的渊源（某某水印）不包括', { words: ['某某水印'] });
    assert.strictEqual(r.text, '1. 国际法的渊源不包括');
    assert.ok(r.strippedLines >= 1, 'strippedLines 应 >= 1');
  });

  test('P19b: 【已知限制】行内无括号的水印词不会被删除', () => {
    // stripWmSegments（parser.js:111-113）只对 RE_BRACKET 匹配到的括号片段生效，
    // 裸词留在原处是刻意为之 —— 注释原文「多重护栏，宁可漏删也不误删正文」。
    // 盲删行内任意文本会破坏题干，代价远大于残留水印。
    // ⚠️ 若哪天要求"裸词也删"，这是行为变更，需要同步改本测试并评估误删风险。
    const r = Parser.cleanText('国际法的渊源某某水印不包括', { words: ['某某水印'] });
    assert.strictEqual(r.text, '国际法的渊源某某水印不包括', '当前实现：不删');
  });

  test('P20: 连续空行被压缩，脏输入不崩', () => {
    const r = Parser.cleanText('甲\n\n\n\n\n乙');
    assert.strictEqual(r.text, '甲\n\n乙');
    assert.doesNotThrow(() => Parser.cleanText(null));
    assert.doesNotThrow(() => Parser.cleanText(undefined));
  });
});

// ================================================================
// 真实题库文件冒烟测试
// 用 upload-f18v13-github/ 下 15 个真实 OCR 产出的 md 当金样本。
// 不断言"必须解析出多少题"（OCR 质量波动会导致假失败），
// 只断言结构性不变量：不崩、题型合法、选项自洽、答案键不越界。
// 目录不存在时自动跳过，避免 tests/ 与上传包解耦后误报失败。
// ================================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// tests/ -> intl-law-quiz/ -> source-code/ -> 开发做题 app/，所以要退三级
const BANK_DIR = path.resolve(HERE, '../../../upload-f18v13-github');
const VALID_TYPES = ['single', 'multiple', 'judge', 'term', 'fill', 'essay'];

function bankFiles() {
  try {
    if (!fs.existsSync(BANK_DIR)) return [];
    return fs.readdirSync(BANK_DIR).filter(f => /\.md$/i.test(f)).sort();
  } catch (_) { return []; }
}

describe('parser.js — 真实题库文件冒烟（15 个 OCR 样本）', () => {
  const files = bankFiles();

  test('G0: 金样本目录存在且有 md 文件', (t) => {
    if (!files.length) { t.skip('未找到 upload-f18v13-github/*.md，跳过金样本测试'); return; }
    assert.ok(files.length >= 10, `应有 >=10 个题库文件，实际 ${files.length}`);
  });

  for (const f of files) {
    test(`G: ${f}`, () => {
      const text = fs.readFileSync(path.join(BANK_DIR, f), 'utf8');
      let doc;
      assert.doesNotThrow(() => { doc = Parser.parseDocument(text); }, `${f} 解析不应抛异常`);
      assert.ok(Array.isArray(doc.questions), `${f} questions 应是数组`);

      doc.questions.forEach((q, i) => {
        const where = `${f} #${i}`;
        assert.ok(VALID_TYPES.includes(q.type), `${where} 题型非法: ${q.type}`);
        assert.ok(q.stem || q.term, `${where} 既无题干也无词条`);
        assert.ok(Array.isArray(q.chapterPath), `${where} chapterPath 应是数组`);

        if (q.type === 'single' || q.type === 'multiple') {
          assert.ok(q.options.length >= 2, `${where} 选择题选项不足 2 个`);
          const optKeys = q.options.map(o => o.key);
          const ansKeys = Scoring.answerKeys(q);
          assert.ok(ansKeys.length > 0, `${where} 选择题无答案键`);
          ansKeys.forEach(k => {
            assert.ok(optKeys.includes(k), `${where} 答案键 ${k} 不在选项 ${optKeys} 内`);
          });
          assert.ok(Scoring.hasAnswer(q), `${where} 选择题 hasAnswer 应为 true`);
        }

        if (q.type === 'judge') {
          assert.strictEqual(typeof q.answer, 'boolean', `${where} 判断题 answer 应是布尔`);
        }

        // 展示层：任何题型都不能因为脏数据崩掉
        assert.doesNotThrow(() => Scoring.answerText(q), `${where} answerText 不应抛异常`);
        assert.doesNotThrow(() => Scoring.isSelfAssess(q), `${where} isSelfAssess 不应抛异常`);
      });

      // outline 入库前必须可清洗成无环结构（否则导出备份会 JSON.stringify 崩溃）
      assert.doesNotThrow(() => JSON.stringify(DB.sanitizeOutline(doc.outline)),
        `${f} 清洗后的 outline 必须可序列化`);
    });
  }
});
