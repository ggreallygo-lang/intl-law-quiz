#!/usr/bin/env node
/**
 * scripts/check-sw.mjs
 * 校验 index.html 本地静态资源与 sw.js CORE/SHELL 清单是否 100% 一致，并检查磁盘文件存在性及 navigate 网络优先策略。
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

function normLocalAsset(ref) {
  if (!ref) return null;
  const s = ref.trim();
  if (!s || /^(?:https?:)?\/\//i.test(s) || /^data:/i.test(s) || s.startsWith('#')) return null;
  const clean = s.split('#')[0].split('?')[0];
  if (!clean) return null;
  if (clean === './' || clean === '/') return './';
  return './' + clean.replace(/^\.\//, '');
}

export function checkSw(rootDir = process.cwd()) {
  const indexPath = path.join(rootDir, 'index.html');
  const swPath = path.join(rootDir, 'sw.js');
  const errors = [];
  const warnings = [];

  if (!fs.existsSync(indexPath)) throw new Error('找不到 index.html: ' + indexPath);
  if (!fs.existsSync(swPath)) throw new Error('找不到 sw.js: ' + swPath);

  const html = fs.readFileSync(indexPath, 'utf8');
  const swCode = fs.readFileSync(swPath, 'utf8');

  // 1. 提取 sw.js 运行时清单
  const ctx = {
    self: {
      location: { origin: 'https://example.test', href: 'https://example.test/index.html' },
      addEventListener() {},
      skipWaiting() {},
      clients: { claim() {} }
    },
    URL,
    caches: {
      open: async () => ({ add: async () => {} }),
      delete: async () => {},
      keys: async () => [],
      match: async () => null
    }
  };
  let swMeta;
  try {
    swMeta = vm.runInNewContext(
      `${swCode}\n;({ CACHE, PREFIX, CORE, DECOR, OPTIONAL, SHELL })`,
      ctx,
      { filename: 'sw.js' }
    );
  } catch (err) {
    errors.push('解析 sw.js 失败: ' + err.message);
    return { ok: false, errors, warnings };
  }

  // 2. 提取 index.html 中的本地 <link> 与 <script>
  const htmlCore = new Set(['./', './index.html']);
  const htmlDecor = new Set();

  const scriptRe = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi;
  let m;
  while ((m = scriptRe.exec(html)) !== null) {
    const asset = normLocalAsset(m[1]);
    if (asset) htmlCore.add(asset);
  }

  const linkRe = /<link\b([^>]+)>/gi;
  while ((m = linkRe.exec(html)) !== null) {
    const attrs = m[1];
    const hrefM = attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (!hrefM) continue;
    const asset = normLocalAsset(hrefM[1]);
    if (!asset) continue;
    const relM = attrs.match(/\brel\s*=\s*["']([^"']+)["']/i);
    const rel = (relM ? relM[1] : '').toLowerCase();
    if (rel.includes('stylesheet')) {
      htmlCore.add(asset);
    } else if (rel.includes('icon') || rel.includes('manifest')) {
      htmlDecor.add(asset);
    }
  }

  const swCore = new Set(swMeta.CORE || []);
  const swDecor = new Set(swMeta.DECOR || []);
  const swOptional = new Set(swMeta.OPTIONAL || []);
  const swShell = new Set(swMeta.SHELL || []);

  // 3. 严格比对 index.html 核心资源与 sw.js CORE
  for (const asset of htmlCore) {
    if (!swCore.has(asset)) {
      errors.push(`index.html 引用的核心资源未列入 sw.js CORE: ${asset}`);
    }
  }
  for (const asset of swCore) {
    if (!htmlCore.has(asset)) {
      errors.push(`sw.js CORE 包含 index.html 未引用的冗余资源（可能是已删除旧文件）: ${asset}`);
    }
  }

  for (const asset of htmlDecor) {
    if (!swDecor.has(asset) && !swCore.has(asset)) {
      warnings.push(`index.html 装饰资源未列入 sw.js DECOR: ${asset}`);
    }
  }

  // 4. 检查 SHELL 中所有路径必须使用 ./ 相对路径（防 GitHub Pages 子路径 404），且磁盘真实存在
  for (const asset of swShell) {
    if (String(asset).startsWith('/')) {
      errors.push(`sw.js 严禁使用根绝对路径（会破坏 GitHub Pages 子路径部署）: ${asset}`);
      continue;
    }
    if (asset === './') continue;
    const diskPath = path.join(rootDir, asset.replace(/^\.\//, ''));
    if (!fs.existsSync(diskPath)) {
      errors.push(`sw.js 清单中的资源在磁盘上不存在: ${asset}`);
    }
  }

  // 5. 检查 navigate 请求策略为 network-first（防长期滞留旧页面）且离线回退使用 ./ 相对路径
  const navMatch = swCode.match(/if\s*\(\s*e\.request\.mode\s*===\s*['"]navigate['"]\s*\)\s*\{([\s\S]*?)return;\s*\n\s*\}/);
  if (!navMatch) {
    errors.push('sw.js 缺少 navigate 请求拦截块');
  } else {
    const navBody = navMatch[1];
    const fetchIdx = navBody.indexOf('fetch(');
    const cacheMatchIdx = navBody.indexOf('caches.match(');
    if (fetchIdx === -1 || cacheMatchIdx === -1 || fetchIdx > cacheMatchIdx) {
      errors.push('sw.js navigate 处理器必须采用网络优先 + 缓存兜底策略（fetch 应先于 caches.match 兜底）');
    }
    if (/caches\.(?:match|put)\(\s*['"]\//.test(navBody)) {
      errors.push('sw.js navigate 处理器中 caches.match/put 必须用 ./index.html 或 ./，禁止使用根路径 /');
    }
  }

  if (swOptional.size > 0) {
    warnings.push(`sw.js OPTIONAL 仍有 ${swOptional.size} 项（建议核心脚本均放入 CORE 确保离线稳定）`);
  }

  return {
    ok: errors.length === 0,
    cacheName: swMeta.CACHE,
    coreCount: swCore.size,
    shellCount: swShell.size,
    errors,
    warnings
  };
}

if (process.argv[1] && (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1].endsWith('check-sw.mjs'))) {
  const args = process.argv.slice(2);
  let rootDir = process.cwd();
  const rootIdx = args.indexOf('--root');
  if (rootIdx !== -1 && args[rootIdx + 1]) rootDir = path.resolve(args[rootIdx + 1]);

  const res = checkSw(rootDir);
  if (res.warnings.length) {
    for (const w of res.warnings) console.warn('[WARN]', w);
  }
  if (!res.ok) {
    for (const e of res.errors) console.error('[FAIL]', e);
    process.exit(1);
  }
  console.log(`[PASS] SW 校验通过 (CACHE=${res.cacheName}, CORE=${res.coreCount}, SHELL=${res.shellCount})`);
}
