#!/usr/bin/env node
/**
 * scripts/check-course.mjs
 * 课程与题库自动化质检脚本：
 *   1. 结构与ID唯一性、无重复题干
 *   2. 零孤儿题（每题必须挂载到且仅挂载到一个精讲模块）
 *   3. 零外部 Markdown 链接 [text](url)、代码块围栏配对检查
 *   4. 解析禁止硬编码选项字母（如“因此选A”“B项错误”）
 *   5. 心理学/分布红线：单选字母分布 15%~35%、最长选项即正确 <= 35%、判断对错 40%~60%
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const MD_LINK_RE = /\[[^\]]+\]\(https?:\/\/[^)]+\)/i;
// 防误杀 "A/B 测试"、"C语言"、"HTTP 403"，精准捕获硬编码作答字母引用
const LETTER_REF_RE = /(?:因此|所以|故|应|直接)?选\s*[A-F](?:[。，、；\s]|$)|(?:^|[，。；\s\n])[A-F]\s*选项|(?:^|[，。；\s\n])[A-F]\s*项(?:表述|描述|说法|为|是|正确|错误|不)|正确(?:答案|选项)[是为：:]\s*[A-F]\b/;
const FILL_MAX_VARIANT_LEN = 15;

export function loadCoursePayload(filePath) {
  const abs = path.resolve(filePath);
  const ext = path.extname(abs).toLowerCase();
  const raw = fs.readFileSync(abs, 'utf8');
  if (ext === '.json') return JSON.parse(raw);

  const mockModule = { exports: {} };
  const mockGlobal = { window: {}, self: undefined, module: mockModule, exports: mockModule.exports };
  mockGlobal.self = mockGlobal;
  vm.runInNewContext(raw, mockGlobal, { filename: abs });
  if (mockModule.exports && (mockModule.exports.bank || mockModule.exports.questions)) {
    return mockModule.exports;
  }
  const vals = Object.values(mockGlobal.window || {}).concat(Object.values(mockGlobal));
  const hit = vals.find(v => v && typeof v === 'object' && v.bank && Array.isArray(v.questions));
  if (!hit) throw new Error('未能从课程脚本中解析出有效的 { bank, lessons, questions } 对象: ' + abs);
  return hit;
}

function isBalancedCodeFence(text) {
  if (!text) return true;
  let inFence = false;
  for (const line of String(text).split(/\r?\n/)) {
    if (/^\s*```/.test(line)) inFence = !inFence;
  }
  return !inFence;
}

function normStem(s) {
  return String(s || '').replace(/\s+/g, '').toLowerCase();
}

function stripSpaces(s) {
  return String(s || '').replace(/\s+/g, '');
}

function resolveLessonQuestions(lesson, allQuestions) {
  if (Array.isArray(lesson.questionIds) && lesson.questionIds.length > 0) {
    const idSet = new Set(lesson.questionIds);
    return allQuestions.filter(q => idSet.has(q.id));
  }
  const cats = new Set(lesson.categories || []);
  return allQuestions.filter(q => q.lessonId === lesson.id || cats.has(q.chapter));
}

function isTrueAnswer(ans) {
  if (ans === true || ans === 1 || ans === '1') return true;
  const arr = Array.isArray(ans) ? ans : [ans];
  const v = String(arr[0] ?? '').trim().toLowerCase();
  return v === 'true' || v === '对' || v === '正确' || v === '1' || v === 'a';
}

export function checkCourse(payload, options = {}) {
  const allowLegacyBias = !!options.allowLegacyBias;
  const requireNonEmpty = !!options.requireNonEmpty;
  const errors = [];
  const warnings = [];

  if (!payload || typeof payload !== 'object' || !payload.bank) {
    return { ok: false, errors: ['缺少 bank 元信息对象'], warnings, stats: null };
  }

  const bank = payload.bank;
  const lessons = Array.isArray(payload.lessons) ? payload.lessons : [];
  const questions = Array.isArray(payload.questions) ? payload.questions : [];

  if (!bank.id) errors.push('bank.id 不能为空');
  if (!bank.name) errors.push('bank.name 不能为空');
  if (bank.tier !== 'primary' && bank.tier !== 'secondary') {
    errors.push(`bank.tier 必须为 'primary' 或 'secondary'，当前为: ${bank.tier}`);
  }
  if (!['cs-ai', 'finance', 'general'].includes(bank.domain)) {
    errors.push(`bank.domain 无效: ${bank.domain}`);
  }
  if (!Number.isInteger(bank.contentRevision) || bank.contentRevision < 1) {
    errors.push(`bank.contentRevision 必须为 >= 1 的整数，当前为: ${bank.contentRevision}`);
  }

  if (questions.length === 0) {
    if (requireNonEmpty) errors.push(`课程 ${bank.id} 题量为 0`);
    else warnings.push(`课程 ${bank.id} 当前暂无题目（等待导入生成内容），跳过题目分布校验`);
    return {
      ok: errors.length === 0,
      pending: !requireNonEmpty,
      errors,
      warnings,
      stats: { bankId: bank.id, lessons: lessons.length, questions: 0 }
    };
  }

  // 1. 模块精讲完整性与孤儿题排查
  const lessonIds = new Set();
  const qMembership = new Map();
  const qById = new Map();
  const stemSeen = new Map();

  for (const q of questions) {
    if (!q.id) { errors.push('存在缺少 id 的题目'); continue; }
    if (qById.has(q.id)) errors.push(`存在重复题目 ID: ${q.id}`);
    qById.set(q.id, q);
    qMembership.set(q.id, []);

    const ns = normStem(q.stem);
    if (!ns) errors.push(`${q.id} 题干为空`);
    else if (stemSeen.has(ns)) errors.push(`存在重复题干: ${q.id} 与 ${stemSeen.get(ns)}`);
    else stemSeen.set(ns, q.id);

    if (!isBalancedCodeFence(q.stem)) errors.push(`${q.id} 题干代码块围栏(\`\`\`)未闭合`);
    if (!isBalancedCodeFence(q.explanation)) errors.push(`${q.id} 解析代码块围栏(\`\`\`)未闭合`);

    const joined = [q.stem, ...(q.options || []).map(o => o.text), q.explanation].join('\n');
    if (MD_LINK_RE.test(joined)) errors.push(`${q.id} 含有禁止的 [text](url) 外部链接`);

    if ((q.type === 'single' || q.type === 'multiple') && q.explanation && LETTER_REF_RE.test(q.explanation)) {
      errors.push(`${q.id} 解析中硬编码了选项字母引用，会与乱序冲突: "${q.explanation.slice(0, 60)}"`);
    }

    if (q.type === 'single' || q.type === 'multiple') {
      const opts = q.options || [];
      if (opts.length < 2) errors.push(`${q.id} 选项少于 2 个`);
      const optKeys = new Set(opts.map(o => String(o.key).toUpperCase()));
      const ansArr = Array.isArray(q.answer) ? q.answer : String(q.answer || '').split('');
      const cleanAns = ansArr.map(x => String(x).trim().toUpperCase()).filter(Boolean);
      if (!cleanAns.length) errors.push(`${q.id} 缺少答案`);
      for (const ak of cleanAns) {
        if (!optKeys.has(ak)) errors.push(`${q.id} 答案 key "${ak}" 不存在于选项中`);
      }
      if (q.type === 'single' && cleanAns.length !== 1) errors.push(`${q.id} 单选题答案数必须为 1`);
      if (q.type === 'multiple' && cleanAns.length < 2) errors.push(`${q.id} 多选题答案数应 >= 2`);
    } else if (q.type === 'judge') {
      const a = q.answer;
      if (typeof a !== 'boolean' && !['对', '错', 'true', 'false', '1', '0'].includes(String(a).toLowerCase())) {
        errors.push(`${q.id} 判断题答案格式无效: ${JSON.stringify(a)}`);
      }
    } else if (q.type === 'fill') {
      const rawAns = String(q.answer || '').trim();
      if (!rawAns) errors.push(`${q.id} 填空题答案为空`);
      else if (!allowLegacyBias) {
        for (const v of rawAns.split('|')) {
          if (v.trim().length > FILL_MAX_VARIANT_LEN) {
            errors.push(`${q.id} 填空答案过长(>${FILL_MAX_VARIANT_LEN}字): "${v.trim()}"`);
          }
        }
      }
    }
  }

  for (const lesson of lessons) {
    if (!lesson.id) errors.push('存在缺少 id 的课程模块');
    if (lessonIds.has(lesson.id)) errors.push(`重复模块 ID: ${lesson.id}`);
    lessonIds.add(lesson.id);

    const md = String(lesson.markdown || '').trim();
    if (md.length < 100) errors.push(`模块 ${lesson.id} 精讲正文过短 (${md.length} 字)`);
    else if (md.length < 500) warnings.push(`模块 ${lesson.id} 精讲正文偏短 (${md.length} 字)`);

    if (!isBalancedCodeFence(md)) errors.push(`模块 ${lesson.id} 精讲代码块围栏(\`\`\`)未闭合`);
    if (/(?:^|\n)#{1,6}\s+[^\n]*$/.test(md)) {
      errors.push(`模块 ${lesson.id} 精讲末尾存在悬空标题（无正文内容）`);
    }
    if (!allowLegacyBias && MD_LINK_RE.test(md)) {
      warnings.push(`模块 ${lesson.id} 精讲正文含外链，请确认非虚构 URL`);
    }

    const matched = resolveLessonQuestions(lesson, questions);
    if (matched.length === 0) {
      errors.push(`模块 ${lesson.id}（${lesson.title}）匹配到 0 道配套题`);
    }
    for (const q of matched) {
      qMembership.get(q.id)?.push(lesson.id);
    }
  }

  // 检查孤儿题 & 跨模块重复挂载
  const orphans = [];
  const multiAssigned = [];
  for (const [qid, list] of qMembership.entries()) {
    if (list.length === 0) orphans.push(qid);
    else if (list.length > 1) multiAssigned.push(`${qid}->[${list.join(',')}]`);
  }
  if (orphans.length) errors.push(`发现 ${orphans.length} 道孤儿题未挂载到任何模块: ${orphans.slice(0, 8).join(', ')}${orphans.length > 8 ? '...' : ''}`);
  if (multiAssigned.length) errors.push(`发现题目同时挂载到多个模块: ${multiAssigned.slice(0, 5).join(', ')}`);

  // 2. 心理学与选项平衡指标
  const overallDist = { A: 0, B: 0, C: 0, D: 0 };
  let overallSingleCount = 0;
  let overallLongestCorrect = 0;
  let judgeTrue = 0;
  let judgeFalse = 0;

  const moduleReports = [];
  for (const lesson of lessons) {
    const matched = resolveLessonQuestions(lesson, questions);
    const singles = matched.filter(q => q.type === 'single');
    const dist = { A: 0, B: 0, C: 0, D: 0 };
    let longestCorrect = 0;

    for (const q of singles) {
      const k = String(Array.isArray(q.answer) ? q.answer[0] : q.answer).trim().toUpperCase();
      if (dist[k] !== undefined) dist[k]++;
      if (overallDist[k] !== undefined) overallDist[k]++;
      overallSingleCount++;

      const lens = (q.options || []).map(o => ({ key: String(o.key).toUpperCase(), len: stripSpaces(o.text).length }));
      const maxLen = Math.max(...lens.map(x => x.len));
      const longestKeys = lens.filter(x => x.len === maxLen).map(x => x.key);
      if (longestKeys.length === 1 && longestKeys[0] === k) {
        longestCorrect++;
        overallLongestCorrect++;
      }
    }

    if (!allowLegacyBias && singles.length >= 4) {
      const maxAllowedPerMod = singles.length <= 8 ? Math.max(2, Math.ceil(singles.length * 0.36)) : Math.ceil(singles.length * 0.35);
      for (const ch of ['A', 'B', 'C', 'D']) {
        if (dist[ch] === 0) {
          errors.push(`模块 ${lesson.id} 单选答案 ${ch} 出现 0 次（分布: A=${dist.A}, B=${dist.B}, C=${dist.C}, D=${dist.D}）`);
        } else if (dist[ch] > maxAllowedPerMod) {
          errors.push(`模块 ${lesson.id} 单选答案 ${ch} 次数过高(${dist[ch]}/${singles.length})，上限 ${maxAllowedPerMod}`);
        }
      }
      if (longestCorrect / singles.length > 0.35) {
        errors.push(`模块 ${lesson.id} “最长选项即正确答案”占比过高: ${longestCorrect}/${singles.length} (${Math.round(longestCorrect * 100 / singles.length)}%)，红线 ≤ 35%`);
      }
    }

    moduleReports.push({ id: lesson.id, total: matched.length, singles: singles.length, dist, longestCorrect });
  }

  for (const q of questions) {
    if (q.type === 'judge') {
      if (isTrueAnswer(q.answer)) judgeTrue++;
      else judgeFalse++;
    }
  }

  if (!allowLegacyBias) {
    if (overallSingleCount >= 12) {
      for (const ch of ['A', 'B', 'C', 'D']) {
        const ratio = overallDist[ch] / overallSingleCount;
        if (ratio < 0.15 || ratio > 0.35) {
          errors.push(`全库单选答案 ${ch} 占比 ${(ratio * 100).toFixed(1)}% 超出 15%~35% 范围 (A=${overallDist.A}, B=${overallDist.B}, C=${overallDist.C}, D=${overallDist.D})`);
        }
      }
    }
    if (overallSingleCount > 0 && overallLongestCorrect / overallSingleCount > 0.35) {
      errors.push(`全库“最长选项即正确答案”占比 ${(overallLongestCorrect * 100 / overallSingleCount).toFixed(1)}% 超过 35% 红线`);
    }
    const judgeTotal = judgeTrue + judgeFalse;
    if (judgeTotal >= 4) {
      const tRatio = judgeTrue / judgeTotal;
      const minR = judgeTotal >= 6 ? 0.40 : 0.33;
      const maxR = judgeTotal >= 6 ? 0.60 : 0.67;
      if (tRatio < minR || tRatio > maxR) {
        errors.push(`全库判断“对”占比 ${(tRatio * 100).toFixed(1)}% (${judgeTrue}/${judgeTotal}) 超出均衡范围`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    pending: false,
    errors,
    warnings,
    stats: {
      bankId: bank.id,
      lessons: lessons.length,
      questions: questions.length,
      singles: overallSingleCount,
      singleDist: overallDist,
      longestCorrectRate: overallSingleCount ? +(overallLongestCorrect / overallSingleCount).toFixed(3) : 0,
      judgeTrue,
      judgeFalse,
      modules: moduleReports
    }
  };
}

if (process.argv[1] && (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1].endsWith('check-course.mjs'))) {
  const args = process.argv.slice(2);
  const allowLegacyBias = args.includes('--allow-legacy-bias');
  const requireNonEmpty = args.includes('--require-non-empty');
  const files = args.filter(a => !a.startsWith('--'));

  if (!files.length) {
    console.error('用法: node scripts/check-course.mjs [--allow-legacy-bias] [--require-non-empty] <course1.js> [...]');
    process.exit(2);
  }

  let hasError = false;
  for (const f of files) {
    const payload = loadCoursePayload(f);
    const legacyFlag = allowLegacyBias || payload.bank?.id === 'ai-finance-120-v1';
    const res = checkCourse(payload, { allowLegacyBias: legacyFlag, requireNonEmpty });
    for (const w of res.warnings) console.warn(`[WARN][${res.stats?.bankId || f}]`, w);
    if (!res.ok) {
      hasError = true;
      for (const e of res.errors) console.error(`[FAIL][${res.stats?.bankId || f}]`, e);
    } else if (res.pending) {
      console.log(`[SKIP-EMPTY] ${res.stats.bankId}: 0 题（待导入）`);
    } else {
      const s = res.stats;
      console.log(
        `[PASS] ${s.bankId}: ${s.lessons} 模块, ${s.questions} 题 | 单选分布 A=${s.singleDist.A} B=${s.singleDist.B} C=${s.singleDist.C} D=${s.singleDist.D} | 最长即对 ${(s.longestCorrectRate * 100).toFixed(1)}% | 判断 对=${s.judgeTrue} 错=${s.judgeFalse}`
      );
    }
  }
  if (hasError) process.exit(1);
}
