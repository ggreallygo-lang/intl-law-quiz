/*
 * db.js — IndexedDB 存储层（纯前端，离线可用）
 * stores: banks / questions / progress
 *
 * v2（2026-08-30）：章节升级为目录树
 *   - banks 存 outline（parser 输出的 h1~h6 树）
 *   - questions 加 chapterId / chapterPath，并建 bankId_chapter 复合索引
 *   - v1 旧数据自动迁移：按 (bankId, chapter字符串) 归并出 legacy-* 节点 id
 *   - getOutline() 统一出口：无 outline 时从题目反推并回写，且始终叠加实时题数
 *
 * F1 错题本（2026-09-02）：只在 progress 记录上加 lastWrong / wrongDismissed 两个字段，
 *   不动 objectStore 结构，因此无需升 DB_VERSION，老库直接可用。
 * F2 统计面板（2026-09-02）：新增 sessions 作答流水表（DB_VERSION 2→3），
 *   三模式每答一题记一条 {ts,qid,mode,right,ms}；升级只加表，旧数据零迁移。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DB = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DB_NAME = 'card-quiz';
  const DB_VERSION = 5;
  let _db = null;
  let _opening = null;          // 复用同一个 open Promise，避免并发时重复打开

  // 数据库级事件通知（blocked / versionchange / quota），由 UI 层注册
  let _evtHandler = null;
  function setEventHandler(fn) { _evtHandler = typeof fn === 'function' ? fn : null; }
  function emit(kind, detail) { try { if (_evtHandler) _evtHandler(kind, detail); } catch (e) {} }

  // 存储配额超限：手机上很常见，必须能认出来并给明确提示，而不是静默失败
  function isQuotaError(e) {
    if (!e) return false;
    const n = e.name || '';
    return n === 'QuotaExceededError' || n === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      e.code === 22 || /quota/i.test(String(e.message || ''));
  }

  function open() {
    if (_db) return Promise.resolve(_db);
    if (_opening) return _opening;                 // 并发 open 复用，避免重复建连
    _opening = new Promise((resolve, reject) => {
      let req;
      try { req = indexedDB.open(DB_NAME, DB_VERSION); }
      catch (e) { _opening = null; reject(e); return; }   // 无痕模式等环境直接抛

      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('banks')) {
          db.createObjectStore('banks', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('questions')) {
          const s = db.createObjectStore('questions', { keyPath: 'id' });
          s.createIndex('bankId', 'bankId', { unique: false });
        }
        if (!db.objectStoreNames.contains('progress')) {
          const s = db.createObjectStore('progress', { keyPath: 'qid' });
          s.createIndex('bankId', 'bankId', { unique: false });
        }
        // --- v1 -> v2：章节从「扁平字符串」升级为「目录树节点」 ---
        const qs = e.target.transaction.objectStore('questions');
        if (e.oldVersion < 2 && !qs.indexNames.contains('bankId_chapter')) {
          qs.createIndex('bankId_chapter', ['bankId', 'chapterId'], { unique: false });
        }
        if (e.oldVersion >= 1 && e.oldVersion < 2) {
          // 旧题目没有 chapterId/chapterPath，按 (bankId, chapter字符串) 归并出稳定的 legacy 节点 id
          const legacy = {};
          qs.openCursor().onsuccess = (ev) => {
            const c = ev.target.result;
            if (!c) return;
            const q = c.value;
            if (!q.chapterId) {
              const ch = q.chapter || '未分组';
              const bkey = q.bankId + '||' + ch;
              if (!legacy[bkey]) legacy[bkey] = 'legacy-' + Object.keys(legacy).length;
              q.chapterId = legacy[bkey];
              q.chapterPath = String(ch).split(' / ');
              q.chapter = ch;
              c.update(q);
            }
            c.continue();
          };
        }
        // --- v2 -> v3：新增 sessions 作答流水表（F2 统计面板），只加表不迁旧数据 ---
        if (e.oldVersion < 3) ensureSessionsStore(db);
        // --- v3 -> v4：新增 goals 考试目标表 + meta 键值表（考试日期/模拟计数），只加表 ---
        if (e.oldVersion < 4) { ensureGoalsStore(db); ensureMetaStore(db); }
        // --- v4 -> v5：新增 media 媒体表（背景音乐等本地音频 Blob），只加表；
        //     刻意不进 dumpAll 备份——音乐文件可重新导入，不让备份 JSON 膨胀 ---
        if (e.oldVersion < 5) ensureMediaStore(db);
      };
      // 另一个标签页正开着旧版本数据库 → 升级被阻塞。
      // 不处理的话界面会一直卡住且没有任何提示。
      req.onblocked = () => emit('blocked');

      req.onsuccess = (e) => {
        const db = e.target.result;
        // 别的标签页要升级版本：主动让路，否则对方会一直 blocked
        db.onversionchange = () => {
          try { db.close(); } catch (err) {}
          _db = null;
          emit('versionchange');
        };
        // 连接被外力关闭（清数据、浏览器回收）→ 置空，下次自动重连，
        // 否则 _db 会永远指向一个已关闭的连接，全站读写失效
        db.onclose = () => { _db = null; };
        _db = db;
        _opening = null;
        resolve(db);
      };
      req.onerror = (e) => { _opening = null; reject(e.target.error); };
      req.onblocked = () => emit('blocked');
    });
    return _opening;
  }

  function tx(store, mode) { return open().then(db => db.transaction(store, mode).objectStore(store)); }

  function reqP(r) {
    return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  }

  // 等事务真正落盘。onerror + onabort 都要接：只接 onerror 时，
  // 配额超限等场景会走 abort 而静默卡住（Promise 永不 settle）
  function txDone(t) {
    return new Promise((res, rej) => {
      t.oncomplete = () => res();
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error || new Error('事务被中止'));
    });
  }

  function uid() {
    return (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(16).slice(2));
  }

  // ---- banks ----
  // parser 的目录节点带 parent 反向指针（成环）：IndexedDB 结构化克隆存得下，
  // 但 JSON.stringify 会直接抛 "Converting circular structure" → 备份导出/局域网同步全崩。
  // 所以入库与导出前统一剥掉 parent，只留渲染和计数需要的字段。
  function sanitizeOutline(nodes) {
    if (!Array.isArray(nodes)) return null;
    const out = [];
    nodes.forEach(n => {
      if (!n || typeof n !== 'object') return;
      const o = { id: n.id, title: n.title, level: n.level, children: sanitizeOutline(n.children) || [] };
      if (n.hint != null) o.hint = n.hint;
      if (typeof n.count === 'number') o.count = n.count;
      if (typeof n.total === 'number') o.total = n.total;
      out.push(o);
    });
    return out;
  }

  // outline 为 parser 输出的 h1~h6 目录树；旧调用 saveBank(name) 仍兼容（outline=null，读时自动推导）
  function normalizeBankMetadata(b) {
    if (!b || typeof b !== 'object') return b;
    const isFinance = b.id === 'ai-finance-120-v1' || b.courseId === 'ai-finance-120-v1';
    const isCsAi = b.id === 'cs-basics-v1' || b.id === 'ai-eng-v1' || b.courseId === 'cs-basics-v1' || b.courseId === 'ai-eng-v1';
    const tier = b.tier || (b.builtin ? (isCsAi ? 'primary' : 'secondary') : 'custom');
    const domain = b.domain || (isFinance ? 'finance' : (isCsAi ? 'cs-ai' : 'general'));
    const out = Object.assign({}, b, { tier: tier, domain: domain });
    if (out.outline) out.outline = sanitizeOutline(out.outline);
    return out;
  }

  async function saveBank(name, outline, opts) {
    opts = opts || {};
    const bank = normalizeBankMetadata({
      id: uid(),
      name: name,
      outline: outline ? sanitizeOutline(outline) : null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      count: 0,
      tier: opts.tier || 'custom',
      domain: opts.domain || 'general'
    });
    const s = await tx('banks', 'readwrite');
    await reqP(s.put(bank));
    return bank;
  }

  // v53：导入归组——「上一次导入」在 10 分钟内的，并进同一个题库，否则新建。
  // 只认 lastImportAt（导入动作专用），不看 updatedAt：改名、做题都会刷新 updatedAt，
  // 拿它判窗口会把「刚做完一套题」误判成「刚导入过」，把新文件并进老题库。
  // 没有 lastImportAt 的历史题库不参与归组 —— 老数据一律当新的处理。
  const IMPORT_GROUP_WINDOW = 10 * 60 * 1000;

  function mergeOutlineInto(base, extra) {
    if (!Array.isArray(extra) || !extra.length) return base;
    if (!Array.isArray(base) || !base.length) return sanitizeOutline(extra);
    const out = base.slice();
    const index = new Map();
    out.forEach(n => { if (n && n.title) index.set(n.title, n); });
    extra.forEach(n => {
      if (!n || !n.title) return;
      const hit = index.get(n.title);
      if (hit) hit.children = mergeOutlineInto(Array.isArray(hit.children) ? hit.children : [], n.children || []);
      else {
        const copy = { id: n.id, title: n.title, level: n.level, children: sanitizeOutline(n.children) || [] };
        out.push(copy);
        index.set(copy.title, copy);
      }
    });
    return out;
  }

  // 窗口判定抽成纯函数，方便离线验证：返回应该并入的题库，没有则 null
  function pickImportTarget(banks, now, win) {
    let target = null, bestT = -1;
    for (const b of (banks || [])) {
      if (!b || !b.lastImportAt) continue;          // 只让「导入产生的题库」参与归组
      if (now - b.lastImportAt <= win && b.lastImportAt > bestT) { target = b; bestT = b.lastImportAt; }
    }
    return target;
  }

  /**
   * 按导入时间窗口归组的保存。返回 { bank, appended }。
   * appended=true 表示并入了窗口内那个题库，调用方要按需去重题目。
   */
  async function saveBankGrouped(name, outline, windowMs, opts) {
    opts = opts || {};
    const now = Date.now();
    const win = typeof windowMs === 'number' ? windowMs : IMPORT_GROUP_WINDOW;
    const banks = await listBanks();
    const target = pickImportTarget(banks, now, win);
    if (target) {
      const s = await tx('banks', 'readwrite');
      const b = await reqP(s.get(target.id));
      if (b) {
        b.lastImportAt = now;
        b.updatedAt = now;
        const add = outline ? sanitizeOutline(outline) : null;
        if (add && add.length) b.outline = mergeOutlineInto(Array.isArray(b.outline) ? b.outline : [], add);
        await reqP(s.put(b));
        return { bank: b, appended: true };
      }
    }
    const bank = normalizeBankMetadata({
      id: uid(), name: name, outline: outline ? sanitizeOutline(outline) : null,
      createdAt: now, updatedAt: now, lastImportAt: now, count: 0,
      tier: opts.tier || 'custom', domain: opts.domain || 'general'
    });
    const s2 = await tx('banks', 'readwrite');
    await reqP(s2.put(bank));
    return { bank: bank, appended: false };
  }
  // v30：题库改名（只动 name/updatedAt，题量/目录/进度全不动）
  async function renameBank(id, name) {
    const n = String(name || '').trim().slice(0, 60);
    if (!n) throw new Error('名字不能为空');
    const s = await tx('banks', 'readwrite');
    const b = await reqP(s.get(id));
    if (!b) return null;
    b.name = n;
    b.updatedAt = Date.now();
    await reqP(s.put(b));
    return b;
  }
  async function listBanks() {
    const s = await tx('banks', 'readonly');
    const all = await reqP(s.getAll());    return all.sort((a, b) => b.updatedAt - a.updatedAt);
  }
  async function getBank(id) {
    const s = await tx('banks', 'readonly');
    return reqP(s.get(id));
  }
  async function deleteBank(id) {
    const db = await open();
    await new Promise((res, rej) => {
      const t = db.transaction(['banks', 'questions', 'progress', 'sessions', 'meta'], 'readwrite');
      const bs = t.objectStore('banks');
      const ms = t.objectStore('meta');
      const bReq = bs.get(id);
      bReq.onsuccess = () => {
        const b = bReq.result;
        if (b && b.builtin) {
          const courseKey = b.courseId || b.id;
          const mReq = ms.get('dismissed-builtins');
          mReq.onsuccess = () => {
            const cur = (mReq.result && mReq.result.value && typeof mReq.result.value === 'object')
              ? Object.assign({}, mReq.result.value) : {};
            cur[courseKey] = Date.now();
            ms.put({ key: 'dismissed-builtins', value: cur, updatedAt: Date.now() });
          };
        }
        bs.delete(id);
      };
      const qi = t.objectStore('questions').index('bankId');
      const pi = t.objectStore('progress').index('bankId');
      const si = t.objectStore('sessions').index('bankId');
      const cur1 = qi.openCursor(IDBKeyRange.only(id));
      cur1.onsuccess = (e) => { const c = e.target.result; if (c) { c.delete(); c.continue(); } };
      const cur2 = pi.openCursor(IDBKeyRange.only(id));
      cur2.onsuccess = (e) => { const c = e.target.result; if (c) { c.delete(); c.continue(); } };
      // F2：删库连带删作答流水，否则全站累计统计会留着已删题库的幽灵数据
      const cur3 = si.openCursor(IDBKeyRange.only(id));
      cur3.onsuccess = (e) => { const c = e.target.result; if (c) { c.delete(); c.continue(); } };
      txDone(t).then(res, rej);
    });
  }

  function builtinKeyOf(q) {
    return String(q.builtinQuestionId || (/^(?:Q\d+|CS-|AI-|ai-finance-)/.test(String(q.sourceId || '')) ? q.sourceId : '') || q.id);
  }

  /**
   * 纯函数：计算单门内置课程的幂等同步 / 增量勘误计划（便于离线单测）。
   */
  function planBuiltinCourseSync(opts) {
    const payload = opts && opts.payload;
    if (!payload || typeof payload.version !== 'string' || !payload.version ||
        !payload.bank || typeof payload.bank.id !== 'string' || !payload.bank.id) {
      throw new Error('内置课程数据格式不正确');
    }
    const courseKey = payload.bank.courseId || payload.bank.id;
    const incomingRaw = Array.isArray(payload.questions) ? payload.questions : [];
    if (!incomingRaw.length) {
      return { status: 'empty_pending', courseId: courseKey, added: 0, updated: 0, progressReset: 0,
        questionsToAdd: [], questionsToPut: [], progressToPut: [], bankToSave: null, created: false };
    }
    const dismissedMap = (opts && opts.dismissedMap) || {};
    if (dismissedMap[courseKey]) {
      return { status: 'dismissed', courseId: courseKey, added: 0, updated: 0, progressReset: 0,
        questionsToAdd: [], questionsToPut: [], progressToPut: [], bankToSave: null, created: false };
    }

    const now = (opts && opts.now) || Date.now();
    const version = payload.version;
    const baseId = payload.bank.id;
    const incomingRev = Number.isInteger(payload.bank.contentRevision) ? payload.bank.contentRevision : 1;
    const incoming = incomingRaw.map(q => {
      if (!q || typeof q !== 'object' || !q.id) throw new Error('内置课程题目缺少 ID');
      const copy = Object.assign({}, q);
      copy.builtinQuestionId = String(q.builtinQuestionId || q.sourceId || q.id);
      copy.semanticRev = Number.isInteger(q.semanticRev) ? q.semanticRev : 1;
      return copy;
    });
    const incomingKeys = new Set(incoming.map(q => q.builtinQuestionId));
    if (incomingKeys.size !== incoming.length) throw new Error('内置课程题目身份重复');

    const existingBanks = (opts && opts.existingBanks) || [];
    let bank = existingBanks.find(b => b && (
      (b.courseId && b.courseId === courseKey) ||
      b.builtinVersion === version ||
      (b.id === baseId && (b.builtin || b.courseId === courseKey))
    ));
    let created = false;
    if (!bank) {
      const base = existingBanks.find(b => b && b.id === baseId);
      const initTs = payload.bank.defaultOrderTs || now;
      bank = Object.assign({}, payload.bank, {
        id: base ? baseId + '-local-' + uid() : baseId,
        courseId: courseKey,
        builtin: true,
        builtinVersion: version,
        contentRevision: incomingRev,
        tier: payload.bank.tier || 'secondary',
        domain: payload.bank.domain || 'cs-ai',
        createdAt: initTs,
        updatedAt: initTs,
        count: 0
      });
      created = true;
    }

    const existingQuestions = ((opts && opts.existingQuestions) || []).filter(q => q && q.bankId === bank.id);
    const existingByKey = new Map();
    existingQuestions.forEach(q => existingByKey.set(builtinKeyOf(q), q));

    // 快路径幂等跳过：不触发写事务，绝不篡改 updatedAt
    const allPresent = incoming.every(q => existingByKey.has(q.builtinQuestionId));
    const hasSemanticBump = incoming.some(q => {
      const prev = existingByKey.get(q.builtinQuestionId);
      return prev && q.semanticRev > (prev.semanticRev || 1);
    });
    const metaSynced = bank.builtin === true &&
      bank.courseId === courseKey &&
      bank.builtinVersion === version &&
      (bank.contentRevision || 0) >= incomingRev &&
      bank.tier === (payload.bank.tier || bank.tier) &&
      bank.domain === (payload.bank.domain || bank.domain) &&
      bank.count === existingQuestions.length;

    if (!created && allPresent && !hasSemanticBump && metaSynced) {
      return { status: 'up_to_date', courseId: courseKey, bankId: bank.id, added: 0, updated: 0, progressReset: 0,
        questionsToAdd: [], questionsToPut: [], progressToPut: [], bankToSave: null, created: false,
        total: existingQuestions.length };
    }

    const usedIds = new Set((opts && opts.usedQuestionIds) || existingQuestions.map(q => q.id));
    const progressMap = (opts && opts.existingProgressMap) || new Map();
    const questionsToAdd = [];
    const questionsToPut = [];
    const progressToPut = [];
    const needMetaRefresh = (bank.contentRevision || 0) < incomingRev;

    for (const q of incoming) {
      const prev = existingByKey.get(q.builtinQuestionId);
      if (!prev) {
        let id = q.id;
        if (usedIds.has(id)) id = uid();
        while (usedIds.has(id)) id = uid();
        questionsToAdd.push(Object.assign({}, q, { id: id, bankId: bank.id }));
        usedIds.add(id);
        existingByKey.set(q.builtinQuestionId, q);
        continue;
      }

      const semBump = q.semanticRev > (prev.semanticRev || 1);
      const chapterMoved = q.chapter !== prev.chapter ||
        JSON.stringify(q.chapterPath || []) !== JSON.stringify(prev.chapterPath || []);
      if (semBump || needMetaRefresh || chapterMoved) {
        const nextQ = Object.assign({}, prev);
        if (prev.userEdited) {
          nextQ.chapter = q.chapter;
          nextQ.chapterPath = q.chapterPath;
          nextQ.builtinQuestionId = q.builtinQuestionId;
          nextQ.semanticRev = Math.max(prev.semanticRev || 1, q.semanticRev);
        } else {
          Object.assign(nextQ, q, { id: prev.id, bankId: bank.id, createdAt: prev.createdAt });
          if (semBump || needMetaRefresh) nextQ.updatedAt = now;
        }
        questionsToPut.push(nextQ);

        if (semBump && progressMap.has(prev.id)) {
          const p = progressMap.get(prev.id);
          if (p) {
            progressToPut.push(Object.assign({}, p, {
              reps: 0, interval: 0, dueAt: now,
              revisedNotice: '题目已勘误修正，请重学确认',
              updatedAt: now
            }));
          }
        }
      }
    }

    const totalCount = existingQuestions.length + questionsToAdd.length;
    const bankToSave = normalizeBankMetadata(Object.assign({}, bank, {
      builtin: true,
      courseId: courseKey,
      builtinVersion: version,
      contentRevision: incomingRev,
      tier: payload.bank.tier || bank.tier || 'secondary',
      domain: payload.bank.domain || bank.domain || 'cs-ai',
      subtitle: payload.bank.subtitle || bank.subtitle || '',
      count: totalCount,
      updatedAt: created
        ? (payload.bank.defaultOrderTs || now)
        : (bank.updatedAt || payload.bank.defaultOrderTs || now)
    }));
    if (payload.bank.outline && (!Array.isArray(bankToSave.outline) || !bankToSave.outline.length || needMetaRefresh)) {
      bankToSave.outline = sanitizeOutline(payload.bank.outline);
    }

    return {
      status: created ? 'created' : 'updated',
      courseId: courseKey,
      bankId: bankToSave.id,
      added: questionsToAdd.length,
      updated: questionsToPut.length,
      progressReset: progressToPut.length,
      created: created,
      total: totalCount,
      questionsToAdd: questionsToAdd,
      questionsToPut: questionsToPut,
      progressToPut: progressToPut,
      bankToSave: bankToSave
    };
  }

  /**
   * 批量同步内置课程（主修 + 折叠拓展课），尊重用户删除墓碑，严格幂等不重排首页顺序。
   */
  async function syncBuiltinCourses(courses) {
    const list = Array.isArray(courses) ? courses : (courses ? [courses] : []);
    if (!list.length) return [];
    const db = await open();
    const t = db.transaction(['banks', 'questions', 'progress', 'meta'], 'readwrite');
    const done = txDone(t);
    done.catch(() => {});
    const results = [];
    try {
      const bs = t.objectStore('banks');
      const qs = t.objectStore('questions');
      const ps = t.objectStore('progress');
      const ms = t.objectStore('meta');
      const allBanks = await reqP(bs.getAll());
      const allQs = await reqP(qs.getAll());
      const allProgs = await reqP(ps.getAll());
      const dismissedRow = await reqP(ms.get('dismissed-builtins'));
      const dismissedMap = (dismissedRow && dismissedRow.value && typeof dismissedRow.value === 'object') ? dismissedRow.value : {};
      const usedIds = new Set(allQs.map(q => q && q.id).filter(Boolean));
      const progMap = new Map();
      allProgs.forEach(p => { if (p && p.qid) progMap.set(p.qid, p); });
      const now = Date.now();

      for (const payload of list) {
        const plan = planBuiltinCourseSync({
          payload: payload,
          existingBanks: allBanks,
          existingQuestions: allQs,
          existingProgressMap: progMap,
          dismissedMap: dismissedMap,
          usedQuestionIds: usedIds,
          now: now
        });
        if (plan.bankToSave) {
          plan.questionsToAdd.forEach(q => { qs.add(q); usedIds.add(q.id); allQs.push(q); });
          plan.questionsToPut.forEach(q => qs.put(q));
          plan.progressToPut.forEach(p => ps.put(p));
          if (plan.created) { bs.add(plan.bankToSave); allBanks.push(plan.bankToSave); }
          else bs.put(plan.bankToSave);
        }
        results.push({
          courseId: plan.courseId, bankId: plan.bankId || null,
          status: plan.status, added: plan.added, updated: plan.updated,
          progressReset: plan.progressReset, created: plan.created, total: plan.total || 0
        });
      }
      await done;
      return results;
    } catch (e) {
      try { t.abort(); } catch (_) {}
      await done.catch(() => {});
      throw e;
    }
  }

  async function ensureBuiltinCourse(payload) {
    const res = await syncBuiltinCourses([payload]);
    const r = res[0] || {};
    return { added: r.added || 0, existing: Math.max(0, (r.total || 0) - (r.added || 0)), created: !!r.created,
      bankId: r.bankId, total: r.total || 0, status: r.status };
  }

  async function restoreDismissedBuiltins() {
    await setMeta('dismissed-builtins', {});
  }

  // ---- questions ----
  // 分批大小：单事务写太多记录在手机上容易超时/被系统回收
  const CHUNK = 200;

  async function addQuestions(bankId, questions) {
    const list = questions || [];
    const ids = [];
    for (let start = 0; start < list.length; start += CHUNK) {
      const part = list.slice(start, start + CHUNK);
      const store = await tx('questions', 'readwrite');
      for (let i = 0; i < part.length; i++) {
        const rec = Object.assign({ order: start + i }, part[i], { id: uid(), bankId: bankId });
        ids.push(rec.id);
        store.add(rec);
      }
      await txDone(store.transaction);
    }
    if (list.length) await bumpBankCount(bankId, list.length);
    return ids;
  }

  // 恢复只补缺题；来源身份与数据库主键分离，旧题及其学习记录不重新编号。
  async function importRecoveredBank(sourceKey, name, outline, questions) {
    if (typeof sourceKey !== 'string' || !sourceKey.trim() || !Array.isArray(questions) || !questions.length) {
      throw new Error('恢复来源或题目列表无效');
    }
    const sourceIds = new Set();
    const items = questions.map((q, i) => {
      if (!q || typeof q !== 'object' || Array.isArray(q)) throw new Error('恢复题目 ' + (i + 1) + ' 格式无效');
      if (!['single', 'multiple', 'judge', 'fill', 'term', 'essay'].includes(q.type) || !String(q.stem || q.term || '').trim()) {
        throw new Error('恢复题目 ' + (i + 1) + ' 缺少有效题型或题干');
      }
      const sourceId = q.sourceQuestionId != null ? q.sourceQuestionId : q.recoveryKey;
      if (!((typeof sourceId === 'string' && sourceId.trim()) || (typeof sourceId === 'number' && Number.isFinite(sourceId)))) {
        throw new Error('恢复题目 ' + (i + 1) + ' 缺少源 ID');
      }
      const key = String(sourceId);
      if (sourceIds.has(key)) throw new Error('恢复来源中有重复源 ID：' + key);
      sourceIds.add(key);
      return structuredClone(Object.assign({}, q, { sourceId: sourceKey, sourceQuestionId: key, recoveryKey: key }));
    });
    const cleanOutline = outline ? sanitizeOutline(outline) : null;
    const legacyContentKey = q => JSON.stringify([chapterKey(q), q.stem || q.term || '']);
    const db = await open();
    const t = db.transaction(['banks', 'questions'], 'readwrite');
    const done = txDone(t);
    done.catch(() => {});
    try {
      const bs = t.objectStore('banks'), qs = t.objectStore('questions');
      const banks = await reqP(bs.getAll());
      let bank = banks.find(b => b.sourceId === sourceKey || b.recoverySource === sourceKey);
      let existing = [];
      const diagnostics = [];
      if (bank) {
        existing = await reqP(qs.index('bankId').getAll(IDBKeyRange.only(bank.id)));
      } else {
        const legacy = banks.filter(b => b.name === name && !b.sourceId && !b.recoverySource);
        const candidates = [];
        const legacyIds = new Map();
        items.forEach(q => {
          if (q.legacyId) legacyIds.set(q.legacyId, legacyIds.has(q.legacyId) ? null : q);
        });
        for (const b of legacy) {
          const old = await reqP(qs.index('bankId').getAll(IDBKeyRange.only(b.id)));
          let matched = 0, conflict = false;
          old.forEach(q => {
            const source = legacyIds.get(q.id);
            if (!source) return;
            if ((!q.sourceId || q.sourceId === sourceKey) && legacyContentKey(q) === legacyContentKey(source)) matched++;
            else conflict = true;
          });
          if (matched && !conflict) candidates.push({ bank: b, questions: old });
          else diagnostics.push('保留旧题库「' + b.name + '」(' + b.id + ')：' + (conflict ? '原题身份冲突' : '没有可验证的原题，不能关联旧进度'));
        }
        if (candidates.length === 1) {
          bank = candidates[0].bank;
          existing = candidates[0].questions;
        } else if (candidates.length > 1) {
          diagnostics.push('多个旧题库均与来源匹配，保留原库并新建来源题库，不能自动关联旧进度');
        }
      }
      const now = Date.now();
      const isNew = !bank;
      if (!bank) bank = { id: uid(), name: name, outline: cleanOutline, createdAt: now, updatedAt: now, count: 0 };
      const keys = new Set();
      existing.forEach(q => {
        if (q.sourceId && q.sourceId !== sourceKey) return;
        const key = q.sourceQuestionId != null ? q.sourceQuestionId : q.recoveryKey;
        if (key != null) keys.add(String(key));
        const matches = items.filter(item => item.legacyId === q.id && legacyContentKey(item) === legacyContentKey(q));
        if (key == null && matches.length === 1) {
          const legacy = matches[0];
          keys.add(legacy.sourceQuestionId);
          // 只补来源身份，保留用户内容和旧 qid；以后编辑题干也不会被重复补入。
          qs.put(Object.assign({}, q, { sourceId: sourceKey, sourceQuestionId: legacy.sourceQuestionId, recoveryKey: legacy.sourceQuestionId }));
        }
      });
      let added = 0;
      const maxOrder = existing.reduce((max, q) => Math.max(max, Number(q.order) || 0), -1);
      items.forEach(q => {
        const key = q.sourceQuestionId;
        if (keys.has(key)) return;
        const rec = Object.assign({}, q, { id: uid(), bankId: bank.id, order: maxOrder + 1 + added });
        qs.add(rec);
        keys.add(key); added++;
      });
      bank.sourceId = sourceKey;
      bank.recoverySource = sourceKey;
      bank.count = existing.length + added;
      bank.updatedAt = now;
      if (!bank.outline && cleanOutline) bank.outline = cleanOutline;
      if (isNew) bs.add(bank); else bs.put(bank);
      await done;
      return { added: added, skipped: items.length - added, total: bank.count, bankId: bank.id,
        ambiguous: diagnostics.length > 0, diagnostics: diagnostics };
    } catch (e) {
      try { t.abort(); } catch (_) {}
      await done.catch(() => {});
      throw e;
    }
  }

  // 独立事务更新题量：不跟题目写入混在一个长事务里
  async function bumpBankCount(bankId, delta) {
    const s = await tx('banks', 'readwrite');
    const b = await reqP(s.get(bankId));
    if (b) { b.count = (b.count || 0) + delta; b.updatedAt = Date.now(); await reqP(s.put(b)); }
  }
  async function listQuestions(bankId) {
    const s = await tx('questions', 'readonly');
    const idx = s.index('bankId');
    const all = await reqP(idx.getAll(IDBKeyRange.only(bankId)));
    return all.sort((a, b) => (a.order || 0) - (b.order || 0));
  }

  // ---- 目录树（v2） ----
  // 章节统一用「路径」标识：从 h2 起（不含 h1 题库名），形如 "第一章\u0000选择题"
  // 理由：outline 节点 id 与题目 chapterId 在「反推目录」场景下可能对不上，路径则是唯一稳定的
  function chapterKey(q) {
    const p = (Array.isArray(q.chapterPath) && q.chapterPath.length) ? q.chapterPath : [q.chapter || '未分组'];
    return p.join('\u0000');
  }

  // 从题目反推目录树：旧题库无 outline、或章节信息来自老格式时的兜底
  function deriveOutlineFromQuestions(qs) {
    const map = new Map();
    const roots = [];
    qs.forEach(q => {
      const path = (Array.isArray(q.chapterPath) && q.chapterPath.length) ? q.chapterPath : [q.chapter || '未分组'];
      let parent = null; const acc = [];
      path.forEach((t, i) => {
        acc.push(t);
        const key = acc.join('\u0000');
        let node = map.get(key);
        if (!node) {
          const isLeaf = i === path.length - 1;
          node = {
            id: (isLeaf && q.chapterId) ? q.chapterId : 'd' + (map.size + 1),
            title: t, level: i + 2, children: [], count: 0, total: 0
          };
          map.set(key, node);
          if (parent) parent.children.push(node); else roots.push(node);
        }
        parent = node;
      });
    });
    return roots;
  }

  function countByChapterPath(qs) {
    const counts = {};
    qs.forEach(q => { const k = chapterKey(q); counts[k] = (counts[k] || 0) + 1; });
    return counts;
  }

  // 叠加题数：count = 本级直属，total = 含所有后代。h1 是题库名容器，不参与路径拼接
  function applyCounts(nodes, counts, prefix) {
    let n = 0;
    (nodes || []).forEach(x => {
      let key = null;
      let childPrefix = prefix || '';
      if (x.level !== 1) { key = prefix ? prefix + '\u0000' + x.title : x.title; childPrefix = key; }
      const self = key ? (counts[key] || 0) : 0;
      const sub = applyCounts(x.children, counts, childPrefix);
      x.count = self;
      x.total = self + sub;
      n += x.total;
    });
    return n;
  }

  // 取题库目录树：优先用入库时存的 outline，缺失则从题目反推并回写
  // 无论来源，都会叠加实时题数（count=本级 / total=含子节点）
  async function getOutline(bankId) {
    const bank = await getBank(bankId);
    const qs = await listQuestions(bankId);
    let outline = (bank && bank.outline && bank.outline.length) ? bank.outline : null;
    if (!outline) {
      outline = deriveOutlineFromQuestions(qs);
      if (bank) {
        bank.outline = outline;
        const s = await tx('banks', 'readwrite');
        await reqP(s.put(bank));
      }
    }
    applyCounts(outline, countByChapterPath(qs), '');
    return outline;
  }

  // 展开选中节点为「自身 + 全部后代」的章节路径集合，用于按章节筛题
  function expandChapterPaths(outline, selectedIds) {
    const out = new Set();
    const sel = new Set(selectedIds || []);
    function collect(nodes, prefix) {
      (nodes || []).forEach(n => {
        if (n.level === 1) { collect(n.children, ''); return; }
        const k = prefix ? prefix + '\u0000' + n.title : n.title;
        out.add(k);
        collect(n.children, k);
      });
    }
    (function walk(nodes, prefix) {
      (nodes || []).forEach(n => {
        if (n.level === 1) { walk(n.children, ''); return; }
        const k = prefix ? prefix + '\u0000' + n.title : n.title;
        if (sel.has(n.id)) { collect([n], prefix); return; }
        walk(n.children, k);
      });
    })(outline, '');
    return out;
  }

  // ---- progress ----
  async function getProgress(qid) {
    const s = await tx('progress', 'readonly');
    return reqP(s.get(qid));
  }
  async function saveProgress(p) {
    if (p) p.updatedAt = Date.now();   // v38 #8：合并时用 updatedAt 比较新旧
    // v33.1 F03（架构评审）：持久化日期护栏——历史代码可能写入 Infinity/NaN due
    // （不限量积压分期的除零产物），写入前统一收敛为「待复习」；只救新写入，不改历史存量
    if (p && (!isFinite(p.due) || p.due == null)) p.due = Date.now();
    if (p && p.lastReviewed != null && !isFinite(p.lastReviewed)) delete p.lastReviewed;
    if (p && p.lastWrong != null && !isFinite(p.lastWrong)) delete p.lastWrong;
    const s = await tx('progress', 'readwrite');
    return reqP(s.put(p));
  }
  async function listProgress(bankId) {
    const s = await tx('progress', 'readonly');
    // v27：不带 bankId 时返回全量（考试计划的目标进度要跨库算；
    // IDBKeyRange.only(undefined) 会直接 DataError，老写法漏了这个分支）
    if (bankId == null) return reqP(s.getAll());
    const idx = s.index('bankId');
    return reqP(idx.getAll(IDBKeyRange.only(bankId)));
  }

  /**
   * 批量更新进度（单个事务完成）
   * 替代原先「每题 get + put 两次独立事务」的写法：
   *   100 题原来是 200 次事务，而且用 fire-and-forget 调用，页面一关成绩就没了。
   * @param {string} bankId
   * @param {Array<{qid:string, ok:boolean}>} list
   * @param {'exam'|'practice'} [mode]
   * @returns {Promise<number>}
   */
  async function bulkUpdateProgress(bankId, list, mode, sessionList) {
    const items = (list || []).filter(it => it && it.qid);   // 过滤脏数据，避免坏 key 拖垮整个事务
    if (!items.length) return 0;
    const field = mode === 'practice' ? 'practice' : 'exam';
    const db = await open();
    const withSess = !!(sessionList && sessionList.length);
    return new Promise((resolve, reject) => {
      // v33.2 F06：传了流水就同事务写（考试交卷：成绩+流水要么都在要么都不在）
      const t = db.transaction(withSess ? ['progress', 'sessions'] : 'progress', 'readwrite');
      const s = t.objectStore('progress');
      if (withSess) {
        const sStore = t.objectStore('sessions');
        sessionList.forEach(x => { if (x && x.qid) sStore.put(Object.assign({ id: uid(), bankId: bankId, right: false, ms: 0, ts: Date.now() }, x)); });
      }
      items.forEach(it => {
        const g = s.get(it.qid);
        g.onsuccess = () => {
          const p = g.result || { qid: it.qid, bankId: bankId, ease: 2.5, interval: 0, reps: 0, due: 0, lapses: 0 };
          p.bankId = bankId;
          p[field] = p[field] || { correct: 0, wrong: 0 };
          if (it.ok) {
            p[field].correct++;
            // v24 错题毕业：连续答对计数 +1（达到 wrongGradN() 次自动移出错题本活跃清单）
            p.wrongStreak = (p.wrongStreak || 0) + 1;
            // v33.1 F01：答对不强制改 due——已在复习中的保持原排期。
            // v34.2（评审 Q3）：考试答对的客观题进低频抽查池（30 天后首查），不是永久免检
            if (!p.inSrs && !p.enrollment) {
              p.enrollment = 'sampling';
              p.sampleStep = 0;
              p.due = Date.now() + 30 * 86400000;
            }
          } else {
            p[field].wrong++;
            p.lapses = (p.lapses || 0) + 1;
            p.wrongStreak = 0;            // 答错即断连续，重新回到活跃错题
            // 错题本（F1）：记下最近错误时间用于排序；曾被手动移除的要重新收回来
            p.lastWrong = Date.now();
            p.wrongDismissed = false;
            // v33.1 F01（架构评审）：错题回流与刷题路径统一——激活复习资格 + 立即到期。
            // v32 只写 due 没写 inSrs，考试错题有 progress 却进不了到期队列（掉在两个队列之间）
            p.inSrs = true;
            p.due = Date.now();
          }
          p.updatedAt = Date.now();           // v38 #8
          s.put(p);
        };
      });
      t.oncomplete = () => resolve(items.length);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('事务被中止'));
    });
  }

  // ---------- F1：跨会话错题本 ----------
  // 口径：progress 里 practice.wrong + exam.wrong 累计 > 0 即为错题。
  // 答对不做减法（累计口径），要清掉某题走 setWrongDismissed；再答错会自动收回。
  function wrongCount(p) {
    if (!p) return 0;
    const a = p.practice ? (p.practice.wrong || 0) : 0;
    const b = p.exam ? (p.exam.wrong || 0) : 0;
    return a + b;
  }
  function rightCount(p) {
    if (!p) return 0;
    const a = p.practice ? (p.practice.correct || 0) : 0;
    const b = p.exam ? (p.exam.correct || 0) : 0;
    return a + b;
  }
  // 顶层章节：chapterPath 的第一段（用于错题本的章节筛选，比整条路径更适合做筛选项）
  function topChapter(q) {
    if (!q) return '未分组';
    return (Array.isArray(q.chapterPath) && q.chapterPath.length) ? q.chapterPath[0] : (q.chapter || '未分组');
  }

  /**
   * 从 progress 记录挑出错题并排序
   * v24 毕业口径：连续答对 wrongGradN() 次（wrongStreak）即「毕业」，移出活跃清单；
   *   opts.graduated = true 时反转为「只要已毕业的」（错题本的已毕业栏用）。
   *   手动移除（wrongDismissed）的在两个视图里都不出现。
   * @param {Array} progs  DB.listProgress(bankId) 的结果
   * @param {Object} [opts]
   * @param {Object} [opts.questionMap] qid -> 题目；给了就会带出题目对象，且题目已不存在的记录不列
   * @param {Array<string>} [opts.types] 只保留这些题型
   * @param {string} [opts.chapter] 只保留顶层章节名等于它的题
   * @param {boolean} [opts.graduated] true=只看已毕业；默认只看进行中
   * @returns {Array<{qid,question,wrong,right,lastWrong,order,graduated}>}
   */
  const WRONG_GRAD_N = 2;
  // v37：毕业标准可调（错题本头部 2/3/5 档），localStorage 'wrong-grad-n'；默认仍是 2
  function wrongGradN() {
    try {
      const v = (typeof localStorage !== 'undefined') ? localStorage.getItem('wrong-grad-n') : null;
      const n = parseInt(v || '', 10);
      return (n === 2 || n === 3 || n === 5) ? n : WRONG_GRAD_N;
    } catch (e) { return WRONG_GRAD_N; }
  }
  function pickWrong(progs, opts) {
    const o = opts || {};
    const qmap = o.questionMap || null;
    const types = (o.types && o.types.length) ? new Set(o.types) : null;
    const chap = o.chapter || null;
    const wantGrad = !!o.graduated;
    const wantDismissed = !!o.dismissed;            // v30：手动移除的错题单独成视图，可查历史可恢复
    const out = [];
    (progs || []).forEach(p => {
      if (!p || !p.qid) return;
      const w = wrongCount(p);
      if (w <= 0) return;
      const grad = (p.wrongStreak || 0) >= wrongGradN();   // v38 #7：用可配置标准，不用固定常量
      if (wantDismissed) {
        if (!p.wrongDismissed) return;              // 「已移除」只收手动移除的
      } else {
        if (p.wrongDismissed) return;               // 移除的不进进行中/已毕业（保持老口径）
        if (grad !== wantGrad) return;              // 活跃栏不要毕业的，毕业栏只要毕业的
      }
      const q = qmap ? (qmap[p.qid] || null) : null;
      if (qmap && !q) return;                       // 题目已被删/重导入过：无从展示，不列
      if (types && !types.has(q.type)) return;
      if (chap && topChapter(q) !== chap) return;
      out.push({
        qid: p.qid, question: q, wrong: w, right: rightCount(p),
        lastWrong: p.lastWrong || p.due || 0, order: q ? (q.order || 0) : 0,
        graduated: grad, dismissed: !!p.wrongDismissed,
        streak: p.wrongStreak || 0
      });
    });
    out.sort((a, b) => (b.wrong - a.wrong) || (b.lastWrong - a.lastWrong) || (a.order - b.order));
    return out;
  }

  // v24：把毕业的错题收回活跃（重置连续答对计数），供「重新练习」
  async function restoreWrong(qid, bankId) {
    const s = await tx('progress', 'readwrite');
    const p = await reqP(s.get(qid));
    if (!p) return false;
    p.wrongStreak = 0;
    p.wrongDismissed = false;
    p.updatedAt = Date.now();   // v39 补
    if (bankId) p.bankId = bankId;
    await reqP(s.put(p));
    return true;
  }

  // 单题移出/收回错题本（不动 correct/wrong 计数，统计口径保持累计）
  async function setWrongDismissed(qid, bankId, dismissed) {
    const s = await tx('progress', 'readwrite');
    const p = await reqP(s.get(qid));
    if (!p) return false;
    p.wrongDismissed = !!dismissed;
    p.updatedAt = Date.now();   // v39 补：跨设备合并可靠
    if (bankId) p.bankId = bankId;
    await reqP(s.put(p));
    return true;
  }

  // ---------- v9：整机备份 / 恢复（跨设备同步用） ----------
  async function dumpAll() {
    const banks = await reqP((await tx('banks', 'readonly')).getAll());
    const questions = await reqP((await tx('questions', 'readonly')).getAll());
    const progress = await reqP((await tx('progress', 'readonly')).getAll());
    const sessions = await reqP((await tx('sessions', 'readonly')).getAll());
    const goals = await reqP((await tx('goals', 'readonly')).getAll());
    const meta = await reqP((await tx('meta', 'readonly')).getAll());
    // 老库存的 outline 可能仍带 parent 环（sanitizeOutline 是后来才加的），导出前统一再剥一次并补全标准化元数据
    const cleanBanks = (banks || []).map(b => normalizeBankMetadata(b));
    return { app: 'card-quiz', version: 1, backupFormatVersion: 2, exportedAt: Date.now(),
             banks: cleanBanks, questions: questions,
             progress: progress, sessions: sessions, goals: goals || [], meta: meta || [] };
  }

  async function restoreAll(dump) {
    if (!dump || dump.app !== 'card-quiz' || !Array.isArray(dump.banks) || !Array.isArray(dump.questions)) {
      throw new Error('备份文件格式不对');
    }
    // v38 #1（外部审查）：先完整校验数据结构，再开写事务——畸形备份绝不能清空原库
    const KEYED = { banks: 'id', questions: 'id', progress: 'qid', sessions: 'id', goals: 'id' };
    for (const [store, key] of Object.entries(KEYED)) {
      const arr = dump[store] || [];
      for (const rec of arr) {
        if (!rec || typeof rec !== 'object') throw new Error(store + ' 中有非对象记录');
        if (!rec[key]) throw new Error(store + ' 中有记录缺主键 ' + key);
        // 结构化克隆预检（函数/Symbol 等会 throw）
        try { structuredClone(rec); } catch (e) {
          throw new Error(store + ' 中有记录无法序列化：' + (e.message || e));
        }
      }
    }
    const normBanks = dump.banks.map(normalizeBankMetadata);
    const db = await open();
    const t = db.transaction(['banks', 'questions', 'progress', 'sessions', 'goals', 'meta'], 'readwrite');
    // 事务创建后立即注册完成/失败监听（txDone 已有 onabort）
    const done = txDone(t);
    try {
      const bs = t.objectStore('banks'), qs = t.objectStore('questions'), ps = t.objectStore('progress'), ss = t.objectStore('sessions');
      const gs = t.objectStore('goals'), ms = t.objectStore('meta');
      bs.clear(); qs.clear(); ps.clear(); ss.clear(); gs.clear(); ms.clear();
      normBanks.forEach(b => bs.put(b));
      dump.questions.forEach(q => qs.put(q));
      (dump.progress || []).forEach(p => ps.put(p));
      (dump.sessions || []).forEach(s => ss.put(s));
      (dump.goals || []).forEach(g => gs.put(g));
      (dump.meta || []).forEach(m => ms.put(m));
    } catch (e) {
      try { t.abort(); } catch (_) {}   // 写入区同步异常→显式 abort，clear 也回滚
      throw e;
    }
    await done;
  }

  // ---------- v20：合并恢复（不清空，按 id 归并） ----------
  // 场景：PC 导出备份 → 手机「覆盖恢复」→ 手机刷题 → 手机导出 → 回 PC「合并恢复」。
  // 两端同源（记录 id 一致）时进度无损合并；若两端各自独立导入过同一 .md，
  // 记录 id 不同，会保留两个同名题库（统计里明示），不做内容级去重——风险大于收益。

  /**
   * 纯函数：同一题的两条进度记录合并（单测覆盖）。
   * 计数逐字段取 max：同一份备份重复合并不虚增（幂等）；
   * SM-2 状态（ease/interval/reps/due）取 reps 多的一方——练得更多的一方更接近真实记忆状态，
   * due 跟随主记录而不是取 max，避免旧记录的超远 due 把复习推迟；
   * lapses / lastWrong / lastReviewed 是单调量，取 max；wrongDismissed 跟随主记录。
   */
  function mergeProgressRecords(a, b) {
    if (!a) return b;
    if (!b) return a;
    const maxCnt = (x, y) => Math.max(x || 0, y || 0);
    // v33.1 F02（架构评审）：以「完整状态快照」为合并主体——复习近况（lastReviewed/lastWrong
    // 较新）的一方整体胜出，防止旧设备的高 reps 状态盖掉新设备的遗忘状态；
    // 字段白名单式拼接会丢 inSrs/wrongStreak，一并废止。计数字段仍逐项取 max：
    // 同源重复合并不虚增（幂等），历史累计不丢失。
    // v38 #8：优先比较 updatedAt（覆盖所有状态变更），旧数据回退到历史时间
    const recency = (x) => x.updatedAt || Math.max(x.lastReviewed || 0, x.lastWrong || 0);
    const prim = (recency(b) > recency(a)) ? b : a;
    const out = Object.assign({}, prim);            // 完整快照：inSrs/wrongStreak/ease/interval/reps/due 全保留
    out.qid = a.qid;
    out.bankId = a.bankId || b.bankId;
    out.practice = {
      correct: maxCnt(a.practice && a.practice.correct, b.practice && b.practice.correct),
      wrong: maxCnt(a.practice && a.practice.wrong, b.practice && b.practice.wrong)
    };
    out.exam = {
      correct: maxCnt(a.exam && a.exam.correct, b.exam && b.exam.correct),
      wrong: maxCnt(a.exam && a.exam.wrong, b.exam && b.exam.wrong)
    };
    out.lapses = Math.max(a.lapses || 0, b.lapses || 0);
    out.lastWrong = Math.max(a.lastWrong || 0, b.lastWrong || 0);
    out.lastReviewed = Math.max(a.lastReviewed || 0, b.lastReviewed || 0);
    return out;
  }

  /** 纯函数：题库元数据二选一，updatedAt 新者胜（可能被重新导入过、outline 更新） */
  function pickBankRecord(a, b) {
    if (!a) return b;
    if (!b) return a;
    return (b.updatedAt || 0) > (a.updatedAt || 0) ? b : a;
  }

  /**
   * 纯函数：合并计划（单测覆盖）。dump = 备份内容；local = 本机当前全量（4 个 getAll 的结果）。
   * 返回待写入记录 + 统计。bank.count 按合并后的题目并集重算。
   * 题目/题库按 id upsert（同 id 内容本应一致，取 dump 侧/新者）；
   * 进度同 qid 走 mergeProgressRecords；流水按 id 去重（同源备份天然幂等）。
   */
  function planMerge(dump, local) {
    if (!dump || dump.app !== 'card-quiz' || !Array.isArray(dump.banks) || !Array.isArray(dump.questions)) {
      throw new Error('备份文件格式不对');
    }
    const L = local || {};
    const localBanks = L.banks || [], localQuestions = L.questions || [];
    const localProgress = L.progress || [], localSessions = L.sessions || [];
    const bankById = {}; localBanks.forEach(b => { bankById[b.id] = b; });
    const qById = {}; localQuestions.forEach(q => { qById[q.id] = q; });
    const progById = {}; localProgress.forEach(p => { if (p && p.qid) progById[p.qid] = p; });
    const sessIds = {}; localSessions.forEach(s => { if (s && s.id) sessIds[s.id] = 1; });
    const localSessMap = {}; localSessions.forEach(s => { if (s && s.id) localSessMap[s.id] = s; });   // v38 #8

    const questions = dump.questions.slice();
    questions.forEach(q => { qById[q.id] = q; });

    // 合并后的题目并集按 bankId 重算题量（含本机独有的题）
    const countByBank = {};
    Object.keys(qById).forEach(id => {
      const q = qById[id];
      countByBank[q.bankId] = (countByBank[q.bankId] || 0) + 1;
    });

    const stats = { banksAdded: 0, banksUpdated: 0, questions: questions.length,
                    progressMerged: 0, progressAdded: 0, sessionsAdded: 0, duplicateNames: 0 };
    const banks = [];
    const localNames = {};
    localBanks.forEach(b => { localNames[b.name] = (localNames[b.name] || 0) + 1; });
    dump.banks.forEach(rawB => {
      const b = normalizeBankMetadata(rawB);
      const cur = bankById[b.id] ? normalizeBankMetadata(bankById[b.id]) : null;
      const win = pickBankRecord(cur, b);
      banks.push(normalizeBankMetadata(Object.assign({}, win, { count: countByBank[b.id] || 0 })));
      if (cur) stats.banksUpdated++; else stats.banksAdded++;
      if (!cur && localNames[b.name]) stats.duplicateNames++;   // 两端各自导入过同一文件
    });

    const progress = [];
    (dump.progress || []).forEach(p => {
      if (!p || !p.qid) return;
      const cur = progById[p.qid];
      if (cur) { progress.push(mergeProgressRecords(cur, p)); stats.progressMerged++; }
      else { progress.push(p); stats.progressAdded++; }
    });

    const sessions = [];
    (dump.sessions || []).forEach(s => {
      if (!s || !s.id) return;
      if (!sessIds[s.id]) { sessions.push(s); stats.sessionsAdded++; }
      // v38 #8：本机已有的流水，合并备份的 voided 撤销状态（旧备份不能复活已撤销的流水）
      else if (s.voided && !localSessMap[s.id]) { /* 本机未撤销、备份已撤销——保守不写 */ }
    });
    // 本机流水中有备份标记为 voided 的，写回撤销标记
    (dump.sessions || []).forEach(s => {
      if (!s || !s.id || !s.voided) return;
      const local = localSessMap[s.id];
      if (local && !local.voided) {
        local.voided = true; local.voidedAt = s.voidedAt || Date.now();
        sessions.push(local);   // 更新后的本机记录写入
      }
    });

    // v27：目标按 id 归并（updatedAt 新者胜）；meta 里考试信息取新者、模拟计数取 max
    const gm = mergeGoals(dump.goals, L.goals);
    stats.goalsAdded = gm.stats.goalsAdded;
    stats.goalsMerged = gm.stats.goalsMerged;
    const metaOut = [];
    const dumpExam = (dump.meta || []).filter(m => m && m.key === 'exam')[0] || null;
    const localExam = (L.meta || []).filter(m => m && m.key === 'exam')[0] || null;
    const exam = (dumpExam && localExam)
      ? ((dumpExam.updatedAt || 0) > (localExam.updatedAt || 0) ? dumpExam : localExam)
      : (dumpExam || localExam);
    if (exam) metaOut.push(exam);
    const dMock = (dump.meta || []).filter(m => m && m.key === 'mockCount')[0] || null;
    const lMock = (L.meta || []).filter(m => m && m.key === 'mockCount')[0] || null;
    const mockVal = Math.max((dMock && +dMock.value) || 0, (lMock && +lMock.value) || 0);
    if (dMock || lMock) metaOut.push({ key: 'mockCount', value: mockVal, updatedAt: Date.now() });

    const dDism = (dump.meta || []).filter(m => m && m.key === 'dismissed-builtins')[0] || null;
    const lDism = (L.meta || []).filter(m => m && m.key === 'dismissed-builtins')[0] || null;
    if (dDism || lDism) {
      const mergedDism = Object.assign({}, (dDism && dDism.value) || {});
      Object.entries((lDism && lDism.value) || {}).forEach(([k, ts]) => {
        mergedDism[k] = Math.max(mergedDism[k] || 0, ts || 0);
      });
      metaOut.push({ key: 'dismissed-builtins', value: mergedDism, updatedAt: Date.now() });
    }

    // v63：合并实战打卡状态（lab-checks）——按 updatedAt 取新（LWW），
    // 时间戳相等时已勾项优先，避免平局把 done:true 误盖成 false
    const dLabs = (dump.meta || []).filter(m => m && m.key === 'lab-checks')[0] || null;
    const lLabs = (L.meta || []).filter(m => m && m.key === 'lab-checks')[0] || null;
    if (dLabs || lLabs) {
      const mergedLabs = Object.assign({}, (lLabs && lLabs.value) || {});
      Object.entries((dLabs && dLabs.value) || {}).forEach(([k, v]) => {
        const cur = mergedLabs[k];
        if (!cur) { mergedLabs[k] = v; return; }
        const vTs = (v && v.updatedAt) || 0;
        const cTs = (cur && cur.updatedAt) || 0;
        if (vTs > cTs || (vTs === cTs && v && v.done)) mergedLabs[k] = v;
      });
      metaOut.push({ key: 'lab-checks', value: mergedLabs, updatedAt: Date.now() });
    }

    // v63：合并精讲已读集合（course-read-sets）——按课程 ID 取并集，绝不覆盖丢失
    const dReads = (dump.meta || []).filter(m => m && m.key === 'course-read-sets')[0] || null;
    const lReads = (L.meta || []).filter(m => m && m.key === 'course-read-sets')[0] || null;
    if (dReads || lReads) {
      const mergedReads = {};
      const allCourseKeys = new Set([
        ...Object.keys((lReads && lReads.value) || {}),
        ...Object.keys((dReads && dReads.value) || {})
      ]);
      allCourseKeys.forEach(cid => {
        const set = new Set([
          ...(((lReads && lReads.value && lReads.value[cid]) || [])),
          ...(((dReads && dReads.value && dReads.value[cid]) || []))
        ]);
        mergedReads[cid] = Array.from(set);
      });
      metaOut.push({ key: 'course-read-sets', value: mergedReads, updatedAt: Date.now() });
    }

    return { banks: banks, questions: questions, progress: progress, sessions: sessions,
             goals: gm.goals, meta: metaOut, stats: stats };
  }

  /** 整机合并恢复：先只读快照本机全量 → 纯函数算合并计划 → 单事务写入 */
  async function mergeAll(dump) {
    const local = {
      banks: await reqP((await tx('banks', 'readonly')).getAll()),
      questions: await reqP((await tx('questions', 'readonly')).getAll()),
      progress: await reqP((await tx('progress', 'readonly')).getAll()),
      sessions: await reqP((await tx('sessions', 'readonly')).getAll()),
      goals: await reqP((await tx('goals', 'readonly')).getAll()),
      meta: await reqP((await tx('meta', 'readonly')).getAll())
    };
    const plan = planMerge(dump, local);          // 格式不对在这里抛
    // v39 P1-2：与 restoreAll 同样先校验再写——畸形记录不能部分写入
    for (const rec of plan.questions) {
      if (!rec || !rec.id) throw new Error('合并计划中有题目缺主键 id');
    }
    for (const rec of plan.progress) {
      if (!rec || !rec.qid) throw new Error('合并计划中有进度缺主键 qid');
    }
    const db = await open();
    const t = db.transaction(['banks', 'questions', 'progress', 'sessions', 'goals', 'meta'], 'readwrite');
    const done = txDone(t);
    try {
      const bs = t.objectStore('banks'), qs = t.objectStore('questions'), ps = t.objectStore('progress'), ss = t.objectStore('sessions');
      const gs = t.objectStore('goals'), ms = t.objectStore('meta');
      plan.banks.forEach(b => bs.put(b));
      plan.questions.forEach(q => qs.put(q));
      plan.progress.forEach(p => ps.put(p));
      plan.sessions.forEach(s => ss.put(s));
      plan.goals.forEach(g => gs.put(g));
      (plan.meta || []).forEach(m => ms.put(m));
    } catch (e) {
      try { t.abort(); } catch (_) {}   // v39 P1-2：显式 abort 回滚
      throw e;
    }
    await done;
    return plan.stats;
  }

  // ---------- v27：考试倒计时 + 多目标计划（goals 表 + meta 表） ----------
  // 建表抽成纯函数（与 ensureSessionsStore 同模式，可 stub 单测）
  function ensureGoalsStore(db) {
    if (!db || !db.objectStoreNames || db.objectStoreNames.contains('goals')) return false;
    db.createObjectStore('goals', { keyPath: 'id' });
    return true;
  }
  function ensureMetaStore(db) {
    if (!db || !db.objectStoreNames || db.objectStoreNames.contains('meta')) return false;
    db.createObjectStore('meta', { keyPath: 'key' });
    return true;
  }
  // ---------- v33.2 F05/F06（架构评审）：学习提交与撤销的原子事务 ----------
  // 一个 IndexedDB 事务同时写 progress + sessions，oncomplete 才算保存成功——
  // 消灭「有流水没进度」的两套事实。session.id 由调用方预生成（幂等键），
  // 事务失败重试不会重复计数（失败=整体回滚，什么都没写）。
  async function commitStudy(progressList, sessionList) {
    const ps = (progressList || []).filter(p => p && p.qid);
    const ss = (sessionList || []).filter(x => x && x.id && x.qid && x.mode);
    if (!ps.length && !ss.length) return 0;
    const progressIds = new Set(), sessionIds = new Set(), sessionQuestions = new Set();
    ps.forEach(p => {
      if (progressIds.has(p.qid)) throw new Error('一次学习提交中有重复题目进度：' + p.qid);
      progressIds.add(p.qid);
    });
    ss.forEach(x => {
      if (sessionIds.has(x.id) || sessionQuestions.has(x.qid)) throw new Error('一次学习提交中有重复流水或同题多次作答');
      sessionIds.add(x.id); sessionQuestions.add(x.qid);
    });
    const db = await open();
    const t = db.transaction(['progress', 'sessions'], 'readwrite');
    const done = txDone(t);
    done.catch(() => {});
    try {
      const pStore = t.objectStore('progress'), sStore = t.objectStore('sessions');
      const existing = await Promise.all(ss.map(x => reqP(sStore.get(x.id))));
      const committed = new Set();
      const pending = [];
      ss.forEach((x, i) => {
        const old = existing[i];
        if (!old) { pending.push(x); return; }
        if (old.qid !== x.qid || old.mode !== x.mode || (old.bankId == null ? null : old.bankId) !== (x.bankId == null ? null : x.bankId) ||
            (old.right === undefined ? false : old.right) !== (x.right === undefined ? false : x.right)) {
          throw new Error('学习流水 ID 已被不同作答使用：' + x.id);
        }
        if (old.voided) throw new Error('该次作答已撤销，不能重放：' + x.id);
        committed.add(x.qid);
      });
      // 只跳过已提交流水对应的进度，避免旧快照重试回滚后续作答；批量中其余题仍正常保存。
      const progress = ps.filter(p => !committed.has(p.qid));
      progress.forEach(p => pStore.put(Object.assign({}, p, { updatedAt: Date.now() })));
      pending.forEach(x => sStore.add(Object.assign({ bankId: null, right: false, ms: 0, ts: Date.now() }, x)));
      await done;
      return progress.length + pending.length;
    } catch (e) {
      try { t.abort(); } catch (_) {}
      await done.catch(() => {});
      throw e;
    }
  }
  // 撤销一次学习提交（同事务）：progress 恢复快照——原记录本不存在则删除（不留空壳，
  // 否则撤销首学题后会留下 due=0 的僵尸记录、且该题不再算新题）；对应流水标 voided
  // （统计层统一排除，物理保留供审计）。仅撤销该题最新一条未撤销流水（栈式纪律由调用方维护）。
  async function undoStudy(o) {
    if (!o || !o.qid) throw new Error('undoStudy 需要 qid');
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(['progress', 'sessions'], 'readwrite');
      const pStore = t.objectStore('progress'), sStore = t.objectStore('sessions');
      if (o.existed === false) pStore.delete(o.qid);
      else if (o.prev) pStore.put(o.prev);
      if (o.sessionId) {
        const g = sStore.get(o.sessionId);
        g.onsuccess = () => {
          if (g.result && !g.result.voided) {
            g.result.voided = true; g.result.voidedAt = Date.now();
            sStore.put(g.result);
          }
        };
      }
      t.oncomplete = () => resolve(true);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('事务被中止'));
    });
  }

  // v28：媒体表（背景音乐 Blob 等），按 kind 索引
  function ensureMediaStore(db) {
    if (!db || !db.objectStoreNames || db.objectStoreNames.contains('media')) return false;
    const s = db.createObjectStore('media', { keyPath: 'id' });
    s.createIndex('kind', 'kind', { unique: false });
    return true;
  }
  async function saveMedia(m) {
    if (!m || !m.id || !m.kind) throw new Error('media 记录需含 id/kind');
    const s = await tx('media', 'readwrite');
    s.put(Object.assign({}, m, { updatedAt: Date.now() }));
    await txDone(s.transaction);
    return m.id;
  }
  async function getMedia(id) {
    if (!id) return null;
    return reqP((await tx('media', 'readonly')).get(id));
  }
  async function listMedia(kind) {
    const s = await tx('media', 'readonly');
    const out = kind ? await reqP(s.index('kind').getAll(IDBKeyRange.only(kind)))
                     : await reqP(s.getAll());
    return (out || []).filter(m => m && m.id);
  }
  async function deleteMedia(id) {
    const s = await tx('media', 'readwrite');
    s.delete(id);
    await txDone(s.transaction);
  }

  async function saveGoal(g) {
    if (!g || !g.id) throw new Error('goal.id 必填');
    const s = await tx('goals', 'readwrite');
    s.put(Object.assign({}, g, { updatedAt: Date.now() }));
    await txDone(s.transaction);
    return g.id;
  }
  async function listGoals() {
    const all = (await reqP((await tx('goals', 'readonly')).getAll())) || [];
    return all
      .filter(g => g && g.id)
      .sort((a, b) => String(a.deadline || '9999-12-31').localeCompare(String(b.deadline || '9999-12-31')));
  }
  async function deleteGoal(id) {
    const s = await tx('goals', 'readwrite');
    s.delete(id);
    await txDone(s.transaction);
  }

  // meta 键值表：考试信息（key='exam'，name/date 平铺）与杂项计数（key='mockCount' 等，value 包一层）
  async function getExam() {
    const rec = await reqP((await tx('meta', 'readonly')).get('exam'));
    return (rec && /^\d{4}-\d{2}-\d{2}$/.test(String(rec.date || '')))
      ? { name: rec.name || '考试', date: rec.date } : null;
  }
  async function setExam(exam) {
    if (!exam || !/^\d{4}-\d{2}-\d{2}$/.test(String(exam.date || ''))) {
      throw new Error('考试日期格式应为 YYYY-MM-DD');
    }
    const s = await tx('meta', 'readwrite');
    s.put({ key: 'exam', name: String(exam.name || '考试').slice(0, 40), date: exam.date, updatedAt: Date.now() });
    await txDone(s.transaction);
  }
  async function getMeta(key) {
    const rec = await reqP((await tx('meta', 'readonly')).get(key));
    return rec ? rec.value : null;
  }
  async function setMeta(key, value) {
    const s = await tx('meta', 'readwrite');
    s.put({ key: key, value: value, updatedAt: Date.now() });
    await txDone(s.transaction);
  }

  /**
   * 纯函数（单测覆盖）：按目标口径算进度。data 由调用方备好（可全量、可按 scope 过滤）：
   *   sessions = 作答流水；progs = 进度记录；mockCount = 已完成整卷模拟次数（meta 计数）。
   * metric 口径：
   *   new    一轮做题 —— done 取流水里出现过的去重题目数（重做不灌水）；target 默认 1
   *   wrong  错题清零 —— done=已出册（手动移除或连对毕业），target 默认入册总数
   *   mock   整卷模拟 —— done=mockCount
   *   manual 手动勾选 —— done=goal.manualDone?1:0
   */
  function goalProgress(goal, data) {
    const d = data || {};
    const target = Math.max(1, +goal.target || 0);
    if (goal.metric === 'new') {
      const seen = {};
      (d.sessions || []).forEach(s => { if (s && s.qid && !s.voided) seen[s.qid] = 1; });   // v33.2 F05
      return { done: Object.keys(seen).length, target: target };
    }
    if (goal.metric === 'wrong') {
      let total = 0, done = 0;
      const gradN = wrongGradN();
      (d.progs || []).forEach(p => {
        if (!p || wrongCount(p) <= 0) return;
        total++;
        if (p.wrongDismissed || (p.wrongStreak || 0) >= gradN) done++;
      });
      return { done: done, target: Math.max(target, total, 1) };
    }
    if (goal.metric === 'mock') return { done: Math.max(0, +d.mockCount || 0), target: target };
    return { done: goal.manualDone ? 1 : 0, target: 1 };   // manual / 未知口径
  }

  /** 纯函数：YYYY-MM-DD 日期差（b-a 的天数，本地时区口径） */
  function daysBetween(a, b) {
    const pa = Date.parse(a + 'T00:00:00'), pb = Date.parse(b + 'T00:00:00');
    if (!pa || !pb) return 0;
    return Math.round((pb - pa) / 86400000);
  }
  /** 纯函数：日期串加 n 天，返回同格式 */
  function addDays(dateStr, n) {
    const t = new Date(Date.parse(dateStr + 'T00:00:00') + n * 86400000);
    const m = t.getMonth() + 1, day = t.getDate();
    return t.getFullYear() + '-' + (m < 10 ? '0' + m : m) + '-' + (day < 10 ? '0' + day : day);
  }

  /**
   * 纯函数（单测覆盖）：三阶段备考建议——「生成建议计划」的引擎，全是透明除法可验算。
   * today/examDate 均为 YYYY-MM-DD；data = { bankSizes:{bankId:题数}, sessions, progs }。
   * 一轮（→考前14天）所有题过一遍；二轮（→考前3天）错题清零；冲刺（→考试日）整卷模拟×2。
   * 考期太近时窗口自动压缩：deadline 不早于明天、不晚于考试日。
   */
  function planExamGoals(today, examDate, data) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(today)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(examDate)) ||
        daysBetween(today, examDate) < 1) return [];
    const d = data || {};
    const tomorrow = addDays(today, 1);
    const clamp = (s) => (s < tomorrow ? tomorrow : (s > examDate ? examDate : s));
    const dl1 = clamp(addDays(examDate, -14));
    const dl2 = clamp(addDays(examDate, -3));

    const totalQs = Object.keys(d.bankSizes || {}).reduce((a, k) => a + (d.bankSizes[k] || 0), 0);
    const seen = {};
    (d.sessions || []).forEach(s => { if (s && s.qid && !s.voided) seen[s.qid] = 1; });   // v39 补：排除撤销
    const practiced = Object.keys(seen).length;

    let wrongActive = 0;
    const gradN = wrongGradN();
    (d.progs || []).forEach(p => {
      if (p && wrongCount(p) > 0 && !p.wrongDismissed && (p.wrongStreak || 0) < gradN) wrongActive++;
    });

    return [
      { title: totalQs > practiced
          ? '一轮：所有题过一遍（还剩 ' + (totalQs - practiced) + ' 题）'
          : '一轮巩固：全部题目已过，保持手感',
        deadline: dl1, metric: 'new', target: Math.max(totalQs, 1), scope: 'all' },
      { title: '二轮：错题清零（当前活跃 ' + wrongActive + ' 道）',
        deadline: dl2, metric: 'wrong', target: 0, scope: 'all' },
      { title: '冲刺：考前整卷模拟 ×2',
        deadline: examDate, metric: 'mock', target: 2, scope: 'all' }
    ];
  }

  /** 纯函数（单测覆盖）：目标合并——按 id 归并，updatedAt 新者胜（合并恢复的 goals 部分） */
  function mergeGoals(dumpGoals, localGoals) {
    const byId = {};
    (localGoals || []).forEach(g => { if (g && g.id) byId[g.id] = g; });
    const out = [];
    let added = 0, merged = 0;
    (dumpGoals || []).forEach(g => {
      if (!g || !g.id) return;
      const cur = byId[g.id];
      if (cur) {
        out.push((g.updatedAt || 0) > (cur.updatedAt || 0) ? g : cur);
        merged++;
      } else { out.push(g); added++; }
    });
    return { goals: out, stats: { goalsAdded: added, goalsMerged: merged } };
  }

  // ---------- F2：sessions 作答流水（统计面板） ----------
  // 建表抽成纯函数：升级逻辑（老库加表不丢数据）可以用 stub 单测，不依赖真 IndexedDB
  function ensureSessionsStore(db) {
    if (!db || !db.objectStoreNames || db.objectStoreNames.contains('sessions')) return false;
    const s = db.createObjectStore('sessions', { keyPath: 'id' });
    s.createIndex('bankId', 'bankId', { unique: false });
    s.createIndex('ts', 'ts', { unique: false });
    return true;
  }

  /** 批量写作答流水（单事务）；过滤脏数据，补 id/ts，ms 兜底为 0 */
  async function logSessions(list) {
    const items = (list || []).filter(it => it && it.qid && it.mode);
    if (!items.length) return 0;
    const s = await tx('sessions', 'readwrite');
    const now = Date.now();
    items.forEach(it => s.put({
      id: uid(), bankId: it.bankId || null, qid: it.qid, mode: it.mode,
      right: !!it.right, ms: Math.max(0, Number(it.ms) || 0), ts: it.ts || now
    }));
    await txDone(s.transaction);
    return items.length;
  }

  async function listSessions(bankId) {
    const s = await tx('sessions', 'readonly');
    if (!bankId) return reqP(s.getAll());
    return reqP(s.index('bankId').getAll(IDBKeyRange.only(bankId)));
  }

  // ---- F2 聚合纯函数（单测覆盖） ----
  function pad2n(n) { n = String(n); return n.length >= 2 ? n : '0' + n; }
  /** 本地日期键 YYYY-MM-DD（打卡/每日图按用户本地天界算） */
  function dayKey(ts) {
    const d = new Date(ts);
    return d.getFullYear() + '-' + pad2n(d.getMonth() + 1) + '-' + pad2n(d.getDate());
  }
  function aggTotals(sessions) {
    let count = 0, ms = 0;
    (sessions || []).forEach(it => {
      if (!it || !it.qid || it.voided) return;   // v33.2 F05：撤销的作答不计入统计
      count++; ms += Math.max(0, Number(it.ms) || 0);
    });
    return { count: count, ms: ms };
  }
  /** 最近 days 天（含今天）每日答题数，旧→新，缺天补 0 */
  function dailyCounts(sessions, days, nowMs) {
    const n = days || 14; const now = nowMs || Date.now();
    const byKey = {};
    (sessions || []).forEach(it => {
      if (!it || !it.qid || it.voided) return;   // v33.2 F05：撤销的作答不计入统计
      const k = dayKey(it.ts); byKey[k] = (byKey[k] || 0) + 1;
    });
    const out = [];
    for (let i = n - 1; i >= 0; i--) {
      const k = dayKey(now - i * 86400000);
      out.push({ key: k, count: byKey[k] || 0 });
    }
    return out;
  }
  /** 连续打卡天数：从今天往回数；今天没练则从昨天起算（连续不断）；断天即停 */
  function streakDays(sessions, nowMs) {
    const set = {};
    (sessions || []).forEach(it => { if (it && it.qid && !it.voided) set[dayKey(it.ts)] = 1; });   // v33.2 F05
    let t = nowMs || Date.now();
    if (!set[dayKey(t)]) t -= 86400000;
    let n = 0;
    while (set[dayKey(t)]) { n++; t -= 86400000; }
    return n;
  }
  /**
   * v32 宽恕打卡（Anki 调研 A5）：每滚动 7 天窗口允许断 1 天（自动冻结，Duolingo 数据
   * 支持弹性优于刚性）。从今天往回走；用过的断天要「挣回来」——每连续学满 6 天返还 1 次冻结额度。
   * 返回 { days, frozen }：days=宽恕口径连续天数，frozen=用掉的冻结次数。
   */
  function streakForgiving(sessions, nowMs) {
    const set = {};
    (sessions || []).forEach(it => { if (it && it.qid && !it.voided) set[dayKey(it.ts)] = 1; });   // v33.2 F05
    let t = nowMs || Date.now();
    if (!set[dayKey(t)]) t -= 86400000;
    let n = 0, frozen = 0, run = 0, credit = 0, pendingFree = false;
    while (n <= 3650) {                          // 防御：最多看 10 年
      if (set[dayKey(t)]) {
        if (pendingFree) { frozen = 1; pendingFree = false; }   // 断天后面真的学到卡，冻结才记账
        n++; run++;
        if (run % 6 === 0) credit++;             // 连续 6 天挣 1 额度
      } else {
        if (credit > 0) credit--;                // 优先花挣来的（不计冻结）
        else if (frozen === 0 && !pendingFree) pendingFree = true;   // 每段连胜 1 次免费冻结
        else break;                              // 额度和免费冻结都没了，真断
        run = 0;
      }
      t -= 86400000;
      if (t <= 0) break;
    }
    return { days: n, frozen: frozen };
  }

  // ---------- F18：弱项专项包（借鉴粉笔「个性化刷题 / 智能组卷」） ----------
  // 正确率一律复用 progress 累计口径（wrongCount/rightCount = practice + exam 合计），
  // 错题一律走 pickWrong，**不另写一套计数**；判分不在这里发生（scoring.js 不动）。

  /** 洗牌：随机源可注入（默认 Math.random），返回新数组不改入参，单测可复现 */
  function shuffleWith(arr, rand) {
    const a = (arr || []).slice();
    const r = typeof rand === 'function' ? rand : Math.random;
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.min(i, Math.max(0, Math.floor(r() * (i + 1))));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /**
   * 按顶层章节聚合正确率（topChapter = chapterPath[0]，与错题本筛选同口径）
   * acc = 累计答对 / 累计作答；**一次都没练过的章 acc = null**（未知，不参与弱章排名）
   * @returns {Array<{chapter,right,wrong,attempts,acc,totalQ,practicedQ}>} acc 升序（未知排最后）→ 作答数降序 → 章节名
   */
  function chapterAccuracy(questions, progs) {
    const pmap = {};
    (progs || []).forEach(p => { if (p && p.qid) pmap[p.qid] = p; });
    const agg = {};
    (questions || []).forEach(q => {
      if (!q) return;
      const c = topChapter(q);
      const a = agg[c] || (agg[c] = { chapter: c, right: 0, wrong: 0, attempts: 0, totalQ: 0, practicedQ: 0 });
      a.totalQ++;
      const p = pmap[q.id];
      const r = rightCount(p), w = wrongCount(p);
      if (r + w > 0) a.practicedQ++;
      a.right += r; a.wrong += w; a.attempts += r + w;
    });
    const out = Object.keys(agg).map(k => {
      const a = agg[k];
      a.acc = a.attempts ? a.right / a.attempts : null;
      return a;
    });
    out.sort((a, b) => {
      const ax = a.acc == null ? 2 : a.acc, bx = b.acc == null ? 2 : b.acc;
      return (ax - bx) || (b.attempts - a.attempts) || String(a.chapter).localeCompare(String(b.chapter));
    });
    return out;
  }

  /**
   * 弱章榜：正确率最低的 N 个章
   * 门槛：累计作答 ≥ minAttempts（默认 5）**且错过**——练得太少的章正确率是噪声，全对的章不是弱项
   */
  function weakChapters(questions, progs, opts) {
    const o = opts || {};
    const minA = o.minAttempts != null ? o.minAttempts : 5;
    const top = o.top != null ? o.top : 3;
    return chapterAccuracy(questions, progs)
      .filter(c => c.acc != null && c.attempts >= minA && c.wrong > 0)
      .slice(0, Math.max(0, top));
  }

  /**
   * 组「弱项专项包」：弱章题占 weakRatio（默认 60%）→ 错题补齐（去重）→ 全库随机回填到 total
   * 返回顺序 = 弱章 → 错题 → 回填（调用方自行洗牌）；一题不重复，题目对象直接来自入参不复制。
   * @param {Array} questions 全库题目
   * @param {Array} progs     DB.listProgress(bankId)
   * @param {Object} [opts]   total(默认20) / weakRatio(默认0.6) / top(默认3) / minAttempts(默认5) / rand(随机源)
   * @returns {{list:Array, mode:'weak'|'random', total:number, weak:Array, fromWeak:number, fromWrong:number, fromFill:number, attempts:number}}
   *          mode='random' = 没有弱章也没有错题，降级为全库随机包；attempts=0 即「还没有练习记录」
   */
  function weakPack(questions, progs, opts) {
    const o = opts || {};
    const rand = typeof o.rand === 'function' ? o.rand : Math.random;
    const qs = (questions || []).filter(Boolean);
    const stats = chapterAccuracy(qs, progs);
    const attempts = stats.reduce((n, c) => n + c.attempts, 0);
    const weak = weakChapters(qs, progs, o);
    const total = Math.max(0, Math.min(o.total || 20, qs.length));
    const weakRatio = (o.weakRatio != null) ? o.weakRatio : 0.6;
    const nWeak = Math.min(total, Math.round(total * weakRatio));

    const list = []; const seen = {};
    let fromWeak = 0, fromWrong = 0;
    const push = (q) => {
      if (!q || !q.id || seen[q.id] || list.length >= total) return false;
      seen[q.id] = 1; list.push(q); return true;
    };

    // ① 弱章：各章轮流抽，某章题不够时由其它弱章补上，不让 60% 的名额落空
    if (weak.length && nWeak > 0) {
      const byChap = {};
      qs.forEach(q => { const c = topChapter(q); (byChap[c] = byChap[c] || []).push(q); });
      const pools = weak.map(c => shuffleWith(byChap[c.chapter] || [], rand));
      let guard = 0;
      while (fromWeak < nWeak && pools.some(p => p.length) && guard++ < 10000) {
        pools.forEach(p => { if (fromWeak < nWeak && p.length && push(p.shift())) fromWeak++; });
      }
    }

    // ② 错题：pickWrong 同源（累计口径、已「移除」的不算、题目已删的不算），补到装满为止
    const qmap = {}; qs.forEach(q => { qmap[q.id] = q; });
    pickWrong(progs, { questionMap: qmap }).forEach(it => {
      if (list.length >= total || seen[it.qid]) return;
      if (push(it.question)) fromWrong++;
    });

    // ③ 回填：还不够就从全库随机补（排除已选）
    const rest = shuffleWith(qs.filter(q => !seen[q.id]), rand);
    let fromFill = 0;
    for (let i = 0; i < rest.length && list.length < total; i++) { if (push(rest[i])) fromFill++; }

    return {
      list: list, mode: (fromWeak + fromWrong) > 0 ? 'weak' : 'random',
      total: list.length, weak: weak, attempts: attempts,
      fromWeak: fromWeak, fromWrong: fromWrong, fromFill: fromFill
    };
  }

  // ---- v25：题目编辑 ----
  // 只改内容字段，id/bankId/order 等骨架字段保持原值（传进来的同名字段会被忽略）
  async function updateQuestion(q) {
    if (!q || !q.id) throw new Error('题目缺少 id');
    const s = await tx('questions', 'readwrite');
    const cur = await reqP(s.get(q.id));
    if (!cur) return false;
    const rec = Object.assign({}, cur, q, {
      id: cur.id, bankId: cur.bankId, order: cur.order,
      userEdited: true, updatedAt: Date.now()
    });
    await reqP(s.put(rec));
    return true;
  }

  // ---- v25：目录树节点掌握度（纯函数，单测覆盖） ----
  // 节点口径 = 自身 + 全部后代的题目累计对/错；attempts < minAttempts(3) 时 acc=null（练太少不上色）
  // h1（题库名容器）不参与。返回 { [nodeId]: {acc, attempts, total} }
  function outlineMastery(outline, questions, progs, opts) {
    const minA = (opts && opts.minAttempts != null) ? opts.minAttempts : 3;
    const pmap = {};
    (progs || []).forEach(p => { if (p && p.qid) pmap[p.qid] = p; });
    const rows = (questions || []).filter(Boolean).map(q => ({
      path: (Array.isArray(q.chapterPath) && q.chapterPath.length) ? q.chapterPath : [q.chapter || '未分组'],
      r: rightCount(pmap[q.id]),
      w: wrongCount(pmap[q.id])
    }));
    const out = {};
    (function walk(nodes, acc) {
      (nodes || []).forEach(n => {
        if (!n || !n.id) return;
        if (n.level === 1) { walk(n.children, []); return; }   // h1 是题库名容器
        const path = acc.concat(n.title);
        let r = 0, w = 0, total = 0;
        rows.forEach(row => {
          if (row.path.length >= path.length && path.every((t, i) => row.path[i] === t)) {
            total++; r += row.r; w += row.w;
          }
        });
        const attempts = r + w;
        out[n.id] = {
          acc: (attempts >= minA) ? r / attempts : null,
          attempts: attempts, total: total
        };
        walk(n.children, path);
      });
    })(outline, []);
    return out;
  }

  // ---------- v45：自动备份 ----------
  var BACKUP_KEY = 'auto-backup';
  const BACKUP_STORES = { banks: 'id', questions: 'id', progress: 'qid', sessions: 'id', goals: 'id', meta: 'key' };

  function validateBackup(data, legacy) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('备份格式无效');
    const missingStores = [];
    const snapshot = {};
    const records = {};
    Object.keys(BACKUP_STORES).forEach(store => {
      let list = data[store];
      if (list === undefined && legacy && ['sessions', 'goals', 'meta'].includes(store)) {
        missingStores.push(store); list = [];
      }
      if (!Array.isArray(list)) throw new Error('备份中的 ' + store + ' 不是数组');
      const map = new Map(), key = BACKUP_STORES[store];
      list.forEach(rec => {
        if (!rec || typeof rec !== 'object' || Array.isArray(rec)) throw new Error(store + ' 中有无效记录');
        const id = rec[key];
        if (!((typeof id === 'string' && id.trim()) || (typeof id === 'number' && Number.isFinite(id)))) {
          throw new Error(store + ' 中有无效主键 ' + key);
        }
        if (map.has(id)) throw new Error(store + ' 中有重复主键：' + id);
        structuredClone(rec);
        map.set(id, rec);
      });
      snapshot[store] = list;
      records[store] = map;
    });
    if (!snapshot.banks.length || !snapshot.questions.length) throw new Error('题库或题目为空，已保留原备份');
    const counts = new Map();
    snapshot.questions.forEach(q => {
      if (!records.banks.has(q.bankId)) throw new Error('题目引用了不存在的题库：' + q.id);
      counts.set(q.bankId, (counts.get(q.bankId) || 0) + 1);
    });
    snapshot.banks.forEach(b => {
      if (!Number.isInteger(b.count) || b.count !== (counts.get(b.id) || 0)) throw new Error('题库题量与实存不一致：' + b.name);
      if (!b.count) throw new Error('存在空题库，已保留原备份：' + b.name);
    });
    ['progress', 'sessions'].forEach(store => snapshot[store].forEach(rec => {
      const question = records.questions.get(rec.qid);
      if (!question) throw new Error(store + ' 引用了不存在的题目：' + rec.qid);
      if ((store === 'progress' || rec.bankId != null) &&
          (!records.banks.has(rec.bankId) || question.bankId !== rec.bankId)) {
        throw new Error(store + ' 的题库引用无效：' + rec.qid);
      }
    }));
    snapshot.goals.forEach(g => {
      if (g.bankId != null && !records.banks.has(g.bankId)) throw new Error('目标引用了不存在的题库：' + g.id);
    });
    snapshot.banks = snapshot.banks.map(b => normalizeBankMetadata(b));
    return { snapshot: snapshot, missingStores: missingStores };
  }

  async function backupToLocalStorage() {
    const db = await open();
    const t = db.transaction(Object.keys(BACKUP_STORES), 'readonly');
    const done = txDone(t);
    done.catch(() => {});
    try {
      const stores = Object.keys(BACKUP_STORES);
      const lists = await Promise.all(stores.map(store => reqP(t.objectStore(store).getAll())));
      await done;
      const snapshot = {};
      stores.forEach((store, i) => { snapshot[store] = lists[i]; });
      const checked = validateBackup(snapshot, false);
      const json = JSON.stringify(Object.assign({ app: 'card-quiz', version: 1, savedAt: Date.now() }, checked.snapshot));
      if (new Blob([json]).size > 4 * 1024 * 1024) throw new Error('自动备份超过 4 MB，已保留旧备份，请使用手动导出');
      try { localStorage.setItem(BACKUP_KEY, json); }
      catch (e) {
        if (isQuotaError(e)) throw new Error('本地存储空间不足，已保留旧备份，请使用手动导出');
        throw e;
      }
      return true;
    } catch (e) {
      try { t.abort(); } catch (_) {}
      await done.catch(() => {});
      throw e;
    }
  }

  function getBackupInfo() {
    try {
      var json = localStorage.getItem(BACKUP_KEY);
      if (!json) return null;
      var d = JSON.parse(json);
      return { banks: (d.banks || []).length, questions: (d.questions || []).length, savedAt: d.savedAt || 0 };
    } catch (e) { return null; }
  }

  async function restoreFromLocalStorage() {
    const json = localStorage.getItem(BACKUP_KEY);
    if (!json) return false;
    const checked = validateBackup(JSON.parse(json), true);
    const db = await open();
    const stores = Object.keys(BACKUP_STORES);
    const t = db.transaction(stores, 'readwrite');
    const done = txDone(t);
    done.catch(() => {});
    try {
      const counts = await Promise.all(stores.map(store => reqP(t.objectStore(store).count())));
      if (counts.some(count => count > 0)) {
        await done;
        return false;
      }
      stores.forEach(store => checked.snapshot[store].forEach(rec => t.objectStore(store).add(rec)));
      await done;
      return { restored: true, missingStores: checked.missingStores };
    } catch (e) {
      try { t.abort(); } catch (_) {}
      await done.catch(() => {});
      throw e;
    }
  }

  async function autoBackupCheck() {
    const db = await open();
    const stores = Object.keys(BACKUP_STORES);
    const t = db.transaction(stores, 'readonly');
    const done = txDone(t);
    done.catch(() => {});
    const counts = await Promise.all(stores.map(store => reqP(t.objectStore(store).count())));
    const dismRow = await reqP(t.objectStore('meta').get('dismissed-builtins')).catch(() => null);
    await done;
    const hasLearningRecords = counts[1] > 0 || counts[2] > 0 || counts[3] > 0 || counts[4] > 0;
    if (!counts[0] && hasLearningRecords) {
      throw new Error('题库为空但仍有题目或学习记录，已停止自动恢复和备份，请先手动导出保留数据');
    }
    const hasDismissed = !!(dismRow && dismRow.value && Object.keys(dismRow.value).length > 0);
    if (!counts[0] && !counts[1]) {
      if (hasDismissed) return { action: 'none' };
      var restored = await restoreFromLocalStorage();
      if (restored) return { action: 'restored', info: getBackupInfo(), missingStores: restored.missingStores };
      return { action: 'none' };
    }
    if (!counts[1]) throw new Error('存在空题库，已停止自动备份并保留原备份，请先手动导出检查');
    const info = getBackupInfo();
    var today = new Date().toDateString();
    var lastDay = info && info.savedAt ? new Date(info.savedAt).toDateString() : '';
    if (today !== lastDay) {
      var ok = await backupToLocalStorage();
      if (ok) return { action: 'backed-up', info: getBackupInfo() };
    }
    return { action: 'none' };
  }

  return {
    open, saveBank, saveBankGrouped, pickImportTarget, mergeOutlineInto, IMPORT_GROUP_WINDOW, listBanks, getBank, deleteBank, renameBank, sanitizeOutline,
    normalizeBankMetadata, planBuiltinCourseSync, syncBuiltinCourses, restoreDismissedBuiltins,
    ensureBuiltinCourse, addQuestions, importRecoveredBank, listQuestions, updateQuestion, validateBackup,
    getOutline, deriveOutlineFromQuestions, expandChapterPaths,
    countByChapterPath, applyCounts, chapterKey,
    getProgress, saveProgress, listProgress, bulkUpdateProgress,
    wrongCount, rightCount, topChapter, pickWrong, setWrongDismissed, wrongGradN, restoreWrong,
    ensureSessionsStore, logSessions, listSessions,
    dayKey, aggTotals, dailyCounts, streakDays, streakForgiving,
    chapterAccuracy, weakChapters, weakPack, outlineMastery,
    commitStudy, undoStudy,
    backupToLocalStorage, restoreFromLocalStorage, getBackupInfo, autoBackupCheck,
    dumpAll, restoreAll,
    mergeProgressRecords, pickBankRecord, planMerge, mergeAll,
    saveGoal, listGoals, deleteGoal, goalProgress, planExamGoals, mergeGoals,
    getExam, setExam, getMeta, setMeta, daysBetween, addDays,
    ensureGoalsStore, ensureMetaStore, ensureMediaStore,
    saveMedia, getMedia, listMedia, deleteMedia,
    setEventHandler, isQuotaError, uid
  };
});
