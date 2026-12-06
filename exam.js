/*
 * exam.js — 通用模拟考组卷、加权计分与选项真乱序引擎（UMD：浏览器 + Node 单测通用）
 *
 * 彻底替代原 00247 国际法写死五段式考纲与 60 分绝对值及格线：
 *   1. 三档快捷预设：随堂速测(15题/15分)、标准模考(30题/35分)、全范围通关(全部/ceil(n*1.2)分)
 *   2. 题型差异计权：judge=1, single=2, fill=2, multiple=3, term=4, essay=8
 *   3. 得分率 >= 60% 即判及格（总分与得分率双显）
 *   4. 选项真乱序解耦：视觉序号永远 A/B/C/D，判分映射回 origKey，不污染题库原对象
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./scoring'));
  } else {
    root.Exam = factory(root.Scoring);
  }
})(typeof self !== 'undefined' ? self : this, function (Scoring) {
  'use strict';

  const TYPE_WEIGHTS = {
    judge: 1,
    single: 2,
    fill: 2,
    multiple: 3,
    term: 4,
    essay: 8
  };

  const TYPE_LABELS = {
    judge: '判断题',
    single: '单选题',
    multiple: '多选题',
    fill: '填空题',
    term: '名词解释',
    essay: '简答题'
  };

  const TYPE_ORDER = ['single', 'multiple', 'judge', 'fill', 'term', 'essay'];

  const PRESETS = {
    quick: {
      id: 'quick',
      name: '随堂速测',
      desc: '学完 1 个模块后快速检验',
      targetCount: 15,
      minutes: 15
    },
    standard: {
      id: 'standard',
      name: '标准模考',
      desc: '单门课或跨模块综合摸底（约 70 秒/题）',
      targetCount: 30,
      minutes: 35
    },
    full: {
      id: 'full',
      name: '全范围通关',
      desc: '当前选中范围全部题目逐一过关',
      targetCount: Infinity,
      minutesOf: function (n) { return Math.max(5, Math.ceil((n || 0) * 1.2)); }
    }
  };

  function getPreset(id) {
    return PRESETS[id] || PRESETS.standard;
  }

  function weightOf(type) {
    return TYPE_WEIGHTS[type] || 2;
  }

  function labelOf(type) {
    return TYPE_LABELS[type] || '题目';
  }

  function shuffleCopy(arr, rng) {
    const a = arr.slice();
    const rand = typeof rng === 'function' ? rng : Math.random;
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = a[i];
      a[i] = a[j];
      a[j] = tmp;
    }
    return a;
  }

  function dedupeByStem(pool) {
    const seen = Object.create(null);
    const out = [];
    for (let i = 0; i < (pool || []).length; i++) {
      const q = pool[i];
      if (!q || !q.id) continue;
      if (Scoring && typeof Scoring.hasAnswer === 'function' && !Scoring.hasAnswer(q)) continue;
      const k = String(q.stem || q.term || '').replace(/\s+/g, '');
      if (!k || seen[k]) continue;
      seen[k] = 1;
      out.push(q);
    }
    return out;
  }

  /**
   * 组卷：按题型分层按比例抽取（可选优先抽错题与未做题）
   * @param {Array} pool 候选题目池
   * @param {object} [opts] { preset: 'quick'|'standard'|'full', prioritizeWeak: boolean, progressMap: Map|object, rng: fn }
   */
  function buildPaper(pool, opts) {
    opts = opts || {};
    const preset = getPreset(opts.preset);
    const rand = typeof opts.rng === 'function' ? opts.rng : Math.random;
    const unique = dedupeByStem(pool);
    if (!unique.length) {
      return { preset: preset, paper: [], list: [], totalCount: 0, maxScore: 0, minutes: 0, typeSummary: [] };
    }

    const pMap = opts.progressMap || null;
    function getProg(qid) {
      if (!pMap) return null;
      if (typeof pMap.get === 'function') return pMap.get(qid) || null;
      return pMap[qid] || null;
    }

    function bucketSort(list) {
      if (!opts.prioritizeWeak || !pMap) return shuffleCopy(list, rand);
      const t0 = [], t1 = [], t2 = [];
      for (let i = 0; i < list.length; i++) {
        const q = list[i];
        const p = getProg(q.id);
        const w = p ? ((p.practice ? (p.practice.wrong || 0) : 0) + (p.exam ? (p.exam.wrong || 0) : 0) + (p.wrong || 0)) : 0;
        const r = p ? ((p.practice ? (p.practice.correct || 0) : 0) + (p.exam ? (p.exam.correct || 0) : 0) + (p.right || 0)) : 0;
        const seen = !!(p && (p.seen || (w + r) > 0 || p.lastReviewed || (p.reps || 0) > 0));
        if (!seen) t1.push(q);
        else if (w > r || p.lastRight === false || (w > 0 && !p.wrongDismissed && (p.wrongStreak || 0) < 2)) t0.push(q);
        else t2.push(q);
      }
      return shuffleCopy(t0, rand).concat(shuffleCopy(t1, rand), shuffleCopy(t2, rand));
    }

    // 分题型入桶
    const buckets = {};
    TYPE_ORDER.forEach(function (t) { buckets[t] = []; });
    unique.forEach(function (q) {
      const t = buckets[q.type] ? q.type : 'single';
      buckets[t].push(q);
    });
    TYPE_ORDER.forEach(function (t) { buckets[t] = bucketSort(buckets[t]); });

    const totalAvail = unique.length;
    const targetN = Number.isFinite(preset.targetCount) ? Math.min(preset.targetCount, totalAvail) : totalAvail;

    const pickedByType = {};
    TYPE_ORDER.forEach(function (t) { pickedByType[t] = []; });

    if (targetN >= totalAvail) {
      TYPE_ORDER.forEach(function (t) { pickedByType[t] = buckets[t]; });
    } else {
      // 最大余数法分层分配各题型配额，确保非空且比例均衡
      const nonEmptyTypes = TYPE_ORDER.filter(function (t) { return buckets[t].length > 0; });
      const quotas = {};
      const remainders = [];
      let assigned = 0;

      nonEmptyTypes.forEach(function (t) {
        const exact = (buckets[t].length / totalAvail) * targetN;
        let base = Math.floor(exact);
        if (base === 0 && targetN >= nonEmptyTypes.length) base = 1;
        base = Math.min(base, buckets[t].length);
        quotas[t] = base;
        assigned += base;
        remainders.push({ type: t, frac: exact - Math.floor(exact) });
      });

      // 若保底 +1 超过 targetN，从配额>1 的里面回退
      while (assigned > targetN) {
        const cand = nonEmptyTypes.filter(function (t) { return quotas[t] > 1; })
          .sort(function (a, b) { return quotas[b] - quotas[a]; })[0];
        if (!cand) break;
        quotas[cand]--;
        assigned--;
      }

      remainders.sort(function (a, b) { return b.frac - a.frac; });
      let idx = 0;
      while (assigned < targetN && idx < remainders.length * 2) {
        const t = remainders[idx % remainders.length].type;
        if (quotas[t] < buckets[t].length) {
          quotas[t]++;
          assigned++;
        }
        idx++;
      }

      nonEmptyTypes.forEach(function (t) {
        pickedByType[t] = buckets[t].slice(0, quotas[t]);
      });
    }

    const paper = [];
    const typeSummary = [];
    TYPE_ORDER.forEach(function (t) {
      const qs = pickedByType[t];
      if (!qs.length) return;
      const per = weightOf(t);
      const label = labelOf(t);
      qs.forEach(function (q) {
        paper.push({ q: q, sec: t, per: per, label: label });
      });
      typeSummary.push({ sec: t, label: label, count: qs.length, per: per, subtotal: qs.length * per });
    });

    const maxScore = paper.reduce(function (s, item) { return s + item.per; }, 0);
    const minutes = typeof preset.minutesOf === 'function' ? preset.minutesOf(paper.length) : preset.minutes;

    return {
      preset: preset,
      paper: paper,
      list: paper.map(function (p) { return p.q; }),
      totalCount: paper.length,
      maxScore: maxScore,
      minutes: minutes,
      typeSummary: typeSummary
    };
  }

  /**
   * 为选择/多选题构造展示选项视图，不改变原始 question.options 对象
   * 视觉 displayKey 始终按 A/B/C/D 顺序排列；判分时取 origKey。
   */
  function buildDisplayOptions(q, enableShuffle, rng) {
    if (!q || !Array.isArray(q.options)) return [];
    const letters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
    const raw = q.options.map(function (opt) {
      return { origKey: String(opt.key || '').trim().toUpperCase(), text: opt.text };
    });
    const list = (enableShuffle && q.type !== 'judge') ? shuffleCopy(raw, rng) : raw;
    return list.map(function (item, idx) {
      return {
        displayKey: letters[idx] || item.origKey,
        origKey: item.origKey,
        text: item.text
      };
    });
  }

  /**
   * 按本次展示的选项乱序映射，把原始答案 origKeys 还原为当前视觉显示字母（按显示字母字典序排列，如 AD）。
   */
  function mapOrigKeysToDisplay(displayOpts, origKeys) {
    const wanted = new Set((origKeys || []).map(function (k) { return String(k).trim().toUpperCase(); }));
    if (!Array.isArray(displayOpts) || !displayOpts.length) {
      return Array.from(wanted).sort().map(function (k) { return { displayKey: k, origKey: k, text: '' }; });
    }
    return displayOpts
      .filter(function (o) { return wanted.has(o.origKey); })
      .sort(function (a, b) { return String(a.displayKey).localeCompare(String(b.displayKey)); });
  }

  /**
   * 由保存的 origKey 排列快照还原 displayOptions（刷新续刷 / 模拟考交卷回看复用）
   */
  function restoreDisplayOptions(q, origKeyOrder) {
    if (!q || !Array.isArray(q.options)) return [];
    if (!Array.isArray(origKeyOrder) || !origKeyOrder.length) return buildDisplayOptions(q, false);
    const letters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
    const byKey = {};
    q.options.forEach(function (opt) {
      byKey[String(opt.key || '').trim().toUpperCase()] = opt.text;
    });
    const out = [];
    const seen = new Set();
    origKeyOrder.forEach(function (k) {
      const uk = String(k || '').trim().toUpperCase();
      if (byKey[uk] !== undefined && !seen.has(uk)) {
        seen.add(uk);
        out.push({ displayKey: letters[out.length] || uk, origKey: uk, text: byKey[uk] });
      }
    });
    q.options.forEach(function (opt) {
      const uk = String(opt.key || '').trim().toUpperCase();
      if (!seen.has(uk)) {
        seen.add(uk);
        out.push({ displayKey: letters[out.length] || uk, origKey: uk, text: opt.text });
      }
    });
    return out;
  }

  /**
   * 把原始题干选项与用户已选键投影成屏幕实际看到的选项与字母，供 AI 助教与当前视觉对齐
   */
  function projectQuestionForDisplay(q, displayOpts, userOrigPicked) {
    if (!q || !Array.isArray(displayOpts) || !displayOpts.length || (q.type !== 'single' && q.type !== 'multiple')) {
      return { question: q, userAnswer: userOrigPicked };
    }
    const origAnsKeys = Scoring && typeof Scoring.answerKeys === 'function'
      ? Scoring.answerKeys(q)
      : (Array.isArray(q.answer) ? q.answer : [q.answer]).map(function (k) { return String(k || '').trim().toUpperCase(); });
    const projectedAnswer = mapOrigKeysToDisplay(displayOpts, origAnsKeys).map(function (o) { return o.displayKey; });
    const projectedQ = Object.assign({}, q, {
      options: displayOpts.map(function (o) { return { key: o.displayKey, text: o.text }; }),
      answer: projectedAnswer
    });

    let projectedUser = userOrigPicked;
    if (userOrigPicked != null) {
      if (Array.isArray(userOrigPicked)) {
        projectedUser = mapOrigKeysToDisplay(displayOpts, userOrigPicked).map(function (o) { return o.displayKey; });
      } else {
        const mapped = mapOrigKeysToDisplay(displayOpts, [String(userOrigPicked)]);
        projectedUser = mapped.length ? mapped.map(function (o) { return o.displayKey; }).join('') : userOrigPicked;
      }
    }
    return { question: projectedQ, userAnswer: projectedUser };
  }

  function scoreSummary(results) {
    const list = results || [];
    let objScore = 0, objMax = 0, subScore = 0, subMax = 0;
    const byType = {};

    list.forEach(function (r) {
      const per = (r.meta && r.meta.per) || weightOf(r.q && r.q.type);
      const label = (r.meta && r.meta.label) || labelOf(r.q && r.q.type);
      const got = r.got || 0;
      if (r.objective) { objScore += got; objMax += per; }
      else { subScore += got; subMax += per; }

      if (!byType[label]) byType[label] = { got: 0, max: 0, n: 0 };
      byType[label].got += got;
      byType[label].max += per;
      byType[label].n++;
    });

    const totalScore = objScore + subScore;
    const maxScore = objMax + subMax;
    const pct = maxScore > 0 ? Math.round((totalScore / maxScore) * 100) : 0;
    const pass = maxScore > 0 && (totalScore / maxScore) >= 0.6;

    return {
      totalScore: totalScore,
      maxScore: maxScore,
      pct: pct,
      pass: pass,
      objScore: objScore,
      objMax: objMax,
      subScore: subScore,
      subMax: subMax,
      byType: byType
    };
  }

  return {
    TYPE_WEIGHTS: TYPE_WEIGHTS,
    TYPE_LABELS: TYPE_LABELS,
    PRESETS: PRESETS,
    getPreset: getPreset,
    weightOf: weightOf,
    labelOf: labelOf,
    buildPaper: buildPaper,
    buildDisplayOptions: buildDisplayOptions,
    mapOrigKeysToDisplay: mapOrigKeysToDisplay,
    restoreDisplayOptions: restoreDisplayOptions,
    projectQuestionForDisplay: projectQuestionForDisplay,
    scoreSummary: scoreSummary
  };
});
