/* app.js — 卡片题库 主控制器 */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  // v22：iOS Safari 里元素要有 touchstart 监听 :active 才生效——全局挂一个空的，
  // 所有按钮的按压反馈在 iPhone 上就都有了（安卓本来就有，不受影响）
  document.addEventListener('touchstart', function () {}, { passive: true });
  // v22：首次手势预热音频引擎（iOS 自动播放策略），之后程序触发的音（考试告警）才出得了声
  document.addEventListener('pointerdown', function () {
    if (window.SFX) SFX.warm();
    if (window.BGM) BGM.resume();   // v28：背景音乐开着时借首次手势起播（iOS 策略）
  }, { once: true, passive: true });
  const TYPE_LABEL = {
    single: '单选题', multiple: '多选题', judge: '判断题',
    term: '名词解释', fill: '填空题', essay: '简答题'
  };
  // v21：模式名（模式卡片选中态 / 练习范围条 / 开始按钮共用）
  const MODE_LABEL = { memorize: '🃏 背题', practice: '✍️ 刷题', exam: '⏱️ 考试' };

  // pool = 当前练习范围内的题目（全库或按章节筛出的子集）
  const S = { bank: null, questions: [], pool: [], outline: [], selectedChapter: null, back: 'home', pendingMode: null, cleaned: null };

  // ---------- 兼容性兜底 ----------
  // padStart 是 ES2017，老安卓 WebView（Chrome < 57）没有；这里自带一份，不依赖原型方法
  function pad2(n) { n = String(n); return n.length >= 2 ? n : '0' + n; }
  // v21：用时格式化 mm:ss（满 1 小时 h:mm:ss）
  function fmtElapsed(ms) {
    const s = Math.max(0, Math.floor((ms || 0) / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
    return h > 0 ? h + ':' + pad2(m) + ':' + pad2(ss) : pad2(m) + ':' + pad2(ss);
  }
  // v21：模式计时器统一管理——离开学习页 / 结束 / 重开都要停，否则 interval 泄漏
  function stopTimer(h) { if (h && h.timer) { clearInterval(h.timer); h.timer = null; } }
  function startTimerChip(holder) {
    // holder: prac / mem；每秒刷新 #mtTimer（元素随题目重渲重建，按 id 找）
    if (!holder || holder.timer) return;
    holder.timer = setInterval(() => {
      const el = $('#mtTimer');
      if (el && holder.startAt) el.textContent = '⏱ ' + fmtElapsed(Date.now() - holder.startAt);
    }, 1000);
  }

  // ---------- 全局错误兜底 ----------
  // 目标：任何未捕获异常都不许变成「白屏且无任何提示」。
  // 设计：顶部常驻横幅（不是 toast——toast 会自动消失，错误信息必须能看清、能关掉）。
  const ERR_SEEN = {};
  let errShown = 0;
  function reportErr(where, err) {
    try {
      const raw = (err && err.message) || (err && err.reason && err.reason.message) || String(err);
      const msg = String(raw).slice(0, 140);
      const key = where + '|' + msg;
      if (ERR_SEEN[key]) return;          // 同一错误只提示一次
      ERR_SEEN[key] = 1;
      if (++errShown > 3) return;         // 最多 3 条，防止连环报错刷屏
      const bar = $('#crashbar');
      if (!bar) return;
      const row = document.createElement('div');
      row.className = 'crash-row';
      const span = document.createElement('span');
      span.textContent = '⚠️ ' + where + '：' + msg;
      const x = document.createElement('button');
      x.className = 'crash-x'; x.type = 'button'; x.textContent = '✕';
      x.onclick = () => { row.parentNode && row.parentNode.removeChild(row); if (!bar.children.length) bar.classList.add('hidden'); };
      row.appendChild(span); row.appendChild(x);
      bar.appendChild(row);
      bar.classList.remove('hidden');
    } catch (e) { /* 兜底本身绝不能再抛，否则会掩盖原始错误 */ }
    try { console.error('[卡片题库]', where, err); } catch (e) {}
  }
  window.addEventListener('error', (e) => reportErr('运行出错', e.error || e.message));
  window.addEventListener('unhandledrejection', (e) => reportErr('操作未完成', e.reason));

  /** 包住 async 调用：统一兜住未捕获的 Promise 异常，避免静默失败 */
  function safe(promise, where) {
    return Promise.resolve(promise).catch(err => { reportErr(where, err); return null; });
  }

  // ---------- 工具 ----------
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  function rt(s) {
    return (window.RichText && typeof RichText.render === 'function') ? RichText.render(s) : esc(s);
  }
  function rti(s) {
    return (window.RichText && typeof RichText.renderInline === 'function') ? RichText.renderInline(s) : esc(s);
  }
  function isOptShuffleOn() {
    const v = localStorage.getItem('opt-shuffle');
    return v === null ? true : v === '1';
  }
  function curBankDomain(q) {
    if (q && q.domain) return q.domain;
    if (S.bank && S.bank.domain) return S.bank.domain;
    if ((q && q.bankId === 'ai-finance-120-v1') || (S.bank && S.bank.id === 'ai-finance-120-v1')) return 'finance';
    return 'cs-ai';
  }
  function shuffle(a) {
    a = a.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  let toastTimer;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
  }
  // 记录当前视图：离开「学习页」时要清理定时器，
  // 否则考试倒计时会在已经切走的页面上触发交卷，把结果渲染到错误的视图里
  let curView = null;
  function showView(name) {
    if (curView === 'study' && name !== 'study') cleanupStudy();
    if (name !== 'study') $('#view-study').classList.remove('practice-view', 'has-save-error');
    curView = name;
    ['home', 'bank', 'study', 'wrong', 'ai-lessons'].forEach(v => $('#view-' + v).classList.toggle('hidden', v !== name));
  }
  function cleanupStudy() {
    if (aiRequest) { aiRequest.abort(); aiRequest = null; }
    if (aiHelpRequest) { aiHelpRequest.abort(); aiHelpRequest = null; }
    practiceRender++;
    stopTimer(exam); stopTimer(prac); stopTimer(mem);   // v21：三个模式的计时器统一停
    if (mem && mem.keyHandler) { document.removeEventListener('keydown', mem.keyHandler); mem.keyHandler = null; }   // v32 A6
  }
  function setBack(target, label) {
    S.back = target;
    const b = $('#backBtn');
    b.classList.toggle('hidden', target === 'home');
    b.textContent = label || '‹ 返回';
  }

  // ---------- SM2 记忆曲线 ----------
  // v34.1：核心算法迁至 scheduler.js（纯函数、now/rand 注入，Node 可单测）。
  // 兼容层：app 内引用统一走 Scheduler；lastReviewed 由调用方补（调度器不碰时钟）。
  function sm2Apply(p, q) {
    const r = Scheduler.applyRating(p, q);          // SM-2 + Fuzz + due
    r.state.lastReviewed = Date.now();
    return r.state;
  }

  // ---------- 题库列表（首页：主修课程 + 折叠拓展/自定义区） ----------
  let expandSecondaryOnce = false;

  function renderBankCard(b, groupWin) {
    const div = document.createElement('div');
    const isPrimary = b.tier === 'primary';
    div.className = 'bank-card' + (isPrimary ? ' is-primary' : '');
    const importedAt = b.lastImportAt || b.createdAt || b.updatedAt;
    const date = importedAt ? new Date(importedAt).toLocaleDateString() : '内置';
    const inWindow = b.lastImportAt && (Date.now() - b.lastImportAt <= groupWin);
    const pill = isPrimary
      ? '<span class="tier-pill primary">主修</span>'
      : (b.tier === 'secondary' ? '<span class="tier-pill secondary">拓展</span>' : '<span class="tier-pill custom">自建</span>');
    div.innerHTML =
      `<span class="del" data-del="${esc(b.id)}">删除</span><span class="ren" data-ren="${esc(b.id)}">改名</span>` +
      `<div class="name">${esc(b.name)}${pill}${inWindow ? '<span class="merge-flag">⏳ 可并入</span>' : ''}</div>` +
      (b.subtitle ? `<div class="bank-sub">${esc(b.subtitle)}</div>` : '') +
      `<div class="meta">${b.count || 0} 题 · ${b.builtin ? '系统课程' : '导入于 ' + date}</div>`;
    div.addEventListener('click', (e) => {
      if (e.target.dataset.del) { e.stopPropagation(); confirmDelete(e.target.dataset.del, b.name); return; }
      if (e.target.dataset.ren) {
        e.stopPropagation();
        const name = prompt('给题库改个名字：', b.name);
        if (name == null) return;
        safe((async () => {
          const nb = await DB.renameBank(b.id, name);
          if (!nb) { toast('题库不存在了，刷新一下'); return; }
          toast('已改名：' + nb.name);
          await renderHome();
        })(), '改名失败');
        return;
      }
      openBank(b.id);
    });
    return div;
  }

  function renderPendingCourseCard(course) {
    const div = document.createElement('div');
    div.className = 'bank-card is-primary is-pending';
    div.innerHTML =
      `<div class="name">${esc(course.bank.name)}<span class="tier-pill pending">路线图就绪 · 待导入</span></div>` +
      (course.bank.subtitle ? `<div class="bank-sub">${esc(course.bank.subtitle)}</div>` : '') +
      `<div class="meta">${(course.lessons || []).length} 个精讲模块已定义 · 点击预览大纲或导入批次</div>`;
    div.onclick = () => { if (window.CourseUI) CourseUI.openPendingSyllabus(course); };
    return div;
  }

  async function renderHome() {
    const rawBanks = await DB.listBanks();
    const banks = rawBanks.map(b => DB.normalizeBankMetadata ? DB.normalizeBankMetadata(b) : b);
    safe(renderHomeStats(), '加载统计失败');
    safe(renderExamCard(), '加载考试计划失败');
    refreshResumeBar();
    safe(renderStudyReport(), '加载学习报告失败');
    // v63：首页第一屏的实战主线驾驶舱
    safe(renderRoadmapCard(), '加载实战主线失败');

    const list = $('#bankList');
    list.innerHTML = '';
    const groupWin = DB.IMPORT_GROUP_WINDOW || 10 * 60 * 1000;

    // 区分主修与拓展/自定义题库
    const primaryBanks = banks.filter(b => b.tier === 'primary');
    const secondaryBanks = banks.filter(b => b.tier !== 'primary');

    // 检查主修路线图中哪些暂未有题目入库（显示路线图引导卡片，不在 IDB 留空壳）
    let dismissedMap = {};
    try { dismissedMap = (await DB.getMeta('dismissed-builtins')) || {}; } catch (_) {}
    const presentCourseIds = new Set(primaryBanks.map(b => b.courseId || b.id));
    const pendingPrimary = (window.CoursesRegistry ? CoursesRegistry.primary() : [])
      .filter(c => {
        const cid = c.bank.courseId || c.bank.id;
        return !presentCourseIds.has(cid) && !dismissedMap[cid];
      });

    // 1. 顶部：主修核心课区
    const priHead = document.createElement('div');
    priHead.className = 'tier-head';
    priHead.innerHTML = '<span>🎓 主修系统课</span><span class="muted">计算机基础 + AI 工程主线</span>';
    list.appendChild(priHead);

    if (!primaryBanks.length && !pendingPrimary.length) {
      const emptyPri = document.createElement('div');
      emptyPri.className = 'empty';
      emptyPri.innerHTML = '主修课程已被隐藏<br><span class="muted">可在下方恢复内置课程，或直接导入 Markdown 题库</span>';
      list.appendChild(emptyPri);
    } else {
      primaryBanks.forEach(b => list.appendChild(renderBankCard(b, groupWin)));
      pendingPrimary.forEach(c => list.appendChild(renderPendingCourseCard(c)));
    }

    // 2. 下方：折叠的拓展与自建题库区（如 AI 财务实战 / 自定义导入）
    if (secondaryBanks.length) {
      if (expandSecondaryOnce) {
        try { localStorage.setItem('secondary-expanded', '1'); } catch (_) {}
        expandSecondaryOnce = false;
      }
      let isOpen = false;
      try { isOpen = localStorage.getItem('secondary-expanded') === '1'; } catch (_) {}

      const wrap = document.createElement('div');
      wrap.className = 'secondary-section';
      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.id = 'secToggle';
      toggleBtn.className = 'secondary-toggle';
      const syncBtnLabel = () => {
        toggleBtn.innerHTML = `<span>📦 拓展与自定义题库（${secondaryBanks.length}）</span><span>${isOpen ? '▾ 收起' : '▸ 展开'}</span>`;
      };
      syncBtnLabel();

      const secBody = document.createElement('div');
      secBody.className = 'secondary-list' + (isOpen ? '' : ' hidden');
      secondaryBanks.forEach(b => secBody.appendChild(renderBankCard(b, groupWin)));

      toggleBtn.onclick = () => {
        isOpen = !isOpen;
        secBody.classList.toggle('hidden', !isOpen);
        syncBtnLabel();
        try { localStorage.setItem('secondary-expanded', isOpen ? '1' : '0'); } catch (_) {}
      };
      wrap.appendChild(toggleBtn);
      wrap.appendChild(secBody);
      list.appendChild(wrap);
    }
  }

  // ---------- v63：实战主线驾驶舱 + 精讲直达 ----------
  // 从首页主线直达某模块精讲：必须先把 S.bank / S.questions 装好，
  // 否则精讲页底部的「练本模块」会因为 S.bank 为空而静默失效
  async function openCourseLesson(courseId, lessonId) {
    // 与 openBank 一致地清理进行中的考试与范围选择状态，避免残留状态渲染到错误视图
    if (exam) { saveExamDraft(); stopTimer(exam); exam = null; }
    S.selectedChapter = null;
    S.pendingMode = null;

    const rawBanks = await DB.listBanks();
    const banks = rawBanks.map(b => DB.normalizeBankMetadata ? DB.normalizeBankMetadata(b) : b);
    const bank = banks.find(b => b.courseId === courseId || b.id === courseId);
    if (!bank) { toast('该课程尚未入库或已被隐藏，可在设置中恢复内置课程'); return; }
    S.mixed = false;
    S.bank = bank;
    S.questions = await DB.listQuestions(bank.id);
    S.pool = S.questions.slice();
    S.outline = await DB.getOutline(bank.id);
    if (window.CourseUI) await CourseUI.read(bank, lessonId);
  }

  function roadmapNodeState(node, checks) {
    const readSet = (window.CourseUI && CourseUI.loadReadSet) ? CourseUI.loadReadSet(node.courseId) : new Set();
    const isRead = readSet.has(node.lessonId);
    const meta = window.LearningRoadmap.getModuleMeta(node.courseId, node.lessonId);
    const labs = meta.labs || [];
    let labDone = true;
    if (labs.length) {
      const ck = checks || {};
      labDone = labs.every(l => ck[l.id] && ck[l.id].done);
    }
    return { isRead: isRead, labDone: labDone, labs: labs, priority: meta.priority, full: isRead && labDone };
  }

  async function renderRoadmapCard() {
    const card = $('#roadmapCard');
    if (!card) return;
    // v63.1.2：守卫必须校验 calcTrackProgress 存在——该函数是 v63.1 才加进
    // learning-roadmap.js 的。非 SW 场景或 CDN 分层缓存下可能拿到新 app.js + 旧
    // learning-roadmap.js，直接调用会抛 TypeError；隐藏驾驶舱比显示错误进度更安全
    if (!window.LearningRoadmap || !window.CourseUI || !CourseUI.loadReadSet ||
        typeof LearningRoadmap.calcTrackProgress !== 'function') {
      card.classList.add('hidden');
      return;
    }

    // 打卡表只读一次，避免一次渲染做几十次 JSON.parse
    const labChecks = CourseUI.loadLabChecks() || {};
    const nodes = LearningRoadmap.getAllTrackNodes();
    const states = nodes.map(n => roadmapNodeState(n, labChecks));
    const total = nodes.length;
    const readN = states.filter(s => s.isRead).length;
    const labTotal = states.reduce((s, x) => s + x.labs.length, 0);
    const labN = states.reduce((s, x) => s + x.labs.filter(l => labChecks[l.id] && labChecks[l.id].done).length, 0);
    const nextIdx = states.findIndex(s => !s.full);
    const allDone = nextIdx < 0;
    const nextNode = allDone ? nodes[total - 1] : nodes[nextIdx];

    let curStageId = nextNode.stageId;
    try {
      const saved = localStorage.getItem('roadmap-stage');
      if (saved && LearningRoadmap.TRACK_STAGES.some(st => st.id === saved)) curStageId = saved;
    } catch (_) {}

    // 精讲条目与实操条目等权；全通关必须恰好 100%
    const pct = LearningRoadmap.calcTrackProgress(readN, total, labN, labTotal);
    const stage = LearningRoadmap.TRACK_STAGES.find(st => st.id === curStageId) || LearningRoadmap.TRACK_STAGES[0];

    card.innerHTML =
      `<div class="rm-head"><span class="rm-title">🚀 实战主线驾驶舱</span>` +
      `<span class="rm-stat">精讲 ${readN}/${total} · 实操 ${labN}/${labTotal}</span></div>` +
      `<div class="rm-bar"><span style="width:${pct}%"></span></div>` +
      `<button type="button" class="rm-next-btn" id="rmNextBtn"><span>${allDone ? '🎉 主线全部通关 · 复盘最后一站：' : '▶️ 继续下一站：'}${esc(nextNode.shortTitle)}</span><span>›</span></button>` +
      `<div class="rm-tabs">` +
      LearningRoadmap.TRACK_STAGES.map(st =>
        `<button type="button" class="rm-tab${st.id === stage.id ? ' on' : ''}" data-stage="${esc(st.id)}">${esc(st.badge)} · ${esc(st.title)}</button>`
      ).join('') +
      `</div>` +
      `<div class="rm-nodes">` +
      stage.nodes.map(n => {
        const st = roadmapNodeState(n, labChecks);
        const p = st.priority || 'P1';
        return `<button type="button" class="rm-node${st.full ? ' is-done' : ''}" data-course="${esc(n.courseId)}" data-lesson="${esc(n.lessonId)}">` +
          `<span class="rm-node-top"><span class="rm-node-name">${esc(n.shortTitle)}</span>` +
          `<span class="prio-pill prio-${esc(p.toLowerCase())}">${esc(LearningRoadmap.getPriorityInfo(p).short)}</span></span>` +
          `<span class="rm-node-meta"><span>${st.isRead ? '📖 已读' : '📖 未读'}</span>` +
          `<span>${st.labs.length ? (st.labDone ? '🛠 实操 ✔' : '🛠 实操待做') : '🛠 无实操'}</span></span>` +
          `</button>`;
      }).join('') +
      `</div>` +
      `<div class="rm-milestone">${esc(stage.milestone)}</div>`;
    card.classList.remove('hidden');

    const nb = $('#rmNextBtn');
    if (nb) nb.onclick = () => safe(openCourseLesson(nextNode.courseId, nextNode.lessonId), '打开精讲失败');
    card.querySelectorAll('.rm-tab').forEach(t => {
      t.onclick = () => {
        try { localStorage.setItem('roadmap-stage', t.dataset.stage); } catch (_) {}
        safe(renderRoadmapCard(), '切换阶段失败');
      };
    });
    card.querySelectorAll('.rm-node').forEach(b => {
      b.onclick = () => safe(openCourseLesson(b.dataset.course, b.dataset.lesson), '打开精讲失败');
    });
  }

  // ---------- F2 统计面板 ----------
  // v24：每日目标（localStorage，默认 50；点今日行可改）
  const GOAL_KEY = 'daily-goal';
  function getDailyGoal() {
    const n = parseInt(localStorage.getItem(GOAL_KEY) || '50', 10);
    return (n > 0 && n <= 1000) ? n : 50;
  }
  function statsIncludeSecondary() {
    try { return localStorage.getItem('stats-include-secondary') === '1'; } catch (_) { return false; }
  }
  async function loadScopedStats() {
    const [rawSess, rawProgs, rawBanks, mockCount] = await Promise.all([
      DB.listSessions(), DB.listProgress(), DB.listBanks(), DB.getMeta('mockCount')
    ]);
    const banks = (rawBanks || []).map(b => DB.normalizeBankMetadata ? DB.normalizeBankMetadata(b) : b);
    const primaryIds = new Set(banks.filter(b => b.tier === 'primary').map(b => b.id));
    const includeSec = statsIncludeSecondary();
    const allSess = rawSess || [];
    const hasSecondarySess = allSess.some(s => s && !s.voided && !primaryIds.has(s.bankId));
    const sessions = includeSec ? allSess : allSess.filter(s => s && primaryIds.has(s.bankId));
    const progs = includeSec ? (rawProgs || []) : (rawProgs || []).filter(p => p && primaryIds.has(p.bankId));
    const bankSizes = {};
    banks.forEach(b => { if (includeSec || b.tier === 'primary') bankSizes[b.id] = b.count || 0; });
    return { sessions, progs, bankSizes, mockCount: +mockCount || 0, includeSec, hasSecondarySess };
  }

  // 首页顶部卡：累计 + 今日目标进度条（默认按主修课统计，含拓展需切换）
  async function renderHomeStats() {
    const box = $('#homeStats'); if (!box) return;
    const scoped = await loadScopedStats();
    const sess = scoped.sessions;
    const t = DB.aggTotals(sess);
    const streakInfo = DB.streakForgiving ? DB.streakForgiving(sess) : { days: DB.streakDays(sess), frozen: 0 };
    const h = Math.floor(t.ms / 3600000);
    const m = Math.round((t.ms % 3600000) / 60000);
    const dur = h > 0 ? `${h} 小时 ${m} 分` : (m > 0 ? `${m} 分钟` : `${Math.round(t.ms / 1000)} 秒`);
    const today = (DB.dailyCounts(sess, 1)[0] || {}).count || 0;
    const goal = getDailyGoal();
    const pct = goal > 0 ? Math.min(100, Math.round(today / goal * 100)) : 0;
    const heat = DB.dailyCounts(sess, 14).map(d =>
      `<span class="hh hh${d.count ? Math.min(3, Math.ceil(d.count / 15)) : 0}" title="${d.key || d.day || ''}：${d.count || 0} 题"></span>`).join('');
    const scopeChip = scoped.hasSecondarySess
      ? `<button type="button" class="linkbtn" id="toggleStatsScope" style="font-size:12px;margin-left:8px">${scoped.includeSec ? '口径：主修+拓展（点击切仅主修）' : '口径：仅主修课（点击含拓展）'}</button>`
      : '';
    box.innerHTML =
      `<div class="hs-main">📊 累计做题 <b>${t.count}</b> 题 · 累计 ${dur} · 连续打卡 <b>${streakInfo.days}</b> 天` +
      (streakInfo.frozen ? `<span class="muted" style="font-size:12px">（含 ${streakInfo.frozen} 次冻结）</span>` : '') + `</div>` +
      `<div class="hs-heat">${heat}<span class="hh-lab">近14天</span>${scopeChip}</div>` +
      `<div class="hs-today" id="todayRow" title="点此修改每日目标">` +
      `今日 <b>${today}</b> / ${goal} 题` +
      `<span class="hs-goal-bar"><span style="width:${pct}%"></span></span>` +
      (today >= goal && goal > 0 ? '<span>🎉</span>' : '') +
      `</div>` +
      (t.count ? '' : `<div class="hs-hint">${scoped.hasSecondarySess && !scoped.includeSec ? '当前仅统计主修课进度（拓展课练题不混入主修看板）' : '做一次题就开始计数（刷题 / 背题 / 考试都算）'}</div>`);
    box.classList.remove('hidden');
    const tog = $('#toggleStatsScope');
    if (tog) tog.onclick = (e) => {
      e.stopPropagation();
      try { localStorage.setItem('stats-include-secondary', scoped.includeSec ? '0' : '1'); } catch (_) {}
      safe(renderHomeStats(), '切换统计口径失败');
      safe(renderStudyReport(), '刷新周报失败');
      safe(renderExamCard(), '刷新目标失败');
    };
  }

  // ---------- v27：考试倒计时 + 多目标计划（db.js goals/meta 表的 UI 层） ----------
  const METRIC_LABEL = { new: '累计做题', wrong: '错题清零', mock: '整卷模拟', manual: '手动勾选' };
  const METRIC_UNIT = { new: '题', wrong: '道', mock: '次', manual: '' };
  function todayStr() {
    const d = new Date();
    const m = d.getMonth() + 1, day = d.getDate();
    return d.getFullYear() + '-' + (m < 10 ? '0' + m : m) + '-' + (day < 10 ? '0' + day : day);
  }
  function fmtDateCn(s) {                       // '2026-10-24' → '10月24日'
    const p = String(s || '').split('-');
    return p.length === 3 ? (+p[1]) + '月' + (+p[2]) + '日' : (s || '');
  }
  function shorten(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n) + '…' : s; }
  // 目标进度数据快照：全量流水 + 全量进度 + 各库题数 + 模拟计数
  async function goalDataSnapshot() {
    const scoped = await loadScopedStats();
    return { sessions: scoped.sessions, progs: scoped.progs, bankSizes: scoped.bankSizes, mockCount: scoped.mockCount };
  }
  // 首页倒计时卡：考试信息 + 目标进度（还差多少 / 剩几天 / 每天多少）
  async function renderExamCard() {
    const box = $('#examCard'); if (!box) return;
    box.onclick = (e) => {
      if (e.target.dataset.fixgoal) {          // 一键把每日目标调成建议节奏
        localStorage.setItem(GOAL_KEY, String(+e.target.dataset.fixgoal || 50));
        toast('每日目标已调整');
        safe(renderHomeStats(), '刷新统计失败');
        safe(renderExamCard(), '刷新计划失败');
        return;
      }
      openPlanModal();
    };
    const exam = await DB.getExam();
    if (!exam) {
      box.innerHTML = '<div class="exam-empty">⏳ 设个考试日期，安排你的备考计划 ›</div>';
      box.classList.remove('hidden');
      return;
    }
    const days = DB.daysBetween(todayStr(), exam.date);
    const goals = await DB.listGoals();
    const data = await goalDataSnapshot();
    let html =
      `<div class="exam-head"><span class="exam-days">${Math.max(0, days)}</span>` +
      `<span>天后考试</span><span class="exam-sub">${esc(exam.name)} · ${fmtDateCn(exam.date)}</span></div>`;
    if (!goals.length) {
      html += '<div class="goal-hint">还没有目标——点这里添加，或用「生成建议计划」一键三阶段</div>';
    }
    const perDays = [];                         // (goal, perDay) 供每日目标建议
    goals.slice(0, 4).forEach(g => {
      const pr = DB.goalProgress(g, data);
      const left = DB.daysBetween(todayStr(), g.deadline);
      const done = pr.done >= pr.target;
      const pct = pr.target > 0 ? Math.min(100, Math.round(pr.done / pr.target * 100)) : 0;
      const remain = Math.max(0, pr.target - pr.done);
      const perDay = (!done && left > 0 && g.metric !== 'manual') ? Math.ceil(remain / left) : null;
      perDays.push({ g: g, perDay: perDay });
      html += `<div class="goal-item${done ? ' goal-done' : ''}">` +
        `<div class="goal-line"><span class="goal-title">${done ? '✅ ' : ''}${esc(shorten(g.title, 22))}</span>` +
        `<span class="goal-meta${left < 3 && !done ? ' warn' : ''}">${left >= 0 ? '剩 ' + left + ' 天' : '已到期'}</span></div>` +
        `<div class="goal-bar"><span style="width:${pct}%"></span></div>` +
        `<div class="goal-meta" style="margin-top:3px">${pr.done} / ${pr.target}` +
        (perDay ? ` · 每天 ${perDay} ${METRIC_UNIT[g.metric] || ''}` : '') + `</div></div>`;
    });
    // 每日目标建议：第一个未完成的一轮目标与当前每日目标差 ≥20% 时给一键调整
    const sug = perDays.find(x => x.g.metric === 'new' && x.perDay);
    if (sug) {
      const cur = getDailyGoal();
      if (Math.abs(sug.perDay - cur) / Math.max(cur, 1) >= 0.2) {
        html += `<div class="goal-hint">按「${esc(shorten(sug.g.title, 14))}」的节奏每天约 ${sug.perDay} 题，` +
          `当前每日目标是 ${cur} 题 <button data-fixgoal="${sug.perDay}">调整</button></div>`;
      }
    }
    box.innerHTML = html;
    box.classList.remove('hidden');
  }
  // 计划弹层：考试信息表单 + 目标清单（manual 可勾选完成，任何目标可删）
  function openPlanModal() {
    safe((async () => {
      const exam = await DB.getExam();
      $('#examName').value = exam ? exam.name : '';
      $('#examDate').value = exam ? exam.date : '';
      await renderGoalList();
      $('#planModal').classList.remove('hidden');
    })(), '打开计划失败');
  }
  async function renderGoalList() {
    const box = $('#goalList'); if (!box) return;
    const goals = await DB.listGoals();
    if (!goals.length) {
      box.innerHTML = '<div class="muted" style="font-size:13px">还没有目标——手动添加一条，或点下方「生成建议计划」。</div>';
      return;
    }
    const data = await goalDataSnapshot();
    box.innerHTML = goals.map(g => {
      const pr = DB.goalProgress(g, data);
      const left = DB.daysBetween(todayStr(), g.deadline);
      const done = pr.done >= pr.target;
      return `<div class="pg-item">` +
        `<div class="pg-top"><span class="pg-title">${done ? '✅ ' : ''}${esc(g.title)}</span>` +
        `<span class="pg-meta">${esc(g.deadline || '—')} · ${left >= 0 ? '剩 ' + left + ' 天' : '已到期'}</span></div>` +
        `<div class="pg-meta">${METRIC_LABEL[g.metric] || esc(g.metric)}：${pr.done} / ${pr.target}` +
        (g.metric !== 'manual' && !done && left > 0
          ? `（每天 ${Math.ceil(Math.max(0, pr.target - pr.done) / left)} ${METRIC_UNIT[g.metric] || ''}）` : '') + `</div>` +
        `<div class="pg-ops">` +
        (g.metric === 'manual'
          ? `<button data-toggle="${esc(g.id)}">${g.manualDone ? '↩︎ 标记未完成' : '✔ 标记完成'}</button>` : '') +
        `<button class="pg-del" data-del="${esc(g.id)}">删除</button></div></div>`;
    }).join('');
  }

  // ---------- v34.3：题库清洗规则（写给外部 AI 的导入规范，设置里可导出） ----------
  // 容错口径：文档强调「推荐写法+自动容错」，不是要求一字不差（用户明确要求）
  const CLEAN_RULES_MD = "# LEXA 题库导入规范（结构化课程与容错版 v3）\n\n> 写给 AI 或人工：把学习资料、笔记或批次 Markdown 整理为 LEXA 可直接导入的题库。\n\n## 一、推荐写法 A：结构化课程格式（支持多行代码块、精确知识点与直接入库）\n\n```markdown\n## 模块 1：操作系统与命令行（CLI）\n\n### 配套练习\n\n#### CS-M1-01\n- **题型**：单选\n- **难度**：基础\n- **知识点**：相对路径\n- **题干**：检查以下 `docker-compose.yml` 配置片段：\n```yaml\nservices:\n  api:\n    ports:\n      - \"8080:80\"\n```\n若宿主端口被占用，查看端口占用的命令是？\n- **选项**：\n  - A. netstat -ano\n  - B. ls -la\n- **答案**：A\n- **解析**：用 `netstat -ano` 查出监听 `:8080` 的进程 PID。\n```\n\n## 二、推荐写法 B：通用题库格式（单选题/多选题/判断题/填空题）\n\n### 单选 / 多选题\n1. 当遇到 `HTTP 429` 限流报错时，工程上最标准的处理方式是？\n   A. 立刻去掉鉴权头重试\n   B. 采用指数退避加抖动重试\n   C. 把请求体改用 GET 发送\n   答案：B\n\n### 判断题\n1. `0.1 + 0.2 === 0.3` 在二进制浮点数计算下永远成立。\n   答案：错\n\n### 填空题（支持 `|` 分隔多个等价答案）\n1. SQL 中判断某列是否为空必须写 `COL （　　）`，不能用等号。\n   答案：IS NULL|is null\n\n## 三、解析器自动保护与注意事项\n\n1. **围栏代码块保护**：放在 ```` ``` ```` 内的 YAML `- `、Python `#` 注释与多行代码都不会破坏切题。\n2. **编码格式**：请使用纯文本 Markdown、UTF-8 编码。\n";


  // ---------- v40：学习报告（首页周报卡） ----------
  async function renderStudyReport() {
    const box = $('#studyReport'); if (!box) return;
    const scoped = await loadScopedStats();
    const sess = scoped.sessions;
    if (!sess.length) { box.classList.add('hidden'); return; }
    const now = Date.now(), WEEK = 7 * 86400000;
    const tw_sess = sess.filter(x => x && !x.voided && x.ts > now - WEEK);
    const lw_sess = sess.filter(x => x && !x.voided && x.ts > now - 2 * WEEK && x.ts <= now - WEEK);
    const tw = DB.aggTotals(tw_sess), lw = DB.aggTotals(lw_sess);
    const twG = tw_sess.filter(x => x.right !== undefined);
    const acc = twG.length ? Math.round(twG.filter(x => x.right).length / twG.length * 100) : 0;
    const lwG = lw_sess.filter(x => x.right !== undefined);
    const lwAcc = lwG.length ? Math.round(lwG.filter(x => x.right).length / lwG.length * 100) : 0;
    const dAcc = acc - lwAcc, dCnt = tw.count - lw.count;
    const timeStr = tw.ms > 3600000 ? Math.floor(tw.ms / 3600000) + 'h' + Math.round(tw.ms % 3600000 / 60000) + 'm' : Math.round(tw.ms / 60000) + '分钟';
    // 近7天正确率柱状
    const days = DB.dailyCounts(tw_sess, 7);
    const bars = days.map(d => {
      const dg = tw_sess.filter(x => x.right !== undefined && DB.dayKey(x.ts) === d.key);
      const da = dg.length ? Math.round(dg.filter(x => x.right).length / dg.length * 100) : 0;
      const h = Math.max(4, Math.round(da / 100 * 40));
      const c = da >= 80 ? '#4caf50' : da >= 50 ? '#f59e0b' : '#f44336';
      return '<span title="' + d.key + '：' + da + '%(' + d.count + '题)" style="width:12px;height:' + h + 'px;background:' + c + ';border-radius:3px;flex-shrink:0"></span>';
    }).join('');
    box.innerHTML =
      '<div style="font-weight:700;font-size:14px;margin-bottom:8px">📋 本周学习报告</div>' +
      '<div style="display:flex;gap:14px;font-size:13px;flex-wrap:wrap">' +
      '<span>做题 <b style="color:var(--primary)">' + tw.count + '</b>' + (dCnt !== 0 ? '<small style="color:' + (dCnt > 0 ? '#4caf50' : '#f44336') + '">' + (dCnt > 0 ? '+' : '') + dCnt + '</small>' : '') + '</span>' +
      '<span>正确率 <b style="color:' + (acc >= 70 ? '#4caf50' : acc >= 50 ? '#f59e0b' : '#f44336') + '">' + acc + '%</b>' + (dAcc !== 0 ? '<small style="color:' + (dAcc > 0 ? '#4caf50' : '#f44336') + '">' + (dAcc > 0 ? '+' : '') + dAcc + '%</small>' : '') + '</span>' +
      '<span>投入 ' + timeStr + '</span></div>' +
      '<div style="display:flex;gap:4px;align-items:flex-end;margin-top:10px;height:44px">' + bars + '</div>' +
      '<div style="font-size:11px;color:var(--muted);margin-top:4px">近7天正确率</div>';
    box.classList.remove('hidden');
  }
  // ---------- v40：考前冲刺（错题+到期+抽查合并智能队列） ----------
  async function startSprint() {
    const progs = await DB.listProgress(S.bank.id);
    const map = {}; progs.forEach(p => map[p.qid] = p);
    const now = Date.now();
    const gradN = DB.wrongGradN();
    const wrongQs = [], dueQs = [], sampleQs = [];
    S.questions.forEach(q => {
      const p = map[q.id];
      if (!p) return;
      const w = (p.practice ? p.practice.wrong : 0) + (p.exam ? p.exam.wrong : 0);
      const isWrong = w > 0 && !p.wrongDismissed && (p.wrongStreak || 0) < gradN;
      const isDue = p.inSrs && p.due <= now;
      const isSample = !p.inSrs && p.enrollment === 'sampling' && p.due <= now;
      if (isWrong) wrongQs.push(q);
      else if (isDue) dueQs.push(q);
      else if (isSample) sampleQs.push(q);
    });
    const pool = shuffle(wrongQs).concat(shuffle(dueQs)).concat(shuffle(sampleQs));
    if (!pool.length) { toast('当前没有需要冲刺的题'); return; }
    S.pool = pool; S.mixed = false;
    const label = [wrongQs.length ? '错题' + wrongQs.length : '', dueQs.length ? '到期' + dueQs.length : '', sampleQs.length ? '抽查' + sampleQs.length : ''].filter(Boolean).join('+');
    startPractice({ title: '🏃冲刺(' + label + ')', order: 'rand' });
  }


  // ---------- 内置课程管理（清除删除墓碑并重新同步系统课程） ----------
  let _repoRestoring = false;
  async function restoreBuiltins() {
    if (_repoRestoring) { toast('正在同步中…'); return; }
    _repoRestoring = true;
    const btn = $('#recoverBanks');
    if (btn) btn.disabled = true;
    const report = $('#recoveryReport');
    if (report) {
      report.textContent = '正在恢复已隐藏的内置课程并检查更新…';
      report.classList.remove('hidden');
    }
    try {
      await DB.restoreDismissedBuiltins();
      const res = window.CourseUI ? await CourseUI.install() : [];
      const synced = res.filter(r => r.status === 'created' || r.status === 'updated');
      const pending = res.filter(r => r.status === 'empty_pending');
      const lines = res.map(r => {
        if (r.status === 'empty_pending') return `${r.courseId}：路线图已就绪（待导入题目批次）`;
        if (r.status === 'up_to_date') return `${r.courseId}：已是最新（${r.total} 题）`;
        return `${r.courseId}：${r.created ? '已恢复' : '已补齐'} ${r.added} 题（共 ${r.total} 题）`;
      });
      if (report) report.textContent = lines.length ? lines.join('\n') : '未发现可同步的内置课程。';
      toast(synced.length ? '已恢复内置课程' : (pending.length ? '内置路线图已全部显示' : '内置课程已是最新'));
      await renderHome();
    } catch (e) {
      if (report) report.textContent = '恢复失败：' + e.message;
      reportErr('恢复内置课程失败', e);
    } finally {
      _repoRestoring = false;
      if (btn) btn.disabled = false;
    }
  }

  // ---------- v31：跨库刷题（默认仅勾选主修课，拓展/自建需显式勾选） ----------
  const MIX_TYPE_SETS = { choice: ['single', 'multiple'], judge: ['judge'], essay: ['essay', 'term', 'fill'] };
  function openHomeView() {
    $('#title').textContent = '计算机与 AI 学习空间';
    showView('home');
    safe(renderHome(), '刷新列表失败');
  }
  function mixTypeSel() {
    const b = $('#mixTypeSeg').querySelector('button.on');
    return b ? b.dataset.v : 'all';
  }
  // v63：跨库优先级筛选（全部 / 仅 P0 / P0+P1）
  function mixPrioSel() {
    const seg = $('#mixPrioritySeg');
    if (!seg) return 'all';
    const b = seg.querySelector('button.on');
    return b ? b.dataset.v : 'all';
  }
  function mixPrioLabel() {
    const p = mixPrioSel();
    return p === 'P0' ? '仅 P0' : (p === 'P0P1' ? 'P0+P1' : '');
  }
  // 异步竞态保护：并发调用时只有最后一次结果允许写入 DOM
  let mixHintSeq = 0;
  // openMixModal 内部的列表重绘器，供 #mixPresetP0 复用（跳过冗余的中间统计）
  let mixListRenderer = null;
  function mixCheckedBankIds() {
    return Array.from($('#mixBanks').querySelectorAll('input:checked')).map(i => i.dataset.id);
  }
  const MIX_EMPTY_MSG = '当前筛选条件（题型/优先级）下没有匹配题目';
  function applyMixPrio(qs, bankIdToCourse) {
    const prio = mixPrioSel();
    if (prio === 'all' || !window.LearningRoadmap || !window.CoursesRegistry) return qs;
    const resolver = (q) => {
      if (bankIdToCourse && bankIdToCourse[q.bankId]) return bankIdToCourse[q.bankId];
      return CoursesRegistry.byCourseId(q.bankId) ||
        (q.lessonId ? CoursesRegistry.byCourseId(String(q.bankId).replace(/-local-.*$/, '')) : null);
    };
    return LearningRoadmap.filterQuestionsByPriority(qs, prio, resolver);
  }
  // 实际入库 bankId -> 课程对象（内置库 bank.id 可能是 xxx-local-uid，必须按 courseId 归一）
  async function buildBankCourseMap() {
    const map = {};
    try {
      const rawBanks = await DB.listBanks();
      rawBanks.forEach(b => {
        if (!b || !window.CoursesRegistry) return;
        const course = CoursesRegistry.byBank(DB.normalizeBankMetadata ? DB.normalizeBankMetadata(b) : b);
        if (course) map[b.id] = course;
      });
    } catch (_) {}
    return map;
  }
  async function mixPickedQuestions(ids) {
    let qs = [];
    for (const id of ids) qs = qs.concat((await DB.listQuestions(id)) || []);
    const set = MIX_TYPE_SETS[mixTypeSel()];
    if (set) qs = qs.filter(q => set.indexOf(q.type) >= 0);
    return applyMixPrio(qs, await buildBankCourseMap());
  }
  async function openMixModal() {
    const rawBanks = await DB.listBanks();
    const banks = rawBanks.map(b => DB.normalizeBankMetadata ? DB.normalizeBankMetadata(b) : b);
    if (!banks.length) { toast('暂无已入库题目（请先导入或等待课程批次入库）'); return; }

    const includeSecCb = $('#mixIncludeSecondary');
    if (includeSecCb) includeSecCb.checked = false;
    // v63：每次打开都把优先级筛选复位到「全部考点」——否则上一次点过
    // 「一键勾选实战主线 P0」后残留的 P0 会让用户后续勾选自建库时莫名其妙 0 题
    const prioSeg = $('#mixPrioritySeg');
    if (prioSeg) prioSeg.querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.v === 'all'));

    const renderMixList = (skipHint) => {
      const showSec = !!(includeSecCb && includeSecCb.checked);
      $('#mixBanks').innerHTML = banks.map(b => {
        const isPrimary = b.tier === 'primary';
        if (!isPrimary && !showSec) return '';
        const badge = isPrimary ? '主修' : (b.tier === 'secondary' ? '拓展' : '自建');
        return `<label class="ck-row"><input type="checkbox" data-id="${esc(b.id)}" data-course="${esc(b.courseId || '')}" data-tier="${esc(b.tier)}" ${isPrimary ? 'checked' : ''}>` +
          `<span>${esc(b.name)} [${badge}]（${b.count || 0} 题）</span></label>`;
      }).join('') || '<div class="muted" style="padding:8px;font-size:13px">主修课程暂无入库题目，可勾选上方“包含拓展与自建题库”后混刷。</div>';
      $('#mixBanks').querySelectorAll('input').forEach(i => { i.onchange = () => updateMixHint(); });
      if (!skipHint) updateMixHint();
    };
    mixListRenderer = renderMixList;

    if (includeSecCb) includeSecCb.onchange = () => renderMixList(false);
    renderMixList(false);
    const savedOrd = localStorage.getItem('ord-mix');
    $('#mixOrderSeg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.v === (savedOrd || 'rand')));
    $('#mixModal').classList.remove('hidden');
  }
  async function updateMixHint() {
    const seq = ++mixHintSeq;
    const ids = mixCheckedBankIds();
    const t = mixTypeSel();
    const qs = ids.length ? await mixPickedQuestions(ids) : [];
    // 被更新的调用取代：直接丢弃，不写 DOM（避免旧结果覆盖新结果）
    if (seq !== mixHintSeq) return { ids: ids, n: qs.length, stale: true };
    const n = qs.length;
    const typeLabel = t === 'all' ? '全部题型' : (t === 'choice' ? '选择题' : (t === 'judge' ? '判断题' : '主观题'));
    const prioLabel = mixPrioLabel();
    $('#mixHint').textContent = ids.length
      ? `已选 ${ids.length} 个题库 · ${typeLabel}${prioLabel ? ' · ' + prioLabel : ''} 共 ${n} 题`
      : '至少勾选一个题库';
    return { ids: ids, n: n, stale: false };
  }
  async function startMixed() {
    const ids = mixCheckedBankIds();
    if (!ids.length) { toast('至少勾选一个题库'); return; }
    // 只算一次，彻底消除「先算 hint 再算 pool」之间的状态漂移
    const pool = await mixPickedQuestions(ids);
    if (!pool.length) { toast(MIX_EMPTY_MSG); return; }
    S.pool = pool;
    S.mixed = true;
    const ob = $('#mixOrderSeg').querySelector('button.on');
    $('#mixModal').classList.add('hidden');
    startPractice({ title: `跨库刷题（${ids.length} 库 · ${S.pool.length} 题）`, order: ob ? ob.dataset.v : 'rand' });
  }

  // v39 用户需求：跨库合并保存为新题库（以后不用每次重选）
  async function saveMixedBank() {
    const ids = mixCheckedBankIds();
    if (!ids.length) { toast('至少勾选一个题库'); return; }
    const pool = await mixPickedQuestions(ids);
    if (!pool.length) { toast(MIX_EMPTY_MSG); return; }

    // 按原顺序排列（不打乱）
    const sorted = pool.slice().sort((a, b) => (a.order || 0) - (b.order || 0));
    const typeLabel = { all: '', choice: '选择题', judge: '判断题', essay: '主观题' }[mixTypeSel()] || '';
    const bankNames = [];
    for (const id of ids) {
      const bank = await DB.getBank(id);
      if (bank) bankNames.push(bank.name);
    }
    const name = '📦 ' + bankNames.join('+') + (typeLabel ? '·' + typeLabel : '');

    // 建新题库 + 写入题目（保留原有 chapterId/chapterPath）
    const outline = [];
    const seen = new Set();
    sorted.forEach(q => {
      if (q.chapterPath) {
        const key = q.chapterPath.join('/');
        if (!seen.has(key)) {
          seen.add(key);
          outline.push({ id: q.chapterId, title: q.chapterPath[q.chapterPath.length - 1], level: q.chapterPath.length + 1, children: [] });
        }
      }
    });
    const bank = await DB.saveBank(name, outline.length ? outline : null, { tier: 'custom', domain: 'general' });
    const newQs = sorted.map((q, i) => Object.assign({}, q, { id: DB.uid(), bankId: bank.id, order: i }));
    await DB.addQuestions(bank.id, newQs);
    toast('已保存为新题库：' + name + '（' + newQs.length + ' 题）');
    $('#mixModal').classList.add('hidden');
    expandSecondaryOnce = true;
    safe(renderHome(), '刷新列表失败');
  }

  // 详情页：近 14 天每日做题量，纯 CSS 条形（零依赖，不引图表库）
  async function renderBankChart() {
    const box = $('#bankChart'); if (!box) return;
    const sess = (await DB.listSessions(S.bank.id)) || [];
    const days = DB.dailyCounts(sess, 14);
    let max = 1;
    days.forEach(d => { if (d.count > max) max = d.count; });
    box.innerHTML =
      `<div class="bc-title">近 14 天每日做题量<span class="muted">（共 ${days.reduce((a, d) => a + d.count, 0)} 题）</span></div>` +
      // v14：--i 驱动柱子从底部依次长起（barGrow 动画）
      `<div class="bc-row">` + days.map((d, i) =>
        `<div class="bc-col" title="${d.key}：${d.count} 题"><span class="bc-bar" style="--i:${i};height:${Math.round(d.count / max * 56)}px"></span></div>`
      ).join('') + `</div>`;
    box.classList.remove('hidden');
  }

  async function confirmDelete(id, name) {
    if (!confirm(`确定删除题库「${name}」？此操作不可恢复。`)) return;
    await DB.deleteBank(id); toast('已删除'); renderHome();
  }

  // v24：背题卡上的「今日到期 N 张」——SM-2 语义与 startMemorize 完全一致
  // （没见过的卡也算到期：新卡当天就该学）
  async function refreshMemDue() {
    const el = $('#memDueHint');
    if (!el || !S.bank) return;
    const ps = await DB.listProgress(S.bank.id);
    const map = {}; ps.forEach(p => { map[p.qid] = p; });
    const now = Date.now();
    const n = S.pool.filter(q => !map[q.id] || (map[q.id].due || 0) <= now).length;
    el.textContent = n ? `📌 今日到期 ${n} 张` : '';
  }

  // ---------- 题库详情（统计 + 目录 + 题目列表） ----------
  async function openBank(id) {
    // v56：从考试页退回题库 = 主动离场。先落一次草稿再收掉 exam，
    // 下次点「模拟考」会问你要不要接着那场，而不是直接开新卷
    if (exam) { saveExamDraft(); stopTimer(exam); exam = null; }
    S.mixed = false;                          // v31：进具体题库即退出跨库混合态
    const bank = await DB.getBank(id);
    if (!bank) { toast('题库不存在，已返回首页'); showView('home'); await renderHome(); return; }
    S.bank = bank;
    S.questions = await DB.listQuestions(id);
    S.pool = S.questions.slice();
    S.outline = await DB.getOutline(id);
    S.selectedChapter = null;
    S.pendingMode = null;
    $('#title').textContent = bank.name;
    const lessonEntry = $('#aiLessonEntry');
    const course = window.CourseUI ? CourseUI.isCourse(bank) : null;
    if (lessonEntry) {
      lessonEntry.classList.toggle('hidden', !course);
      if (course) {
        const modN = (course.lessons || []).length;
        lessonEntry.innerHTML = `📚 先看概念精讲，再按模块刷题 <span>${modN} 个模块 · ${S.questions.length} 题 ›</span>`;
      }
    }
    // v27：题库页给出「‹ 首页」——此前返回按钮在题库页被隐藏，回首页只能重开 App；
    // 配合首页的考试倒计时卡，这里必须能一键回去
    setBack('home');
    $('#backBtn').classList.remove('hidden');
    $('#backBtn').textContent = '‹ 首页';
    renderBankSwitch(bank.id);
    $('#rangeBar').classList.add('hidden');
    clearModeSel();
    refreshResumeBar();               // v23：上次没做完的会话给个「继续」入口
    safe(refreshMemDue(), '加载到期数失败');   // v24：背题卡「今日到期 N 张」
    await renderBankStats();
    safe(renderBankChart(), '加载每日统计失败');
    await safe(refreshWrongCount(), '加载错题数失败');
    safe(refreshWeakEntry(), '加载弱项统计失败');
    safe(renderOutlineTree(), '加载目录失败');
    // v40：冲刺提示
    (async () => {
      try {
        const progs2 = await DB.listProgress(bank.id);
        const now2 = Date.now();
        const gn = DB.wrongGradN();
        let wr = 0, du = 0, sa = 0;
        progs2.forEach(p => {
          if (!p) return;
          const w = (p.practice ? p.practice.wrong : 0) + (p.exam ? p.exam.wrong : 0);
          if (w > 0 && !p.wrongDismissed && (p.wrongStreak || 0) < gn) wr++;
          else if (p.inSrs && p.due <= now2) du++;
          else if (!p.inSrs && p.enrollment === 'sampling' && p.due <= now2) sa++;
        });
        const hint = $('#sprintHint');
        if (hint) {
          const parts = [];
          if (wr) parts.push('错题' + wr);
          if (du) parts.push('到期' + du);
          if (sa) parts.push('抽查' + sa);
          hint.textContent = parts.length ? parts.join(' + ') + ' 待冲刺' : '暂无待冲刺题';
        }
      } catch (e) {}
    })();
    renderQuestionList('');
    // 模式卡片 -> 先选范围
    document.querySelectorAll('#view-bank .mode-card').forEach(c => {
      c.onclick = () => openRangePicker(c.dataset.mode);
    });
    $('#bankTools').innerHTML =
      `<button class="btn secondary" id="exportBtn">⬇️ 导出此题库为 .md</button>`;
    $('#exportBtn').onclick = () => exportBank(bank, S.questions);
    showView('bank');
  }

  // v9：详情页顶部的题库切换条——别的题库一点就换，不用返回首页
  async function renderBankSwitch(curId) {
    const banks = await DB.listBanks();
    const box = $('#bankSwitch');
    if (!banks || banks.length < 2) { box.innerHTML = ''; return; }
    box.innerHTML = banks.map(b =>
      `<button class="bs-chip${b.id === curId ? ' on' : ''}" data-id="${esc(b.id)}">${esc(b.name)}</button>`
    ).join('');
    box.querySelectorAll('.bs-chip').forEach(c => {
      c.onclick = () => { if (c.dataset.id !== curId) openBank(c.dataset.id); };
    });
  }

  // 掌握度：练过的题里，答对比答错多、或 SM2 间隔已到 6 天以上算「已掌握」
  async function computeMastery(bankId, total) {
    let progs = [];
    try { progs = await DB.listProgress(bankId); } catch (e) { progs = []; }
    let practiced = 0, mastered = 0;
    progs.forEach(p => {
      const c = (p.practice && p.practice.correct) || 0;
      const w = (p.practice && p.practice.wrong) || 0;
      const ec = (p.exam && p.exam.correct) || 0;
      const ew = (p.exam && p.exam.wrong) || 0;
      if (c + w + ec + ew > 0 || p.lastReviewed) practiced++;
      const ok = ((c + ec) > 0 && (c + ec) > (w + ew)) || ((p.interval || 0) >= 6);
      if (ok) mastered++;
    });
    return { practiced: practiced, mastered: mastered, pct: total ? Math.min(100, Math.round(mastered / total * 100)) : 0 };
  }

  async function renderBankStats() {
    const cnt = {};
    S.questions.forEach(q => cnt[q.type] = (cnt[q.type] || 0) + 1);
    const parts = Object.keys(cnt).map(k => `${TYPE_LABEL[k] || k} ${cnt[k]}`);
    const m = await computeMastery(S.bank.id, S.questions.length);
    // v26：今日只看本库（跨库总和在首页统计卡），让目标进度在题库页也可见
    const sess = (await DB.listSessions(S.bank.id)) || [];
    const today = (DB.dailyCounts(sess, 1)[0] || {}).count || 0;
    $('#bankStats').innerHTML =
      `<div class="sum-main"><b>${S.questions.length}</b> 题 · ${esc(parts.join(' / ') || '—')}</div>` +
      `<div class="sum-sub">已练 ${m.practiced} 题 · 掌握 ${m.mastered} 题 · 掌握度 ${m.pct}% · 今日 ${today} 题</div>` +
      `<div class="master-bar"><span style="width:${m.pct}%"></span></div>`;
  }

  // 目录树：第 3 层及以下默认收起，点箭头折叠，点标题筛选
  // v25：掌握度色点 —— 章节累计正确率 ≥80% 绿 / 50-79% 黄 / <50% 红；累计作答 <3 次不上色
  function masteryDot(m) {
    if (!m || m.acc == null) return '';
    const pct = Math.round(m.acc * 100);
    const cls = m.acc >= 0.8 ? 'ok' : (m.acc >= 0.5 ? 'mid' : 'bad');
    return `<span class="ol-dot ol-dot-${cls}" title="正确率 ${pct}%（累计 ${m.attempts} 次）"></span>`;
  }
  function outlineHtml(nodes, depth, mastery) {
    return (nodes || []).map(n => {
      const hasKids = !!(n.children && n.children.length);
      const collapsed = depth >= 2 ? ' collapsed' : '';
      return `<div class="ol-node${collapsed}">` +
        `<div class="ol-row" data-id="${esc(n.id)}" style="padding-left:${depth * 14}px">` +
        `<span class="ol-toggle">${hasKids ? '▸' : ''}</span>` +
        `<span class="ol-title">${esc(n.title)}${masteryDot(mastery && mastery[n.id])}</span>` +
        `<span class="ol-count">${n.total || 0} 题</span>` +
        ((n.total || 0) > 0 ? `<button type="button" class="ol-go" data-go="${esc(n.id)}" data-go-title="${esc(n.title)}">练</button>` : '') +
        `</div>` +
        (hasKids ? `<div class="ol-children">${outlineHtml(n.children, depth + 1, mastery)}</div>` : '') +
        `</div>`;
    }).join('');
  }

  // v54：章节行直接开练——以前要点模式卡、再选「按章节」、再勾章节，五步才能开一道题
  function startChapterPractice(chapterId, chapterTitle) {
    if (!S.outline || !S.questions.length) { toast('题库还没加载完'); return; }
    const paths = DB.expandChapterPaths(S.outline, [chapterId]);
    const list = S.questions.filter(q => paths.has(DB.chapterKey(q)));
    if (!list.length) { toast('这一章下面还没有题目'); return; }
    startMode('practice', list, {
      title: '章节练习 · ' + chapterTitle,
      order: localStorage.getItem('ord-practice') || 'rand',
      source: { kind: 'chapter', chapterId: chapterId }
    });
  }

  async function renderOutlineTree() {
    const box = $('#outlineTree');
    if (!S.outline || !S.outline.length) {
      box.innerHTML = '<div class="empty">这份笔记没有标题层级，题目已归入「未分组」</div>';
      $('#outlineHint').textContent = '';
      return;
    }
    const progs = await DB.listProgress(S.bank.id);
    const mastery = DB.outlineMastery(S.outline, S.questions, progs);
    box.innerHTML = outlineHtml(S.outline, 0, mastery);
    box.querySelectorAll('.ol-row').forEach(row => {
      const node = row.parentElement;
      row.querySelector('.ol-toggle').onclick = (e) => {
        e.stopPropagation();
        node.classList.toggle('collapsed');
      };
      row.onclick = () => {
        const id = row.dataset.id;
        S.selectedChapter = (S.selectedChapter === id) ? null : id;
        box.querySelectorAll('.ol-row').forEach(r => r.classList.toggle('sel', r.dataset.id === S.selectedChapter));
        $('#outlineHint').textContent = S.selectedChapter ? '再点一次取消筛选' : '';
        renderQuestionList($('#qSearch').value);
      };
      const goBtn = row.querySelector('.ol-go');
      if (goBtn) goBtn.onclick = (e) => {
        e.stopPropagation();          // 别触发整行的「筛选题目列表」
        startChapterPractice(goBtn.dataset.go, goBtn.dataset.goTitle);
      };
    });
    $('#outlineHint').textContent = '';
  }

  function haystack(q) {
    const parts = [q.stem, q.term, q.definition, q.explanation];
    (q.options || []).forEach(o => parts.push(o.key + '. ' + o.text));
    if (Array.isArray(q.answer)) parts.push(q.answer.join(''));
    else if (typeof q.answer === 'boolean') parts.push(q.answer ? '对' : '错');
    else if (q.answer != null) parts.push(String(q.answer));   // OCR 抽出的字符串答案也要能搜到
    return parts.filter(Boolean).join(' ');
  }

  // 委托给 scoring.js：q.answer 可能是数组 / 字符串 / undefined，不能直接用 .map
  function answerText(q) { return Scoring.answerText(q); }

  // v14：i 由 Array#map 自动传入（未传则默认 0），用于卡片错峰入场，最多延后 12 张避免尾部等太久
  function questionCardHtml(q, i) {
    const stagger = ` style="--i:${Math.min(i || 0, 12)}"`;
    const path = (q.chapterPath && q.chapterPath.length) ? q.chapterPath.join(' › ') : (q.chapter || '未分组');
    let body = '';
    if (q.type === 'term') {
      body = `<div class="qcard-stem"><b>${rti(q.term)}</b></div>`;
    } else {
      body = `<div class="qcard-stem">${rt(q.stem)}</div>`;
      body += q.type === 'judge'
        ? `<div class="qcard-opts"><span>对</span><span>错</span></div>`
        : `<div class="qcard-opts">${(q.options || []).map(o => `<span>${o.key}. ${rti(o.text)}</span>`).join('')}</div>`;
    }
    return `<div class="qcard"${stagger}>` +
      `<div class="qcard-top"><span class="qtag">${TYPE_LABEL[q.type] || q.type}</span><span class="qcard-path">${esc(path)}</span>` +
      `<button class="qcard-edit" type="button" data-edit="${esc(q.id)}" title="编辑此题">✏️</button></div>` +
      body +
      `<button class="qcard-reveal">显示答案</button>` +
      `<div class="qcard-answer hidden">` +
      `<div class="qcard-ans">答案：${rt(answerText(q))}</div>` +
      (q.explanation ? `<div class="qcard-exp">解析：${rt(q.explanation)}</div>` : '') +
      `</div></div>`;
  }

  // v25：题目编辑——OCR 错的答案/解析可以直接在 App 里修，不用重导题库
  function openEditQuestion(qid) {
    const q = S.questions.find(x => x.id === qid) || (wb && wb.qmap && wb.qmap[qid]);
    if (!q) return;
    const isTerm = q.type === 'term';
    let answerHtml = '';
    if (q.type === 'single' || q.type === 'multiple') {
      answerHtml = `<div class="field"><label>答案（多选连写，如 ABD）</label>
        <input type="text" id="editAns" maxlength="8" autocomplete="off" value="${esc(Scoring.answerKeys(q).join(''))}" /></div>`;
    } else if (q.type === 'judge') {
      answerHtml = `<div class="field"><label>答案</label><div class="seg" id="editJudge">
        <button type="button" data-v="1"${q.answer ? ' class="on"' : ''}>对</button>
        <button type="button" data-v="0"${!q.answer ? ' class="on"' : ''}>错</button></div></div>`;
    } else if (isTerm) {
      answerHtml = `<div class="field"><label>词条</label><input type="text" id="editTerm" value="${esc(q.term || '')}" /></div>` +
        `<div class="field"><label>定义（答案）</label><textarea id="editDef" rows="5">${esc(q.definition || '')}</textarea></div>`;
    } else {
      answerHtml = `<div class="field"><label>答案</label><textarea id="editAns" rows="4">${esc(q.answer == null ? '' : q.answer)}</textarea></div>`;
    }
    $('#editBody').innerHTML =
      `<div class="muted" style="font-size:12px;margin-bottom:10px">${TYPE_LABEL[q.type] || q.type} · ${esc((q.chapterPath || []).join(' › ') || q.chapter || '未分组')}</div>` +
      `<div class="field"><label>题干</label><textarea id="editStem" rows="4">${esc(q.stem || '')}</textarea></div>` +
      answerHtml +
      `<div class="field"><label>解析</label><textarea id="editExp" rows="3">${esc(q.explanation || '')}</textarea></div>`;
    let judgeAns = q.answer;
    if (q.type === 'judge') {
      $('#editJudge').querySelectorAll('button').forEach(b => b.onclick = () => {
        $('#editJudge').querySelectorAll('button').forEach(x => x.classList.remove('on'));
        b.classList.add('on');
        judgeAns = b.dataset.v === '1';
      });
    }
    $('#editModal').classList.remove('hidden');
    $('#editSave').onclick = () => safe((async () => {
      const patch = { id: q.id, explanation: $('#editExp').value };
      if (isTerm) {
        patch.term = $('#editTerm').value.trim() || q.term;
        patch.definition = $('#editDef').value;
        patch.stem = $('#editStem').value.trim() || q.stem;
      } else {
        patch.stem = $('#editStem').value.trim() || q.stem;
      }
      if (q.type === 'single' || q.type === 'multiple') {
        // 字母清洗 + 去重 + 排序，防手滑输入非法答案
        const keys = ($('#editAns').value || '').toUpperCase().replace(/[^A-H]/g, '')
          .split('').filter((c, i, a) => a.indexOf(c) === i).sort();
        if (!keys.length) { toast('答案至少要有一个字母（A-H）'); return; }
        patch.answer = keys;
      } else if (q.type === 'judge') {
        patch.answer = judgeAns;
      } else if (!isTerm) {
        patch.answer = $('#editAns').value;
      }
      const ok = await DB.updateQuestion(patch);
      if (!ok) { toast('这道题已不在题库里（可能被重新导入过）'); return; }
      Object.assign(q, patch);              // S.questions 里就是同一个对象，原地更新
      $('#editModal').classList.add('hidden');
      toast('已保存');
      SFX.neutral();
      if (curView === 'wrong') safe(openWrongBook(), '刷新错题本失败');
      else if (curView === 'bank' && S.bank) renderQuestionList($('#qSearch').value);
    })(), '保存失败');
  }

  // 委托绑定：卡片是 innerHTML 反复重渲的，事件委托到 document 上一次就够
  function bindEditButtons() {
    document.addEventListener('click', (e) => {
      const b = e.target.closest('.qcard-edit');
      if (b) openEditQuestion(b.dataset.edit);
    });
  }

  // 展开/收起答案：题目列表与错题本列表共用
  function bindReveal(box) {
    box.querySelectorAll('.qcard-reveal').forEach(b => {
      b.onclick = () => {
        const card = b.closest('.qcard');
        const ans = card.querySelector('.qcard-answer');
        ans.classList.toggle('hidden');
        b.textContent = ans.classList.contains('hidden') ? '显示答案' : '收起答案';
      };
    });
  }

  function renderQuestionList(kw) {
    const box = $('#questionList');
    let list = S.questions;
    if (S.selectedChapter) {
      const paths = DB.expandChapterPaths(S.outline, [S.selectedChapter]);
      list = list.filter(q => paths.has(DB.chapterKey(q)));
    }
    const k = (kw || '').trim().toLowerCase();
    if (k) list = list.filter(q => haystack(q).toLowerCase().indexOf(k) >= 0);

    const filtered = list.length !== S.questions.length;
    $('#qlistHint').textContent = filtered ? `筛出 ${list.length} 题` : `共 ${list.length} 题`;
    if (!list.length) { box.innerHTML = '<div class="empty">没有匹配的题目</div>'; return; }
    box.innerHTML = list.map(questionCardHtml).join('');
    bindReveal(box);
  }

  // ---------- F1：跨会话错题本 ----------
  // wb = 当前错题本状态。progs 一次读出来后本地筛选，切筛选条件不再打库。
  let wb = null;

  async function wrongItems(opts) {
    const progs = await DB.listProgress(S.bank.id);
    const qmap = {};
    S.questions.forEach(q => { qmap[q.id] = q; });
    return DB.pickWrong(progs, Object.assign({ questionMap: qmap }, opts || {}));
  }

  // 题库详情页入口角标：不点进去也能一眼看到攒了多少错题
  async function refreshWrongCount() {
    const el = $('#wrongEntryCount');
    if (!el) return;
    const items = await wrongItems();
    el.textContent = items.length;
    const hint = $('#wrongEntryHint');
    if (hint) hint.textContent = items.length ? ' 题待重练' : '（没有待重练的错题）';
    return items.length;
  }

  async function openWrongBook(filters) {
    const progs = await DB.listProgress(S.bank.id);
    const qmap = {};
    S.questions.forEach(q => { qmap[q.id] = q; });
    wb = { progs: progs, qmap: qmap, type: filters && filters.type || null, chapter: filters && filters.chapter || null, view: 'active' };
    setBack('bank', '‹ 题库');
    $('#title').textContent = '错题本';
    renderWrongBook();
    showView('wrong');
  }

  function wbFiltered() {
    return DB.pickWrong(wb.progs, {
      questionMap: wb.qmap,
      types: wb.type ? [wb.type] : null,
      chapter: wb.chapter,
      graduated: wb.view === 'grad',
      dismissed: wb.view === 'dismissed'
    });
  }

  function wbChips(kind, pairs, cur) {
    // pairs: [[值, 显示名, 数量], ...]，值 '' 表示「全部」
    return `<div class="wb-filters">` + pairs.map(p =>
      `<button class="wb-chip${(cur || '') === p[0] ? ' on' : ''}" data-kind="${kind}" data-v="${esc(p[0])}">${esc(p[1])}${p[2] != null ? ' ' + p[2] : ''}</button>`
    ).join('') + `</div>`;
  }

  // v30：相对时间（错题历史行用）——「刚刚 / N 分钟前 / N 小时前 / N 天前 / 日期」
  function agoStr(ts) {
    if (!ts) return '—';
    const s = Math.floor((Date.now() - ts) / 1000);
    if (s < 90) return '刚刚';
    if (s < 3600) return Math.floor(s / 60) + ' 分钟前';
    if (s < 86400) return Math.floor(s / 3600) + ' 小时前';
    if (s < 86400 * 30) return Math.floor(s / 86400) + ' 天前';
    return new Date(ts).toLocaleDateString();
  }

  function renderWrongBook() {
    const view = $('#view-wrong');
    const active = DB.pickWrong(wb.progs, { questionMap: wb.qmap });
    const grad = DB.pickWrong(wb.progs, { questionMap: wb.qmap, graduated: true });
    const dismissed = DB.pickWrong(wb.progs, { questionMap: wb.qmap, dismissed: true });   // v30：手动移除的也有家了

    // 筛选项从「当前视图实际有错题的范围」里长出来，避免列出一堆空章节
    const base = (wb.view === 'grad') ? grad : (wb.view === 'dismissed' ? dismissed : active);
    const typeCnt = {}, chapCnt = {};
    base.forEach(it => {
      const q = it.question; if (!q) return;
      typeCnt[q.type] = (typeCnt[q.type] || 0) + 1;
      const c = DB.topChapter(q);
      chapCnt[c] = (chapCnt[c] || 0) + 1;
    });
    // 当前筛选组里的错题被移光时自动复位：否则 chips 不再渲染，用户会卡在空列表且无法取消筛选
    if (wb.type && !typeCnt[wb.type]) wb.type = null;
    if (wb.chapter && !chapCnt[wb.chapter]) wb.chapter = null;
    const items = wbFiltered();
    const typePairs = [['', '全部题型', base.length]].concat(
      Object.keys(typeCnt).map(t => [t, TYPE_LABEL[t] || t, typeCnt[t]]));
    const chapPairs = [['', '全部章节', base.length]].concat(
      Object.keys(chapCnt).map(c => [c, c, chapCnt[c]]));

    let html = `<div class="bank-summary">`;
    // v37：毕业标准可调（连对 2/3/5 次自动移出「进行中」）——只在进行中视图显示
    if (wb.view === 'active') {
      const gn = DB.wrongGradN();
      html += `<div class="wb-grad-set">毕业标准：连对 ` +
        [2, 3, 5].map(n => `<button class="wb-chip${n === gn ? ' on' : ''}" data-kind="gradn" data-v="${n}">${n} 次</button>`).join('') +
        ` 自动移出</div>`;
    }
    if (wb.view === 'grad') {
      html += `<div class="sum-main"><b>${items.length}</b> 道已毕业 🎓</div>` +
        `<div class="sum-sub">自动移除规范：连对 ${DB.wrongGradN()} 次自动移出「进行中」，历史统计保留；点「重新练习」收回活跃</div>`;
    } else if (wb.view === 'dismissed') {
      html += `<div class="sum-main"><b>${items.length}</b> 道已手动移除 🗑</div>` +
        `<div class="sum-sub">手动移除规范：本人确认后才移出「进行中」，下次答错自动回来；随时可点「恢复」</div>`;
    } else {
      html += `<div class="sum-main"><b>${items.length}</b> 道错题进行中` +
        `${grad.length ? ` · 已毕业 ${grad.length} 🎓` : ''}${dismissed.length ? ` · 已移除 ${dismissed.length} 🗑` : ''}</div>` +
        `<div class="sum-sub">规范：连对 ${DB.wrongGradN()} 次自动移除（毕业）· 手动移除需确认、可恢复 · 按「错误次数→最近答错」排序</div>`;
    }
    html += `</div>`;
    // v30：三视图切换（进行中 / 已毕业 / 已移除）
    html += `<div class="wb-filters">` +
      `<button class="wb-chip${wb.view === 'active' ? ' on' : ''}" data-kind="view" data-v="">进行中 ${active.length}</button>` +
      `<button class="wb-chip${wb.view === 'grad' ? ' on' : ''}" data-kind="view" data-v="grad">已毕业 ${grad.length}</button>` +
      `<button class="wb-chip${wb.view === 'dismissed' ? ' on' : ''}" data-kind="view" data-v="dismissed">已移除 ${dismissed.length}</button>` +
      `</div>`;
    if (wb.view === 'active') {
      if (typePairs.length > 2) html += wbChips('type', typePairs, wb.type);
      if (chapPairs.length > 2) html += wbChips('chapter', chapPairs, wb.chapter);
      html += `<div class="wb-actions">` +
        `<button class="btn" id="wbPractice"${items.length ? '' : ' disabled'}>开始重练（${items.length} 题）</button>` +
        `<button class="btn secondary" id="wbMemorize"${items.length ? '' : ' disabled'}>🃏 背错题</button>` +
        `<button class="btn secondary" id="wrongExport">📤 导出</button>` +
        `</div>`;
      const order = localStorage.getItem('ord-wrong') || 'seq';
      html += '<div class="seg" id="wrongOrderSeg"><button data-v="seq"' + (order === 'seq' ? ' class="on"' : '') + '>按错题优先级</button><button data-v="rand"' + (order === 'rand' ? ' class="on"' : '') + '>随机重练</button></div>';
    }
    // v30：历史记录行——错/对次数、连对进度、最近答错时间，一眼看清这道题的过往
    const histLine = (it) => {
      if (wb.view === 'grad') return `曾错 ${it.wrong} · 曾对 ${it.right} · ${agoStr(it.lastWrong)}答错过`;
      if (wb.view === 'dismissed') return `曾错 ${it.wrong} · 曾对 ${it.right} · ${agoStr(it.lastWrong)}答错过`;
      return `错 ${it.wrong} · 对 ${it.right} · 连对 ${it.streak || 0}/${DB.wrongGradN()} · ${agoStr(it.lastWrong)}答错`;
    };
    html += items.length
      ? `<div class="qlist">` + items.map(it =>
        `<div class="wb-item" data-qid="${esc(it.qid)}">` +
        `<div class="wb-head">` +
        (wb.view === 'grad'
          ? `<span class="wb-badge wb-badge-grad">🎓 已毕业</span><button class="wb-remove wb-restore" type="button">重新练习</button>`
          : wb.view === 'dismissed'
            ? `<span class="wb-badge wb-badge-del">🗑 已移除</span><button class="wb-remove wb-restore" type="button">恢复</button>`
            : `<span class="wb-badge">错 ${it.wrong} 次${it.right ? ' · 对 ' + it.right + ' 次' : ''}</span>` +
              `<button class="wb-remove" type="button">移除</button>`) +
        `</div>` +
        `<div class="wb-hist">📋 ${histLine(it)}</div>` +
        questionCardHtml(it.question) + `</div>`).join('') + `</div>`
      : `<div class="empty">${wb.view === 'grad' ? '还没有毕业的错题——连续答对 ' + DB.wrongGradN() + ' 次就会出现在这里 🎓'
          : wb.view === 'dismissed' ? '没有被手动移除的错题。移除前会征求确认，移除后随时可恢复。'
          : (base.length ? '这个筛选条件下没有错题' : '还没有错题，去刷题或考试攒一攒 👆')}</div>`;
    view.innerHTML = html;

    view.querySelectorAll('.wb-chip').forEach(b => {
      b.onclick = () => {
        if (b.dataset.kind === 'gradn') {          // v37：切换毕业标准
          localStorage.setItem('wrong-grad-n', b.dataset.v);
          toast('毕业标准已改为连对 ' + b.dataset.v + ' 次');
          renderWrongBook();
        } else if (b.dataset.kind === 'view') {
          if (b.dataset.v === wb.view) return;
          wb.view = b.dataset.v || 'active';
          wb.type = null; wb.chapter = null;      // 视图切换时清掉题型/章节筛选
        } else if (b.dataset.kind === 'type') {
          const v = b.dataset.v || null;
          wb.type = (wb.type === v) ? null : v;
        } else {
          const v = b.dataset.v || null;
          wb.chapter = (wb.chapter === v) ? null : v;
        }
        renderWrongBook();
      };
    });
    bindReveal(view);
    view.querySelectorAll('#wrongOrderSeg button').forEach(b => { b.onclick = () => { localStorage.setItem('ord-wrong', b.dataset.v); renderWrongBook(); }; });
    view.querySelectorAll('.wb-remove').forEach(b => {
      const qid = b.closest('.wb-item').dataset.qid;
      b.onclick = () => (wb.view !== 'active')
        ? safe(restoreWrongItem(qid), '收回失败')
        : safe(removeWrong(qid), '移除失败');
    });
    // v63：#wrongExport 是动态渲染出来的，必须在每次重绘后绑定，否则点击无反应。
    // 不能依赖 items.length —— 「进行中」为 0 但有「已毕业」错题时按钮照样渲染，
    // 而 exportWrongBook() 本来就合并导出 进行中 + 已毕业
    if (wb.view === 'active') {
      const wExp = $('#wrongExport');
      if (wExp) wExp.onclick = () => safe(exportWrongBook(), '导出错题失败');
    }
    if (wb.view === 'active' && items.length) {
      const list = items.map(it => it.question);
      $('#wbPractice').onclick = () => safe(startPractice({ list, title: '错题重练', order: localStorage.getItem('ord-wrong') || 'seq',
        source: { kind: 'wrong', bankId: S.bank.id, type: wb.type, chapter: wb.chapter, scopeIds: list.map(q => q.id) } }), '开始重练失败');
      // 背错题不做 SM2 due 过滤：错题就是要全部过一遍
      $('#wbMemorize').onclick = () => startMode('memorize', list, { title: '背错题', all: true,
        source: { kind: 'wrong', bankId: S.bank.id, type: wb.type, chapter: wb.chapter, scopeIds: list.map(q => q.id) } });
    }
  }

  async function restoreWrongItem(qid) {
    const ok = await DB.restoreWrong(qid, S.bank.id);
    if (!ok) { toast('这道题的进度记录不在了'); return; }
    toast(wb.view === 'dismissed' ? '已恢复到「进行中」' : '已收回活跃清单，继续加油');
    wb.progs = await DB.listProgress(S.bank.id);
    renderWrongBook();
    await safe(refreshWrongCount(), '刷新错题数失败');
  }

  async function removeWrong(qid) {
    // v30：手动移除须本人确认（移除规范：不删任何统计，只是移出「进行中」；下次答错自动回来）
    if (!confirm('同意移除这道错题吗？\n\n· 只移出「进行中」，历史统计保留\n· 下次答错会自动回来\n· 随时可在「已移除」里恢复')) return;
    const ok = await DB.setWrongDismissed(qid, S.bank.id, true);
    if (!ok) { toast('这道题的进度记录不在了'); return; }
    toast('已移出「进行中」，可在「已移除」里恢复');
    wb.progs = await DB.listProgress(S.bank.id);   // 重读进度，但保留当前筛选条件
    renderWrongBook();
    await safe(refreshWrongCount(), '刷新错题数失败');
  }


  // v40：模拟考试历史趋势
  function renderMockHistory() {
    try {
      const hist = JSON.parse(localStorage.getItem('mock-history') || '[]');
      if (hist.length < 2) return '';
      const last5 = hist.slice(-5);
      const bars = last5.map(h => {
        const pct = h.total ? Math.round(h.correct / h.total * 100) : 0;
        const bh = Math.max(6, Math.round(pct / 100 * 60));
        const c = pct >= 80 ? '#4caf50' : pct >= 60 ? '#f59e0b' : '#f44336';
        const label = new Date(h.date).toLocaleDateString().slice(5);
        return '<div style="display:flex;flex-direction:column;align-items:center;gap:2px"><span style="font-size:10px;color:var(--muted)">' + label + '</span><div style="width:22px;height:' + bh + 'px;background:' + c + ';border-radius:4px"></div><span style="font-size:12px;font-weight:700">' + pct + '</span></div>';
      }).join('');
      return '<div style="display:flex;align-items:flex-end;gap:10px;justify-content:center;margin:14px 0;padding:12px;background:var(--surface);border-radius:12px;border:1px solid var(--line)"><div style="display:flex;gap:8px;align-items:flex-end">' + bars + '</div></div>';
    } catch (e) { return ''; }
  }

  // v40：导出错题本为 .md
  async function exportWrongBook() {
    const active = DB.pickWrong(wb.progs, { questionMap: wb.qmap });
    const grad = DB.pickWrong(wb.progs, { questionMap: wb.qmap, graduated: true });
    const items = active.concat(grad);
    if (!items.length) { toast('错题本是空的'); return; }
    let md = '# 错题本导出(' + items.length + '题)\n\n> 导出:' + new Date().toLocaleString() + '\n> 进行中' + active.length + '题 已毕业' + grad.length + '题\n\n';
    items.forEach((it, i) => {
      const q = it.question;
      md += '## ' + (i + 1) + '. ' + (q.stem || q.term || '') + '\n\n';
      if (q.options && q.options.length) q.options.forEach(o => { md += o.key + '. ' + o.text + '\n'; });
      if (q.type === 'judge') md += '答案：' + (q.answer ? '对' : '错') + '\n';
      else if (q.answer) md += '答案：' + (Array.isArray(q.answer) ? q.answer.join('') : q.answer) + '\n';
      if (q.explanation) md += '\n解析：' + q.explanation + '\n';
      md += '\n--- 错' + it.wrong + '次 对' + it.right + '次' + (it.graduated ? ' 已毕业' : '') + ' ---\n\n';
    });
    downloadText('错题本-' + new Date().toISOString().slice(0, 10) + '.md', md);
    toast('已导出' + items.length + '题错题');
  }
  // ---------- F18：弱项专项包 ----------
  // 组卷规则全在 DB.weakPack（纯函数、单测覆盖）；这里只负责取进度、说人话、进刷题流程。
  const WEAK_TOTAL = 20;

  // 详情页入口：不点进去也能看到最弱那章有多弱
  async function refreshWeakEntry() {
    const acc = $('#weakEntryAcc'), hint = $('#weakEntryHint');
    if (!acc || !hint || !S.bank) return null;
    if (!S.questions.length) { acc.textContent = ''; hint.textContent = '（题库是空的）'; return null; }
    const progs = await DB.listProgress(S.bank.id);
    const pack = DB.weakPack(S.questions, progs, { total: WEAK_TOTAL });
    // ⚠️ mode==='weak' 只代表「组出了弱章题或错题」，不代表 weak 数组非空：
    // weakChapters 要求该章作答 ≥ minAttempts(5) 且答错过，而错题没有这个门槛，
    // 所以「做了几道、错了几道但不足 5 次」时会出现 weak=[] 而 mode='weak'。
    // 旧代码直接取 pack.weak[0].acc，在这种场景下抛 TypeError（2026-09-14 实机验证抓到）。
    if (pack.mode === 'weak' && pack.weak && pack.weak.length) {
      const w = pack.weak[0];
      acc.textContent = Math.round(w.acc * 100) + '%';
      hint.textContent = w.chapter + ' 最弱' + (pack.weak.length > 1 ? ' · 共 ' + pack.weak.length + ' 章' : '');
    } else {
      acc.textContent = '';
      // 同样降级成随机包，但「没练过」「练了没弱项」「只有错题还没成弱章」要说清楚，否则用户以为按钮坏了
      hint.textContent = pack.attempts
        ? (pack.fromWrong ? `（错题 ${pack.fromWrong} 题，还没攒成弱章）` : '（暂无明显弱项）')
        : '（还没有练习记录）';
    }
    return pack;
  }

  async function startWeakPack() {
    if (!S.bank) return;
    if (!S.questions.length) { toast('这个题库还没有题目'); return; }
    const progs = await DB.listProgress(S.bank.id);
    const pack = DB.weakPack(S.questions, progs, { total: WEAK_TOTAL });
    if (!pack.list.length) { toast('组不出题：题库里没有可练的题目'); return; }
    if (pack.mode === 'weak') {
      toast(`弱项专项包 ${pack.list.length} 题 · 弱章 ${pack.fromWeak} / 错题 ${pack.fromWrong} / 随机 ${pack.fromFill}`);
    } else if (pack.attempts) {
      toast(`暂无明显弱项，随机组了 ${pack.list.length} 题`);
    } else {
      toast(`还没有练习记录，先随机组了 ${pack.list.length} 题`);
    }
    startMode('practice', pack.list, { title: '弱项专项包' });
  }

  function exportBank(bank, qs) {
    let md = `# ${bank.name}\n\n`;
    const byChapter = {};
    qs.forEach(q => { (byChapter[q.chapter] = byChapter[q.chapter] || []).push(q); });
    Object.keys(byChapter).forEach(ch => {
      md += `## ${ch}\n\n`;
      byChapter[ch].forEach((q, i) => {
        if (q.type === 'term') {
          md += `${i + 1}. ${q.term}：${q.definition}\n`;
        } else if (q.type === 'judge') {
          md += `${i + 1}. ${q.stem}\n答案：${q.answer ? '对' : '错'}\n`;
        } else if (q.type === 'fill') {
          // 导出时把挖空占位符换回答案，保证导出的 md 再导入还能识别
          md += `${i + 1}. ${q.stem.replace('（　　）', '(' + q.answer + ')')}\n`;
        } else if (q.type === 'essay') {
          md += `${i + 1}. ${q.stem}\n答：${q.answer}\n`;
        } else {
          md += `${i + 1}. ${q.stem}\n`;
          (q.options || []).forEach(o => md += `${o.key}. ${o.text}\n`);
          // 用 answerKeys：answer 是字符串 / undefined 时 .join 会崩，导出直接中断
          md += `答案：${Scoring.answerKeys(q).join('') || (q.answer == null ? '' : String(q.answer))}\n`;
        }
        if (q.explanation) md += `解析：${q.explanation}\n`;
        md += '\n';
      });
    });
    const blob = new Blob([md], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = bank.name + '.md';
    a.click();
    toast('已导出');
  }

  // ---------- 背题模式 ----------
  let mem = null;
  // v32 A1：每日限额（localStorage，默认新卡 20 / 复习 100，0=不限）+ 当日已背计数
  const LIM_NEW_KEY = 'limit-new', LIM_REV_KEY = 'limit-review', MEMDAY_KEY = 'memday';
  // v34.2 抽查池（架构评审 Q3：答对≠永久免检）：客观题答对进低频抽查，
  // 间隔 30→90→180→360 天逐级拉长；抽查时忘了就转回主动复习（inSrs）
  const SAMPLE_DAYS = [30, 90, 180, 360];
  function getLimit(key, dft) {
    const n = parseInt(localStorage.getItem(key) || '', 10);
    return (isNaN(n) || n < 0) ? dft : n;
  }
  function memDay() {
    const today = DB.dayKey(Date.now());
    try {
      const o = JSON.parse(localStorage.getItem(MEMDAY_KEY) || 'null');
      if (o && o.day === today) return o;
    } catch (e) {}
    return { day: today, review: 0, fresh: 0 };
  }
  function bumpMemDay(kind) {
    const c = memDay();
    c[kind] = (c[kind] || 0) + 1;
    try { localStorage.setItem(MEMDAY_KEY, JSON.stringify(c)); } catch (e) {}
  }

  async function startMemorize(opts) {
    opts = opts || {};
    if (!await ensurePracticeSaved()) return;
    cleanupStudy();
    const startToken = practiceRender;
    stopTimer(mem);                        // v21：防上一轮的 interval 泄漏
    // v38 #3（外部审查）：跨库背题必须加载每题的真实进度——不能只加载 S.bank 或空数组，
    // 否则其他题库的题被当新卡，评分后以默认记录覆盖原有进度
    const bankIds = [...new Set(S.pool.map(q => q.bankId).filter(Boolean))];
    let progs = [];
    if (S.mixed && bankIds.length > 0) {
      // v39 P1-3：读取失败不能静默用空数组（=按新卡覆盖历史），必须抛出让上层提示
      const all = await Promise.all(bankIds.map(id => DB.listProgress(id)));
      progs = [].concat(...all);
    } else {
      progs = S.bank ? await DB.listProgress(S.bank.id) : [];
    }
    const now = Date.now();
    const limRev = getLimit(LIM_REV_KEY, 100);   // 0 = 不限量（只用于截取队列长度，绝不作除数）
    // v33.1 F03/F04（架构评审）：断签宽恕改在「队列层」处理——按到期先后排序、
    // 今天从最旧的开始背，但**绝不改写任何 due**（v32 的自动分期在不限量时除零
    // 产生 Infinity due，属无效日期）；欠账是真实存在的，限额截断时在完成页如实
    // 告知剩余量，不用改 due 美化。
    // F04 旧数据兼容：v32 前的 progress 没有 inSrs 字段，按学习证据推导复习资格，
    // 不让老复习题掉出「新卡/复习」两个队列（读时推导，不改写历史数据）
    const activeState = (p) => !!(p && (p.inSrs || (p.reps || 0) > 0 || (p.interval || 0) > 0 ||
      p.lastReviewed || (p.practice && (p.practice.wrong || 0) > 0) || (p.exam && (p.exam.wrong || 0) > 0)));
    const dueOf = (p) => (p && isFinite(p.due)) ? p.due : now;   // 无效日期按待复习处理（可见，不静默消失）
    const map = {}; progs.forEach(p => map[p.qid] = p);
    // opts.all：错题本进来时不按记忆曲线过滤，错的全部过一遍
    const dueList = opts.all ? S.pool.slice() : S.pool.filter(q => !map[q.id] || map[q.id].due <= now);
    let list;
    let title = opts.title || '背题';
    let donePage = null;                   // v32 A1：限额到顶 → 今日完成页
    if (opts.plan === 'all') {
      // v30：全书过卡（系统方案）——到期卡优先，其余按目录原顺序跟上；
      // 每张照常评分走 SM-2，记住间隔翻倍、忘记明天重来，整本书按记忆曲线滚动作息
      // （用户点名要整本过，不吃每日限额）
      const dueSet = new Set(dueList.map(q => q.id));
      const rest = S.pool.filter(q => !dueSet.has(q.id));
      list = dueList.concat(rest);
      title = opts.title || '背书·全书过卡';
    } else if (opts.all) {
      list = shuffle(dueList);
    } else {
      // v32 A1：到期复习受每日限额保护——复习 limRev / 新卡 limNew，今天已背的先扣掉
      const day = memDay();
      const limNew = getLimit(LIM_NEW_KEY, 20);
      const reviewing = S.pool.filter(q => activeState(map[q.id]));          // v33.1 F04：推导口径
      const fresh = S.pool.filter(q => !map[q.id]);
      const reviewLeft = limRev ? Math.max(0, limRev - (day.review || 0)) : Infinity;   // 0=不限量显式分支
      const freshLeft = limNew ? Math.max(0, limNew - (day.fresh || 0)) : Infinity;
      // v33.1 F03：复习队列按到期先后排（积压最旧的先见），不 shuffle、不写 due
      const rawReview = reviewing.filter(q => dueOf(map[q.id]) <= now)
        .sort((x, y) => dueOf(map[x.id]) - dueOf(map[y.id]));
      // v34.2：抽查池到期卡并入（排在真复习之后，占用复习限额；量小不挤兑）
      // v38 #10：按 qid 去重——一张卡不能同时出现在主动复习和抽查队列
      const seenQids = new Set(rawReview.map(q => q.id));
      const samplingDue = S.pool.filter(q => {
        if (seenQids.has(q.id)) return false;   // 已在复习队列，不重复入队
        const p = map[q.id];
        return p && !p.inSrs && p.enrollment === 'sampling' && dueOf(p) <= now;
      }).sort((x, y) => dueOf(map[x.id]) - dueOf(map[y.id]));
      rawReview.push(...samplingDue);
      const rawFresh = shuffle(fresh);
      list = rawReview.slice(0, reviewLeft).concat(rawFresh.slice(0, freshLeft));
      // 限额到顶但确实还有活 → 今日完成页（庆祝 + 预告明天）
      if (!list.length && (rawReview.length || rawFresh.length)) {
        donePage = { today: (day.review || 0) + (day.fresh || 0),
                     tomorrow: rawReview.length + Math.min(rawFresh.length, limNew || rawFresh.length) };
      }
    }
    if (startToken !== practiceRender) return;
    mem = { list: list, i: 0, map, startAt: Date.now(), timer: null, title: title, maxSeen: 1, skippedN: 0, review: false, undoStack: [], donePage: donePage,
      source: opts.source || null, bankId: S.bank && S.bank.id, mixed: !!S.mixed };
    S.studySource = mem.source;
    setBack(mem.source && mem.source.kind === 'wrong' ? 'wrong' : (S.mixed ? 'mixed' : 'bank'), mem.source && mem.source.kind === 'wrong' ? '‹ 错题本' : (S.mixed ? '‹ 首页' : '‹ 题库'));
    $('#title').textContent = title;
    renderMemorize();
  }
  function renderMemorize() {
    if (aiHelpRequest) { aiHelpRequest.abort(); aiHelpRequest = null; }
    const view = $('#view-study'); showView('study');
    view.classList.remove('practice-view', 'has-save-error');
    if (mem) mem.locked = false;          // v14：每题渲染时解锁，防止连点跳两题
    if (mem.keyHandler) { document.removeEventListener('keydown', mem.keyHandler); mem.keyHandler = null; }   // v32 A6：换卡/离开时摘掉快捷键
    if (mem.donePage) {                   // v32 A1：每日限额到顶——「今日完成」仪式页（Anki 式闭合感）
      const d = mem.donePage;
      stopTimer(mem);
      clearResume();
      SFX.done();
      view.innerHTML = `<div class="empty"><div style="font-size:44px">🎯</div>今日任务完成！<br>` +
        `<span class="muted">今天已背 ${d.today} 张 · 明天约有 <b>${d.tomorrow}</b> 张到期<br>到点会自动安排，不用惦记</span></div>` +
        `<div class="btn-row" style="margin-top:16px">` +
        `<button class="btn" onclick="location.reload()">返回</button>` +
        `<button class="btn secondary" id="memMore">再背一组（不限额）</button></div>`;
      $('#memMore').onclick = () => startMemorize({ plan: 'all', title: '加练·不限额' });
      return;
    }
    if (mem.i >= mem.list.length) {
      const used = fmtElapsed(Date.now() - (mem.startAt || Date.now()));
      stopTimer(mem);                     // v21：本轮计时停止
      clearResume();                      // v23：背完清档
      SFX.done();                         // v22：背完收尾音
      view.innerHTML = `<div class="empty"><div style="font-size:40px">🎉</div>本轮背完啦！<br><span class="muted">按记忆曲线，该复习的都过了一遍 · 用时 ${used}` +
        (mem.skippedN ? ` · 跳过 ${mem.skippedN} 张（仍按原曲线安排）` : '') + `</span></div>
        <button class="btn" id="memDoneBack">${mem.source && mem.source.kind === 'wrong' ? '返回错题本' : '返回题库'}</button>`;
      $('#memDoneBack').onclick = () => mem.source && mem.source.kind === 'wrong' ? openWrongBook(mem.source) : (S.mixed ? openHomeView() : openBank(S.bank.id));
      return;
    }
    const q = mem.list[mem.i];
    const total = mem.list.length;
    saveResume('memorize', mem);     // v23：每卡存档，退出可续
    // v32 A2：评分按钮预览下次间隔（Anki 调研——让每个选择的后果可见）
    // v34.1：走 Scheduler.previewIntervals（名义间隔；实际评分另有 ±5% 抖动，预览为近似值）
    const pvBase = mem.map[q.id] || { qid: q.id, bankId: q.bankId || (S.bank ? S.bank.id : null), ease: 2.5, interval: 0, reps: 0, due: 0, lapses: 0 };   // v37.4：跨库时 S.bank 可能为 null
    const memPv = {};
    if (pvBase && !pvBase.inSrs && pvBase.enrollment === 'sampling') {
      // v34.2：抽查卡的按钮语义——忘了转重点复习；通过则拉长抽查间隔
      const next = SAMPLE_DAYS[Math.min((pvBase.sampleStep || 0) + 1, SAMPLE_DAYS.length - 1)];
      memPv[1] = '(转重点复习)';
      memPv[3] = memPv[5] = '(' + next + '天后再查)';
    } else {
      const pv = Scheduler.previewIntervals(pvBase);
      [1, 3, 5].forEach(qv => {
        const iv = pv[qv];
        memPv[qv] = '(' + (iv >= 1 ? iv + '天' : '当天') + ')';
      });
    }
    // v28：卡片带章节路径面包屑（背书场景一眼知道在背哪个岗位的话术）
    const chapterLine = (q.chapterPath && q.chapterPath.length)
      ? `<div class="card-chapter">📖 ${esc(q.chapterPath.join(' › '))}</div>` : '';
    // v28：答案面把题目再显示一遍——翻面后不用来回翻就能对着问题背答案
    const stemMini = (q.type === 'term')
      ? `<div class="card-stem-mini">${rti(q.term)}</div>`
      : `<div class="card-stem-mini">${rt(q.stem)}</div>`;
    let front = '', back = '';
    if (q.type === 'term') {
      front = `<div class="tag">名词解释</div><div class="stem">${rti(q.term)}</div>`;
      back = `<div class="def">${rt(q.definition) || '<span class="muted">（无定义）</span>'}</div>`;
    } else if (q.type === 'judge') {
      front = `<div class="tag">判断题</div><div class="stem">${rt(q.stem)}</div>`;
      back = ansBanner(q, null) + `<div class="def" style="font-size:15px">答案：${q.answer ? '✓ 对' : '✗ 错'}</div>`;
    } else {
      front = `<div class="tag">${TYPE_LABEL[q.type]}</div><div class="stem">${rt(q.stem)}</div>` +
        (q.options || []).map(o => `<div class="opt">${esc(o.key)}. <span class="opt-t">${rti(o.text)}</span></div>`).join('');
      // 走 scoring：answer 是字符串 / undefined 时 .map 会直接崩掉整个背题页
      back = (q.type === 'single' || q.type === 'multiple' || q.type === 'judge' || q.type === 'fill')
        ? ansBanner(q, null) + `<div class="def" style="font-size:15px">${rt(Scoring.answerText(q))}</div>`
        : `<div class="def">答案：${rt(Scoring.answerText(q))}</div>`;
    }
    if (q.explanation) back += `<div class="exp">解析：${rt(q.explanation)}</div>`;
    // v14：真 3D 翻转结构 —— 正反面同时渲染、grid 叠放，翻面只是加 .flipped 转 180°
    // （旧版是 innerHTML 硬塞 front+back，没有任何转场，被用户吐槽"假翻转"）
    view.innerHTML =
      `<div class="progress-top"><span class="pnum">${mem.i + 1}/${total}</span>` +
      `<span class="mtimer" id="mtTimer">⏱ ${fmtElapsed(Date.now() - (mem.startAt || Date.now()))}</span>` +
      `<div class="progress-bar"><span style="width:${(mem.i / total) * 100}%"></span></div></div>` +
      `<div class="study-body slide-in">` +
      `<div class="flip3d" id="card">` +
        `<div class="flip3d-inner">` +
          `<div class="flip-face flip-front">${chapterLine}${front}</div>` +
          `<div class="flip-face flip-back">${chapterLine}<div class="tag">答案</div>${stemMini}${back}</div>` +
        `</div>` +
      `</div>` +
      `<div class="flip-hint" id="flipHint">点击卡片或下方按钮翻面看答案</div>` +
      `<button class="btn" id="flipBtn" style="margin-top:14px">显示答案</button>` +
      '<div id="memAiHelp" class="hidden">' + aiHelpHtml(q) + '</div>' +
      // v28：上一题（回看）/ 跳过（不评分、按原记忆曲线明天再来）
      `<div class="eq-row" style="margin-top:10px">` +
        `<button class="btn secondary" id="memPrev"${mem.i === 0 ? ' disabled' : ''}>‹ 上一题</button>` +
        `<button class="btn secondary" id="memSkip">跳过 ›</button>` +
      `</div>` +
      `<div id="rateArea" class="hidden">` +
      `<div class="rate-row">` +
      `<button class="btn rate-forget" data-q="1">😵 忘记${memPv[1]}</button>` +
      `<button class="btn rate-dim" data-q="3">🤔 模糊${memPv[3]}</button>` +
      `<button class="btn rate-know" data-q="5">😎 记住${memPv[5]}</button>` +
      `</div>` +
      `<div class="rate-sub">键盘 1/2/3 评分 · Z 撤销上一张` +
      (mem.undoStack && mem.undoStack.length ? ` · <button id="memUndo" class="linkbtn">↩︎ 撤销（${mem.undoStack.length}）</button>` : ``) +
      `</div></div>` +
      `</div>`;
    // v28：回看判定——处于回看状态且还没走到最前的那张卡时，只展示不评分
    mem.maxSeen = Math.max(mem.maxSeen || 1, mem.i + 1);
    if (mem.i >= (mem.maxSeen || 1) - 1) mem.review = false;
    const reviewing = !!mem.review && mem.i < (mem.maxSeen || 1) - 1;
    let flipped = false;
    const flip = () => {
      if (flipped) return;                 // 翻面只触发一次
      flipped = true;
      SFX.flip();                          // v22：翻卡「刷刷」纸声
      const card = $('#card');
      card.classList.add('flipped');
      card.onclick = null;                 // 翻过去之后再点卡片不再重复触发
      $('#flipBtn').classList.add('hidden');
      $('#flipHint').classList.add('hidden');
      $('#memAiHelp').classList.remove('hidden');
      const ra = $('#rateArea');
      ra.classList.remove('hidden');
      ra.classList.add('fade-in');         // 自评按钮组淡入，避免"啪"地出现
    };
    $('#memPrev').onclick = () => {
      if (mem.locked || mem.i === 0) return;
      mem.locked = true;
      mem.review = true;
      mem.i--; renderMemorize();
    };
    $('#memSkip').onclick = () => {
      if (mem.locked) return;
      mem.locked = true;
      SFX.flip();
      mem.skippedN = (mem.skippedN || 0) + 1;
      mem.i++; renderMemorize();
    };
    if (reviewing) {
      // 回看：直接翻到答案面、不出评分按钮（评分会重复写 SM-2，回看只看不改）
      flipped = true;
      $('#card').classList.add('flipped');
      $('#memAiHelp').classList.remove('hidden');
      $('#flipBtn').classList.add('hidden');
      $('#flipHint').textContent = '📖 回看上一张 · 用下方按钮继续，回到最前一张后恢复评分';
      $('#flipHint').classList.remove('hidden');
    } else {
      mem.renderedAt = Date.now();   // F2：展示→自评的耗时起点
      $('#flipBtn').onclick = flip;
      $('#card').onclick = flip;
    }
    startTimerChip(mem);
    bindAiHelp(q, null);
    window.scrollTo({ top: 0 });   // v39.2           // v21：本轮用时 chip（回看也照常走会话计时）
    const rateCard = async (qv) => {
      if (mem.locked) return;              // v14：写库期间锁点击，防连点跳两题
      mem.locked = true;
      if (qv <= 1) SFX.wrong();            // v22：自评音效——忘记/模糊/记住
      else if (qv >= 5) SFX.right();
      else SFX.neutral();
      let p = mem.map[q.id] || { qid: q.id, bankId: q.bankId || (S.bank ? S.bank.id : null), ease: 2.5, interval: 0, reps: 0, due: 0, lapses: 0 };   // v37.4
      // v32 A6：撤销栈——评分前快照（限 10 层），误评可回滚（SM-2 的 EF 被错评污染代价高）
      // v33.2 F05：快照补 existed（原记录是否本不存在——撤销时删掉不留空壳）+ sessionId（撤销时作废流水）
      mem.undoStack = mem.undoStack || [];
      const existed = !!mem.map[q.id];
      const sid = DB.uid();
      mem.undoStack.push({ idx: mem.i, prev: JSON.parse(JSON.stringify(p)), wasNew: !existed, existed: existed, sessionId: sid });
      if (mem.undoStack.length > 10) mem.undoStack.shift();
      const samplingCard = !p.inSrs && p.enrollment === 'sampling';   // v34.2 抽查池
      if (samplingCard && qv > 1) {
        // v39 P2-2：副本计算——抽查分支也不能直接改原对象（保存失败重试会重复拉长间隔）
        p = JSON.parse(JSON.stringify(p));
        p.sampleStep = Math.min((p.sampleStep || 0) + 1, SAMPLE_DAYS.length - 1);
        p.due = Date.now() + SAMPLE_DAYS[p.sampleStep] * 86400000;
        p.lastReviewed = Date.now();
      } else {
        if (samplingCard) p.inSrs = true;  // 抽查忘了 → 转回主动复习
        p = sm2Apply(JSON.parse(JSON.stringify(p)), qv);   // v38 #6：副本计算，不动原对象
        p.inSrs = true;                    // v32 A3：评过分的卡正式进入记忆曲线循环
      }
      // v38 #6：不提前写 mem.map——事务成功后才更新，失败重试从原状态计算
      // v33.2 F06：进度+流水一个事务落库；失败=整体没写，解锁让用户重点（重试不重复计数）
      try {
        await DB.commitStudy([p], [{ id: sid, bankId: (S.mixed && q.bankId) ? q.bankId : (S.bank ? S.bank.id : q.bankId), qid: q.id, mode: 'memorize',
          right: qv >= 3, ms: Date.now() - (mem.renderedAt || Date.now()), ts: Date.now() }]);
      } catch (e) {
        reportErr('保存失败，请再评一次', e);
        mem.undoStack.pop();
        mem.locked = false;
        return;   // p 是副本，原 mem.map[q.id] 未被污染——重试从原状态计算
      }
      mem.map[q.id] = p;   // v38 #6：事务成功后才更新内存
      bumpMemDay(wasNewFlag(mem.undoStack) ? 'fresh' : 'review');   // v32 A1：当日计数（保存成功才计）
      // v34.1 当日重学（架构评审 6.2）：评「忘记」的卡不就此别过——插回队列隔 ≥3 张
      // 其他卡后重见（防照抄答案的掌握假象）；同一会话每卡最多重学一次防死循环；
      // 重学评分照常写流水（总尝试计入，新卡额度不重复吃）
      if (qv <= 1 && mem.list.length > 1) {
        mem.relearned = mem.relearned || {};
        if (!mem.relearned[q.id]) {
          mem.relearned[q.id] = true;
          const at = Math.min(mem.i + 4, mem.list.length);
          mem.list.splice(at, 0, q);
        }
      }
      mem.i++; renderMemorize();
    };
    function wasNewFlag(stack) { return stack[stack.length - 1].wasNew; }
    const doUndo = async () => {
      if (!mem.undoStack || !mem.undoStack.length || mem.locked) return;
      const snap = mem.undoStack.pop();
      mem.locked = true;
      // v33.2 F05：同事务恢复快照/删除空壳 + 作废对应流水——统计不再虚高
      try {
        await DB.undoStudy({ qid: snap.prev.qid, prev: snap.prev, existed: snap.existed, sessionId: snap.sessionId });
      } catch (e) {
        reportErr('撤销失败', e);
        mem.undoStack.push(snap);
        mem.locked = false;
        return;
      }
      try {                                // 当日计数回退
        const c = memDay();
        c[snap.wasNew ? 'fresh' : 'review'] = Math.max(0, (c[snap.wasNew ? 'fresh' : 'review'] || 0) - 1);
        localStorage.setItem(MEMDAY_KEY, JSON.stringify(c));
      } catch (e) {}
      if (snap.existed) mem.map[snap.prev.qid] = snap.prev;
      else delete mem.map[snap.prev.qid];  // 首学题撤销后回到「没学过」状态（新卡身份恢复）
      // v38 #10：撤销「忘记」时清理重学标记和插入的重学卡
      if (mem.relearned && mem.relearned[snap.prev.qid]) {
        delete mem.relearned[snap.prev.qid];
        const idx = mem.list.findIndex((qq, ii) => ii > snap.idx && qq.id === snap.prev.qid);
        if (idx >= 0) mem.list.splice(idx, 1);   // 移除因重学而插入的重复卡
      }
      mem.i = snap.idx;
      toast('已撤销上一张的评分');
      renderMemorize();
    };
    $('#rateArea').querySelectorAll('button[data-q]').forEach(b => { b.onclick = () => rateCard(+b.dataset.q); });
    const ub = $('#memUndo');
    if (ub) ub.onclick = () => safe(doUndo(), '撤销失败');
    // v32 A6：键盘快捷键——空格/回车翻面；1/2/3 评分；Z 撤销（复习中有效）
    mem.keyHandler = (e) => {
      if (e.target.closest('input, textarea, select, button')) return;
      if (mem.review) return;
      const k = e.key;
      if (!flipped && (k === ' ' || k === 'Enter')) { e.preventDefault(); flip(); }
      else if (flipped && (k === '1' || k === '2' || k === '3')) { e.preventDefault(); rateCard(+k === 1 ? 1 : (+k === 2 ? 3 : 5)); }
      else if (flipped && (k === 'z' || k === 'Z')) { e.preventDefault(); safe(doUndo(), '撤销失败'); }
    };
    document.addEventListener('keydown', mem.keyHandler);
  }

  // ---------- 刷题模式 ----------
  let prac = null;
  let aiRequest = null;
  let aiHelpRequest = null;
  let practiceRender = 0;
  let aiReady = false;

  if (window.visualViewport) {
    const syncPracticeViewport = () => {
      const actions = $('#practiceActions');
      if (actions) actions.style.setProperty('--practice-keyboard-offset', Math.max(0, window.innerHeight - visualViewport.height - visualViewport.offsetTop) + 'px');
    };
    visualViewport.addEventListener('resize', syncPracticeViewport);
    visualViewport.addEventListener('scroll', syncPracticeViewport);
  }

  // ---------- v51 / v59：举一反三 · 按当前学科关键词动态关联同考点题 ----------
  const topicTermsCache = new Map();
  function topicTermsOf(q) {
    if (!q || !q.id) return [];
    const dom = curBankDomain(q);
    const cacheKey = dom + '|' + q.id;
    const cached = topicTermsCache.get(cacheKey);
    if (cached) return cached;
    const keywords = (window.DomainConfig && typeof DomainConfig.getKeywords === 'function')
      ? DomainConfig.getKeywords(dom) : [];
    let blob = String(q.stem || '') + ' ' + String(q.term || '') + ' ' + String(q.explanation || '') + ' ' + String(q.chapter || '');
    try {
      if (q.type === 'single' || q.type === 'multiple') {
        const keys = Scoring.answerKeys(q);
        if (Array.isArray(q.options)) {
          for (const o of q.options) {
            if (o && keys.indexOf(String(o.key || '').trim().toUpperCase()) >= 0) blob += ' ' + String(o.text || '');
          }
        }
      } else {
        blob += ' ' + Scoring.answerText(q);
      }
    } catch (_) { /* 答案异常时退回只用题干与解析匹配 */ }
    const lowBlob = blob.toLowerCase();
    const list = keywords.filter(t => lowBlob.indexOf(String(t).toLowerCase()) >= 0);
    topicTermsCache.set(cacheKey, list);
    return list;
  }

  // 某个考点在全库出现得越少 = 越具体 = 越值得关联
  let topicDfCache = { key: '', df: null };
  function topicDocFreq(pool) {
    const key = pool.length + '|' + (pool[0] ? pool[0].id : '') + '|' + (pool[pool.length - 1] ? pool[pool.length - 1].id : '');
    if (topicDfCache.key === key && topicDfCache.df) return topicDfCache.df;
    const df = Object.create(null);
    for (const q of pool) for (const t of topicTermsOf(q)) df[t] = (df[t] || 0) + 1;
    topicDfCache = { key, df };
    return df;
  }

  function topicWeight(df) {
    if (df <= 5) return 10;      // 东京公约、紧追权这种，几乎是同一考点
    if (df <= 15) return 6;
    if (df <= 40) return 3;
    return 1;                    // 国籍、中立这种泛词，单独命中不成立
  }

  function relatedPool() {
    if (S.questions && S.questions.length) return S.questions;
    return (prac && prac.list) || [];
  }

  // 题库里存在题干完全相同的重复条目，关联时只留一条
  function stemKeyOf(q) {
    return String(q && (q.stem || q.term) || '').replace(/[\s，。、（）()？！：:；;"'“”‘’,.!?]/g, '').slice(0, 30);
  }

  function findRelated(q, limit) {
    const pool = relatedPool();
    const mine = topicTermsOf(q);
    if (!mine.length || pool.length < 2) return [];
    const df = topicDocFreq(pool);
    const out = [];
    for (const other of pool) {
      if (!other || other.id === q.id) continue;
      const theirs = topicTermsOf(other);
      if (!theirs.length) continue;
      const shared = [];
      for (const t of mine) if (theirs.indexOf(t) >= 0) shared.push(t);
      if (!shared.length) continue;
      const sameChapter = (q.chapterId && other.chapterId === q.chapterId) ||
        (!q.chapterId && q.chapter && other.chapter === q.chapter);
      // 只有一个「国籍/中立」这类泛词、又不同章节的，不成立
      const strong = shared.filter(t => topicWeight(df[t] || 1) >= 6);
      if (!strong.length && shared.length < 2 && !sameChapter) continue;
      // 标签用最有区分度的那个考点，不用刚好排在前面的
      shared.sort((a, b) => topicWeight(df[b] || 1) - topicWeight(df[a] || 1));
      let score = 0;
      for (const t of shared) score += topicWeight(df[t] || 1);
      if (sameChapter) score += 5;
      if (other.type === q.type) score += 1;
      if (score < 6) continue;
      out.push({ q: other, score: score, shared: shared });
    }
    out.sort((a, b) => b.score - a.score);
    const seen = Object.create(null);
    seen[stemKeyOf(q)] = 1;
    const picked = [];
    for (const item of out) {
      const key = stemKeyOf(item.q);
      if (!key || seen[key]) continue;
      seen[key] = 1;
      picked.push(item);
      if (picked.length >= (limit || 3)) break;
    }
    return picked;
  }

  function relStem(q) {
    const s = String(q.type === 'term' ? (q.term || '') : (q.stem || '')).replace(/\s+/g, ' ').trim();
    return s.length > 40 ? s.slice(0, 40) + '…' : s;
  }

  function relatedHtml(q) {
    try {
      const items = findRelated(q, 3);
      if (!items.length) return '';
      const rows = items.map(it => {
        const tag = (it.shared[0] || '').slice(0, 9);
        return '<button type="button" class="rel-row" data-rel-jump="' + esc(it.q.id) + '">' +
          '<span class="rel-tag">' + esc(tag) + '</span>' +
          '<span class="rel-stem">' + esc(relStem(it.q)) + '</span>' +
          '<span class="rel-go">›</span></button>';
      }).join('');
      return '<div class="rel-block"><div class="rel-head">举一反三<span class="rel-count">同考点 ' + items.length + ' 题</span></div>' + rows + '</div>';
    } catch (_) { return ''; }
  }

  function bindRelated() {
    const box = $('#view-study .rel-block');
    if (!box || !prac) return;
    box.querySelectorAll('[data-rel-jump]').forEach(btn => {
      btn.onclick = () => {
        if (!prac || prac.locked) return;
        const id = btn.dataset.relJump;
        const pool = relatedPool();
        const target = pool.find(x => x && x.id === id) || prac.list.find(x => x && x.id === id);
        if (!target) { toast('这道题不在当前题库里'); return; }
        jumpToRelated(target);
      };
    });
  }

  function jumpToRelated(target) {
    const cur = prac.list[prac.i];
    // list 与 results 按下标一一对齐，插入必须成对搬动，否则答案会套到别的题上
    const pairs = prac.list.map((qq, idx) => [qq, prac.results[idx]]);
    const found = pairs.findIndex(p => p[0].id === target.id);
    const item = found >= 0 ? pairs.splice(found, 1)[0] : [target, undefined];
    const curIdx = pairs.findIndex(p => p[0].id === cur.id);
    const at = curIdx >= 0 ? curIdx + 1 : pairs.length;
    pairs.splice(at, 0, item);
    prac.list = pairs.map(p => p[0]);
    prac.results = pairs.map(p => p[1]);
    prac.i = at;
    prac.locked = false;
    SFX.flip();
    saveResume('practice', prac);
    renderPractice();
    toast('已切到关联题');
  }

  // ---------- v54：AI 解析（只留简洁版 + 按需展开详细版） ----------
  function aiHelpHtml(q) {
    try {
      if (!aiReady || !AI.hasKey() || !Scoring.hasAnswer(q)) return '';
      return '<div class="ai-help"><div class="btn-row">' +
        '<button class="btn secondary" data-ai-help="explain">AI 解析</button>' +
        '<button class="btn secondary hidden" data-ai-help="cancel">取消</button></div>' +
        '<div class="muted ai-note">点按钮才发送本题，不发送整库；AI 内容供参考。</div>' +
        '<div class="ai-result hidden" data-ai-help-result role="status"></div></div>';
    } catch (_) { return ''; }
  }

  function renderAiCard(container, data) {
    const points = data.points.map(p => '<li>' + esc(p) + '</li>').join('');
    container.innerHTML = '<div class="ai-card">' +
      '<div class="ai-oneline">' + esc(data.oneline) + '</div>' +
      '<ul class="ai-points">' + points + '</ul>' +
      (data.trap ? '<div class="ai-trap"><b>易错</b>' + esc(data.trap) + '</div>' : '') +
      '<button type="button" class="ai-more" data-ai-full>展开完整解析 ›</button>' +
      '<div class="ai-full hidden" data-ai-full-body></div></div>';
  }

  // 详细版只在用户主动点「展开完整解析」时才发第二次请求，平时不占额度
  function bindFullExplain(container, q, userAnswer, displayOpts) {
    const btn = container.querySelector('[data-ai-full]');
    const body = container.querySelector('[data-ai-full-body]');
    if (!btn || !body) return;
    btn.onclick = async () => {
      if (btn.dataset.loading === '1') return;
      if (btn.dataset.loaded === '1') {                   // 已拿过全文，之后只做展开/收起
        const nowHidden = body.classList.toggle('hidden');
        btn.textContent = nowHidden ? '展开完整解析 ›' : '收起完整解析 ›';
        return;
      }
      btn.dataset.loading = '1';
      btn.disabled = true;
      body.classList.remove('hidden');
      body.innerHTML = '<div class="ai-loading">正在展开…</div>';
      const controller = new AbortController();
      try {
        const proj = (window.Exam && typeof Exam.projectQuestionForDisplay === 'function')
          ? Exam.projectQuestionForDisplay(q, displayOpts, userAnswer)
          : { question: q, userAnswer: userAnswer };
        const text = await AI.explainFull(proj.question, proj.userAnswer, { signal: controller.signal, domain: curBankDomain(q) });
        if (controller.signal.aborted) return;
        body.innerHTML = '<div class="ai-full-text">' + esc(text) + '</div>';
        btn.dataset.loaded = '1';
        btn.textContent = '收起完整解析 ›';
      } catch (e) {
        if (!controller.signal.aborted) body.innerHTML = '<div class="ai-error">' + esc(e.message) + '</div>';
      } finally {
        btn.disabled = false;
        btn.dataset.loading = '0';
      }
    };
  }

  function bindAiHelp(q, userAnswer, displayOpts) {
    const box = $('#view-study .ai-help');
    if (!box) return;
    const result = box.querySelector('[data-ai-help-result]');
    const buttons = box.querySelectorAll('[data-ai-help]:not([data-ai-help="cancel"])');
    const cancel = box.querySelector('[data-ai-help="cancel"]');
    cancel.onclick = () => { if (aiHelpRequest) aiHelpRequest.abort(); };
    buttons.forEach(button => { button.onclick = async () => {
      if (button.disabled) return;
      if (aiHelpRequest) aiHelpRequest.abort();
      const controller = new AbortController();
      aiHelpRequest = controller;
      buttons.forEach(b => { b.disabled = true; });
      cancel.classList.remove('hidden');
      result.classList.remove('hidden');
      result.innerHTML = '<div class="ai-loading">正在生成…</div>';
      try {
        const proj = (window.Exam && typeof Exam.projectQuestionForDisplay === 'function')
          ? Exam.projectQuestionForDisplay(q, displayOpts, userAnswer)
          : { question: q, userAnswer: userAnswer };
        const data = await AI.explain(proj.question, proj.userAnswer, { signal: controller.signal, domain: curBankDomain(q) });
        if (controller.signal.aborted || curView !== 'study' || !document.contains(box)) return;
        renderAiCard(result, data);
        bindFullExplain(result, q, userAnswer, displayOpts);
      } catch (e) {
        if (curView === 'study' && document.contains(box)) {
          result.innerHTML = '<div class="ai-error">' + esc(e.code === 'ABORTED' ? '已取消，可稍后重新请求。' : e.message) + '</div>';
        }
      } finally {
        if (aiHelpRequest === controller) aiHelpRequest = null;
        if (document.contains(box)) { buttons.forEach(b => { b.disabled = false; }); cancel.classList.add('hidden'); }
      }
    }; });
  }

  function initAi() {
    const status = $('#aiStatus');
    try {
      if (!window.AI) throw new Error('判题模块未加载');
      // v57：老版本默认写的是 glm-4-flash，智谱现在的免费模型是 glm-4.7-flash（同样免费、能力更强）。
      // 只在「值恰好还是那个旧默认」时才替用户换掉，用户自己填的模型名一律不动。
      try {
        const savedModel = (localStorage.getItem('ai-model') || '').trim();
        if (savedModel === 'glm-4-flash') {
          localStorage.setItem('ai-model', 'glm-4.7-flash');
          toast('AI 模型已升级到 glm-4.7-flash（同样免费，判卷更准）');
        }
      } catch (_) { /* 存储不可用就跳过，用默认值 */ }
      $('#aiKeyInput').value = AI.getKey();
      $('#aiModelInput').value = AI.getModel();
      $('#aiProxyInput').value = AI.getProxy();
      $('#aiProxyConsent').checked = !!AI.getProxy();
      $('#aiProxyInput').oninput = () => { $('#aiProxyConsent').checked = false; };
      const sync = () => { status.textContent = AI.hasKey() ? '配置已保存，尚未验证连接：' + AI.getModel() + (AI.getProxy() ? ' · 自有代理 ' + new URL(AI.getProxy()).host : ' · 官方直连') : '未配置，仍可看答案自评'; };
      sync();
      aiReady = true;
      $('#aiSaveBtn').onclick = () => {
        try {
          const proxy = AI.validateProxy($('#aiProxyInput').value);
          AI.validateKey($('#aiKeyInput').value);
          if (proxy && !$('#aiProxyConsent').checked) { status.textContent = '请先确认此代理由你管理或信任，再保存。'; return; }
          AI.setModel($('#aiModelInput').value);
          AI.setKey($('#aiKeyInput').value);
          AI.setProxy(proxy);
          sync();
          toast(AI.hasKey() ? 'AI 配置已保存' : 'AI 已停用');
        } catch (e) { status.textContent = '保存失败：' + e.message; }
      };
      $('#aiTestBtn').onclick = async () => {
        try {
          const proxy = AI.validateProxy($('#aiProxyInput').value);
          AI.validateKey($('#aiKeyInput').value);
          if ($('#aiKeyInput').value.trim() !== AI.getKey() || ($('#aiModelInput').value.trim() || 'glm-4.7-flash') !== AI.getModel() || proxy !== AI.getProxy()) {
            status.textContent = '输入框有未保存的修改，请先点“保存配置”再测试。'; return;
          }
        } catch (e) { status.textContent = e.message; return; }
        const button = $('#aiTestBtn');
        button.disabled = true;
        $('#aiSaveBtn').disabled = true;
        status.textContent = '正在测试已保存的配置：' + (AI.getProxy() ? '自有代理' : '官方直连') + '…';
        try { await AI.testConnection(); status.textContent = '连接成功：' + AI.getModel() + (AI.getProxy() ? ' · 自有代理' : ' · 官方直连'); }
        catch (e) { status.textContent = e.message; }
        finally { button.disabled = false; $('#aiSaveBtn').disabled = false; }
      };
    } catch (e) {
      aiReady = false;
      status.textContent = 'AI 暂不可用：' + e.message + '；题库和自评仍可使用';
      $('#aiSaveBtn').disabled = true;
      $('#aiTestBtn').disabled = true;
      console.warn('[AI] 初始化失败，基础功能继续运行');
    }
  }

  // ---------- v55：语音输入（主观题口述作答） ----------
  let voiceRec = null;          // 正在进行的录音句柄，切题/离开时必须停掉
  let voiceBusy = false;        // 转写请求进行中，防重复点

  async function stopVoiceIfAny() {
    if (!voiceRec) return;
    try { voiceRec.cancel(); } catch (_) {}
    voiceRec = null;
  }

  function initAsr() {
    const status = $('#asrStatus');
    if (!status) return;
    try {
      if (!window.ASR) throw new Error('语音模块未加载');
      const seg = $('#asrProviderSeg');
      const syncSeg = () => {
        const cur = ASR.getProvider();
        seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === cur));
        const info = ASR.providerInfo();
        const has = ASR.hasKey();
        $('#asrKeyInput').value = ASR.getKey('siliconflow');
        $('#asrKeyInput').placeholder = cur === 'zhipu'
          ? '选智谱时这里可以留空，直接用上面的 AI Key'
          : '硅基流动 API Key（免费，需实名）';
        status.textContent = has
          ? '已配置：' + info.label + ' · ' + info.model
          : '未配置：' + info.note;
      };
      seg.querySelectorAll('button').forEach(b => {
        b.onclick = () => {
          try { ASR.setProvider(b.dataset.v); syncSeg(); }
          catch (e) { status.textContent = e.message; }
        };
      });
      $('#asrSaveBtn').onclick = () => {
        try {
          const cur = ASR.getProvider();
          if (cur === 'siliconflow') ASR.setKey($('#asrKeyInput').value, 'siliconflow');
          syncSeg();
          toast(ASR.hasKey() ? '语音配置已保存' : '语音配置已清空');
        } catch (e) { status.textContent = '保存失败：' + e.message; }
      };
      syncSeg();
    } catch (e) {
      status.textContent = '语音暂不可用：' + e.message;
    }
  }

  function voiceHtml() {
    if (!window.ASR) return '';
    return '<div class="voice-row">' +
      '<button type="button" class="voice-btn" id="voiceBtn">🎤 语音输入</button>' +
      '<span class="voice-hint" id="voiceHint">点一下开始说，再点一下转文字</span></div>';
  }

  function bindVoiceInput(q) {
    const btn = $('#voiceBtn');
    const hint = $('#voiceHint');
    if (!btn) return;
    btn.onclick = async () => {
      if (voiceBusy) return;
      const ta = $('#essayInput');
      if (!ta) return;
      // 已在录音 → 停止并转写
      if (voiceRec) {
        const cur = voiceRec;
        voiceRec = null;
        voiceBusy = true;
        btn.textContent = '转写中…';
        btn.classList.remove('recording');
        btn.disabled = true;
        if (hint) hint.textContent = '正在上传识别，稍等…';
        try {
          const blob = await cur.stop();
          const text = await ASR.transcribe(blob);
          ta.value = (ta.value ? ta.value.replace(/\s*$/, '') + ' ' : '') + text;
          exam.answers[q.id] = { q: q, value: ta.value.trim(), type: q.type };
          if (hint) hint.textContent = '已插入 ' + text.length + ' 个字，可以接着说';
        } catch (e) {
          if (hint) hint.textContent = e.message;
          toast(e.message);
        } finally {
          voiceBusy = false;
          btn.disabled = false;
          btn.textContent = '🎤 语音输入';
        }
        return;
      }
      // 未录音 → 开始
      if (!ASR.hasKey()) {
        toast(ASR.getProvider() === 'zhipu'
          ? '先在上面的「AI 判题」里填好智谱 Key'
          : '先去设置里填硅基流动 Key（免费，需实名）');
        return;
      }
      try {
        voiceRec = await ASR.startRecording();
        btn.textContent = '⏹ 点击结束';
        btn.classList.add('recording');
        if (hint) hint.textContent = '正在录音…说完点一下按钮';
      } catch (e) {
        voiceRec = null;
        toast(e.message);
        if (hint) hint.textContent = e.message;
      }
    };
  }

  function aiGradeHtml(q) {
    try {
      if (!aiReady || !AI.hasKey() || !Scoring.hasAnswer(q) || !['term', 'essay', 'fill'].includes(q.type)) return '';
      return (Scoring.isSelfAssess(q) ? '<textarea id="aiAnswerInput" class="ai-answer-input" placeholder="先写下你的答案，可选择 AI 判题或看答案自评" maxlength="12000"></textarea>' : '') +
        '<div class="btn-row"><button class="btn secondary" id="aiGradeBtn">AI 判题</button><button class="btn secondary hidden" id="aiCancelBtn">取消判题</button></div>' +
        '<div id="aiGradeResult" class="ai-result hidden" role="status"></div>';
    } catch (e) { return '<div class="muted">AI 暂不可用，请使用原有自评或提交方式。</div>'; }
  }

  function bindAiGrade(q) {
    const button = $('#aiGradeBtn');
    if (!button) return;
    const input = $('#aiAnswerInput') || $('#fillInput');
    const result = $('#aiGradeResult');
    const cancel = $('#aiCancelBtn');
    const session = prac, index = prac.i, token = practiceRender;
    const current = () => curView === 'study' && prac === session && prac.i === index && practiceRender === token && prac.list[index] === q && (!prac.results[index] || prac.results[index] === 'skip') && document.contains(result);
    input.addEventListener('input', () => { result.replaceChildren(); result.classList.add('hidden'); });
    cancel.onclick = () => { if (aiRequest) aiRequest.abort(); };
    button.onclick = async () => {
      if (!current() || button.disabled) return;
      const answer = input.value.trim();
      if (!answer) { toast('请先填写答案'); return; }
      const controller = new AbortController();
      aiRequest = controller;
      button.disabled = true;
      input.disabled = true;
      cancel.classList.remove('hidden');
      result.classList.remove('hidden');
      result.textContent = '正在判题，结果仅供参考，确认后才记入本次作答…';
      try {
        const suggestion = await AI.grade(q, answer, { signal: controller.signal, domain: curBankDomain(q) });
        if (!current() || controller.signal.aborted) return;
        const labels = { correct: '建议：正确', partial: '部分正确，建议按错题复习', incorrect: '建议：错误', uncertain: '无法可靠判定，请自评' };
        result.textContent = labels[suggestion.verdict] + '\n' + suggestion.explanation +
          (suggestion.missingPoints.length ? '\n缺失要点：\n' + suggestion.missingPoints.join('\n') : '');
        const row = document.createElement('div');
        row.className = 'btn-row';
        for (const [label, right] of [['算对', true], ['算错', false]]) {
          const confirmButton = document.createElement('button');
          confirmButton.className = 'btn secondary';
          confirmButton.textContent = label;
          confirmButton.onclick = () => {
            if (!current() || input.value.trim() !== answer) return;
            row.querySelectorAll('button').forEach(b => { b.disabled = true; });
            safe(finishPractice(q, right, answer), '确认判题失败');
          };
          row.appendChild(confirmButton);
        }
        result.appendChild(row);
      } catch (e) {
        if (current()) result.textContent = e.name === 'AbortError' ? '已取消，可重试或看答案自评。' : e.message + '；未计入作答，可重试或自评。';
      } finally {
        if (aiRequest === controller) aiRequest = null;
        if (current()) { button.disabled = false; input.disabled = false; cancel.classList.add('hidden'); }
      }
    };
  }

  async function ensurePracticeSaved() {
    if (!prac) {
      const resume = getResumeAny();
      if (resume && (resume.results || []).some(r => r && r !== 'skip' && r.saved === false)) {
        toast('上轮有未保存作答，请先继续上次并重试保存'); return false;
      }
    }
    if (prac) {
      await Promise.all(prac.results.filter(r => r && r !== 'skip' && r.savePromise).map(r => r.savePromise));
      if (prac.results.some(r => r && r !== 'skip' && r.saved === false)) { toast('上轮有未保存作答，请先续刷并重试保存'); return false; }
    }
    return true;
  }

  async function startPractice(opts) {
    opts = opts || {};
    if (!await ensurePracticeSaved()) return;
    cleanupStudy();
    const startToken = practiceRender;
    stopTimer(prac);                        // v21：防上一轮的 interval 泄漏
    const unique = [...new Map((opts.list || S.pool).map(q => [q.id, q])).values()];
    if (!unique.length) { toast('当前没有可练习的题目'); return; }
    const order = opts.order || 'rand';
    const pool = order === 'seq' ? unique : shuffle(unique);
    const session = { list: pool, i: 0, wrong: [], correct: 0, wrongIds: [], skipped: [], results: [], title: opts.title || '刷题', startAt: Date.now(), timer: null,
      source: opts.source || null, returnTo: opts.returnTo || null, order, progressMap: {}, displayOptsByQid: {}, finished: false, bankId: S.bank && S.bank.id, mixed: !!S.mixed };
    prac = session;
    S.studySource = session.source;
    const bankIds = [...new Set(pool.map(q => q.bankId))];
    const progress = (await Promise.all(bankIds.map(id => DB.listProgress(id)))).flat();
    if (prac !== session || startToken !== practiceRender) return;
    progress.forEach(p => { session.progressMap[p.qid] = p; });
    S.pool = pool.slice();
    // 面包屑定位：从模块精讲进来的直接回对应模块，从错题本进来的回错题本
    if (session.returnTo) {
      setBack('returnTo', session.returnTo.kind === 'lesson' ? '‹ 返回模块' : '‹ 精讲目录');
    } else {
      setBack(session.source && session.source.kind === 'wrong' ? 'wrong' : (S.mixed ? 'mixed' : 'bank'),
        session.source && session.source.kind === 'wrong' ? '‹ 错题本' : (S.mixed ? '‹ 首页' : '‹ 题库'));
    }
    $('#title').textContent = prac.title;
    renderPractice();
  }
  function renderPractice() {
    if (aiRequest) { aiRequest.abort(); aiRequest = null; }
    if (aiHelpRequest) { aiHelpRequest.abort(); aiHelpRequest = null; }
    practiceRender++;
    const view = $('#view-study'); showView('study');
    view.classList.add('practice-view');
    view.classList.remove('has-save-error');
    if (prac) prac.locked = false;        // v14：每题渲染时解锁，防连点连跳
    if (prac.i >= prac.list.length) return renderPracticeResult();
    const q = prac.list[prac.i];
    const total = prac.list.length;
    prac.renderedAt = Date.now();   // F2：展示→作答的耗时起点
    saveResume('practice', prac);   // v23：每题存档，退出可续
    const rec = prac.results && prac.results[prac.i];
    prac.displayOptsByQid = prac.displayOptsByQid || {};
    let displayOpts = prac.displayOptsByQid[q.id];
    if (!displayOpts && (q.type === 'single' || q.type === 'multiple')) {
      displayOpts = window.Exam
        ? Exam.buildDisplayOptions(q, isOptShuffleOn())
        : (q.options || []).map(o => ({ displayKey: o.key, origKey: o.key, text: o.text }));
      prac.displayOptsByQid[q.id] = displayOpts;
    }
    const qProg = prac.progressMap && prac.progressMap[q.id];
    const revisedHtml = (qProg && qProg.revisedNotice)
      ? `<div class="revised-notice">🔄 ${esc(qProg.revisedNotice)}</div>` : '';
    let body = '';
    // 已答题统一只读回看，刷新续刷也不重复提交。
    if (rec && rec !== 'skip') {
      const label = TYPE_LABEL[q.type];
      const front = (q.type === 'term') ? q.term : q.stem;
      const isChoice = (q.type === 'single' || q.type === 'multiple' || q.type === 'judge');
      const keys = isChoice ? Scoring.answerKeys(q) : [];
      const pickedList = isChoice
        ? [].concat(rec.picked == null ? [] : rec.picked).map(x => String(x).trim().toUpperCase()).filter(Boolean)
        : [];
      const judgeWant = q.type === 'judge' ? (Scoring.normKeys(q.answer) === '1' ? '1' : '0') : '';
      let optsHtml = '';
      if (q.type === 'judge') {
        optsHtml = [['1', '对'], ['0', '错']].map(pair => {
          let cls = 'option locked';
          if (pair[0] === judgeWant) cls += ' correct';
          if (pickedList.indexOf(pair[0]) >= 0 && pair[0] !== judgeWant) cls += ' wrong';
          return '<div class="' + cls + '"><span class="key">' + (pair[0] === '1' ? '✓' : '✗') + '</span> <span class="opt-t">' + pair[1] + '</span></div>';
        }).join('');
      } else if (isChoice && Array.isArray(displayOpts) && displayOpts.length) {
        optsHtml = displayOpts.map(o => {
          const k = o.origKey;
          let cls = 'option locked';
          if (keys.indexOf(k) >= 0) cls += ' correct';
          if (pickedList.indexOf(k) >= 0 && keys.indexOf(k) < 0) cls += ' wrong';
          return '<div class="' + cls + '"><span class="key">' + esc(o.displayKey) + '</span> <span class="opt-t">' + rti(o.text) + '</span></div>';
        }).join('');
      }
      let pickedText = '';
      if (isChoice) {
        pickedText = pickedList.length
          ? pickedList.map(k => {
              if (q.type === 'judge') return k === '1' ? '对' : '错';
              const hit = (displayOpts || []).find(x => x.origKey === k) || (q.options || []).find(x => String(x.key).trim().toUpperCase() === k);
              const showK = hit ? (hit.displayKey || hit.key) : k;
              return hit ? showK + '. ' + hit.text : k;
            }).join('；')
          : '未作答';
      } else if (rec.picked != null && String(rec.picked).trim()) {
        pickedText = String(rec.picked).trim();
      }
      const mappedRightKeys = (displayOpts && window.Exam)
        ? Exam.mapOrigKeysToDisplay(displayOpts, keys).map(o => o.displayKey)
        : keys;
      const answerLine = isChoice
        ? (q.type === 'judge' ? (judgeWant === '1' ? '对' : '错') : mappedRightKeys.join('、'))
        : Scoring.answerText(q);
      view.innerHTML =
        `<div class="tag" style="display:inline-block;font-size:12px;padding:3px 10px;border-radius:999px;background:var(--primary);color:#fff;margin-bottom:12px">${esc(label)}</div>
        ${revisedHtml}
        <div class="q-stem">${q.type === 'term' ? rti(front) : rt(front)}</div>` +
        optsHtml +
        `<div class="review-note ${rec.right ? 'ok' : 'bad'}">${rec.right ? '✓ 当时答对' : '✗ 当时答错'}${pickedText ? '<span class="review-picked">你的作答：' + rti(pickedText) + '</span>' : ''}</div>` +
        (!isChoice ? `<div class="review-answer"><b>参考答案</b>${rt(answerLine)}</div>` : '') +
        (q.explanation ? `<div class="feedback">解析：${rt(q.explanation)}</div>` : '') +
        '<div id="wrongStreakProgress" class="muted"></div>' + relatedHtml(q) + aiHelpHtml(q) +
        `<div class="btn-row" style="margin-top:14px">` +
        `<button class="btn secondary" id="prevQBtn2" ${prac.i === 0 ? 'disabled' : ''}>‹ 上一题</button></div>` +
        `<div id="practiceActions" class="practice-actions"><div id="practiceSaveStatus" role="status"></div><div id="nextWrap"><button class="btn" id="nextBtn">${prac.i + 1 >= total ? '查看结果 ›' : '下一题 ›'}</button></div></div>`;
      $('#nextBtn').onclick = () => { prac.locked = false; SFX.flip(); prac.i++; renderPractice(); };
      const pb2 = $('#prevQBtn2');
      if (pb2) pb2.onclick = () => { prac.locked = false; prac.i--; renderPractice(); };
      startTimerChip(prac);
      bindRelated();
      bindAiHelp(q, rec.picked, displayOpts);
      updatePracticeSaveStatus();
      window.scrollTo({ top: 0 });
      return;
    }

    // 自评题：名词解释 / 简答 / 答案过长的填空
    if (Scoring.isSelfAssess(q)) {
      const label = q.type === 'fill' ? '填空题（答案较长，自评）' : TYPE_LABEL[q.type];
      const front = (q.type === 'term') ? q.term : q.stem;
      body = `<div class="tag" style="display:inline-block;font-size:12px;padding:3px 10px;border-radius:999px;background:var(--primary);color:#fff;margin-bottom:12px">${esc(label)}</div>
        ${revisedHtml}
        <div class="q-stem">${q.type === 'term' ? rti(front) : rt(front)}</div>
        <button class="btn" id="revealTerm">显示答案</button>
        <div id="termBack" class="hidden" style="margin-top:14px">
          <div class="feedback ok">${rt(Scoring.answerText(q))}</div>
          <div class="btn-row" style="margin-top:14px">
            <button class="btn rate-know" id="tRight">答对了</button>
            <button class="btn rate-forget" id="tWrong">没答对</button>
          </div>
        </div>`;
    } else if (q.type === 'fill') {
      body = `${revisedHtml}<div class="q-stem"><span class="qnum">填空题 ${prac.i + 1}/${total}</span>${rt(q.stem)}</div>
        <input type="text" id="fillInput" class="fill-input" placeholder="输入答案，回车或点「确定」提交" autocomplete="off" />
        <button class="btn" id="fillSubmit">确定</button>`;
    } else if (q.type === 'judge') {
      body = `${revisedHtml}<div class="q-stem"><span class="qnum">判断题 ${prac.i + 1}/${total}</span>${rt(q.stem)}</div>
        <div class="option" data-v="1"><span class="key">✓</span> <span class="opt-t">对</span></div>
        <div class="option" data-v="0"><span class="key">✗</span> <span class="opt-t">错</span></div>`;
    } else {
      const opts = displayOpts || (q.options || []).map(o => ({ displayKey: o.key, origKey: o.key, text: o.text }));
      body = `${revisedHtml}<div class="q-stem"><span class="qnum">${TYPE_LABEL[q.type]} ${prac.i + 1}/${total}</span>${rt(q.stem)}</div>` +
        opts.map(o => `<div class="option" data-k="${esc(o.origKey)}" data-dk="${esc(o.displayKey)}"><span class="key">${esc(o.displayKey)}</span> <span class="opt-t">${rti(o.text)}</span></div>`).join('');
    }
    body += aiGradeHtml(q);
    // v14：题干+选项包一层 .slide-in，切题时从右侧滑入，不再是"啪"地整屏替换
    // v28：导航行常驻（上一题 / 跳过）；results[i] 有作答记录时进「回看」模式
    view.innerHTML =
      `<div class="progress-top"><span class="pnum">${prac.i + 1}/${total}</span>` +
      `<span class="mtimer" id="mtTimer">⏱ ${fmtElapsed(Date.now() - (prac.startAt || Date.now()))}</span>` +
      `<div class="progress-bar"><span style="width:${(prac.i / total) * 100}%"></span></div></div>` +
      `<div class="study-body slide-in">${body}</div>` +
      `<div id="pracFeedback"></div>` +
      `<div id="pracNav" class="eq-row" style="margin-top:14px">` +
        `<button class="btn secondary" id="prevQBtn"${prac.i === 0 ? ' disabled' : ''}>‹ 上一题</button>` +
        `<button class="btn secondary" id="skipBtn">跳过 ›</button>` +
      `</div>` +
      `<div id="wrongStreakProgress" class="muted"></div>` +
      `<div id="practiceActions" class="practice-actions hidden"><div id="practiceSaveStatus" role="status"></div><div id="nextWrap" class="hidden"><button class="btn" id="nextBtn" style="width:100%">下一题 ›</button></div></div>`;
    startTimerChip(prac);           // v21：本轮用时 chip
    $('#prevQBtn').onclick = () => {
      if (prac.locked || prac.i === 0) return;
      prac.locked = true;
      prac.i--; renderPractice();          // 已答过的题以回看态呈现
    };
    $('#skipBtn').onclick = () => {
      if (prac.locked) return;
      prac.locked = true;
      SFX.flip();
      if (prac.results[prac.i] !== 'skip') prac.skipped.push(q.id);
      prac.results[prac.i] = 'skip';
      prac.i++; renderPractice();
    };

    bindAiGrade(q);
    updatePracticeSaveStatus();

    // 自评题（名词解释 / 简答 / 长答案填空）
    if (Scoring.isSelfAssess(q)) {
      $('#revealTerm').onclick = () => {
        $('#termBack').classList.remove('hidden'); $('#revealTerm').classList.add('hidden');
        $('#tRight').onclick = () => finishPractice(q, true, ($('#aiAnswerInput') || {}).value || '自评');
        $('#tWrong').onclick = () => finishPractice(q, false, ($('#aiAnswerInput') || {}).value || '自评');
      };
      return;
    }
    // 填空题：输入作答
    if (q.type === 'fill') {
      const submit = () => {
        const inp = $('#fillInput');
        const v = (inp.value || '').trim();
        if (!v) { toast('请先输入答案'); return; }
        inp.disabled = true;
        const btn = $('#fillSubmit'); if (btn) btn.disabled = true;
        // 判分走 scoring：归一化后比较，忽略空格/标点/全角半角
        const right = Scoring.isRight(q, v);
        inp.classList.add(right ? 'fill-right' : 'fill-wrong');
        finishPractice(q, right, v);
      };
      $('#fillSubmit').onclick = submit;
      $('#fillInput').onkeydown = (e) => { if (e.key === 'Enter') submit(); };
      $('#fillInput').focus();
      return;
    }
    const opts = view.querySelectorAll('.option');
    if (q.type === 'multiple') {
      // v38 #2（外部审查）：多选题改为「选齐再确认」——点击切换选中，确认后统一判分
      const picked = new Set();
      opts.forEach(op => {
        op.onclick = () => {
          if (op.classList.contains('locked')) return;
          const k = op.dataset.k;
          if (picked.has(k)) { picked.delete(k); op.classList.remove('chosen'); }
          else { picked.add(k); op.classList.add('chosen'); }
          updateLabel();
        };
      });
      const confirmBtn = document.createElement('button');
      confirmBtn.className = 'btn';
      confirmBtn.id = 'multiConfirm';
      confirmBtn.textContent = '确认答案（已选 ' + picked.size + ' 个）';
      confirmBtn.style.cssText = 'margin-top:14px;width:100%';
      const updateLabel = () => { confirmBtn.textContent = '确认答案（已选 ' + picked.size + ' 个）'; };
      $('#practiceActions').appendChild(confirmBtn);
      $('#practiceActions').classList.remove('hidden');
      confirmBtn.onclick = () => {
        if (confirmBtn.disabled || prac.results[prac.i] && prac.results[prac.i] !== 'skip') return;
        if (!picked.size) { toast('至少选一个选项'); return; }
        const keys = Array.from(picked);
        opts.forEach(o => o.classList.add('locked'));
        confirmBtn.disabled = true;
        confirmBtn.remove();
        const right = Scoring.isRight(q, keys);
        const correctKeys = Scoring.answerKeys(q);
        opts.forEach(o => {
          if (correctKeys.indexOf(String(o.dataset.k).toUpperCase()) >= 0) o.classList.add('correct');
          if (keys.includes(o.dataset.k) && !correctKeys.includes(String(o.dataset.k).toUpperCase())) o.classList.add('wrong');
        });
        if (right) view.querySelectorAll('.option.correct').forEach(o => o.classList.add('pop'));
        else view.querySelectorAll('.option.wrong').forEach(o => o.classList.add('shake'));
        finishPractice(q, right, keys);
      };
    } else {
      // 单选/判断：保持一次点击提交
      opts.forEach(op => {
        op.onclick = () => {
          if (op.classList.contains('locked')) return;
          opts.forEach(o => o.classList.add('locked'));
          const picked = (q.type === 'judge') ? op.dataset.v : op.dataset.k;
          const right = Scoring.isRight(q, picked);
          op.classList.add('chosen');
          if (q.type === 'judge') {
            const want = q.answer ? '1' : '0';
            opts.forEach(o => { if (o.dataset.v === want) o.classList.add('correct'); });
          } else {
            const keys = Scoring.answerKeys(q);
            opts.forEach(o => { if (keys.indexOf(String(o.dataset.k).toUpperCase()) >= 0) o.classList.add('correct'); });
          }
          if (!right) op.classList.add('wrong');
          if (right) view.querySelectorAll('.option.correct').forEach(o => o.classList.add('pop'));
          else op.classList.add('shake');
          finishPractice(q, right, picked);
        };
      });
    }

  }
  // v36 / v59：大号答案横幅 —— 若传入 displayOpts，自动将原始正确键映射为屏幕当前视觉显示字母
  function ansBanner(q, right, displayOpts) {
    let keys = [];
    let txt = '';
    if (q.type === 'judge') {
      keys = [q.answer ? '对' : '错'];
    } else if (displayOpts && window.Exam && (q.type === 'single' || q.type === 'multiple')) {
      const mapped = Exam.mapOrigKeysToDisplay(displayOpts, Scoring.answerKeys(q));
      keys = mapped.map(o => o.displayKey);
      txt = mapped.map(o => o.displayKey + '. ' + o.text).join('　');
    } else {
      if (Array.isArray(q.answer)) keys = q.answer.map(String);
      else if (q.answer != null && q.type !== 'fill') keys = String(q.answer).replace(/[\s,，、]/g, '').split('');
      else if (q.type === 'fill') keys = [Scoring.answerText(q)];
      txt = q.type === 'fill' ? '' : Scoring.answerText(q);
    }
    const badges = keys.map(k => '<span class="ans-key">' + esc(k) + '</span>').join('');
    const plainTxt = txt && txt.length <= 90 ? '<span class="ans-txt">' + rti(txt) + '</span>' : '';
    return '<div class="ans-banner' + (right === false ? ' bad' : '') + '">' +
      (right ? '<span>✅ 答对</span>' : '<span>正确答案</span>') + badges + plainTxt + '</div>';
  }

  async function finishPractice(q, right, picked) {
    if (!prac || curView !== 'study' || prac.list[prac.i] !== q) return;
    // v38 #4：幂等——同一题本轮只允许一次有效提交（双击/回看/异步竞态全挡住）
    if (prac.results[prac.i] && prac.results[prac.i] !== 'skip') return;
    if (aiRequest) { aiRequest.abort(); aiRequest = null; }
    const aiButton = $('#aiGradeBtn');
    if (aiButton) aiButton.disabled = true;
    const aiInput = $('#aiAnswerInput');
    if (aiInput) aiInput.disabled = true;
    const aiCancel = $('#aiCancelBtn');
    if (aiCancel) aiCancel.classList.add('hidden');
    ['#multiConfirm', '#fillSubmit', '#revealTerm', '#tRight', '#tWrong', '#aiGradeBtn'].forEach(sel => { const el = $(sel); if (el) el.remove(); });
    const fillInput = $('#fillInput');
    if (fillInput) { fillInput.disabled = true; fillInput.blur(); }
    if (aiInput) aiInput.blur();
    const aiResult = $('#aiGradeResult');
    if (aiResult) aiResult.querySelectorAll('.btn-row').forEach(row => { row.remove(); });
    if (right) SFX.right(); else SFX.wrong();
    const fb = $('#pracFeedback');
    const displayOpts = prac.displayOptsByQid ? prac.displayOptsByQid[q.id] : null;
    const banner = Scoring.isSelfAssess(q) ? '' : ansBanner(q, right, displayOpts);
    let html = banner + (right
      ? `<div class="feedback ok">✓ 答对${q.explanation ? `<span class="sub">解析：${rt(q.explanation)}</span>` : ''}</div>`
      : `<div class="feedback bad">✗ 答错${q.explanation ? `<span class="sub">解析：${rt(q.explanation)}</span>` : ''}</div>`);
    if (!Scoring.hasAnswer(q)) {
      html += `<div class="muted" style="margin-top:6px;font-size:13px">⚠️ 这道题没识别到答案，已按「答错」计，建议导出后手工补上</div>`;
    }
    fb.innerHTML = html + relatedHtml(q) + aiHelpHtml(q);
    bindRelated();
    bindAiHelp(q, picked, displayOpts);
    if (right) prac.correct++; else prac.wrongIds.push(q.id);
    // v28：记作答记录（回看用）；回看补答跳过的题要把它从跳过清单里捞回来
    const wasSkip = prac.results[prac.i] === 'skip';
    const session = prac, index = prac.i;
    session.results[index] = { right, picked, saved: false,
      session: { id: DB.uid(), bankId: q.bankId || S.bank.id, qid: q.id, mode: 'practice', right,
        ms: Date.now() - (prac.renderedAt || Date.now()), ts: Date.now() } };
    if (wasSkip) prac.skipped = prac.skipped.filter(id => id !== q.id);
    // v33.2 F06：进度+流水一个事务（原先分两次写、流水还是 fire-and-forget，
    // 中途退出会产生「有流水没进度」的两套事实）
    saveResume('practice', prac);  // v38 #5：提交后立即更新快照
    // 先让用户可以继续，再写库 —— 存储失败绝不能把人卡死在这一题
    $('#nextWrap').classList.remove('hidden');
    $('#practiceActions').classList.remove('hidden');
    $('#skipBtn').classList.add('hidden');
    $('#nextBtn').textContent = prac.i + 1 >= prac.list.length ? '查看结果 ›' : '下一题 ›';
    // v14：锁一下，避免连点"下一题"跳掉两题
    $('#nextBtn').onclick = () => {
      if (prac.locked) return;
      prac.locked = true;
      SFX.flip();                          // v22：切题轻「刷」
      prac.i++; renderPractice();
    };

    await persistPracticeAnswer(session, index);
  }

  function updatePracticeSaveStatus() {
    if (!prac || curView !== 'study' || prac.i >= prac.list.length) return;
    const status = $('#practiceSaveStatus');
    if (!status) return;
    const record = prac.results[prac.i];
    const failed = record && record !== 'skip' && record.saved === false && !record.saving;
    const oldRetry = $('#practiceSaveRetry');
    if (oldRetry) oldRetry.remove();
    $('#view-study').classList.toggle('has-save-error', !!failed);
    status.textContent = record && record !== 'skip' && record.saved === false ? (record.saving ? '正在保存本次作答…' : '本次作答尚未保存') : '';
    if (failed) {
      const retry = document.createElement('button');
      retry.id = 'practiceSaveRetry'; retry.className = 'btn secondary'; retry.textContent = '作答未保存，重试保存';
      const session = prac, index = prac.i;
      retry.onclick = () => persistPracticeAnswer(session, index);
      $('#practiceActions').prepend(retry);
    }
    const streak = $('#wrongStreakProgress');
    const p = prac.progressMap[prac.list[prac.i].id];
    if (streak) streak.textContent = DB.wrongCount(p) > 0 || prac.source && prac.source.kind === 'wrong'
      ? '已连续答对 ' + (p && p.wrongStreak || 0) + ' / ' + DB.wrongGradN() + ' 次' + (record && record.saved === false ? '（本次尚未保存）' : '') : '';
  }

  async function persistPracticeAnswer(session, index) {
    const record = session.results[index], q = session.list[index];
    if (!record || record === 'skip' || record.saved !== false) return;
    if (record.saving) return record.savePromise;
    record.saving = true;
    record.savePromise = (async () => {
      try {
        if (!record.progress) {
          let p = await DB.getProgress(q.id) || { qid: q.id, bankId: record.session.bankId, ease: 2.5, interval: 0, reps: 0, due: 0, lapses: 0 };
          record.beforeStreak = p.wrongStreak || 0;
          if (p.revisedNotice) delete p.revisedNotice;
          p.practice = p.practice || { correct: 0, wrong: 0 };
          if (record.right) {
            p.practice.correct++;
            p.wrongStreak = (p.wrongStreak || 0) + 1;   // v24：连续答对，攒够毕业
          }
          else {
            p.practice.wrong++;
            p.lapses = (p.lapses || 0) + 1;
            p.wrongStreak = 0;                           // v24：答错即断连续
            p.lastWrong = Date.now();       // 错题本排序用
            p.wrongDismissed = false;       // 曾被移除的再答错要收回来
          }
          // v32 A3：客观题答对进入低频抽查；自评或答错立即可复习。
          if (record.right && !Scoring.isSelfAssess(q)) {
            if (!p.inSrs) {
              p.enrollment = 'sampling';
              p.sampleStep = 0;
              p.due = Date.now() + SAMPLE_DAYS[0] * 86400000;
            }
          } else {
            p.inSrs = true;
            p.due = Date.now();
          }
          record.progress = p;
          if (prac === session) saveResume('practice', session);
        }
        await DB.commitStudy([record.progress], [record.session]);
        record.saved = true;
        session.progressMap[q.id] = await DB.getProgress(q.id);
      } catch (e) {
        reportErr('保存失败，请重试保存或导出备份', e);
      } finally {
        record.saving = false;
        if (prac === session && !session.finished) saveResume('practice', session);
        if (prac === session) updatePracticeSaveStatus();
      }
    })();
    if (prac === session) updatePracticeSaveStatus();
    return record.savePromise;
  }
  async function renderPracticeResult() {
    const session = prac;
    const token = practiceRender;
    session.resultPage = true;
    await Promise.all(session.results.filter(r => r && r !== 'skip' && r.savePromise).map(r => r.savePromise));
    if (prac !== session || curView !== 'study' || token !== practiceRender) return;
    const total = prac.list.length;
    const skippedN = (prac.skipped || []).length;
    const answered = prac.correct + prac.wrongIds.length;   // v28：跳过的不进正确率分母
    const acc = answered ? Math.round(prac.correct / answered * 100) : 0;
    // v21：本轮用时 + 平均每题（复习错题重开的 prac 有自己的 startAt）
    const usedMs = Date.now() - (prac.startAt || Date.now());
    const used = fmtElapsed(usedMs);
    const avg = answered ? Math.max(1, Math.round(usedMs / 1000 / answered)) : 0;
    stopTimer(prac);
    const unsaved = session.results.filter(r => r && r !== 'skip' && r.saved === false).length;
    session.finished = unsaved === 0;
    if (!unsaved) clearResume();
    else saveResume('practice', session);
    const progs = (await Promise.all([...new Set(session.list.map(q => q.bankId))].map(id => DB.listProgress(id)))).flat();
    if (prac !== session || curView !== 'study' || token !== practiceRender) return;
    const progressMap = new Map(progs.map(p => [p.qid, p]));
    const graduated = session.results.filter((r, i) => r && r !== 'skip' && r.saved && r.beforeStreak < DB.wrongGradN() &&
      DB.wrongCount(progressMap.get(session.list[i].id)) > 0 && (progressMap.get(session.list[i].id).wrongStreak || 0) >= DB.wrongGradN() && !progressMap.get(session.list[i].id).wrongDismissed).length;
    const scopeIds = new Set(session.source && session.source.scopeIds || session.list.map(q => q.id));
    const candidates = S.mixed ? session.list : S.questions;
    const questionMap = Object.fromEntries(candidates.filter(q => scopeIds.has(q.id)).map(q => [q.id, q]));
    const otherActions = new Set(session.wrongIds.concat(session.skipped));
    const remaining = DB.pickWrong(progs, { questionMap }).filter(it => !otherActions.has(it.qid)).map(it => it.question);
    SFX.done();                            // v22：刷完收尾音
    const view = $('#view-study');
    view.classList.remove('practice-view', 'has-save-error');
    view.innerHTML =
      `<div class="result-score">${acc}%</div><div class="result-sub">本轮答对 ${prac.correct} · 答错 ${prac.wrongIds.length} · 跳过 ${skippedN}` +
      ` · 新毕业 ${graduated} 题 · 用时 ${used} · 平均 ${avg} 秒/题</div>` +
      (unsaved ? `<div class="feedback bad">有 ${unsaved} 条作答未保存，毕业数仅统计已保存记录。<button class="btn secondary" id="retryPracticeAll">重试保存本轮作答</button></div>` : '') +
      (skippedN
        ? `<button class="btn" id="redoSkipped"${unsaved ? ' disabled' : ''}>⏭ 补做跳过（${skippedN} 题）</button><div style="height:10px"></div>`
        : '') +
      (prac.wrongIds.length
        ? `<button class="btn" id="reviewWrong"${unsaved ? ' disabled' : ''}>🔁 再练本轮答错（${prac.wrongIds.length} 题）</button>
           <div style="height:10px"></div>`
        : `<div class="empty">${answered ? '全部答对，稳！' : '全部跳过了…再来一遍？'}</div>`) +
      (session.source && session.source.kind === 'wrong' ? `<button class="btn" id="continueWrong"${remaining.length && !unsaved ? '' : ' disabled'}>继续未掌握（${remaining.length} 题）</button><div style="height:10px"></div>` : '') +
      `<button class="btn secondary" id="memThis"${unsaved ? ' disabled' : ''}>🃏 背这批题</button><div style="height:10px"></div>
       <button class="btn secondary" id="redoPrac"${unsaved ? ' disabled' : ''}>再做一遍（${session.list.length} 题）</button><div style="height:10px"></div>
       <button class="btn ghost" id="backBank">${session.returnTo ? (session.returnTo.kind === 'lesson' ? '返回模块精讲' : '返回精讲目录') : (session.source && session.source.kind === 'wrong' ? '返回错题本' : '返回题库')}</button>`;
    if (unsaved) $('#retryPracticeAll').onclick = async () => {
      $('#retryPracticeAll').disabled = true;
      await Promise.all(session.results.map((r, i) => r && r !== 'skip' && r.saved === false ? persistPracticeAnswer(session, i) : Promise.resolve()));
      if (prac === session && curView === 'study') renderPracticeResult();
    };
    if (skippedN) $('#redoSkipped').onclick = () => {
      startPractice({ list: session.list.filter(q => session.skipped.includes(q.id)), title: '补做跳过', order: session.order, source: session.source, returnTo: session.returnTo });
    };
    if (prac.wrongIds.length) $('#reviewWrong').onclick = async () => {
      startPractice({ list: session.list.filter(q => session.wrongIds.includes(q.id)), title: '再练本轮答错', order: session.order, source: session.source, returnTo: session.returnTo });
    };
    if ($('#continueWrong')) $('#continueWrong').onclick = () => startPractice({ list: remaining, title: '继续未掌握', order: session.order, source: session.source });
    $('#redoPrac').onclick = () => startPractice({ list: session.list.slice(), title: session.title, order: session.order, source: session.source, returnTo: session.returnTo });
    $('#memThis').onclick = () => startMode('memorize', prac.list.slice(), { title: '背这批题', all: true, source: session.source });
    $('#backBank').onclick = () => {
      if (session.returnTo && window.CourseUI) safe(CourseUI.resumeReturnTo(session.returnTo), '返回精讲失败');
      else if (session.source && session.source.kind === 'wrong') openWrongBook(session.source);
      else if (S.mixed) { S.mixed = false; openHomeView(); }
      else openBank(S.bank.id);
    };
  }

  // ---------- 考试模式 ----------
  let exam = null;
  // ---------- v54 / v59：通用模拟考（三档预设 + 动态计权 + 得分率 ≥ 60% 及格，核心算法在 exam.js） ----------
  const EXAM_MINUTES = 35;
  function examSectionOf(q) { return q && q.type ? q.type : 'single'; }
  function buildExamPaper(pool, opts) {
    if (window.Exam) return Exam.buildPaper(pool, opts);
    return { paper: [], list: [], totalCount: 0, maxScore: 0, minutes: 35, typeSummary: [] };
  }

  // ---------- v56：考试草稿（切后台 / 被系统回收都不丢） ----------
  // 典型场景：答题时切到别的 App 用语音转文字，再切回来粘贴。安卓很可能在后台把页面回收掉，
  // 不存草稿的话整场考试连同已写的答案全部消失。
  const EXAM_DRAFT_KEY = 'exam-draft';
  const EXAM_DRAFT_TTL = 24 * 3600 * 1000;
  let draftTimer = null;

  function saveExamDraft() {
    if (!exam || !exam.paper || !S.bank) return;
    try {
      const draft = {
        v: 1,
        bankId: S.bank.id,
        qids: exam.list.map(q => q.id),
        secs: exam.paper.map(p => ({ sec: p.sec, per: p.per, label: p.label })),
        answers: {},
        displayOrders: {},
        i: exam.i,
        min: exam.min,
        leftMs: Math.max(0, exam.endAt - Date.now()),
        msPer: exam.msPer || {},
        savedAt: Date.now()
      };
      if (exam.displayOptsByQid) {
        Object.keys(exam.displayOptsByQid).forEach(qid => {
          const list = exam.displayOptsByQid[qid];
          if (Array.isArray(list)) draft.displayOrders[qid] = list.map(o => o.origKey);
        });
      }
      Object.keys(exam.answers).forEach(k => {
        const a = exam.answers[k];
        if (a) draft.answers[k] = { value: a.value, type: a.type };   // 只存值，题目从题库查回
      });
      localStorage.setItem(EXAM_DRAFT_KEY, JSON.stringify(draft));
    } catch (_) { /* 存储满了也不能挡住考试 */ }
  }
  function saveExamDraftSoon() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(saveExamDraft, 400);   // 打字防抖，别每个字都写一遍
  }
  function loadExamDraft() {
    try {
      const raw = localStorage.getItem(EXAM_DRAFT_KEY);
      if (!raw) return null;
      const d = JSON.parse(raw);
      if (!d || d.v !== 1 || !Array.isArray(d.qids) || !d.qids.length) return null;
      if (Date.now() - (d.savedAt || 0) > EXAM_DRAFT_TTL) { localStorage.removeItem(EXAM_DRAFT_KEY); return null; }
      return d;
    } catch (_) { return null; }
  }
  function clearExamDraft() {
    clearTimeout(draftTimer);
    try { localStorage.removeItem(EXAM_DRAFT_KEY); } catch (_) {}
  }

  async function resumeExamDraft(d) {
    try {
      const bank = await DB.getBank(d.bankId);
      if (!bank) { toast('题库已被删除，这场考试作废'); clearExamDraft(); return; }
      S.bank = bank;
      S.questions = await DB.listQuestions(bank.id);
      const map = new Map(S.questions.map(q => [q.id, q]));
      const list = [], paper = [];
      d.qids.forEach((qid, idx) => {
        const q = map.get(qid);
        if (!q) return;
        const w = window.Exam ? Exam.weightOf(q.type) : 2;
        const lbl = window.Exam ? Exam.labelOf(q.type) : (TYPE_LABEL[q.type] || '题目');
        const meta = (d.secs && d.secs[idx]) || { sec: examSectionOf(q), per: w, label: lbl };
        if (!meta.per) meta.per = w;
        if (!meta.label) meta.label = lbl;
        list.push(q);
        paper.push({ q: q, sec: meta.sec, per: meta.per, label: meta.label });
      });
      if (!list.length) { toast('这场考试的题目找不到了，草稿作废'); clearExamDraft(); return; }
      const leftMs = Math.max(0, d.leftMs || 0);
      exam = {
        list: list, paper: paper, i: Math.min(d.i || 0, list.length - 1),
        min: d.min || EXAM_MINUTES,
        answers: {}, displayOptsByQid: {}, endAt: Date.now() + leftMs,
        startAt: Date.now() - ((d.min || EXAM_MINUTES) * 60000 - leftMs),
        timer: null, msPer: d.msPer || {}, enterTs: 0, warned: false
      };
      if (d.displayOrders && window.Exam) {
        list.forEach(q => {
          const ord = d.displayOrders[q.id];
          if (ord) exam.displayOptsByQid[q.id] = Exam.restoreDisplayOptions(q, ord);
        });
      }
      Object.keys(d.answers || {}).forEach(qid => {
        const v = d.answers[qid];
        const q = map.get(qid);
        if (q && v) exam.answers[qid] = { q: q, value: v.value, type: v.type };
      });
      setBack('bank', '‹ 题库');
      $('#title').textContent = '考试中';
      renderExam();
      toast('已接续上次的考试，剩余时间没走');
    } catch (e) {
      toast('恢复考试失败：' + e.message);
    }
  }

  async function offerExamResume() {
    const d = loadExamDraft();
    if (!d) return;
    const total = d.qids.length;
    const mins = Math.round((d.leftMs || 0) / 60000);
    const answered = Object.keys(d.answers || {}).filter(k => {
      const v = d.answers[k] && d.answers[k].value;
      return v != null && v !== '' && !(Array.isArray(v) && !v.length);
    }).length;
    const ok = confirm(
      `有一场模拟考还没交卷：\n\n` +
      `做到第 ${Math.min((d.i || 0) + 1, total)}/${total} 题，已作答 ${answered} 题\n` +
      `剩余时间 ${mins} 分钟（切后台期间不计时）\n\n` +
      `继续这场考试吗？\n选「取消」会保留草稿，下次打开再问。`);
    if (ok) await resumeExamDraft(d);
  }

  // 切到后台先存一份并暂停计时；回来把暂停的时长补回去
  document.addEventListener('visibilitychange', function () {
    if (!exam) return;
    if (document.hidden) {
      exam.pausedAt = Date.now();
      accExamMs();
      saveExamDraft();
    } else if (exam.pausedAt) {
      const gap = Date.now() - exam.pausedAt;
      exam.pausedAt = 0;
      if (exam.min > 0) exam.endAt += gap;      // 切去用别的 App 的时间不算考试时间
      exam.startAt += gap;
      if (!exam.enterTs) exam.enterTs = Date.now();
      saveExamDraft();
    }
  });

  async function startExamSetup() {
    if (!await ensurePracticeSaved()) return;
    const pending = loadExamDraft();
    if (pending && pending.bankId === (S.bank && S.bank.id)) {
      const total = pending.qids.length;
      const mins = Math.round((pending.leftMs || 0) / 60000);
      const go = confirm(`上次这场模拟考还没交卷（第 ${Math.min((pending.i || 0) + 1, total)}/${total} 题，剩余 ${mins} 分钟）。\n\n点「确定」接着做，点「取消」重新开一张新卷（旧答案会作废）。`);
      if (go) { await resumeExamDraft(pending); return; }
      clearExamDraft();
    }
    cleanupStudy();
    $('#view-study').classList.remove('practice-view', 'has-save-error');
    setBack('bank', '‹ 题库');
    $('#title').textContent = '模拟考';
    const view = $('#view-study'); showView('study');
    const progs = S.bank ? await DB.listProgress(S.bank.id).catch(() => []) : [];
    const progressMap = new Map(progs.map(p => [p.qid, p]));

    let curPreset = (S.pool || []).length <= 20 ? 'quick' : 'standard';
    let prioritizeWeak = true;
    let curBuilt = null;

    const renderSetup = () => {
      curBuilt = buildExamPaper(S.pool, { preset: curPreset, prioritizeWeak: prioritizeWeak, progressMap: progressMap });
      if (!curBuilt.totalCount) { toast('本题库里没有可用于模拟考的题目'); openBank(S.bank.id); return; }
      const presetsHtml = ['quick', 'standard', 'full'].map(pid => {
        const p = Exam.getPreset(pid);
        const cap = Number.isFinite(p.targetCount) ? `${p.targetCount} 题` : '全部题目';
        const mins = p.minutes ? `${p.minutes} 分` : `ceil(n×1.2) 分`;
        return `<button type="button" class="exam-preset-btn${curPreset === pid ? ' on' : ''}" data-preset="${pid}">` +
          `<b>${esc(p.name)}</b><small>${cap} · ${mins}</small></button>`;
      }).join('');
      const rows = curBuilt.typeSummary.map(s =>
        `<div class="paper-row"><span class="paper-name">${esc(s.label)}（${s.per}分/题）</span>` +
        `<span class="paper-n">${s.count} 题</span><span class="paper-score">${s.subtotal} 分</span></div>`
      ).join('');
      view.innerHTML =
        `<h3 style="margin-top:0">⏱️ 模拟考 · ${esc(S.bank ? S.bank.name : '当前范围')}</h3>` +
        `<div class="muted" style="font-size:13px">${esc(curBuilt.preset.desc)} · 及格线：得分率 ≥ 60%</div>` +
        `<div class="exam-preset-row">${presetsHtml}</div>` +
        `<label class="import-opt" style="margin:6px 0 10px"><input type="checkbox" id="examWeakToggle"${prioritizeWeak ? ' checked' : ''} />` +
        `<span>优先抽取错题与未做题（其余分层随机补足）</span></label>` +
        `<div class="paper-table">${rows}<div class="paper-row paper-total"><span class="paper-name">合计（${curBuilt.minutes} 分钟）</span><span class="paper-n">${curBuilt.totalCount} 题</span><span class="paper-score">${curBuilt.maxScore} 分</span></div></div>` +
        `<button class="btn" id="startExam" style="margin-top:16px">开始考试 ›</button>`;

      view.querySelectorAll('[data-preset]').forEach(btn => {
        btn.onclick = () => { curPreset = btn.dataset.preset; renderSetup(); };
      });
      const wk = $('#examWeakToggle');
      if (wk) wk.onchange = () => { prioritizeWeak = wk.checked; renderSetup(); };
      $('#startExam').onclick = () => {
        const mins = curBuilt.minutes || 35;
        exam = {
          list: curBuilt.list,
          paper: curBuilt.paper,
          i: 0,
          min: mins,
          answers: {},
          displayOptsByQid: {},
          endAt: Date.now() + mins * 60000,
          startAt: Date.now(),
          timer: null,
          msPer: {},
          enterTs: 0,
          warned: false
        };
        clearExamDraft();
        saveExamDraft();
        setBack('bank', '‹ 题库'); $('#title').textContent = '考试中';
        renderExam();
      };
    };
    renderSetup();
  }
  // F2：把「当前题停留时长」累加进 msPer；反复切回同一题会累加，符合每题真实耗时口径
  function accExamMs() {
    if (!exam || !exam.enterTs) return;
    const q = exam.list[exam.i];
    if (q) exam.msPer[q.id] = (exam.msPer[q.id] || 0) + (Date.now() - exam.enterTs);
    exam.enterTs = 0;
  }
  function renderExam() {
    const view = $('#view-study'); showView('study');
    // 切题/重绘时若有录音在跑，先停掉，否则麦克风会一直开着
    if (voiceRec) { try { voiceRec.cancel(); } catch (_) {} voiceRec = null; }
    if (exam) exam.locked = false;        // v14：每题渲染时解锁，防连点连跳
    if (exam.i >= exam.list.length) return submitExam();
    const q = exam.list[exam.i];
    const total = exam.list.length;
    // v21：时间条常驻——限时时倒计时（v14 的最后 60 秒告警保留），不限时改计「已用」
    let timerHtml;
    if (exam.min > 0) {
      const left = Math.max(0, exam.endAt - Date.now());
      timerHtml = `<span id="timer"${left <= 60000 ? ' class="timer-warn"' : ''}>⏱ ${pad2(Math.floor(left / 60000))}:${pad2(Math.floor((left % 60000) / 1000))}</span>`;
    } else {
      timerHtml = `<span id="timer">⏱ 已用 ${fmtElapsed(Date.now() - (exam.startAt || Date.now()))}</span>`;
    }
    if (!exam.timer) exam.timer = setInterval(() => {
      if (!exam) return;
      const e = $('#timer');
      if (exam.min > 0) {
        const l = Math.max(0, exam.endAt - Date.now());
        if (e) {
          e.textContent = `⏱ ${pad2(Math.floor(l / 60000))}:${pad2(Math.floor((l % 60000) / 1000))}`;
          e.classList.toggle('timer-warn', l <= 60000);
        }
        // v22：进入最后 60 秒响一次提示音（与变红同步，只响一次不轰炸）
        if (l <= 60000 && !exam.warned) { exam.warned = true; SFX.warn(); }
        if (l <= 0) { clearInterval(exam.timer); exam.timer = null; submitExam(); }
      } else if (e) {
        e.textContent = `⏱ 已用 ${fmtElapsed(Date.now() - (exam.startAt || Date.now()))}`;
      }
    }, 1000);
    let body = '';
    const savedAns = exam.answers[q.id];
    const perPts = (exam.paper && exam.paper[exam.i] && exam.paper[exam.i].per) || (window.Exam ? Exam.weightOf(q.type) : 2);
    if (q.type === 'essay' || q.type === 'term') {
      const lbl = TYPE_LABEL[q.type] || '主观题';
      const saved = savedAns ? savedAns.value : '';
      body = `<div class="q-stem"><span class="qnum">${timerHtml}${esc(lbl)} ${exam.i + 1}/${total}　${perPts} 分</span>${rt(q.type === 'term' ? (q.term || q.stem) : q.stem)}</div>
        <textarea class="exam-essay" id="essayInput" rows="9" placeholder="在这里作答，分点写清楚。交卷后由 AI 判分。">${esc(saved)}</textarea>` + voiceHtml();
    } else if (q.type === 'judge') {
      const sv = savedAns && savedAns.value != null ? String(savedAns.value) : '';
      body = `<div class="q-stem"><span class="qnum">${timerHtml}判断题 ${exam.i + 1}/${total}　${perPts} 分</span>${rt(q.stem)}</div>
        <div class="option${sv === '1' ? ' chosen' : ''}" data-v="1"><span class="key">✓</span> <span class="opt-t">对</span></div>
        <div class="option${sv === '0' ? ' chosen' : ''}" data-v="0"><span class="key">✗</span> <span class="opt-t">错</span></div>`;
    } else if (q.type === 'fill') {
      const saved = savedAns ? savedAns.value : '';
      body = `<div class="q-stem"><span class="qnum">${timerHtml}填空题 ${exam.i + 1}/${total}　${perPts} 分</span>${rt(q.stem)}</div>
        <input type="text" id="fillInput" class="fill-input" value="${esc(saved)}" placeholder="输入答案（回车跳下一题）" autocomplete="off" />`;
    } else {
      exam.displayOptsByQid = exam.displayOptsByQid || {};
      let displayOpts = exam.displayOptsByQid[q.id];
      if (!displayOpts) {
        displayOpts = window.Exam
          ? Exam.buildDisplayOptions(q, isOptShuffleOn())
          : (q.options || []).map(o => ({ displayKey: o.key, origKey: o.key, text: o.text }));
        exam.displayOptsByQid[q.id] = displayOpts;
      }
      const pickedSet = new Set(
        savedAns && savedAns.value != null
          ? [].concat(savedAns.value).map(x => String(x).toUpperCase())
          : []
      );
      body = `<div class="q-stem"><span class="qnum">${timerHtml}${TYPE_LABEL[q.type]} ${exam.i + 1}/${total}　${perPts} 分</span>${rt(q.stem)}</div>` +
        displayOpts.map(o => `<div class="option${pickedSet.has(o.origKey) ? ' chosen' : ''}" data-k="${esc(o.origKey)}" data-dk="${esc(o.displayKey)}"><span class="key">${esc(o.displayKey)}</span> <span class="opt-t">${rti(o.text)}</span></div>`).join('');
    }
    view.innerHTML =
      `<div class="progress-top"><span class="pnum">${exam.i + 1}/${total}</span><div class="progress-bar"><span style="width:${(exam.i / total) * 100}%"></span></div></div>` +
      `<div class="study-body slide-in">${body}</div>` +
      (exam.i === 0 ? '<div class="muted exam-autosave">💾 答案自动存在本机，切到别的 App 或关掉页面都不会丢；回来会接着上次继续</div>' : '') +
      `<div id="examNav" class="btn-row" style="margin-top:14px">
        <button class="btn secondary" id="prevBtn">上一题</button>
        <button class="btn" id="nextExamBtn">${exam.i + 1 >= total ? '交卷' : '下一题 ›'}</button>
      </div>`;
    const opts = view.querySelectorAll('.option');
    opts.forEach(op => {
      op.onclick = () => {
        opts.forEach(o => o.classList.remove('chosen')); op.classList.add('chosen');
        const v = q.type === 'judge' ? +op.dataset.v : op.dataset.k;
        exam.answers[q.id] = { q, value: q.type === 'multiple' ? (exam.answers[q.id] ? toggle(exam.answers[q.id].value, v) : [v]) : v, type: q.type };
        if (q.type === 'multiple') renderExamMulti(q);
        saveExamDraft();
      };
    });
    // 填空题：边打字边存，切题/交卷都不丢
    if (q.type === 'fill') {
      const inp = $('#fillInput');
      const save = () => { exam.answers[q.id] = { q: q, value: (inp.value || '').trim(), type: 'fill' }; saveExamDraftSoon(); };
      inp.oninput = save;
      inp.onchange = save;
      inp.onkeydown = (e) => { if (e.key === 'Enter') { save(); const n = $('#nextExamBtn'); if (n) n.click(); } };
    }
    // 主观题：同样边写边存，切题不丢
    if (q.type === 'essay' || q.type === 'term') {
      const ta = $('#essayInput');
      if (ta) {
        const save = () => { exam.answers[q.id] = { q: q, value: (ta.value || '').trim(), type: q.type }; saveExamDraftSoon(); };
        ta.oninput = save;
        ta.onblur = save;
      }
      bindVoiceInput(q);
    }
    $('#prevBtn').onclick = () => {
      if (exam.locked) return;
      if (exam.i > 0) { exam.locked = true; accExamMs(); saveExamDraft(); exam.i--; renderExam(); }
    };
    $('#nextExamBtn').onclick = () => {
      if (exam.i + 1 >= total) {
        // v28：交卷前清点未作答——空答案/空数组都算没做完，明确提醒而不是默默按错计
        const un = exam.list.filter(x => {
          const a = exam.answers[x.id];
          return !a || a.value == null || a.value === '' || (Array.isArray(a.value) && !a.value.length);
        }).length;
        const msg = un > 0 ? `还有 ${un} 题未作答，确定交卷吗？（未答按错计）` : '确定交卷？';
        if (confirm(msg)) submitExam();
      }
      else { if (exam.locked) return; exam.locked = true; accExamMs(); saveExamDraft(); exam.i++; renderExam(); }
    };
    exam.enterTs = Date.now();
  }
  function toggle(arr, v) { return arr.includes(v) ? arr.filter(x => x !== v) : arr.concat(v); }
  function renderExamMulti(q) {
    // 多选题：重渲染选项选中态
    const view = $('#view-study');
    const a = exam && exam.answers ? exam.answers[q.id] : null;
    const picked = a ? [].concat(a.value) : [];
    view.querySelectorAll('.option').forEach(op => {
      if (picked.indexOf(op.dataset.k) >= 0) op.classList.add('chosen'); else op.classList.remove('chosen');
    });
  }
  async function submitExam() {
    if (!exam) return;                     // 已经离开考试页（定时器晚到一步）时直接忽略
    if (voiceRec) { try { voiceRec.cancel(); } catch (_) {} voiceRec = null; }
    clearExamDraft();                      // 交卷了，草稿作废
    stopTimer(exam);
    clearInterval(exam.timer); exam.timer = null;
    accExamMs();                           // 结算最后一题（或超时那一刻）的停留时长
    const view = $('#view-study');
    const paper = exam.paper || [];
    const results = [];
    let objScore = 0;
    // 1) 客观题立即判，主观题先登记待判
    exam.list.forEach((q, idx) => {
      const meta = paper[idx] || { sec: examSectionOf(q), per: 0, label: TYPE_LABEL[q.type] || '' };
      const a = exam.answers[q.id];
      const subjective = (q.type === 'essay' || q.type === 'term');
      if (subjective) {
        results.push({ q: q, meta: meta, objective: false, answer: a ? a.value : '', got: 0, ok: null, graded: false });
      } else {
        const ok = a ? Scoring.isRight(q, a.value) : false;
        if (ok) objScore += meta.per || 0;
        results.push({ q: q, meta: meta, objective: true, ok: ok, got: ok ? (meta.per || 0) : 0, picked: a ? a.value : '' });
      }
    });
    const subs = results.filter(r => !r.objective);
    const hasAI = aiReady && AI.hasKey();
    const maxScore = results.reduce((n, r) => n + (r.meta.per || 0), 0) || 100;

    // 2) 主观题交给 AI 逐题判，中间给进度（6 道题要等十几秒，不能干站着）
    if (subs.length && hasAI) {
      view.innerHTML =
        `<h3 style="margin-top:0">正在判主观题…</h3>
        <div class="muted" id="gradeHint" style="font-size:13px">准备中…</div>
        <div class="bar" style="margin-top:12px"><span id="gradeBar" style="width:0%"></span></div>
        <div class="muted" style="font-size:12px;margin-top:12px">每道题会单独发一次请求，判完自动出成绩。中途别关页面。</div>`;
      for (let i = 0; i < subs.length; i++) {
        const r = subs[i];
        const hint = $('#gradeHint');
        if (hint) hint.textContent = `第 ${i + 1} / ${subs.length} 题：${r.meta.label || '主观题'}`;
        const bar = $('#gradeBar');
        if (bar) bar.style.width = Math.round(i / subs.length * 100) + '%';
        if (!String(r.answer || '').trim()) { r.note = '未作答，按 0 分'; r.graded = true; continue; }
        try {
          const g = await AI.grade(r.q, r.answer);
          const ratio = g.verdict === 'correct' ? 1 : (g.verdict === 'partial' ? 0.5 : (g.verdict === 'uncertain' ? 0.5 : 0));
          r.got = Math.round((r.meta.per || 0) * ratio);
          r.ok = g.verdict === 'correct';
          r.verdict = g.verdict;
          r.note = g.explanation + (g.missingPoints && g.missingPoints.length ? '｜缺：' + g.missingPoints.join('；') : '');
          r.graded = true;
        } catch (e) {
          r.note = '判分失败：' + (e.message || '未知错误');
          r.graded = false;
        }
      }
      const bar = $('#gradeBar');
      if (bar) bar.style.width = '100%';
    } else if (subs.length) {
      subs.forEach(r => { r.note = '未配置 AI Key，这道题没有判分'; });
    }

    const summary = window.Exam ? Exam.scoreSummary(results) : {
      totalScore: objScore + subs.reduce((n, r) => n + r.got, 0),
      maxScore: maxScore,
      pct: maxScore ? Math.round((objScore + subs.reduce((n, r) => n + r.got, 0)) / maxScore * 100) : 0,
      pass: maxScore > 0 && ((objScore + subs.reduce((n, r) => n + r.got, 0)) / maxScore) >= 0.6,
      objScore: objScore,
      objMax: results.filter(r => r.objective).reduce((n, r) => n + (r.meta.per || 0), 0),
      subScore: subs.reduce((n, r) => n + r.got, 0),
      subMax: subs.reduce((n, r) => n + (r.meta.per || 0), 0),
      byType: {}
    };
    const totalScore = summary.totalScore;
    const usedMs = Object.keys(exam.msPer || {}).reduce((n, k) => n + (exam.msPer[k] || 0), 0);
    const bySec = {};
    results.forEach(r => {
      const k = r.meta.label || '其他';
      bySec[k] = bySec[k] || { got: 0, max: 0, n: 0 };
      bySec[k].got += r.got; bySec[k].max += (r.meta.per || 0); bySec[k].n++;
    });
    const secRows = Object.keys(bySec).map(k => {
      const s = bySec[k];
      const pct = s.max ? Math.round(s.got / s.max * 100) : 0;
      return `<div class="paper-row"><span class="paper-name">${esc(k)}（${s.n} 题）</span>` +
        `<span class="paper-n">${pct}%</span>` +
        `<span class="paper-score">${s.got} / ${s.max}</span></div>`;
    }).join('');
    const subDetail = subs.length ? subs.map((r, i) => {
      return `<div class="subj-item">
        <div class="subj-head"><span>${esc(r.meta.label || '主观题')} ${i + 1}</span><span class="subj-score">${r.got} / ${r.meta.per || 0} 分</span></div>
        <div class="subj-stem">${rt(r.q.stem || r.q.term || '')}</div>
        <div class="subj-ans">${esc(r.answer || '（未作答）')}</div>
        ${r.note ? `<div class="subj-note">${esc(r.note)}</div>` : ''}
      </div>`;
    }).join('') : '';
    const wrongObj = results.filter(r => r.objective && !r.ok);
    const wrongHtml = wrongObj.length
      ? `<h3 style="font-size:15px;margin-top:20px">客观题错题（${wrongObj.length}）</h3>` +
        wrongObj.map(r => {
          const disp = exam.displayOptsByQid && exam.displayOptsByQid[r.q.id];
          return `<div class="wrong-item"><div>${rt(r.q.stem || r.q.term || '')}</div>` +
            `<div class="a">${ansBanner(r.q, false, disp)}</div>` +
            `${r.q.explanation ? `<div class="muted" style="font-size:13px;margin-top:4px">解析：${rt(r.q.explanation)}</div>` : ''}</div>`;
        }).join('')
      : '';
    view.innerHTML =
      `<div class="result-score">${summary.pct}%</div>
      <div class="result-sub">总分 ${totalScore} / ${summary.maxScore}（及格线 ≥ 60%）　<span class="${summary.pass ? 'pass-tag' : 'fail-tag'}">${summary.pass ? '及格' : '未及格'}</span></div>
      <div class="exam-split"><span>客观 ${summary.objScore} / ${summary.objMax}</span>` +
      (subs.length ? `<span>主观 ${summary.subScore} / ${summary.subMax}</span>` : '') +
      `<span>用时 ${fmtElapsed(usedMs)}</span></div>` +
      renderMockHistory() +
      `<div class="paper-table" style="margin-top:16px">${secRows}</div>` +
      (subs.length && !hasAI ? `<div class="muted" style="font-size:12.5px;margin-top:10px">主观题未判分：需要先在设置里配置 AI Key。</div>` : '') +
      wrongHtml +
      (subDetail ? `<h3 style="font-size:15px;margin-top:20px">主观题判分明细</h3>${subDetail}` : '') +
      `<div style="height:10px"></div><button class="btn secondary" id="backBank2">返回题库</button>`;
    $('#backBank2').onclick = () => openBank(S.bank.id);
    SFX.done();

    const updates = []; const sessList = [];
    results.forEach(r => {
      if (!r.objective && !r.graded) return;
      updates.push({ qid: r.q.id, ok: !!r.ok });
      sessList.push({ bankId: S.bank.id, qid: r.q.id, mode: 'exam', right: !!r.ok, ms: exam.msPer[r.q.id] || 0 });
    });
    await safe(DB.bulkUpdateProgress(S.bank.id, updates, 'exam', sessList), '保存成绩失败');
    safe((async () => {
      await DB.setMeta('mockCount', ((await DB.getMeta('mockCount')) || 0) + 1);
      try {
        const hist = JSON.parse(localStorage.getItem('mock-history') || '[]');
        hist.push({ date: Date.now(), score: totalScore, correct: totalScore, total: summary.maxScore });
        if (hist.length > 20) hist.shift();
        localStorage.setItem('mock-history', JSON.stringify(hist));
      } catch (e) {}
    })(), '记录模拟次数失败');
  }

  // ---------- 练习范围选择 ----------
  function buildChapterPicker() {
    const box = $('#chapterPicker');
    const rows = [];
    (function walk(nodes, depth) {
      (nodes || []).forEach(n => {
        if (n.level === 1) { walk(n.children, depth); return; }   // h1 是题库名，不作为可选章节
        rows.push(
          `<label class="ck-row" style="padding-left:${depth * 14}px">` +
          `<input type="checkbox" value="${esc(n.id)}" />` +
          `<span>${esc(n.title)}</span><span class="muted">${n.total || 0} 题</span></label>`
        );
        walk(n.children, depth + 1);
      });
    })(S.outline, 0);
    box.innerHTML = rows.length ? rows.join('') : '<div class="muted">没有可分的章节</div>';
    box.querySelectorAll('input').forEach(i => { i.onchange = updateRangeHint; });
  }

  function selectedChapterIds() {
    return Array.prototype.map.call($('#chapterPicker').querySelectorAll('input:checked'), i => i.value);
  }

  // v63：当前范围选择栏的优先级过滤（all / P0 / P0P1）；非内置课程不显示
  function prioFilterAvailable() {
    return !!(window.CourseUI && CourseUI.isCourse(S.bank) && window.LearningRoadmap);
  }
  function currentPrioFilter() {
    const seg = $('#prioritySeg');
    if (!seg || seg.classList.contains('hidden')) return 'all';
    const on = seg.querySelector('button.on');
    return on ? on.dataset.v : 'all';
  }
  function applyPrioFilter(list) {
    const prio = currentPrioFilter();
    if (prio === 'all' || !window.LearningRoadmap || !window.CoursesRegistry) return list;
    const course = CoursesRegistry.byBank(S.bank);
    return LearningRoadmap.filterQuestionsByPriority(list, prio, course);
  }

  function updateRangeHint() {
    const on = $('#rangeSeg').querySelector('button.on');
    const v = on ? on.dataset.v : 'all';
    if (v === 'all') { $('#rangeHint').textContent = `${applyPrioFilter(S.questions).length} 题`; return; }
    const ids = selectedChapterIds();
    if (!ids.length) { $('#rangeHint').textContent = '未选章节'; return; }
    const paths = DB.expandChapterPaths(S.outline, ids);
    const base = S.questions.filter(q => paths.has(DB.chapterKey(q)));
    $('#rangeHint').textContent = `${applyPrioFilter(base).length} 题`;
  }

  function openRangePicker(mode) {
    S.pendingMode = mode;
    // v21：选中的模式卡片保持高亮（桌面端没有触摸态，之前完全看不出选了哪个）
    document.querySelectorAll('#view-bank .mode-card').forEach(c => c.classList.toggle('sel', c.dataset.mode === mode));
    $('#rangeMode').textContent = MODE_LABEL[mode] + ' · ';
    $('#rangeStart').textContent = '开始' + MODE_LABEL[mode] + ' ›';
    const bar = $('#rangeBar');
    bar.classList.remove('hidden');
    $('#rangeSeg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.v === 'all'));
    $('#chapterPicker').classList.add('hidden');
    // v30：按模式显示「做题顺序」/「背书方案」选项段，并复位默认项
    const segOn = (sel, v) => $(sel).querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.v === v));
    $('#orderSeg').classList.toggle('hidden', mode !== 'practice');
    $('#planSeg').classList.toggle('hidden', mode !== 'memorize');
    $('#memTypeSeg').classList.toggle('hidden', mode !== 'memorize');   // v37：背题题型筛选
    if (mode === 'practice') segOn('#orderSeg', localStorage.getItem('ord-practice') || 'rand');
    if (mode === 'memorize') {
      segOn('#planSeg', localStorage.getItem('ord-memorize') || 'due');
      segOn('#memTypeSeg', localStorage.getItem('memtype') || 'all');
    }
    $('#orderSeg').querySelectorAll('button').forEach(b => b.onclick = () => { segOn('#orderSeg', b.dataset.v); localStorage.setItem('ord-practice', b.dataset.v); });
    $('#planSeg').querySelectorAll('button').forEach(b => b.onclick = () => { segOn('#planSeg', b.dataset.v); localStorage.setItem('ord-memorize', b.dataset.v); });
    $('#memTypeSeg').querySelectorAll('button').forEach(b => b.onclick = () => { segOn('#memTypeSeg', b.dataset.v); localStorage.setItem('memtype', b.dataset.v); });
    buildChapterPicker();
    // v63：优先级分层过滤段（仅内置课程显示，记住上次选择）
    const prioSeg = $('#prioritySeg');
    if (prioSeg) {
      const show = prioFilterAvailable();
      prioSeg.classList.toggle('hidden', !show);
      if (show) {
        const savedPrio = (() => { try { return localStorage.getItem('prio-filter') || 'all'; } catch (_) { return 'all'; } })();
        prioSeg.querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.v === savedPrio));
        prioSeg.querySelectorAll('button').forEach(b => b.onclick = () => {
          prioSeg.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
          try { localStorage.setItem('prio-filter', b.dataset.v); } catch (_) {}
          updateRangeHint();
        });
      }
    }
    updateRangeHint();
    $('#rangeStart').onclick = () => {
      const on = $('#rangeSeg').querySelector('button.on');
      const v = on ? on.dataset.v : 'all';
      let list = S.questions.slice();
      if (v === 'chapter') {
        const ids = selectedChapterIds();
        if (!ids.length) { toast('至少勾选一个章节'); return; }
        const paths = DB.expandChapterPaths(S.outline, ids);
        list = S.questions.filter(q => paths.has(DB.chapterKey(q)));
        if (!list.length) { toast('这些章节下还没有题目'); return; }
      }
      // v63：按优先级过滤（全部 / 仅 P0 / P0+P1）
      if (currentPrioFilter() !== 'all') {
        list = applyPrioFilter(list);
        if (!list.length) { toast('当前章节下没有符合该优先级的题目'); return; }
      }
      bar.classList.add('hidden');
      clearModeSel();
      // v37：背题题型筛选（全部/选择/多选专项/判断/主观）——复用跨库的题型集合，multiple 单列
      if (S.pendingMode === 'memorize') {
        const tb = $('#memTypeSeg').querySelector('button.on');
        const tv = tb ? tb.dataset.v : 'all';
        if (tv !== 'all') {
          const set = tv === 'multiple' ? ['multiple'] : MIX_TYPE_SETS[tv];
          if (set) list = list.filter(q => set.indexOf(q.type) >= 0);
          if (!list.length) { toast('这个范围里没有该题型的题'); return; }
        }
      }
      // v30：带上顺序（刷题）/ 方案（背题）
      const ordBtn = $('#orderSeg').querySelector('button.on');
      const planBtn = $('#planSeg').querySelector('button.on');
      startMode(S.pendingMode, list, {
        order: S.pendingMode === 'practice' ? (ordBtn ? ordBtn.dataset.v : 'rand') : null,
        plan: S.pendingMode === 'memorize' ? (planBtn ? planBtn.dataset.v : 'due') : null
      });
    };
    bar.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  // v21：清掉模式卡片的选中态、还原开始按钮文案（开始/取消/离开题库时调用）
  function clearModeSel() {
    document.querySelectorAll('#view-bank .mode-card.sel').forEach(c => c.classList.remove('sel'));
    const b = $('#rangeStart');
    if (b) b.textContent = '开始 ›';
  }

  // ---------- 模式入口 ----------
  // opts：{ title, all } —— 错题本用 title 改标题、用 all 让背题跳过记忆曲线过滤
  function startMode(mode, list, opts) {
    if (Array.isArray(list) && !list.length) { toast('当前没有可练习的题目'); return; }
    S.pool = list || S.questions.slice();
    if (mode === 'memorize') startMemorize(opts);
    else if (mode === 'practice') startPractice(opts);
    else if (mode === 'exam') startExamSetup();
  }

  // ---------- 导入 ----------
  // 水印清洗统计：导入前重置，saveParsed 累加，提示语里回显
  function resetCleaned() { S.cleaned = { removedLines: 0, strippedLines: 0 }; }
  function accCleaned(c) {
    if (!c || !S.cleaned) return;
    S.cleaned.removedLines += c.removedLines || 0;
    S.cleaned.strippedLines += c.strippedLines || 0;
    S.cleaned.qaPairs = (S.cleaned.qaPairs || 0) + (c.qaPairs || 0);   // v35：无编号问答自动切题数
  }
  function cleanedHint() {
    const c = S.cleaned;
    if (!c) return '';
    const n = c.removedLines + c.strippedLines;
    const qa = c.qaPairs || 0;
    return (n ? `，自动清洗水印 ${n} 处` : '') + (qa ? `，自动切题 ${qa} 组` : '');
  }

  // 把解析结果落库（文件导入 / 粘贴导入共用）
  // v53：10 分钟内的连续导入并入同一题库；返回 { count, bankName, appended, duplicate, failed }
  async function saveParsed(text, fallbackName) {
    if (!text || !text.trim()) return null;
    const parsed = QuizParser.parseDocument(text);
    accCleaned(parsed.cleaned);
    if (!parsed.questions.length) return null;
    const name = parsed.name && parsed.name !== '未命名题库' ? parsed.name
      : (fallbackName || '未命名题库').replace(/\.(md|markdown|txt|text)$/i, '');
    // outline 一并入库，目录结构才不会丢（旧数据读时会自动从题目反推）
    // 勾了「强制新建」就传 -1 让窗口判定永远不成立
    const forceNew = !!($('#forceNewBank') && $('#forceNewBank').checked);
    const group = await DB.saveBankGrouped(name, parsed.outline, forceNew ? -1 : undefined);
    const bank = group.bank;
    let incoming = parsed.questions;
    // 并进已有题库时，跳过已经在里面的题——同一个文件导两遍不该翻倍
    if (group.appended) {
      const existing = await DB.listQuestions(bank.id).catch(() => []);
      const seen = new Set(existing.map(q => String(q.stem || q.term || '').replace(/\s+/g, '')));
      incoming = [];
      for (const q of parsed.questions) {
        const key = String(q.stem || q.term || '').replace(/\s+/g, '');
        if (!key || seen.has(key)) continue;
        seen.add(key);          // 同一份文件内的重复题干也只留一道
        incoming.push(q);
      }
      if (!incoming.length) return { count: 0, bankName: bank.name, appended: true, duplicate: true };
    }
    try {
      await DB.addQuestions(bank.id, incoming);
    } catch (e) {
      // 新建的题库写失败要删掉空壳；并入的题库绝不能删——那会把老题一起删光
      if (!group.appended) await DB.deleteBank(bank.id).catch(() => {});
      if (DB.isQuotaError(e)) {
        reportErr('存储空间不足', new Error('手机存储已满，请先清理空间或删掉不用的题库，再重新导入'));
      } else {
        reportErr('导入失败', e);
      }
      return { count: 0, bankName: bank.name, appended: group.appended, failed: true };
    }
    return { count: incoming.length, bankName: bank.name, appended: group.appended };
  }

  async function handleFiles(files) {
    // v18：先同步快照再进循环。FileList 是「活的」——onchange 里紧跟的
    // fi.value='' 会把它当场清空，第一个 await 挂起期间列表就没了，
    // 异步回来继续迭代直接结束（实测：多选 15 个只导入第 1 个，且无报错）
    const list = Array.from(files || []);
    let total = 0, created = 0, appendName = '', dupOnly = 0;
    const errBefore = errShown;
    resetCleaned();
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      // v19：多文件时给过程反馈——批量导入要数秒，全程无提示会被当成卡死；
      // toast() 连续调用会互相接续，导入完由结尾的汇总提示接管
      if (list.length > 1) toast(`导入中 ${i + 1}/${list.length}…`);
      // 单个文件失败（读不了 / 编码问题）不中断其余文件
      const r = await safe(f.text().then(t => saveParsed(t, f.name)), '读取文件失败');
      if (r && r.count) {
        total += r.count;
        if (r.appended) appendName = r.bankName; else created++;
      } else if (r && r.duplicate) dupOnly++;
    }
    if (total) {
      const parts = [];
      if (created) parts.push(`新建 ${created} 个题库`);
      if (appendName) parts.push(`并入《${appendName}》`);
      toast(`${parts.join('，')}，共 ${total} 题${cleanedHint()}`);
      expandSecondaryOnce = true;
      safe(renderHome(), '刷新列表失败');
    } else if (dupOnly) {
      toast('这些题已经在题库里了，没有重复添加');
      safe(renderHome(), '刷新列表失败');
    } else if (errShown === errBefore) toast('没有可导入的内容');   // 已经报过错就别再重复提示
  }

  // 粘贴文本导入（OCR「图片转 markdown」产物的主入口：PC 导出 .md → 手机粘贴）
  async function handlePaste() {
    const ta = $('#pasteText');
    const text = ta.value;
    const name = $('#pasteName').value.trim();
    if (!text.trim()) { toast('先粘贴内容再导入'); return; }
    resetCleaned();
    const errBefore = errShown;
    const r = await safe(saveParsed(text, name || '粘贴导入的题库'), '导入失败');
    if (r && r.count) {
      toast(r.appended
        ? `已并入《${r.bankName}》，新增 ${r.count} 题${cleanedHint()}`
        : `已新建题库《${r.bankName}》，共 ${r.count} 题${cleanedHint()}`);
      ta.value = ''; $('#pasteName').value = '';
      // 切回文件视图，让题库列表可见
      $('#importSeg').querySelector('[data-v="file"]').click();
      expandSecondaryOnce = true;
      safe(renderHome(), '刷新列表失败');
    } else if (r && r.duplicate) {
      toast('这些题已经在题库里了，没有重复添加');
      ta.value = ''; $('#pasteName').value = '';
      $('#importSeg').querySelector('[data-v="file"]').click();
      safe(renderHome(), '刷新列表失败');
    } else if (errShown === errBefore) {
      toast('没解析出任何题目，检查格式见 README');
    }
  }

  // ---------- v8：切片导出供 AI 修正（规范 v1 第五/六节） ----------
  const SLICE_PROMPT = [
    '你是题库格式化工具。把下面原始文本转换为《题库导入排版规范 v1》格式，并遵守《数据清洗规则 v1》，要点：',
    '1. 结构：# 题库名 / ## 分区标题（单项选择题、多项选择题、简答题等）/ 题目块；题号全卷连续。',
    '2. 删除：公众号水印（【公众号：…】等）、行内广告词（自考包过+qq号）、页眉页脚页码、绝密★启用前、注意事项段、<!--注释-->。',
    '3. 题号纠错：J.→1.、771→37 这类按上下文修；修不了的（如 30.6、cm 7. D 属原件自带损坏）该题写「答案：(缺)」，绝不猜。',
    '4. 选项每个独立一行（A. ~E.），挤一行的要拆；冒号式 A: 统一为 A. 。',
    '5. 文末集中答案区必须按题号拆回各题内联「答案：X」；容忍分隔符混用（1. B 2:A 3. D、12A、31ABCDE）；多选连写 ABD。',
    '6. 【单选题】等方括号标签决定题型并从题干删除；案例题的「问题：/请问：」与(1)(2)小问并入题干，不拆独立题。',
    '7. 主观题答案整段保留（含(2分)采分点）。题干与选项除明显错字外不得改写。',
    '8. 只输出转换后的 md，不要任何解释。',
    '',
    '原始文本：'
  ].join('\n');

  // v34.3：导出清洗规则（设置弹层入口，给外部 AI 的导入规范）
  function exportCleanRules() {
    downloadText('LEXA-题库清洗规则.md', CLEAN_RULES_MD);
    toast('已导出：LEXA-题库清洗规则.md');
  }
  function downloadText(name, content) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  }

  function readAsText(file) {
    return new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result || ''));
      r.onerror = () => rej(r.error);
      r.readAsText(file, 'utf-8');
    });
  }

  // ---------- v18：拖放取文件（多文件 + 整个文件夹） ----------
  // 文件夹在 DataTransfer.files 里不存在，只有 webkitGetAsEntry() 一条路，逐层展开。
  // 兼容性：Chromium/Edge/Safari/Firefox 都支持 webkitGetAsEntry；不支持时退回 files 列表。
  function entryFile(entry) {
    return new Promise(res => { try { entry.file(f => res(f), () => res(null)); } catch (e) { res(null); } });
  }
  // readEntries 单次最多吐 100 条，必须反复读到空批为止
  function readDirAll(dirEntry) {
    return new Promise(res => {
      const out = [];
      let reader;
      try { reader = dirEntry.createReader(); } catch (e) { return res(out); }
      const next = () => reader.readEntries(batch => {
        if (!batch || !batch.length) return res(out);
        batch.forEach(b => out.push(b));
        next();
      }, () => res(out));
      next();
    });
  }
  async function walkEntry(entry, out) {
    if (!entry) return;
    // .git / .DS_Store 这类隐藏项直接跳过
    if (typeof entry.name === 'string' && entry.name.startsWith('.')) return;
    if (entry.isFile) { const f = await entryFile(entry); if (f) out.push(f); return; }
    if (entry.isDirectory) {
      const kids = await readDirAll(entry);
      for (const k of kids) await walkEntry(k, out);
    }
  }
  async function filesFromDataTransfer(dt) {
    const items = (dt && dt.items) || [];
    const entries = [];
    for (let i = 0; i < items.length; i++) {
      try {
        const it = items[i];
        if (it.kind && it.kind !== 'file') continue;
        if (typeof it.webkitGetAsEntry !== 'function') continue;
        const en = it.webkitGetAsEntry();
        if (en) entries.push(en);
      } catch (e) {}
    }
    // 混拖（文件 + 文件夹）时 files 里没有目录，所以只要有目录就统一走 entries 展开
    if (entries.some(en => en.isDirectory)) {
      const out = [];
      for (const en of entries) await walkEntry(en, out);
      return out;
    }
    if (dt && dt.files && dt.files.length) return Array.from(dt.files);
    return [];
  }
  function importDropped(dt, into) {
    // into：'import' 走题库导入，'slice' 走切片导出
    safe(filesFromDataTransfer(dt).then(list => {
      const ok = list.filter(f => /\.(md|markdown|txt|text)$/i.test(f.name));
      if (ok.length) return into === 'slice' ? handleSliceFiles(ok) : handleFiles(ok);
      toast('没找到 .md / .txt 文件');
    }), '读取拖入文件失败');
  }

  async function handleSliceFiles(files) {
    const list = Array.from(files);
    let totalSlices = 0;
    // 提示词模板先下，方便逐片粘贴时垫底
    downloadText('00_AI修正提示词模板.txt', SLICE_PROMPT);
    for (const f of list) {
      const text = await readAsText(f);
      const base = (f.name || '未命名').replace(/\.[^.]+$/, '');
      const outs = QuizSlicer.sliceToFiles(text, base);
      totalSlices += outs.length;
      for (const o of outs) {
        // 浏览器连下多文件需要间隔，否则会被拦截/丢
        await new Promise(res => setTimeout(res, 350));
        downloadText(o.name, o.content);
      }
    }
    toast(`已导出 ${list.length} 个文件 → ${totalSlices} 个切片`);
  }

  function switchImport(v) {
    const isPaste = v === 'paste';
    const isSlice = v === 'slice';
    $('#dropZone').classList.toggle('hidden', isPaste || isSlice);
    $('#fileInput').classList.toggle('hidden', isPaste || isSlice);
    $('#pasteArea').classList.toggle('hidden', !isPaste);
    $('#sliceArea').classList.toggle('hidden', !isSlice);
    $('#importSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  }

  // ---------- v9：备份 / 恢复（跨设备同步） ----------
  // v17：导出备份 —— 手机上优先调系统分享面板（直接发微信 / QQ / 文件传输助手），
  // 桌面或不支持 Web Share 的浏览器退回「下载 .json」。Web Share 是浏览器原生 API，零依赖。
  async function exportBackup() {
    const dump = await DB.dumpAll();
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    const name = `题库备份_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}.json`;
    const json = JSON.stringify(dump);
    const file = new File([json], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: '题库备份' });
        toast('已调出分享；发到手机后在手机端点「恢复备份」');
      } catch (e) {
        if (e && e.name === 'AbortError') return;   // 用户取消了分享面板，不是错误
        throw e;
      }
    } else {
      downloadText(name, json);
      toast('备份已导出；把该文件发到手机，在手机端点「恢复备份」');
    }
  }

  // ---------- v23：断点续刷 ----------
  // 背题/刷题每切一题就把会话快照写 localStorage；退出 App/关页面后再进题库，
  // 顶部横幅「继续上次 · 第 N/M 题」一键接着做。考试有时限语义，不做续刷。
  const RESUME_KEY = 'resume-session';
  function saveResume(kind, holder) {
    // v37.3：跨库会话也保存——存完整题目列表（跨库题 ID 无法从单一题库查回）
    try {
      const data = {
        kind: kind, title: holder.title || '',
        i: holder.i, correct: holder.correct || 0, wrongIds: holder.wrongIds || [],
        results: (kind === 'practice' && holder.results) ? holder.results.map(r => {
          if (!r || r === 'skip') return r;
          const { saving, savePromise, ...record } = r;
          return record;
        }) : undefined,
        skipped: (kind === 'practice' && holder.skipped) ? holder.skipped : undefined,
        source: holder.source || null, returnTo: holder.returnTo || null, order: holder.order || null,
        displayOrders: (kind === 'practice' && holder.displayOptsByQid)
          ? Object.fromEntries(Object.keys(holder.displayOptsByQid).map(k => [k, holder.displayOptsByQid[k].map(o => o.origKey)]))
          : undefined,
        atResult: kind === 'practice' && holder.i >= holder.list.length,
        savedAt: Date.now()
      };
      data.i = Math.min(data.i, holder.list.length - 1);
      const mixed = !!holder.mixed;
      if (mixed) {
        data.mixed = true;
        data.refs = holder.list.map(q => ({ b: q.bankId, q: q.id }));   // v38.1 P2：轻量引用
      } else {
        const bankId = holder.bankId;
        if (!bankId) return;
        data.bankId = bankId;
        data.qids = holder.list.map(q => q.id);   // v39 P2-3：保存原始 ID 序列供恢复映射
      }
      localStorage.setItem(RESUME_KEY, JSON.stringify(data));
    } catch (e) {
      if (e.name === 'QuotaExceededError') console.warn('[resume] localStorage 超限');   // v38.1
    }
  }
  function clearResume() { try { localStorage.removeItem(RESUME_KEY); } catch (e) {} }
  /** v37.4：获取任何活跃恢复会话（首页恢复条用——不限 bankId） */
  function getResumeAny() {
    try {
      const r = JSON.parse(localStorage.getItem(RESUME_KEY) || 'null');
      if (!r) return null;
      if (r.mixed) {
        if ((Array.isArray(r.questions) && r.questions.length || Array.isArray(r.refs) && r.refs.length) && r.i >= 0) return r;
      } else if (r.bankId && Array.isArray(r.qids) && r.qids.length && r.i >= 0 && r.i < r.qids.length) {
        return r;
      }
    } catch (e) {}
    return null;
  }
  function getResume(bankId) {
    try {
      const r = JSON.parse(localStorage.getItem(RESUME_KEY) || 'null');
      if (!r) return null;
      if (r.mixed) {
        if (Array.isArray(r.questions) && r.questions.length && r.i >= 0 && r.i < r.questions.length) return r;
        if (Array.isArray(r.refs) && r.refs.length && r.i >= 0 && r.i < r.refs.length) return r;
        return null;
      }
      if (r.bankId === bankId && Array.isArray(r.qids) && r.qids.length && r.i >= 0 && r.i < r.qids.length) return r;
    } catch (e) {}
    return null;
  }
  function timeAgo(ts) {
    const m = Math.floor((Date.now() - ts) / 60000);
    if (m < 1) return '刚刚';
    if (m < 60) return m + ' 分钟前';
    if (m < 1440) return Math.floor(m / 60) + ' 小时前';
    return Math.floor(m / 1440) + ' 天前';
  }
  function refreshResumeBar() {
    const r = getResume(S.bank && S.bank.id);
    const bar = $('#resumeBar');
    if (bar) {
      if (!r) { bar.classList.add('hidden'); }
      else {
        const total = r.mixed ? (r.questions ? r.questions.length : (r.refs ? r.refs.length : 0)) : r.qids.length;
        const label = (r.kind === 'memorize' ? '🃏 背题' : '✍️ 刷题') +
          (r.title && r.title !== '背题' && r.title !== '刷题' ? '「' + r.title + '」' : '');
        $('#resumeDesc').textContent = `${label} 第 ${r.i + 1}/${total} 题（${timeAgo(r.savedAt)}）`;
        bar.classList.remove('hidden');
      }
    }
    // v37.3：首页恢复条（跨库/单库都显示——退出后重开 App 第一眼就能看到）
    const hBar = $('#homeResumeBar');
    if (hBar) {
      const hr = r || getResumeAny();   // v37.4：显示任何活跃会话（含单库），不限跨库
      if (!hr) { hBar.classList.add('hidden'); }
      else {
        const total = hr.mixed ? (hr.questions ? hr.questions.length : (hr.refs ? hr.refs.length : 0)) : hr.qids.length;
        const label = (hr.kind === 'memorize' ? '🃏 背题' : '✍️ 刷题') +
          (hr.mixed ? '🔀 跨库' : '') +
          (hr.title && hr.title !== '背题' && hr.title !== '刷题' ? '「' + hr.title + '」' : '');
        $('#homeResumeDesc').textContent = `${label} 第 ${hr.i + 1}/${total} 题（${timeAgo(hr.savedAt)}）`;
        hBar.classList.remove('hidden');
      }
    }
  }
  async function resumeSession() {
    const r = getResume(S.bank ? S.bank.id : null) || getResumeAny();
    if (!r) { refreshResumeBar(); return; }
    if (!r.mixed && (!S.bank || S.bank.id !== r.bankId)) {
      // v37.4：从首页恢复单库会话——题库数据还没加载，先异步加载再恢复
      safe((async () => {
        const bank = await DB.getBank(r.bankId);
        if (!bank) { clearResume(); refreshResumeBar(); return; }
        const questions = await DB.listQuestions(r.bankId);
        S.bank = bank;
        S.questions = questions;
        S.pool = questions.slice();
        S.mixed = false;
        resumeSession();           // 数据就位后重入
      })(), '加载题库失败');
      return;
    }
    let list;
    if (r.mixed) {
      S.mixed = true;
      if (Array.isArray(r.questions) && r.questions.length) {
        list = r.questions;   // 旧格式
      } else if (Array.isArray(r.refs) && r.refs.length) {
        // v38.1 新格式：引用对 → 从 IndexedDB 加载
        const byBank = {};
        r.refs.forEach(ref => { if (ref && ref.q) (byBank[ref.b] = byBank[ref.b] || []).push(ref.q); });
        const bankData = await Promise.all(Object.keys(byBank).map(async bid => {
          const qs = await DB.listQuestions(bid).catch(() => []);
          const want = new Set(byBank[bid]);
          return qs.filter(q => want.has(q.id));
        }));
        const qMap = {};
        [].concat(...bankData).forEach(q => qMap[q.id] = q);
        list = r.refs.map(ref => qMap[ref.q]).filter(Boolean);
      } else list = [];
    } else {
      const qmap = {}; S.questions.forEach(q => qmap[q.id] = q);
      list = r.qids.map(id => qmap[id]).filter(Boolean);
    }
    if (!list.length) { clearResume(); refreshResumeBar(); return; }
    if (r.kind === 'memorize') {
      stopTimer(mem);
      (async () => {
        // v38.1 P1（独立审查）：跨库背题恢复必须按题加载全量进度
        const bankIds2 = [...new Set(list.map(q => q.bankId).filter(Boolean))];
        let progs = [];
        if (r.mixed && bankIds2.length > 0) {
          const all2 = await Promise.all(bankIds2.map(id => DB.listProgress(id)));   // v39 P1-3：不吞错
          progs = [].concat(...all2);
        } else {
          progs = S.bank ? await DB.listProgress(S.bank.id) : [];
        }
        const map = {}; progs.forEach(p => map[p.qid] = p);
        cleanupStudy();
        mem = { list: list, i: Math.min(r.i, list.length - 1), map, startAt: Date.now(), timer: null, title: r.title || '背题', maxSeen: Math.min(r.i, list.length - 1) + 1, skippedN: 0, review: false,
          source: r.source || null, bankId: r.bankId, mixed: !!r.mixed };
        S.studySource = mem.source;
        S.pool = list;
        setBack(mem.source && mem.source.kind === 'wrong' ? 'wrong' : (S.mixed ? 'mixed' : 'bank'), mem.source && mem.source.kind === 'wrong' ? '‹ 错题本' : (S.mixed ? '‹ 首页' : '‹ 题库'));
        $('#title').textContent = mem.title;
        renderMemorize();
      })();
    } else {
      stopTimer(prac);
      // v39 P2-3：按题目 ID 映射结果——不能截取数组（删题后旧答案会套到另一题上）
      const oldResults = r.results || [];
      const oldIds = r.qids || (r.refs ? r.refs.map(ref => ref.q) : (r.questions || []).map(q => q.id));
      const mappedResults = list.map(q => {
        const originalIndex = oldIds.indexOf(q.id);
        const record = originalIndex >= 0 ? oldResults[originalIndex] : undefined;
        return record && record !== 'skip' ? Object.assign({ saved: true }, record) : record;
      });
      const correct = mappedResults.filter(x => x && x !== 'skip' && x.right).length;
      const currentIndex = list.findIndex(q => q.id === oldIds[r.i]);
      const bankIds = [...new Set(list.map(q => q.bankId))];
      const progress = (await Promise.all(bankIds.map(id => DB.listProgress(id)))).flat();
      const restoredOpts = {};
      if (r.displayOrders && window.Exam) {
        list.forEach(q => { if (r.displayOrders[q.id]) restoredOpts[q.id] = Exam.restoreDisplayOptions(q, r.displayOrders[q.id]); });
      }
      prac = { list: list, i: r.atResult ? list.length : Math.max(0, currentIndex), wrong: [], correct: correct,
               wrongIds: list.filter((q, i) => mappedResults[i] && mappedResults[i] !== 'skip' && !mappedResults[i].right).map(q => q.id),
               skipped: list.filter((q, i) => mappedResults[i] === 'skip' || !mappedResults[i] && (r.skipped || []).includes(q.id)).map(q => q.id),
               results: mappedResults,
               title: r.title || '刷题', startAt: Date.now(), timer: null, source: r.source || null, returnTo: r.returnTo || null, order: r.order || 'rand',
               progressMap: Object.fromEntries(progress.map(p => [p.qid, p])), displayOptsByQid: restoredOpts, finished: false, bankId: r.bankId, mixed: !!r.mixed };
      S.studySource = prac.source;
      S.pool = list;
      if (prac.returnTo) {
        setBack('returnTo', prac.returnTo.kind === 'lesson' ? '‹ 返回模块' : '‹ 精讲目录');
      } else {
        setBack(prac.source && prac.source.kind === 'wrong' ? 'wrong' : (S.mixed ? 'mixed' : 'bank'), prac.source && prac.source.kind === 'wrong' ? '‹ 错题本' : (S.mixed ? '‹ 首页' : '‹ 题库'));
      }
      $('#title').textContent = prac.title;
      prac.results.forEach((record, i) => { if (record && record !== 'skip' && record.saved === false && record.session) persistPracticeAnswer(prac, i); });
      renderPractice();
    }
    toast('已恢复到第 ' + (Math.min(r.i, list.length - 1) + 1) + ' 题');
  }

  // ---------- v20：恢复备份弹层 ----------
  let pendingDump = null;
  function closeRestoreModal() {
    $('#restoreModal').classList.add('hidden');
    pendingDump = null;
  }
  // 恢复/合并后数据整体变了：一律回首页重走，避免停留在已被替换的旧题库视图上
  // mode：'merge'（合并恢复，取并集不丢进度）/ 'overwrite'（覆盖恢复，本机旧进度必须清空）
  async function refreshAfterRestore(mode) {
    S.bank = null; S.questions = []; S.pool = []; S.outline = []; S.mixed = false;
    setBack('home');
    $('#title').textContent = '计算机与 AI 学习空间';
    showView('home');
    // v63：恢复后同步 meta。覆盖恢复必须走 overwrite 分支——否则未清空的 localStorage
    // 旧打卡/旧已读会被合并后反写回 IndexedDB，让「覆盖」对进度完全失效
    if (window.CourseUI && CourseUI.syncMetaFromDB) {
      try { await CourseUI.syncMetaFromDB({ overwrite: mode === 'overwrite' }); } catch (_) {}
    }
    safe(renderHome(), '刷新列表失败');
  }

  // ---------- 事件绑定 ----------
  function bind() {
    $('#recoverBanks').onclick = () => safe(restoreBuiltins(), '恢复失败');
    $('#backBtn').onclick = () => {
      if (S.back === 'returnTo' && prac && prac.returnTo && window.CourseUI) {
        const ret = prac.returnTo;
        safe(CourseUI.resumeReturnTo(ret).then(ok => { if (!ok) openBank(S.bank.id); }), '返回精讲失败');
      } else if (S.back === 'lessons' && window.CourseUI) {
        CourseUI.back();
      } else if (S.back === 'wrong') {
        safe(openWrongBook(S.studySource), '打开错题本失败');
      } else if (S.back === 'bank') {
        openBank(S.bank.id);
      } else {
        $('#title').textContent = '计算机与 AI 学习空间';
        showView('home');
        safe(renderHome(), '刷新列表失败');
      }
    };
    const fi = $('#fileInput');
    $('#dropZone').onclick = () => fi.click();
    // v18：先取快照再清 input —— value='' 会当场清空 FileList，
    // 异步导入循环回来就拿不到后面的文件（多选只剩第 1 个的根因）
    fi.onchange = () => {
      const picked = Array.from(fi.files);
      fi.value = '';
      if (picked.length) handleFiles(picked);
    };
    const dz = $('#dropZone');
    ['dragover', 'dragenter'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add('over'); }));
    ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove('over'); }));
    dz.addEventListener('drop', e => importDropped(e.dataTransfer, 'import'));
    // 导入方式切换 / 粘贴导入
    $('#importSeg').querySelectorAll('button').forEach(b => b.onclick = () => switchImport(b.dataset.v));
    // v63：导入工具区默认折叠，把第一屏还给实战主线与主修课
    const impToggle = $('#importToggle');
    const impDrawer = $('#importDrawer');
    const impArrow = $('#importToggleArrow');
    if (impToggle && impDrawer) {
      const syncImportLabel = () => {
        const open = !impDrawer.classList.contains('hidden');
        if (impArrow) impArrow.textContent = open ? '▾ 收起' : '▸ 展开';
      };
      impToggle.onclick = () => {
        impDrawer.classList.toggle('hidden');
        syncImportLabel();
      };
      syncImportLabel();
    }
    $('#pasteImport').onclick = handlePaste;
    // v8：切片导出（可选入口，与直接导入互不影响）
    const si = $('#sliceInput');
    $('#sliceDrop').onclick = () => si.click();
    si.onchange = () => {
      const picked = Array.from(si.files);
      si.value = '';
      if (picked.length) safe(handleSliceFiles(picked), '切片导出失败');
    };
    const sd = $('#sliceDrop');
    ['dragover', 'dragenter'].forEach(ev => sd.addEventListener(ev, e => { e.preventDefault(); sd.classList.add('over'); }));
    ['dragleave', 'drop'].forEach(ev => sd.addEventListener(ev, e => { e.preventDefault(); sd.classList.remove('over'); }));
    sd.addEventListener('drop', e => importDropped(e.dataTransfer, 'slice'));
    // v9/v20：备份 / 恢复（跨设备同步）
    $('#backupBtn').onclick = () => safe(exportBackup(), '导出备份失败');
    // v20：恢复先读文件、再让用户选方式（合并 / 覆盖）——覆盖是破坏性操作，不能是唯一选项
    $('#restoreBtn').onclick = () => $('#restoreInput').click();
    $('#restoreInput').onchange = () => safe((async () => {
      const f = $('#restoreInput').files[0];
      $('#restoreInput').value = '';
      if (!f) return;
      let dump;
      try { dump = JSON.parse(await readAsText(f)); }
      catch (e) { toast('备份文件不是有效的 JSON'); return; }
      if (!dump || dump.app !== 'card-quiz' || !Array.isArray(dump.banks)) { toast('备份文件格式不对'); return; }
      pendingDump = dump;
      $('#rmSummary').textContent =
        `备份含 ${dump.banks.length} 个题库 · ${Array.isArray(dump.questions) ? dump.questions.length : 0} 题 · ` +
        `${Array.isArray(dump.progress) ? dump.progress.length : 0} 条学习进度`;
      $('#restoreModal').classList.remove('hidden');
    })(), '读取备份失败');
    $('#rmMerge').onclick = () => safe((async () => {
      if (!pendingDump) return;
      const st = await DB.mergeAll(pendingDump);
      closeRestoreModal();
      toast(`合并完成：新增题库 ${st.banksAdded}、更新 ${st.banksUpdated}、进度合入 ${st.progressMerged + st.progressAdded} 条` +
        (st.duplicateNames ? `；⚠️ ${st.duplicateNames} 个同名题库（两端各自导入过），已都保留` : ''));
      await refreshAfterRestore('merge');
    })(), '合并恢复失败');
    $('#rmOverwrite').onclick = () => {
      if (!pendingDump) return;
      if (!confirm('覆盖恢复会清空本机全部题库与学习进度，换成备份内容，继续？')) return;
      safe((async () => {
        await DB.restoreAll(pendingDump);
        closeRestoreModal();
        toast('已按备份覆盖恢复');
        await refreshAfterRestore('overwrite');
      })(), '覆盖恢复失败');
    };
    $('#rmCancel').onclick = closeRestoreModal;
    $('#restoreModal').onclick = (e) => { if (e.target === $('#restoreModal')) closeRestoreModal(); };
    // v9：目录全部折叠 / 展开
    $('#outlineFold').onclick = () => {
      const nodes = Array.from($('#outlineTree').querySelectorAll('.ol-node'));
      const anyOpen = nodes.some(n => !n.classList.contains('collapsed'));
      nodes.forEach(n => n.classList.toggle('collapsed', anyOpen));
      $('#outlineFold').textContent = anyOpen ? '全部展开' : '全部折叠';
    };
    // F1：错题本入口
    $('#wrongEntry').onclick = () => {
      if (!S.bank) return;
      safe(openWrongBook(), '打开错题本失败');
    };
    // F18：弱项专项包入口（一键组卷进刷题）
    $('#weakEntry').onclick = () => {
      if (!S.bank) return;
      safe(startWeakPack(), '组弱项专项包失败');
    };
    // 题库内搜索（v19：120ms 防抖——大题库上每个按键全量重渲列表会卡）
    let searchTimer;
    $('#qSearch').addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => renderQuestionList($('#qSearch').value), 120);
    });
    // 范围选择
    $('#rangeSeg').querySelectorAll('button').forEach(b => b.onclick = () => {
      $('#rangeSeg').querySelectorAll('button').forEach(x => x.classList.remove('on'));
      b.classList.add('on');
      $('#chapterPicker').classList.toggle('hidden', b.dataset.v !== 'chapter');
      updateRangeHint();
    });
    $('#rangeCancel').onclick = () => { $('#rangeBar').classList.add('hidden'); clearModeSel(); };
    // v22/v23：音效设置弹层（开关 / 三组音效包 / 震动），🔊 按钮进入
    const sfxBtn = $('#sfxBtn');
    const syncSfxBtn = () => { sfxBtn.textContent = SFX.enabled() ? '🔊' : '🔇'; };
    syncSfxBtn();
    sfxBtn.onclick = openSfxModal;
    function openSfxModal() {
      const setSeg = (seg, on) => seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === on));
      setSeg($('#sfxOnSeg'), SFX.enabled() ? '1' : '0');
      setSeg($('#volSeg'), SFX.getVol());           // v29：音量档位
      setSeg($('#packSeg'), SFX.getPack());
      const vibeOk = SFX.vibeSupported();
      $('#vibeField').classList.toggle('hidden', !vibeOk);
      if (vibeOk) setSeg($('#vibeSeg'), SFX.getVibe() ? '1' : '0');
      // v28：背景音乐段——开关 + 曲目下拉（内置 + 本地导入）
      if (window.BGM) {
        setSeg($('#bgmOnSeg'), BGM.enabled() ? '1' : '0');
        BGM.tracks().then(list => {
          const sel = $('#bgmTrack');
          sel.innerHTML = list.map(t => `<option value="${esc(t.id)}"${t.id === BGM.getTrack() ? ' selected' : ''}>${esc(t.label)}</option>`).join('');
          $('#bgmDel').classList.toggle('hidden', list.every(t => t.builtin));
        }).catch(() => {});
      }
      $('#sfxModal').classList.remove('hidden');
    }
    $('#sfxOnSeg').querySelectorAll('button').forEach(b => b.onclick = () => {
      SFX.setEnabled(b.dataset.v === '1');
      $('#sfxOnSeg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      syncSfxBtn();
      if (SFX.enabled()) SFX.right();      // 开启即给个样品
    });
    $('#packSeg').querySelectorAll('button').forEach(b => b.onclick = () => {
      SFX.setPack(b.dataset.v);
      $('#packSeg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      SFX.right();                          // 换包即试听
    });
    // v39 / v59：选项乱序开关（默认开启，可切换为原序）
    const syncOptShuffle = () => {
      const cur = localStorage.getItem('opt-shuffle') ?? '1';
      $('#optShuffleSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === cur));
    };
    syncOptShuffle();
    $('#optShuffleSeg').querySelectorAll('button').forEach(b => b.onclick = () => {
      localStorage.setItem('opt-shuffle', b.dataset.v);
      syncOptShuffle();
      toast(b.dataset.v === '1' ? '选项乱序已开启' : '选项将按原序显示');
    });
    // v29：音量三档，切换即试听（响不响当场可感）
    $('#volSeg').querySelectorAll('button').forEach(b => b.onclick = () => {
      SFX.setVol(b.dataset.v);
      $('#volSeg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      SFX.right();
    });
    $('#vibeSeg').querySelectorAll('button').forEach(b => b.onclick = () => {
      SFX.setVibe(b.dataset.v === '1');
      $('#vibeSeg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      if (SFX.getVibe()) SFX.done();        // 震动开关试一下收尾震感
    });
    // v28：背景音乐 —— 开关 / 选曲 / 导入本地音乐 / 删除
    $('#bgmOnSeg').querySelectorAll('button').forEach(b => b.onclick = () => {
      if (!window.BGM) return;
      BGM.setEnabled(b.dataset.v === '1');
      $('#bgmOnSeg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      if (BGM.enabled()) BGM.start();       // 开即起播（这次点击就是手势）
    });
    $('#bgmTrack').onchange = () => {
      if (!window.BGM) return;
      BGM.stop();
      BGM.setTrack($('#bgmTrack').value);
      if (BGM.enabled()) BGM.start();       // 换曲即播
    };
    $('#bgmAdd').onclick = () => $('#bgmFile').click();
    $('#bgmFile').onchange = () => safe((async () => {
      const f = $('#bgmFile').files && $('#bgmFile').files[0];
      if (!f) return;
      if (f.size > 20 * 1024 * 1024) { toast('音乐文件太大（限 20MB）'); return; }
      const id = await BGM.addFile(f);
      $('#bgmFile').value = '';
      BGM.stop();
      BGM.setTrack(id);
      if (BGM.enabled()) BGM.start();
      toast('已添加并播放：' + f.name.replace(/\.[^.]+$/, ''));
      // 刷新下拉
      const list = await BGM.tracks();
      const sel = $('#bgmTrack');
      sel.innerHTML = list.map(t => `<option value="${esc(t.id)}"${t.id === BGM.getTrack() ? ' selected' : ''}>${esc(t.label)}</option>`).join('');
      $('#bgmDel').classList.toggle('hidden', list.every(t => t.builtin));
    })(), '添加音乐失败');
    $('#bgmDel').onclick = () => safe((async () => {
      const id = $('#bgmTrack').value;
      if (!id || id.indexOf('bgm-') !== 0) return;   // 内置曲不可删
      if (!confirm('删除这首自定义音乐？')) return;
      await BGM.removeCustom(id);
      toast('已删除');
      const list = await BGM.tracks();
      const sel = $('#bgmTrack');
      sel.innerHTML = list.map(t => `<option value="${esc(t.id)}"${t.id === BGM.getTrack() ? ' selected' : ''}>${esc(t.label)}</option>`).join('');
      $('#bgmDel').classList.toggle('hidden', list.every(t => t.builtin));
      BGM.stop();
      if (BGM.enabled()) BGM.start();
    })(), '删除音乐失败');
    $('#exportRulesBtn').onclick = () => { exportCleanRules(); };
    $('#sfxModalClose').onclick = () => $('#sfxModal').classList.add('hidden');
    $('#sfxModal').onclick = (e) => { if (e.target === $('#sfxModal')) $('#sfxModal').classList.add('hidden'); };
    // v24：每日目标 —— 点首页「今日 x/y 题」行弹设置（renderHomeStats 重渲，用委托）
    $('#homeStats').addEventListener('click', (e) => {
      if (e.target.closest('#todayRow')) {
        $('#goalSeg').querySelectorAll('button').forEach(b =>
          b.classList.toggle('on', +b.dataset.v === getDailyGoal()));
        $('#goalModal').classList.remove('hidden');
      }
    });
    $('#goalSeg').querySelectorAll('button').forEach(b => b.onclick = () => {
      localStorage.setItem(GOAL_KEY, String(+b.dataset.v));
      $('#goalSeg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      safe(renderHomeStats(), '刷新统计失败');
    });
    // v32 A1：每日限额段（打开目标弹层时同步高亮）
    const syncLimSegs = () => {
      [['#limNewSeg', LIM_NEW_KEY, 20], ['#limRevSeg', LIM_REV_KEY, 100]].forEach(([sel, key, dft]) => {
        const cur = String(getLimit(key, dft));
        $(sel).querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === cur));
      });
    };
    syncLimSegs();
    [['#limNewSeg', LIM_NEW_KEY, 20], ['#limRevSeg', LIM_REV_KEY, 100]].forEach(([sel, key]) => {
      $(sel).querySelectorAll('button').forEach(b => b.onclick = () => {
        localStorage.setItem(key, String(+b.dataset.v));
        $(sel).querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
        toast('已保存，明天生效');
      });
    });
    $('#goalModalClose').onclick = () => $('#goalModal').classList.add('hidden');
    $('#goalModal').onclick = (e) => { if (e.target === $('#goalModal')) $('#goalModal').classList.add('hidden'); };
    const spBtn = $('#sprintBtn');
    if (spBtn) spBtn.onclick = () => safe(startSprint(), '冲刺失败');
    // v63：#wrongExport 不在 bind() 里绑定——它是 renderWrongBook() 动态渲染的，
    // 启动期 $() 必然拿到 null，属于无效绑定；统一在 renderWrongBook() 内重绘后绑定
    // v31：跨库刷题弹层
    $('#mixEntry').onclick = () => safe(openMixModal(), '打开跨库刷题失败');
    $('#mixTypeSeg').querySelectorAll('button').forEach(b => b.onclick = () => {
      $('#mixTypeSeg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      safe(updateMixHint(), '统计失败');
    });
    $('#mixOrderSeg').querySelectorAll('button').forEach(b => b.onclick = () => {
      $('#mixOrderSeg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      localStorage.setItem('ord-mix', b.dataset.v);   // v36：记住上次
    });
    $('#mixAll').onclick = () => {
      const boxes = Array.from($('#mixBanks').querySelectorAll('input'));
      const allOn = boxes.every(b => b.checked);
      boxes.forEach(b => { b.checked = !allOn; });
      safe(updateMixHint(), '统计失败');
    };
    // v63：跨库优先级筛选段
    const mixPrioSeg = $('#mixPrioritySeg');
    if (mixPrioSeg) {
      mixPrioSeg.querySelectorAll('button').forEach(b => b.onclick = () => {
        mixPrioSeg.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
        safe(updateMixHint(), '统计失败');
      });
    }
    // v63：一键勾选实战主线 P0（CS + AI + 财务三库），并把优先级锁到 P0
    const mixPreset = $('#mixPresetP0');
    if (mixPreset) {
      mixPreset.onclick = () => {
        const inc = $('#mixIncludeSecondary');
        // 展开拓展/自建列表时跳过中间那次冗余统计（后面会统一重算一次）
        if (inc && !inc.checked) {
          inc.checked = true;
          if (mixListRenderer) mixListRenderer(true);
        }
        const want = new Set(['cs-basics-v1', 'ai-eng-v1', 'ai-finance-120-v1']);
        $('#mixBanks').querySelectorAll('input').forEach(i => {
          i.checked = want.has(i.dataset.id) || want.has(i.dataset.course);
        });
        if (mixPrioSeg) mixPrioSeg.querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.v === 'P0'));
        safe(updateMixHint(), '统计失败');
        toast('已锁定实战主线 P0 核心题');
      };
    }
    $('#mixStart').onclick = () => safe(startMixed(), '开始跨库刷题失败');
    const smb = $('#mixSave');
    if (smb) smb.onclick = () => safe(saveMixedBank(), '保存跨库题库失败');
    $('#mixModalClose').onclick = () => $('#mixModal').classList.add('hidden');
    $('#mixModal').onclick = (e) => { if (e.target === $('#mixModal')) $('#mixModal').classList.add('hidden'); };
    // v27：考试计划弹层 —— 考试信息 / 目标增删勾 / 一键三阶段
    $('#examSave').onclick = () => safe((async () => {
      const date = $('#examDate').value;
      if (!date) { toast('先选考试日期'); return; }
      await DB.setExam({ name: $('#examName').value.trim() || '考试', date: date });
      toast('考试信息已保存');
      safe(renderExamCard(), '刷新计划失败');
    })(), '保存考试信息失败');
    $('#goalAdd').onclick = () => safe((async () => {
      const title = $('#goalTitle').value.trim();
      const deadline = $('#goalDeadline').value;
      const metric = $('#goalMetric').value;
      let target = parseInt($('#goalTarget').value, 10) || 0;
      if (!title || !deadline) { toast('目标名和截止日期都要填'); return; }
      if (metric === 'manual') target = 1;
      else if (metric !== 'wrong' && !target) { toast('填一下目标数量'); return; }
      await DB.saveGoal({ id: DB.uid(), title: title, deadline: deadline, metric: metric, target: target, scope: 'all' });
      $('#goalTitle').value = ''; $('#goalTarget').value = '';
      await renderGoalList();
      safe(renderExamCard(), '刷新计划失败');
    })(), '添加目标失败');
    $('#goalList').addEventListener('click', (e) => safe((async () => {
      const t = e.target;
      if (t.dataset.del) {
        await DB.deleteGoal(t.dataset.del);
        await renderGoalList();
        safe(renderExamCard(), '刷新计划失败');
      } else if (t.dataset.toggle) {
        const g = (await DB.listGoals()).find(x => x.id === t.dataset.toggle);
        if (g) { g.manualDone = !g.manualDone; await DB.saveGoal(g); await renderGoalList(); }
      }
    })(), '目标操作失败'));
    $('#planGen').onclick = () => safe((async () => {
      const exam = await DB.getExam();
      if (!exam) { toast('先保存考试日期，再生成计划'); return; }
      const sug = DB.planExamGoals(todayStr(), exam.date, await goalDataSnapshot());
      if (!sug.length) { toast('考试日期已是今天或已过，改一下吧'); return; }
      const have = (await DB.listGoals()).length;
      if (have && !confirm('已有 ' + have + ' 个目标，仍追加这 ' + sug.length + ' 条建议目标吗？')) return;
      for (const g of sug) await DB.saveGoal(Object.assign({ id: DB.uid() }, g));
      toast('已生成 ' + sug.length + ' 条目标（可在列表里删除/微调日期）');
      await renderGoalList();
      safe(renderExamCard(), '刷新计划失败');
    })(), '生成计划失败');
    $('#planModalClose').onclick = () => $('#planModal').classList.add('hidden');
    $('#planModal').onclick = (e) => { if (e.target === $('#planModal')) $('#planModal').classList.add('hidden'); };
    // v24：PWA 更新提示 —— 本项目 sw.js 自带 skipWaiting+claim：新版装好后立即接管本页，
    // 但页面资源还是旧的。所以监听 controllerchange（接管信号）弹底部提示条，点「刷新」即用上
    if ('serviceWorker' in navigator) {
      const swc = navigator.serviceWorker;
      // v27 修竞态：原来是启动时一次性快照（const），首装接管若发生在 bind 之后，
      // hadController 永远是 false，之后的真更新也弹不出条。改成动态标记：
      // 第一次接管（首装）静默；此后任何接管都是「更新」
      let hadController = !!swc.controller;
      swc.addEventListener('controllerchange', () => {
        if (hadController) $('#updateBar').classList.remove('hidden');
        hadController = true;
      });
      // 兜底：打开页面时新版已在 waiting（理论上不会发生，防御性保留）
      swc.getRegistration().then((reg) => {
        if (reg && reg.waiting && swc.controller) $('#updateBar').classList.remove('hidden');
      }).catch(() => {});
    }
    $('#updateReload').onclick = () => location.reload();
    $('#updateClose').onclick = () => $('#updateBar').classList.add('hidden');
    // v25：题目编辑弹层（按钮走 document 级委托，见 bindEditButtons）
    bindEditButtons();
    $('#editCancel').onclick = () => $('#editModal').classList.add('hidden');
    $('#editModal').onclick = (e) => { if (e.target === $('#editModal')) $('#editModal').classList.add('hidden'); };
    // v23：断点续刷入口
    $('#resumeGo').onclick = () => resumeSession();
    $('#resumeDrop').onclick = () => { clearResume(); refreshResumeBar(); toast('已放弃上次的进度'); };
    // v37.3：首页恢复条按钮
    $('#homeResumeGo').onclick = () => resumeSession();
    $('#homeResumeDrop').onclick = () => { clearResume(); refreshResumeBar(); toast('已放弃上次的进度'); };
    // 深色
    // 状态栏/地址栏染色必须跟 data-theme 走，否则切到深色后顶部还留一条浅色
    const syncThemeColor = () => {
      const dark = document.documentElement.getAttribute('data-theme') === 'dark';
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', dark ? '#24211c' : '#fdfbf6');
    };
    const saved = localStorage.getItem('theme');
    if (saved) document.documentElement.setAttribute('data-theme', saved);
    syncThemeColor();
    $('#themeBtn').onclick = () => {
      const cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', cur);
      localStorage.setItem('theme', cur);
      syncThemeColor();
    };
  }

  // ---------- 启动 ----------
  // 数据库级事件要让用户看得见：被阻塞时界面会一直卡住，不提示等于死等
  DB.setEventHandler((kind) => {
    if (kind === 'blocked') reportErr('数据库被占用', new Error('请关闭其他标签页里的本页面，再刷新重试'));
    else if (kind === 'versionchange') reportErr('数据已升级', new Error('本页已让出连接，请刷新后继续'));
  });

  // 打开失败也要把界面挂起来：无痕模式 / 浏览器不支持 IndexedDB 时，
  // 原来的写法会直接白屏且无任何提示
  bind();
  initAi();
  initAsr();
  safe(DB.open(), '数据库打开失败').then(async (ok) => {
    if (!ok) {
      const box = $('#bankList');
      if (box) box.innerHTML = '<div class="empty">数据库打不开，可能是浏览器无痕模式或存储被禁用。<br><span class="muted">换普通窗口打开，或允许本站存储数据后刷新</span></div>';
      return;
    }
    await safe((async () => {
      const result = await DB.autoBackupCheck();
      if (result.action === 'restored') {
        toast('已从本站自动备份恢复题库');
        if (result.missingStores && result.missingStores.length) reportErr('旧备份内容有限', new Error('仅恢复旧备份保存的数据，不含学习流水、目标和设置；请定期导出完整备份'));
      }
    })(), '自动备份失败，请使用导出备份保留数据');
    await safe((async () => {
      if (window.CourseUI) {
        await CourseUI.install();
        // v63：启动时把 DB.meta 里的实战打卡与精讲已读同步回 localStorage
        if (CourseUI.syncMetaFromDB) { try { await CourseUI.syncMetaFromDB(); } catch (_) {} }
        CourseUI.bind({
          getCurrentBank: () => S.bank,
          backToBank: id => openBank(id),
          openHome: () => openHomeView(),
          openImport: () => {
            openHomeView();
            // v63：导入区默认折叠 —— 先自动展开再切到粘贴区
            const drawer = $('#importDrawer');
            const arrow = $('#importToggleArrow');
            if (drawer && drawer.classList.contains('hidden')) {
              drawer.classList.remove('hidden');
              if (arrow) arrow.textContent = '▾ 收起';
            }
            const fileBtn = $('#importSeg') && $('#importSeg').querySelector('[data-v="paste"]');
            if (fileBtn) fileBtn.click();
          },
          practice: (list, opts) => {
            if (!S.bank || !CourseUI.isCourse(S.bank)) return;
            startMode('practice', list, opts || {});
          },
          showLessons: label => { setBack('lessons', label); showView('ai-lessons'); }
        });
      }
    })(), '加载系统课程失败');
    await safe(renderHome(), '加载题库失败');
    // v56：上次没交卷的模拟考——放在最后问，别挡住首页加载
    await safe(offerExamResume(), '检查考试草稿失败');
  });
})();
