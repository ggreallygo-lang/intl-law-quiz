#!/usr/bin/env node
/**
 * scripts/build-courses.mjs
 * 解析符合《Gemini-课程与题库生成任务书》格式的 Markdown 批次文件，
 * 编译生成前端零构建直引的 UMD 课程数据包（如 course-cs.js / course-ai.js），并自动调用 checkCourse 质检。
 *
 * 用法：
 *   node scripts/build-courses.mjs --course cs --input batch1.md batch2.md --out course-cs.js
 *   node scripts/build-courses.mjs --course ai --input batch3.md batch4.md --out course-ai.js
 */
import fs from 'node:fs';
import path from 'node:path';
import { checkCourse } from './check-course.mjs';

const COURSE_PRESETS = {
  cs: {
    globalKey: 'COURSE_CS',
    bank: {
      id: 'cs-basics-v1',
      courseId: 'cs-basics-v1',
      version: 'cs-basics-v1',
      name: '计算机与工程基础实战',
      source: 'docs/batches/cs_batch1_m1_m3.md + cs_batch2_m4_m6.md',
      builtin: true,
      tier: 'primary',
      domain: 'cs-ai',
      subtitle: '主修课程 1 · 操作系统、编码格式、HTTP/API、SQL 精度与 Git 容器',
      defaultOrderTs: 2000000,
      contentRevision: 2,
      semanticRev: 1
    }
  },
  ai: {
    globalKey: 'COURSE_AI',
    bank: {
      id: 'ai-eng-v1',
      courseId: 'ai-eng-v1',
      version: 'ai-eng-v1',
      name: 'AI 原理与工程应用系统课',
      source: 'docs/batches/ai_batch3_m1_m3.md + ai_batch4_m4_m6.md',
      builtin: true,
      tier: 'primary',
      domain: 'cs-ai',
      subtitle: '主修课程 2 · 大模型推理、结构化 Prompt、RAG、MCP/Agent 与评测治理',
      defaultOrderTs: 1900000,
      contentRevision: 1,
      semanticRev: 1
    }
  }
};

const TYPE_MAP = {
  '单选': 'single',
  '单选题': 'single',
  '多选': 'multiple',
  '多选题': 'multiple',
  '判断': 'judge',
  '判断题': 'judge',
  '填空': 'fill',
  '填空题': 'fill'
};

function stripWrappingQuotesAndTicks(s) {
  return String(s || '').trim();
}

function normalizeJudgeAnswer(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (/^(?:对|正确|true|1|√|是|a)$/.test(s)) return true;
  if (/^(?:错|错误|false|0|×|否|b)$/.test(s)) return false;
  throw new Error('无法识别的判断题答案: ' + raw);
}

/**
 * 围栏代码块保护下的课程 Markdown 解析器
 */
export function parseCourseMarkdown(mdText, bankMeta) {
  const cleanedSrc = String(mdText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\n*```(?:text)?\s*\n【本批自检】[\s\S]*?(?:\n```|$)/g, '');
  const lines = cleanedSrc.split('\n');
  const modules = [];
  let inFence = false;
  let fenceIndent = 0;
  let currentMod = null;
  let section = null; // 'lesson' | 'practice'
  let currentQ = null;
  let qField = null;  // 'stem' | 'options' | 'answer' | 'explanation'

  function flushQuestion() {
    if (!currentQ || !currentMod) return;
    currentQ.stem = currentQ.stemLines.join('\n').trim();
    currentQ.explanation = currentQ.explanationLines.join('\n').trim();
    delete currentQ.stemLines;
    delete currentQ.explanationLines;
    if (currentQ.type === 'judge') {
      currentQ.options = [];
      currentQ.answer = normalizeJudgeAnswer(currentQ.rawAnswer);
    } else if (currentQ.type === 'fill') {
      currentQ.options = [];
      currentQ.answer = String(currentQ.rawAnswer || '').trim();
    } else {
      const letters = String(currentQ.rawAnswer || '')
        .toUpperCase()
        .replace(/[^A-F]/g, '')
        .split('');
      currentQ.answer = [...new Set(letters)];
    }
    delete currentQ.rawAnswer;
    currentMod.questions.push(currentQ);
    currentQ = null;
    qField = null;
  }

  function flushModule() {
    flushQuestion();
    if (!currentMod) return;
    currentMod.lessonMarkdown = currentMod.lessonLines.join('\n').trim();
    delete currentMod.lessonLines;
    modules.push(currentMod);
    currentMod = null;
    section = null;
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    let activeFenceIndent = inFence ? fenceIndent : -1;

    if (/^\s*```/.test(line) || /^\s*~~~~/.test(line)) {
      if (!inFence) {
        fenceIndent = (line.match(/^ */) || [''])[0].length;
        activeFenceIndent = fenceIndent;
        inFence = true;
      } else {
        activeFenceIndent = fenceIndent;
        inFence = false;
        fenceIndent = 0;
      }
    }

    if (!inFence) {
      // 跳过【本批自检】及之后的代码块外报告
      if (/^###\s+每批输出末尾|^```text/.test(trimmed) || trimmed.startsWith('【本批自检】')) {
        if (currentMod && section === 'practice') {
          flushModule();
        }
        continue;
      }

      const modMatch = line.match(/^##\s+模块\s*(\d+)\s*[：:]\s*(.+?)\s*$/);
      if (modMatch) {
        flushModule();
        const num = Number(modMatch[1]);
        currentMod = {
          number: num,
          id: 'module-' + num,
          title: modMatch[2].trim(),
          rawHeading: trimmed,
          lessonLines: [trimmed],
          questions: []
        };
        section = null;
        continue;
      }

      if (currentMod && /^###\s+精讲正文\s*$/.test(trimmed)) {
        flushQuestion();
        section = 'lesson';
        continue;
      }

      if (currentMod && /^###\s+配套练习\s*$/.test(trimmed)) {
        flushQuestion();
        section = 'practice';
        continue;
      }

      if (currentMod && section === 'practice') {
        const qHead = line.match(/^####\s+([A-Za-z0-9_-]+)\s*$/);
        if (qHead) {
          flushQuestion();
          currentQ = {
            sourceId: qHead[1],
            id: qHead[1],
            type: 'single',
            level: '基础',
            chapter: currentMod.title,
            chapterPath: [bankMeta.name, currentMod.title],
            lessonId: currentMod.id,
            stemLines: [],
            options: [],
            rawAnswer: '',
            explanationLines: [],
            bankId: bankMeta.id
          };
          qField = null;
          continue;
        }

        if (currentQ) {
          const metaLine = line.match(/^-\s+\*\*(题型|难度|知识点|题干|选项|答案|解析)\*\*\s*[：:]\s*(.*)$/);
          if (metaLine) {
            const key = metaLine[1];
            const val = metaLine[2].trim();
            if (key === '题型') {
              currentQ.type = TYPE_MAP[val] || val;
              qField = null;
            } else if (key === '难度') {
              currentQ.level = val.replace(/^\[|\]$/g, '').trim() || '基础';
              qField = null;
            } else if (key === '知识点') {
              currentQ.topic = stripWrappingQuotesAndTicks(val);
              qField = null;
            } else if (key === '题干') {
              if (val) currentQ.stemLines.push(val);
              qField = 'stem';
            } else if (key === '选项') {
              qField = 'options';
            } else if (key === '答案') {
              currentQ.rawAnswer = val;
              qField = 'answer';
            } else if (key === '解析') {
              if (val) currentQ.explanationLines.push(val);
              qField = 'explanation';
            }
            continue;
          }

          if (qField === 'options') {
            const optM = line.match(/^\s*-\s+([A-Fa-f])[.、．:：)]\s*(.+)$/);
            if (optM) {
              currentQ.options.push({ key: optM[1].toUpperCase(), text: optM[2].trim() });
              continue;
            }
            if (currentQ.options.length > 0 && /^\s{2,}/.test(line) && trimmed) {
              currentQ.options[currentQ.options.length - 1].text += '\n' + trimmed;
              continue;
            }
          }
        }
      }
    }

    // 围栏内或普通多行追加
    if (currentMod) {
      if (section === 'lesson') {
        currentMod.lessonLines.push(line);
      } else if (section === 'practice' && currentQ) {
        const stripIndent = (rawLine, def) => {
          const n = activeFenceIndent >= 0 ? activeFenceIndent : def;
          return n > 0 ? rawLine.replace(new RegExp('^ {0,' + n + '}'), '') : rawLine;
        };
        if (qField === 'stem') currentQ.stemLines.push(stripIndent(line, 2));
        else if (qField === 'explanation') currentQ.explanationLines.push(stripIndent(line, 2));
        else if (qField === 'options' && currentQ.options.length > 0) {
          currentQ.options[currentQ.options.length - 1].text += '\n' + stripIndent(line, 4);
        }
      }
    }
  }

  flushModule();
  modules.sort((a, b) => a.number - b.number);

  const lessons = [];
  const questions = [];
  let order = 0;

  for (const mod of modules) {
    const qIds = [];
    for (const q of mod.questions) {
      q.order = order++;
      q.chapterPath = [mod.title, q.topic || mod.title].filter(Boolean);
      delete q.topic;
      questions.push(q);
      qIds.push(q.id);
    }
    lessons.push({
      id: mod.id,
      number: mod.number,
      title: mod.title,
      markdown: mod.lessonMarkdown,
      categories: [mod.title],
      questionIds: qIds
    });
  }

  const bankPayload = { ...bankMeta };
  const bundleVersion = String(bankPayload.version || bankPayload.courseId || bankPayload.id || 'v1');
  delete bankPayload.version;
  delete bankPayload.semanticRev;
  if (!bankPayload.courseId && bankPayload.id) bankPayload.courseId = bankPayload.id;

  return {
    version: bundleVersion,
    bank: { ...bankPayload, count: questions.length, createdAt: 0, updatedAt: 0 },
    lessons,
    questions
  };
}

export function renderCourseBundle(globalKey, payload) {
  return `/* Auto-generated by scripts/build-courses.mjs */\n(function (root, factory) {\n  if (typeof module === 'object' && module.exports) module.exports = factory();\n  else root.${globalKey} = factory();\n})(typeof self !== 'undefined' ? self : this, function () {\n  'use strict';\n  return ${JSON.stringify(payload, null, 2)};\n});\n`;
}

if (process.argv[1] && (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1].endsWith('build-courses.mjs'))) {
  const args = process.argv.slice(2);
  const getArgList = (flag) => {
    const idx = args.indexOf(flag);
    if (idx === -1) return [];
    const out = [];
    for (let i = idx + 1; i < args.length && !args[i].startsWith('--'); i++) out.push(args[i]);
    return out;
  };
  const courseKey = getArgList('--course')[0];
  const inputs = getArgList('--input');
  const outFile = getArgList('--out')[0];
  const skipCheck = args.includes('--no-check');

  if (!courseKey || !COURSE_PRESETS[courseKey] || !inputs.length || !outFile) {
    console.error('用法: node scripts/build-courses.mjs --course <cs|ai> --input <f1.md> [f2.md ...] --out <course-xxx.js>');
    process.exit(2);
  }

  const preset = COURSE_PRESETS[courseKey];
  const combinedMd = inputs.map(f => fs.readFileSync(path.resolve(f), 'utf8')).join('\n\n');
  const payload = parseCourseMarkdown(combinedMd, preset.bank);

  if (!skipCheck) {
    const report = checkCourse(payload, { requireNonEmpty: true });
    for (const w of report.warnings) console.warn('[WARN]', w);
    if (!report.ok) {
      for (const e of report.errors) console.error('[FAIL]', e);
      process.exit(1);
    }
  }

  fs.writeFileSync(path.resolve(outFile), renderCourseBundle(preset.globalKey, payload), 'utf8');
  console.log(`[BUILT] ${outFile} (${payload.lessons.length} 模块, ${payload.questions.length} 题)`);
}
