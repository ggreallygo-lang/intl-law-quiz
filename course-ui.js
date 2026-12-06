/*
 * course-ui.js — 通用多课程概念精讲与学习编排适配器
 *
 * 替代原单一课程 ai-finance-ui.js：
 *   1. 支持注册表内全部主修课（CS/AI）与拓展课（AI 财务）；
 *   2. 已读进度按 courseId 用真实 Set 持久化（不再 Math.max 跳读覆盖）；
 *   3. 每次打开精讲页实时从 DB.listQuestions(bank.id) 拉题，用户编辑立即可见；
 *   4. 修复「精讲模块 → 练本模块 → 返回」面包屑，返回到原模块正文而不是丢失定位；
 *   5. 对暂未生成题目的主修大纲提供清晰的「课程路线图 + 一键导入 Gemini 批次」视图。
 */
(function (root) {
  'use strict';

  let controller = null;
  let activeBank = null;
  let activeCourse = null;
  let openLesson = null;
  let lessonReading = false;
  const courseBankIds = new Map(); // courseId -> actual bankId in IndexedDB

  function esc(s) {
    if (root.RichText && typeof root.RichText.esc === 'function') return root.RichText.esc(s);
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function view() {
    return document.getElementById('view-ai-lessons');
  }

  function isCourse(bank) {
    return !!(root.CoursesRegistry && root.CoursesRegistry.byBank(bank));
  }

  function readStorageKey(courseId) {
    return 'course-read-set-' + courseId;
  }

  function loadReadSet(courseId) {
    const out = new Set();
    try {
      const raw = localStorage.getItem(readStorageKey(courseId));
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) arr.forEach(id => { if (id) out.add(String(id)); });
      } else if (courseId === 'ai-finance-120-v1') {
        // 兼容迁移旧版单数值阅读进度（若用户曾读过旧版，仅迁入不丢失已有记录）
        // v63：按 courseId 从注册表取课程，不能依赖 activeCourse——否则切到 CS 课时
        // 会把当前 CS 课程的模块 ID 误迁给财务课
        const legacy = Number(localStorage.getItem('ai-finance-lesson-progress') || 0);
        const finCourse = root.CoursesRegistry && root.CoursesRegistry.byCourseId
          ? root.CoursesRegistry.byCourseId('ai-finance-120-v1')
          : null;
        if (legacy > 0 && finCourse && Array.isArray(finCourse.lessons)) {
          finCourse.lessons.slice(0, legacy).forEach(l => out.add(l.id));
          saveReadSet(courseId, out);
        }
      }
    } catch (_) {}
    return out;
  }

  function saveReadSet(courseId, set) {
    try {
      localStorage.setItem(readStorageKey(courseId), JSON.stringify(Array.from(set)));
    } catch (_) {}
    // v63：把全部课程的已读集合镜像写入 IndexedDB meta，跨设备备份不丢进度
    // 重入期间（collectAllReadSets 正在汇总）绝不写——否则会把空对象 {} 灌进 DB
    if (collectingReadSets) return;
    try {
      if (root.DB && typeof root.DB.setMeta === 'function') {
        root.DB.setMeta('course-read-sets', collectAllReadSets()).catch(() => {});
      }
    } catch (_) {}
  }

  // ---------- v63：15 分钟实战打卡 + 已读进度的 localStorage / DB.meta 双写 ----------
  const LAB_STORAGE_KEY = 'lexa_lab_checks_v1';
  const READ_SETS_META_KEY = 'course-read-sets';

  // 汇总全部内置课程的已读集合（供 DB.meta 镜像与跨设备同步）
  let collectingReadSets = false;
  function collectAllReadSets() {
    const out = {};
    if (collectingReadSets) return out;   // 防重入：loadReadSet 的旧版迁移会回调 saveReadSet
    collectingReadSets = true;
    try {
      const courses = root.CoursesRegistry ? root.CoursesRegistry.all() : [];
      courses.forEach(c => {
        const cid = c && c.bank && (c.bank.courseId || c.bank.id);
        if (!cid) return;
        const set = loadReadSet(cid);
        if (set.size) out[cid] = Array.from(set);
      });
    } catch (_) {}
    finally { collectingReadSets = false; }   // 异常路径也必须释放锁，否则后续永久失效
    return out;
  }

  function loadLabChecks() {
    try {
      const raw = localStorage.getItem(LAB_STORAGE_KEY);
      if (!raw) return {};
      const obj = JSON.parse(raw);
      return (obj && typeof obj === 'object') ? obj : {};
    } catch (_) { return {}; }
  }

  function saveLabChecks(map) {
    try { localStorage.setItem(LAB_STORAGE_KEY, JSON.stringify(map || {})); } catch (_) {}
    try {
      if (root.DB && typeof root.DB.setMeta === 'function') {
        root.DB.setMeta('lab-checks', map || {}).catch(() => {});
      }
    } catch (_) {}
  }

  // 清空本机全部内置课程的已读集合与实战打卡（仅覆盖恢复时用）
  function clearLocalProgress() {
    try { localStorage.removeItem(LAB_STORAGE_KEY); } catch (_) {}
    // v63.1.2：必须一并清掉旧版单数值阅读进度键。否则覆盖恢复干净备份后，
    // renderHome → renderRoadmapCard → loadReadSet('ai-finance-120-v1') 因 raw 为 null
    // 会掉进旧版迁移分支，把残留数值复活成已读模块并 saveReadSet 反写回刚覆盖干净的 DB
    try { localStorage.removeItem('ai-finance-lesson-progress'); } catch (_) {}
    try {
      const courses = root.CoursesRegistry ? root.CoursesRegistry.all() : [];
      courses.forEach(c => {
        const cid = c && c.bank && (c.bank.courseId || c.bank.id);
        if (cid) { try { localStorage.removeItem(readStorageKey(cid)); } catch (_) {} }
      });
    } catch (_) {}
    // 兜底：扫掉所有 course-read-set- 前缀键（含已从注册表移除的旧课程）
    try {
      const stale = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.indexOf('course-read-set-') === 0) stale.push(k);
      }
      stale.forEach(k => { try { localStorage.removeItem(k); } catch (_) {} });
    } catch (_) {}
  }

  /**
   * 启动或恢复备份后调用。
   *   - 默认（合并恢复 / 启动）：DB.meta 与本机 localStorage 取并集后双写，不丢进度。
   *   - { overwrite: true }（覆盖恢复）：先清空本机 localStorage，再单向从 DB.meta 回填，
   *     绝不把本机旧数据反写回 DB——否则「覆盖恢复」对打卡与已读完全失效。
   */
  async function syncMetaFromDB(opts) {
    if (!root.DB || typeof root.DB.getMeta !== 'function') return false;
    const overwrite = !!(opts && opts.overwrite);
    try {
      const dbLabs = (await root.DB.getMeta('lab-checks')) || {};
      const dbReads = (await root.DB.getMeta(READ_SETS_META_KEY)) || {};

      if (overwrite) {
        clearLocalProgress();
        // 单向回填：DB → localStorage，不调用 saveLabChecks / saveReadSet（会反写 DB）
        const labs = (dbLabs && typeof dbLabs === 'object') ? dbLabs : {};
        try { localStorage.setItem(LAB_STORAGE_KEY, JSON.stringify(labs)); } catch (_) {}
        Object.keys(dbReads || {}).forEach(cid => {
          const arr = Array.isArray(dbReads[cid]) ? dbReads[cid] : [];
          try { localStorage.setItem(readStorageKey(cid), JSON.stringify(arr.map(String))); } catch (_) {}
        });
        return true;
      }

      // 1) 实战打卡（按 updatedAt 取新；时间戳相等时已勾优先）
      const localLabs = loadLabChecks();
      const mergedLabs = Object.assign({}, localLabs);
      Object.keys(dbLabs || {}).forEach(k => {
        const v = dbLabs[k];
        const cur = mergedLabs[k];
        if (!cur) { mergedLabs[k] = v; return; }
        const vTs = (v && v.updatedAt) || 0;
        const cTs = (cur && cur.updatedAt) || 0;
        if (vTs > cTs || (vTs === cTs && v && v.done)) mergedLabs[k] = v;
      });
      saveLabChecks(mergedLabs);

      // 2) 精讲已读集合（按课程取并集，绝不覆盖丢失）
      Object.keys(dbReads || {}).forEach(cid => {
        const arr = Array.isArray(dbReads[cid]) ? dbReads[cid] : [];
        if (!arr.length) return;
        const merged = loadReadSet(cid);
        arr.forEach(id => { if (id) merged.add(String(id)); });
        try { localStorage.setItem(readStorageKey(cid), JSON.stringify(Array.from(merged))); } catch (_) {}
      });
      try {
        await root.DB.setMeta(READ_SETS_META_KEY, collectAllReadSets());
      } catch (_) {}
      return true;
    } catch (_) { return false; }
  }

  function moduleMetaOf(courseKey, lessonId) {
    const LR = root.LearningRoadmap;
    if (!LR) return { priority: 'P1', scopeTip: '', resources: [], labs: [] };
    return LR.getModuleMeta(courseKey, lessonId);
  }

  function priorityShort(priority) {
    const LR = root.LearningRoadmap;
    if (!LR) return priority || 'P1';
    return LR.getPriorityInfo(priority).short;
  }

  function doneLabCount(labs) {
    const checks = loadLabChecks();
    return (labs || []).filter(l => checks[l.id] && checks[l.id].done).length;
  }

  function playSfx(fn) {
    try {
      if (root.SFX && typeof root.SFX[fn] === 'function') root.SFX[fn]();
    } catch (_) {}
  }

  function matchLessonQuestions(lesson, questions) {
    if (!lesson || !Array.isArray(questions)) return [];
    if (Array.isArray(lesson.questionIds) && lesson.questionIds.length > 0) {
      const idSet = new Set(lesson.questionIds);
      return questions.filter(q => idSet.has(q.id) || (q.builtinQuestionId && idSet.has(q.builtinQuestionId)));
    }
    const cats = new Set(lesson.categories || []);
    return questions.filter(q => q.lessonId === lesson.id || cats.has(q.chapter));
  }

  function findCourseBankFromList(course, banks) {
    if (!course || !Array.isArray(banks)) return null;
    const cid = course.bank.courseId || course.bank.id;
    return banks.find(b => b && (
      b.courseId === cid ||
      b.builtinVersion === course.version ||
      (b.id === course.bank.id && b.builtin)
    )) || null;
  }

  async function install() {
    if (!root.CoursesRegistry || !root.DB) return [];
    const list = root.CoursesRegistry.all();
    const results = await DB.syncBuiltinCourses(list);
    results.forEach(r => {
      if (r && r.courseId && r.bankId) courseBankIds.set(r.courseId, r.bankId);
    });
    return results;
  }

  function bind(appController) {
    controller = appController;
    const entry = document.getElementById('aiLessonEntry');
    if (entry) {
      entry.onclick = () => {
        const curBank = controller && controller.getCurrentBank ? controller.getCurrentBank() : null;
        if (curBank) open(curBank);
      };
    }
  }

  function goBackToBank() {
    lessonReading = false;
    openLesson = null;
    if (controller && activeBank) controller.backToBank(activeBank.id);
    else if (controller && controller.openHome) controller.openHome();
  }

  function back() {
    if (openLesson && activeBank) {
      open(activeBank);
    } else if (activeBank) {
      goBackToBank();
    } else if (controller && controller.openHome) {
      lessonReading = false;
      controller.openHome();
    }
  }

  function openPendingSyllabus(course) {
    if (!course) return;
    activeCourse = course;
    activeBank = null;
    openLesson = null;
    lessonReading = true;
    const titleEl = document.getElementById('title');
    if (titleEl) titleEl.textContent = course.bank.name;

    view().innerHTML =
      '<div class="ai-course-intro">' +
      '<span class="ai-eyebrow">主修课程路线图 · 待导入内容</span>' +
      '<h2>' + esc(course.bank.name) + '</h2>' +
      '<p>' + esc(course.bank.subtitle || '6 个实战工程模块，已就绪待接入学习内容与配套练习。') + '</p>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">' +
      '<button class="btn" id="courseImportBatch">📥 导入 Gemini 批次 (.md) ›</button>' +
      '<button class="btn secondary" id="coursePendingHome">返回首页</button>' +
      '</div></div>' +
      '<div class="ai-lesson-list">' + (course.lessons || []).map(lesson =>
        '<div class="ai-lesson-card ai-lesson-pending">' +
        '<span class="ai-lesson-number">' + ('0' + lesson.number).slice(-2) + '</span>' +
        '<span class="ai-lesson-copy"><b>' + esc(lesson.title) + '</b><small>' + esc(lesson.summary || '等待导入本模块精讲与配套题') + '</small></span>' +
        '<span class="ai-arrow" style="font-size:12px">待导入</span></div>'
      ).join('') + '</div>';

    const impBtn = document.getElementById('courseImportBatch');
    if (impBtn && controller && controller.openImport) {
      impBtn.onclick = () => controller.openImport();
    }
    const homeBtn = document.getElementById('coursePendingHome');
    if (homeBtn) homeBtn.onclick = () => { if (controller && controller.openHome) controller.openHome(); };

    if (controller) controller.showLessons('‹ 首页');
    window.scrollTo({ top: 0 });
  }

  async function open(bank) {
    if (!bank) return;
    const course = root.CoursesRegistry ? root.CoursesRegistry.byBank(bank) : null;
    if (!course) return;
    activeBank = bank;
    activeCourse = course;
    openLesson = null;
    lessonReading = true;

    const courseKey = course.bank.courseId || course.bank.id;
    const questions = await DB.listQuestions(bank.id);
    if (!questions.length) {
      openPendingSyllabus(course);
      return;
    }

    const titleEl = document.getElementById('title');
    if (titleEl) titleEl.textContent = bank.name + ' · 概念精讲';

    const readSet = loadReadSet(courseKey);
    const validLessonIds = new Set((course.lessons || []).map(l => l.id));
    const readCount = Array.from(readSet).filter(id => validLessonIds.has(id)).length;
    const basics = questions.filter(q => q.level === '基础' || q.level === '了解');
    const starterPool = basics.length ? basics : questions;
    const isSecondary = bank.tier === 'secondary';

    view().innerHTML =
      '<div class="ai-course-intro">' +
      '<span class="ai-eyebrow">' + (isSecondary ? '拓展专题 · 先学原理再做题' : '主修课程 · 先建立系统直觉') + '</span>' +
      '<h2>先弄懂，再做对。</h2>' +
      '<p>' + (course.lessons || []).length + ' 个模块精讲 + ' + questions.length + ' 道配套练习' +
      (basics.length ? '（含 ' + basics.length + ' 道基础概念题）' : '') + '。先按自己的节奏阅读，再点每模块底部直接巩固。</p>' +
      '<button class="btn" id="aiBasics">从 ' + starterPool.length + ' 道' + (basics.length ? '基础题' : '入门题') + '开始 ›</button>' +
      '</div>' +
      '<div class="ai-reading-progress"><span>概念精讲阅读进度</span><b>' + readCount + ' / ' + (course.lessons || []).length + '</b></div>' +
      '<div class="ai-lesson-list">' + (course.lessons || []).map(lesson => {
        const matched = matchLessonQuestions(lesson, questions);
        const isDone = readSet.has(lesson.id);
        // v63：优先级徽标 + 防死磕降噪 + 15 分钟实操打卡进度
        const meta = moduleMetaOf(courseKey, lesson.id);
        const isP2 = meta.priority === 'P2';
        const labs = meta.labs || [];
        const doneLabs = doneLabCount(labs);
        return '<button class="ai-lesson-card' + (isDone ? ' is-read' : '') + (isP2 ? ' is-p2' : '') + '" data-lesson="' + esc(lesson.id) + '">' +
          '<span class="ai-lesson-number">' + ('0' + lesson.number).slice(-2) + '</span>' +
          '<span class="ai-lesson-copy"><b>' + esc(lesson.title) +
          '<span class="prio-pill prio-' + esc(String(meta.priority || 'P1').toLowerCase()) + '">' + esc(priorityShort(meta.priority)) + '</span></b><small>' +
          matched.length + ' 道配套题 · ' + (isDone ? '已阅读 ✔' : '点击阅读精讲') +
          (labs.length ? ' · 实操 ' + doneLabs + '/' + labs.length : '') +
          (isP2 ? ' · 选修延后' : '') +
          '</small></span><span class="ai-arrow">›</span></button>';
      }).join('') + '</div>' +
      (isSecondary ? '<div class="ai-course-note">本课为 AI 财务拓展专题；主修内容聚焦通用计算机工程与 AI 系统架构。</div>' : '');

    document.getElementById('aiBasics').onclick = () => {
      lessonReading = false;
      controller.practice(starterPool, {
        title: bank.name + ' · 基础巩固',
        order: 'seq',
        returnTo: { kind: 'lessons', bankId: bank.id }
      });
    };
    view().querySelectorAll('[data-lesson]').forEach(btn => {
      btn.onclick = () => read(bank, btn.dataset.lesson);
    });
    if (controller) controller.showLessons('‹ 题库');
    window.scrollTo({ top: 0 });
  }

  async function read(bank, lessonId) {
    const course = root.CoursesRegistry ? root.CoursesRegistry.byBank(bank) : null;
    if (!course) return;
    const lesson = (course.lessons || []).find(l => l.id === lessonId);
    if (!lesson) return;

    activeBank = bank;
    activeCourse = course;
    openLesson = lesson;
    lessonReading = true;

    const courseKey = course.bank.courseId || course.bank.id;
    const readSet = loadReadSet(courseKey);
    readSet.add(lesson.id);
    saveReadSet(courseKey, readSet);

    const titleEl = document.getElementById('title');
    if (titleEl) titleEl.textContent = '模块 ' + lesson.number + ' · 概念精讲';

    const questions = await DB.listQuestions(bank.id);
    const related = matchLessonQuestions(lesson, questions);

    // v63：优先级元数据 / 学习边界 / 外部直达 / 15 分钟实战打卡
    const meta = moduleMetaOf(courseKey, lesson.id);
    const resources = meta.resources || [];
    const labs = meta.labs || [];
    const labChecks = loadLabChecks();
    const doneN = labs.filter(l => labChecks[l.id] && labChecks[l.id].done).length;
    const lessons = course.lessons || [];
    const idx = lessons.findIndex(l => l.id === lesson.id);
    const nextLesson = idx >= 0 && idx + 1 < lessons.length ? lessons[idx + 1] : null;

    view().innerHTML =
      '<div class="ai-reading-toolbar">' +
      '<button class="btn secondary" id="aiAllLessons">‹ 全部模块</button>' +
      '<span class="prio-pill prio-' + esc(String(meta.priority || 'P1').toLowerCase()) + '">' + esc(priorityShort(meta.priority)) + '</span>' +
      '<span>' + lesson.number + ' / ' + lessons.length + '</span>' +
      '</div>' +
      (meta.scopeTip ? '<div class="scope-tip">💡 <b>学习边界：</b>' + esc(meta.scopeTip) + '</div>' : '') +
      (resources.length
        ? '<div class="ext-res-card">' +
          '<div class="ext-res-head">🧭 外部免费中文直达实操（不造轮子）</div>' +
          '<div class="ext-res-list">' +
          resources.map(r =>
            '<a class="ext-res-item" href="' + esc(r.url) + '" target="_blank" rel="noopener noreferrer">' +
            '<span class="ext-res-title">' + esc(r.title) + ' ↗</span>' +
            '<span class="ext-res-tip">' + esc(r.tip) + '</span>' +
            '</a>'
          ).join('') +
          '</div></div>'
        : '') +
      '<article class="ai-article">' + (lesson.markdown ? root.MarkdownLite.render(lesson.markdown) : '<p class="muted">本模块精讲正文待导入。</p>') + '</article>' +
      (labs.length
        ? '<div class="lab-card" id="lessonLabCard">' +
          '<div class="lab-head"><span>🛠️ 15 分钟本地实战打卡</span><b id="labCountBadge">' + doneN + ' / ' + labs.length + '</b></div>' +
          '<div class="lab-list">' +
          labs.map(lab => {
            const isDone = !!(labChecks[lab.id] && labChecks[lab.id].done);
            return '<label class="lab-item' + (isDone ? ' is-done' : '') + '">' +
              '<input type="checkbox" data-lab-id="' + esc(lab.id) + '"' + (isDone ? ' checked' : '') + ' />' +
              '<span>' + esc(lab.text) + '</span></label>';
          }).join('') +
          '</div></div>'
        : '') +
      '<div class="ai-related"><h3>学完练一练</h3>' +
      '<p>本模块配套 ' + related.length + ' 题 · 作答后即时看解析与排查要点</p>' +
      '<button class="btn" id="aiPracticeLesson" ' + (related.length ? '' : 'disabled') + '>练本模块 ' + related.length + ' 题 ›</button>' +
      (nextLesson ? '<button class="btn secondary" id="aiNextLesson" style="margin-top:8px">下一模块 ›</button>' : '') +
      '</div>';

    document.getElementById('aiAllLessons').onclick = () => open(bank);
    // v63：打卡勾选即时反馈 + 双写持久化
    const labCard = document.getElementById('lessonLabCard');
    if (labCard) {
      labCard.querySelectorAll('input[data-lab-id]').forEach(box => {
        box.onchange = () => {
          const id = box.dataset.labId;
          const map = loadLabChecks();
          map[id] = { done: !!box.checked, updatedAt: Date.now() };
          saveLabChecks(map);
          const item = box.closest('.lab-item');
          if (item) item.classList.toggle('is-done', !!box.checked);
          const badge = document.getElementById('labCountBadge');
          if (badge) {
            const n = labs.filter(l => map[l.id] && map[l.id].done).length;
            badge.textContent = n + ' / ' + labs.length;
          }
          playSfx(box.checked ? 'right' : 'neutral');
        };
      });
    }
    const nextBtn = document.getElementById('aiNextLesson');
    if (nextBtn && nextLesson) nextBtn.onclick = () => read(bank, nextLesson.id);
    const practiceBtn = document.getElementById('aiPracticeLesson');
    if (related.length && practiceBtn) {
      practiceBtn.onclick = () => {
        lessonReading = false;
        controller.practice(related, {
          title: '模块 ' + lesson.number + ' · 配套练习',
          order: 'seq',
          returnTo: { kind: 'lesson', bankId: bank.id, lessonId: lesson.id }
        });
      };
    }

    if (controller) controller.showLessons('‹ 全部模块');
    window.scrollTo({ top: 0 });
  }

  async function resumeReturnTo(ret) {
    if (!ret) return false;
    const bank = ret.bankId ? await DB.getBank(ret.bankId) : activeBank;
    if (!bank) return false;
    if (ret.kind === 'lesson' && ret.lessonId) {
      await read(bank, ret.lessonId);
      return true;
    }
    if (ret.kind === 'lessons') {
      await open(bank);
      return true;
    }
    return false;
  }

  root.CourseUI = {
    install: install,
    bind: bind,
    open: open,
    read: read,
    openPendingSyllabus: openPendingSyllabus,
    resumeReturnTo: resumeReturnTo,
    back: back,
    isCourse: isCourse,
    findCourseBankFromList: findCourseBankFromList,
    matchLessonQuestions: matchLessonQuestions,
    loadReadSet: loadReadSet,
    loadLabChecks: loadLabChecks,
    syncMetaFromDB: syncMetaFromDB,
    isReading: () => lessonReading
  };
})(typeof self !== 'undefined' ? self : this);
