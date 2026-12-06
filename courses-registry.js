/*
 * courses-registry.js — 内置课程注册表（UMD：浏览器 + Node 通用）
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      require('./course-cs'),
      require('./course-ai'),
      require('./course-finance')
    );
  } else {
    root.CoursesRegistry = factory(
      root.COURSE_CS,
      root.COURSE_AI,
      root.COURSE_FINANCE
    );
  }
})(typeof self !== 'undefined' ? self : this, function (cs, ai, fin) {
  'use strict';

  function all() {
    return [cs, ai, fin].filter(function (c) { return c && c.bank && c.bank.id; });
  }

  function primary() {
    return all().filter(function (c) { return c.bank.tier === 'primary'; });
  }

  function secondary() {
    return all().filter(function (c) { return c.bank.tier === 'secondary'; });
  }

  function byCourseId(courseId) {
    if (!courseId) return null;
    return all().find(function (c) {
      return c.bank.id === courseId || c.bank.courseId === courseId || c.version === courseId;
    }) || null;
  }

  function byBank(bank) {
    if (!bank) return null;
    return all().find(function (c) {
      return (bank.courseId && (bank.courseId === c.bank.id || bank.courseId === c.bank.courseId)) ||
        (bank.builtinVersion && bank.builtinVersion === c.version) ||
        (bank.id === c.bank.id && bank.builtin);
    }) || null;
  }

  return {
    all: all,
    primary: primary,
    secondary: secondary,
    byCourseId: byCourseId,
    get: byCourseId,
    byBank: byBank
  };
});
