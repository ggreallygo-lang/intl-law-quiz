/* AI 财务课程：概念学习及与原刷题控制器的窄接口。 */
(function (root) {
  'use strict';
  const COURSE_ID = 'ai-finance-120-v1';
  const COURSE_VERSION = 'ai-finance-120-v1';
  let courseBankId = null;
  let courseQuestions = [];
  let openLesson = null;
  let controller = null;
  let lessonReading = false;

  function data() {
    if (!root.AIFinance) throw new Error('AI 财务课程资源未加载');
    return root.AIFinance;
  }
  function isCourse(bank) {
    return !!(bank && (bank.id === courseBankId || bank.builtinVersion === COURSE_VERSION ||
      (bank.id === COURSE_ID && bank.builtin)));
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function view() { return document.getElementById('view-ai-lessons'); }
  function goBack() {
    lessonReading = false;
    if (controller && courseBankId) controller.backToBank(courseBankId);
  }
  function back() { if (openLesson) open(); else goBack(); }
  function bindBack(label) {
    if (controller) controller.showLessons(label || '‹ 题库');
  }

  async function install() {
    if (!root.AIFinance || !root.DB) return null;
    const result = await DB.ensureBuiltinCourse(data());
    courseBankId = result.bankId;
    courseQuestions = await DB.listQuestions(courseBankId);
    const bank = await DB.getBank(courseBankId);
    if (!bank || !courseQuestions.length) throw new Error('AI 财务课程导入后仍为空');
    if (!Array.isArray(bank.outline) || !bank.outline.length) await DB.getOutline(courseBankId);
    return result;
  }

  function open() {
    const d = data();
    if (!courseQuestions.length) return;
    openLesson = null;
    lessonReading = true;
    document.getElementById('title').textContent = 'AI 财务 · 概念精讲';
    const progress = Number(localStorage.getItem('ai-finance-lesson-progress') || 0);
    const basics = courseQuestions.filter(q => q.level === '了解');
    view().innerHTML =
      '<div class="ai-course-intro"><span class="ai-eyebrow">第一阶段 · 基础概念</span>' +
      '<h2>先弄懂，再做对。</h2><p>8 个模块精讲 + 24 道了解级基础题。先按自己的节奏学，再进入完整题库巩固。</p>' +
      '<button class="btn" id="aiBasics">从 24 道基础题开始 ›</button></div>' +
      '<div class="ai-reading-progress"><span>概念阅读进度</span><b>' + Math.min(progress, d.lessons.length) + ' / ' + d.lessons.length + '</b></div>' +
      '<div class="ai-lesson-list">' + d.lessons.map(lesson => {
        const count = courseQuestions.filter(q => lesson.categories.includes(q.chapter)).length;
        return '<button class="ai-lesson-card" data-lesson="' + esc(lesson.id) + '">' +
          '<span class="ai-lesson-number">' + ('0' + lesson.number).slice(-2) + '</span>' +
          '<span class="ai-lesson-copy"><b>' + esc(lesson.title) + '</b><small>' + count + ' 道相关题 · 原文精讲</small></span><span class="ai-arrow">›</span></button>';
      }).join('') + '</div>' +
      '<div class="ai-course-note">课程只保留知识学习与题库；面试话术、简历项目和求职训练未加入。</div>';
    document.getElementById('aiBasics').onclick = () => {
      lessonReading = false;
      controller.practice(basics, { title: 'AI 财务 · 基础概念', order: 'seq' });
    };
    view().querySelectorAll('[data-lesson]').forEach(button => {
      button.onclick = () => read(button.dataset.lesson);
    });
    bindBack('‹ 题库');
    window.scrollTo({ top: 0 });
  }

  function read(id) {
    const d = data();
    const lesson = d.lessons.find(l => l.id === id);
    if (!lesson) return;
    openLesson = lesson;
    lessonReading = true;
    const index = d.lessons.indexOf(lesson);
    localStorage.setItem('ai-finance-lesson-progress', String(Math.max(index + 1,
      Number(localStorage.getItem('ai-finance-lesson-progress') || 0))));
    document.getElementById('title').textContent = '模块 ' + lesson.number + ' · 概念精讲';
    const related = courseQuestions.filter(q => lesson.categories.includes(q.chapter));
    view().innerHTML =
      '<div class="ai-reading-toolbar"><button class="btn secondary" id="aiAllLessons">‹ 全部模块</button>' +
      '<span>' + lesson.number + ' / ' + d.lessons.length + '</span></div>' +
      '<article class="ai-article">' + root.MarkdownLite.render(lesson.markdown) + '</article>' +
      '<div class="ai-related"><h3>学完练一练</h3><p>本模块相关 ' + related.length + ' 题 · 提交后立即看答案与实务解析</p>' +
      '<button class="btn" id="aiPracticeLesson" ' + (related.length ? '' : 'disabled') + '>练本模块 ' + related.length + ' 题 ›</button></div>';
    document.getElementById('aiAllLessons').onclick = open;
    const practice = document.getElementById('aiPracticeLesson');
    if (related.length) practice.onclick = () => {
      lessonReading = false;
      controller.practice(related, { title: '模块 ' + lesson.number + ' · 对应练习', order: 'seq' });
    };
    bindBack('‹ 全部模块');
    window.scrollTo({ top: 0 });
  }

  function bind(appController) {
    controller = appController;
    const entry = document.getElementById('aiLessonEntry');
    if (entry) entry.onclick = open;
  }

  root.AIFinanceUI = {
    install: install, bind: bind, open: open, back: back, isCourse: isCourse,
    isReading: () => lessonReading, getBankId: () => courseBankId,
    getQuestions: () => courseQuestions.slice()
  };
})(typeof self !== 'undefined' ? self : this);
