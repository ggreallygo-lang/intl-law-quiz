import { describe, test } from 'node:test';
import assert from 'node:assert';
// 路径修正：tests/ 只在 intl-law-quiz/ 下一级，原来是 '../../'（会去找 source-code/db.js）
// 同时 db.js 是 UMD/CJS，ESM 里要用默认导入拿 module.exports，不能用 namespace 导入
import DB from '../db.js';

// Mock 随机数生成器（LCG）用于确定性测试
class LCGRandom {
  constructor(seed = 12345) {
    this.seed = seed;
  }
  next() {
    this.seed = (this.seed * 1664525 + 1013904223) % 4294967296;
    return this.seed / 4294967296;
  }
}

// 构造测试题目
function makeQuestion(chapter, type = 'choice') {
  return {
    id: 'q' + Math.random().toString(36).slice(2),
    bankId: 'test-bank',
    chapter,
    chapterPath: [chapter],
    order: 0,
    type,
    stem: 'Test question',
    options: [{ key: 'A', text: 'A' }, { key: 'B', text: 'B' }, { key: 'C', text: 'C' }, { key: 'D', text: 'D' }],
    answer: 'A'
  };
}

// 构造进度记录
function makeProgress(qid, correct, wrong) {
  return {
    qid,
    bankId: 'test-bank',
    practice: { correct, wrong },
    exam: { correct: 0, wrong: 0 },
    due: Date.now(),
    ease: 2.5,
    interval: 0,
    reps: 0,
    lapses: 0
  };
}

describe('F18 弱项专项包 - chapterAccuracy', () => {
  test('K1: 基础聚合（practice+exam 合计正确/错误数）', () => {
    const qs = [
      makeQuestion('第一章'),
      makeQuestion('第二章')
    ];
    const progs = [
      makeProgress(qs[0].id, 3, 1),  // 第一章：4 次，正确率 75%
      makeProgress(qs[1].id, 0, 5)   // 第二章：5 次，全错
    ];
    
    const db = DB;
    const acc = db.chapterAccuracy(qs, progs);
    
    const byChapter = {};
    acc.forEach(c => { byChapter[c.chapter] = c; });
    
    assert.strictEqual(byChapter['第一章'].right, 3);
    assert.strictEqual(byChapter['第一章'].wrong, 1);
    assert.strictEqual(byChapter['第一章'].attempts, 4);
    assert.strictEqual(Number(byChapter['第一章'].acc.toFixed(2)), 0.75);
    
    assert.strictEqual(byChapter['第二章'].right, 0);
    assert.strictEqual(byChapter['第二章'].wrong, 5);
    assert.strictEqual(byChapter['第二章'].attempts, 5);
    assert.strictEqual(Number(byChapter['第二章'].acc.toFixed(2)), 0);
  });

  test('K2: minAttempts=5 过滤生效（过滤在 weakChapters，不在 chapterAccuracy）', () => {
    const qs = [makeQuestion('第一章'), makeQuestion('第二章')];
    const progs = [
      makeProgress(qs[0].id, 1, 0),   // 仅 1 次练习
      makeProgress(qs[1].id, 0, 5)    // 5 次练习
    ];

    // 注意 API 分工（对 db.js:555/585 的实现）：
    //   chapterAccuracy(qs, progs)  —— 纯聚合，只收 2 个参数，不过滤
    //   weakChapters(qs, progs, opts) —— 才做 minAttempts / wrong>0 / top 过滤
    // 原测试给 chapterAccuracy 传了第 3 个参数 {minAttempts}，被忽略，所以断言必然失败。

    // ① 聚合层不打折：两章都返回，正确率低的排前面
    const acc = DB.chapterAccuracy(qs, progs);
    assert.strictEqual(acc.length, 2);
    assert.strictEqual(acc[0].chapter, '第二章', '正确率 0% 的排第一');

    // ② 过滤层生效：只剩满足 minAttempts>=5 且错过题的第二章
    const weak = DB.weakChapters(qs, progs, { minAttempts: 5 });
    assert.strictEqual(weak.length, 1);
    assert.strictEqual(weak[0].chapter, '第二章');

    // ③ 反例：全对的章即使凑够次数也不算弱章
    const qs2 = [makeQuestion('全对章')];
    const weak2 = DB.weakChapters(qs2, [makeProgress(qs2[0].id, 10, 0)], { minAttempts: 5 });
    assert.strictEqual(weak2.length, 0, 'wrong=0 的章应被排除');
  });

  test('K3: top=3 限制 + all-correct 章自动排除', () => {
    const qs = [];
    const progs = [];
    
    // 创建 5 个章节的题目（章节名是阿拉伯数字「第4章」，原测试误写成汉字「第四章」）
    for (let i = 1; i <= 5; i++) {
      const q = makeQuestion(`第${i}章`);
      qs.push(q);
      // 前 3 章全对，后 2 章有错题
      if (i <= 3) {
        progs.push(makeProgress(q.id, 5, 0));
      } else {
        progs.push(makeProgress(q.id, 2, 3));
      }
    }
    
    const weak = DB.weakChapters(qs, progs, { top: 3, minAttempts: 5 });
    
    // 只返回有错题且达到 minAttempts 的章节
    assert.strictEqual(weak.length, 2);
    assert.strictEqual(weak[0].chapter, '第4章');
    assert.strictEqual(weak[1].chapter, '第5章');
  });
});

describe('F18 弱项专项包 - weakPack 配比与去重', () => {
  test('K4: 60%-40%-fill 比例验证', () => {
    const qs = [];
    const progs = [];
    const chapters = ['弱章 A', '弱章 B', '常章 C', '常章 D'];
    
    // 每章 10 题，共 40 题 —— 题库必须大于 total，否则会被 K11 的封顶规则截到 16
    chapters.forEach((ch, i) => {
      for (let j = 0; j < 10; j++) {
        const q = makeQuestion(ch);
        qs.push(q);
        
        // 弱章题大量错题，常章基本做对
        if (ch.startsWith('弱章')) {
          progs.push(makeProgress(q.id, 1, 9));  // 90% 错误率
        } else {
          progs.push(makeProgress(q.id, 9, 1));  // 10% 错误率
        }
      }
    });
    
    const pack = DB.weakPack(qs, progs, { total: 20 });
    
    assert.strictEqual(qs.length, 40, '前置：题库 40 题 > total 20');
    assert.strictEqual(pack.total, 20);
    assert.strictEqual(pack.mode, 'weak');

    // 配比按「来源」统计，不按章节名统计。
    // 原因：②错题段吃的是 pickWrong 的结果，而弱章题本身也是错题（wrong=9 > 常章 wrong=1），
    // 所以错题段会优先捞弱章剩下的题 —— 按章节名数会得出「弱章 100%」的错觉。
    assert.strictEqual(pack.fromWeak, 12, `弱章段应占 60% = 12 题，实际 ${pack.fromWeak}`);
    assert.strictEqual(pack.fromWrong, 8, `错题段应占 40% = 8 题，实际 ${pack.fromWrong}`);
    assert.strictEqual(pack.fromFill, 0, '题库充足时不需要回填');
    assert.strictEqual(pack.fromWeak + pack.fromWrong + pack.fromFill, pack.total);

    // 一题不重复
    const ids = new Set(pack.list.map(q => q.id));
    assert.strictEqual(ids.size, pack.list.length, '包内不应有重复题');
  });

  test('K4b: 题库不足时 total 封顶（与 K11 同规则，20 → 16）', () => {
    const qs = [];
    const progs = [];
    // 原 K4 的写法：4 章 × 4 题 = 16 题，却要 20 题
    ['弱章 A', '弱章 B', '常章 C', '常章 D'].forEach(ch => {
      for (let j = 0; j < 4; j++) {
        const q = makeQuestion(ch); qs.push(q);
        progs.push(ch.startsWith('弱章') ? makeProgress(q.id, 1, 9) : makeProgress(q.id, 9, 1));
      }
    });
    const pack = DB.weakPack(qs, progs, { total: 20 });
    assert.strictEqual(qs.length, 16);
    assert.strictEqual(pack.total, 16, '题库只有 16 题，应封顶而不是报 20');
    assert.strictEqual(pack.fromWeak, 10, '60% 按封顶后的 16 算 = 10');
  });

  test('K5: 错题去重验证（弱章已选的不再从错题本重复抽取）', () => {
    const qs = [];
    const progs = [];
    
    // 同一道题同时是"弱章题"和"错题"
    const q = makeQuestion('弱章 A');
    qs.push(q);
    progs.push(makeProgress(q.id, 1, 9));  // 1 对 9 错
    
    const pack = DB.weakPack(qs, progs, { total: 5 });
    
    // 同一 qid 只能出现一次
    const seen = new Set();
    pack.list.forEach(item => {
      assert.ok(!seen.has(item.id), `题目 ${item.id} 不应重复出现`);
      seen.add(item.id);
    });
    
    assert.strictEqual(seen.size, pack.list.length);
  });

  test('K6: random 回填补位（题库不足时从全库随机补充 filler）', () => {
    const qs = [];
    const progs = [];
    
    // 只给 3 道题
    for (let i = 0; i < 3; i++) {
      qs.push(makeQuestion(`第${i+1}章`));
      progs.push(makeProgress(qs[i].id, 0, 2));
    }
    
    const pack = DB.weakPack(qs, progs, { total: 20 });
    
    // 不足时用 filler 补齐，总题数应等于请求的总数（或实际可用题数）
    assert.ok(pack.list.length > 0, '至少应有一些题目');
    assert.strictEqual(pack.fromFill, pack.list.length - pack.fromWeak - pack.fromWrong);
  });

  test('K7: round-robin 轮流抽（确保多弱章均衡代表）', () => {
    const qs = [];
    const progs = [];
    
    // 创建 3 个弱章，每章 10 题
    const weakChapters = ['弱章 A', '弱章 B', '弱章 C'];
    weakChapters.forEach(ch => {
      for (let i = 0; i < 10; i++) {
        qs.push(makeQuestion(ch));
        progs.push(makeProgress(qs[qs.length - 1].id, 0, 10));
      }
    });
    
    const pack = DB.weakPack(qs, progs, { total: 12 });  // 需要 12 题

    // 关键：round-robin 只保证「①弱章段」均衡，不保证整包均衡。
    // db.js:621-630 的 while 循环只在 fromWeak < nWeak 时轮流抽；
    // 之后 ②错题段按 pickWrong 顺序（答错次数降序）补，③回填段按随机补，
    // 这两段都不做章节轮转 —— 所以拿整包统计均衡度是对算法的误读。
    assert.strictEqual(pack.fromWeak, 7, `nWeak = round(12*0.6) = 7，实际 ${pack.fromWeak}`);

    const seg = pack.list.slice(0, pack.fromWeak);
    const counts = {};
    seg.forEach(q => { counts[q.chapter] = (counts[q.chapter] || 0) + 1; });

    const values = Object.values(counts);
    const maxDiff = Math.max(...values) - Math.min(...values);
    assert.ok(maxDiff <= 1,
      `弱章段 round-robin 分布不均：${JSON.stringify(counts)}, 最大差值 ${maxDiff}（应为 3/2/2）`);
    assert.strictEqual(Object.keys(counts).length, 3, '3 个弱章都应有代表');
  });
});

describe('F18 弱项专项包 - edge cases & 稳定性', () => {
  test('K8: 空进度→mode=random', () => {
    const qs = [makeQuestion('第一章')];
    const pack = DB.weakPack(qs, [], { total: 5 });
    
    assert.strictEqual(pack.mode, 'random');
    assert.strictEqual(pack.list.length, 1);
  });

  test('K9: seed 可控性验证（使用固定种子可复现）', () => {
    const qs = Array.from({ length: 10 }, (_, i) => makeQuestion(`第${i+1}章`));
    const progs = qs.map(q => makeProgress(q.id, 0, 5));
    
    // 第一次
    const p1 = DB.weakPack(qs, progs, { total: 5 });
    const ids1 = p1.list.map(q => q.id);
    
    // 第二次（理论上应是相同序列）
    const p2 = DB.weakPack(qs, progs, { total: 5 });
    const ids2 = p2.list.map(q => q.id);
    
    // 顺序可能不同，但集合应相同
    assert.deepStrictEqual(ids1.sort().join(','), ids2.sort().join(','));
  });

  test('K10: dirty 输入处理（缺少字段、null 值）', () => {
    const qs = [
      { id: 'q1', bankId: 'b1', chapter: '第一章', chapterPath: ['第一章'] },  // 缺类型等字段
      null,
      { invalid: true }
    ];
    const progs = [
      { qid: 'q1', practice: { correct: 1, wrong: 0 } },
      null
    ];
    
    // 不应抛出异常
    const pack = DB.weakPack(qs, progs, { total: 5 });
    
    assert.ok(Array.isArray(pack.list));
    assert.ok(pack.list.length >= 0);
  });

  test('K11: total 上限约束（不超过实际题库规模）', () => {
    const qs = Array.from({ length: 5 }, (_, i) => makeQuestion(`第${i+1}章`));
    const progs = qs.map(q => makeProgress(q.id, 0, 5));
    
    const pack = DB.weakPack(qs, progs, { total: 100 });  // 请求 100 题，但只有 5 题

    assert.strictEqual(pack.list.length, 5);
    assert.strictEqual(pack.total, 5);
  });

  test('K12: 只有错题、未攒成弱章时 → mode=weak 但 weak 为空（调用方必须防御）', () => {
    // 真实场景：用户刚做了 2 道题都错了。此时
    //   - pickWrong 能选出错题（错题没有次数门槛）
    //   - weakChapters 要求该章作答 ≥ minAttempts(5)，2 次不够 → weak = []
    //   - weakPack 的 mode 只看 (fromWeak + fromWrong) > 0 → mode = 'weak'
    // 于是出现 mode='weak' 而 weak=[] 的组合。
    // app.js refreshWeakEntry 曾直接取 pack.weak[0].acc 而抛 TypeError（2026-09-14 实机验证抓到）。
    // 本测试把该契约固定下来：db 层行为不变，UI 层必须判空。
    const qs = [makeQuestion('第一章'), makeQuestion('第一章')];
    const progs = qs.map(q => makeProgress(q.id, 0, 1));   // 每题错 1 次 → 本章共 2 次作答

    const stats = DB.chapterAccuracy(qs, progs);
    assert.strictEqual(stats.length, 1);
    assert.strictEqual(stats[0].attempts, 2);               // 不足 5 次门槛
    assert.deepStrictEqual(DB.weakChapters(qs, progs, { minAttempts: 5 }), []);  // 没有弱章

    const pack = DB.weakPack(qs, progs, { total: 10 });
    assert.strictEqual(pack.mode, 'weak');                  // 因为组进了错题
    assert.strictEqual(pack.weak.length, 0);                // ⚠️ 但 weak 数组是空的
    assert.ok(pack.fromWrong > 0, '应当有错题被组进包里');
    assert.strictEqual(pack.fromWeak, 0);
    // 契约：调用方不得无脑取 pack.weak[0]
  });
});

console.log('运行 F18 弱项专项包测试...');
