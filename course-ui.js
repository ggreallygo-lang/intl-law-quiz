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
        const legacy = Number(localStorage.getItem('ai-finance-lesson-progress') || 0);
        if (legacy > 0 && activeCourse && Array.isArray(activeCourse.lessons)) {
          activeCourse.lessons.slice(0, legacy).forEach(l => out.add(l.id));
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
        return '<button class="ai-lesson-card' + (isDone ? ' is-read' : '') + '" data-lesson="' + esc(lesson.id) + '">' +
          '<span class="ai-lesson-number">' + ('0' + lesson.number).slice(-2) + '</span>' +
          '<span class="ai-lesson-copy"><b>' + esc(lesson.title) + '</b><small>' +
          matched.length + ' 道配套题 · ' + (isDone ? '已阅读 ✔' : '点击阅读精讲') +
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

    view().innerHTML =
      '<div class="ai-reading-toolbar">' +
      '<button class="btn secondary" id="aiAllLessons">‹ 全部模块</button>' +
      '<span>' + lesson.number + ' / ' + (course.lessons || []).length + '</span>' +
      '</div>' +
      '<article class="ai-article">' + (lesson.markdown ? root.MarkdownLite.render(lesson.markdown) : '<p class="muted">本模块精讲正文待导入。</p>') + '</article>' +
      '<div class="ai-related"><h3>学完练一练</h3>' +
      '<p>本模块配套 ' + related.length + ' 题 · 作答后即时看解析与排查要点</p>' +
      '<button class="btn" id="aiPracticeLesson" ' + (related.length ? '' : 'disabled') + '>练本模块 ' + related.length + ' 题 ›</button>' +
      '</div>';

    document.getElementById('aiAllLessons').onclick = () => open(bank);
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
    isReading: () => lessonReading
  };
})(typeof self !== 'undefined' ? self : this);
