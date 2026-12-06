import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const RichText = require('../rich-text.js');
const Scoring = require('../scoring.js');

describe('rich-text.js — 安全富文本与代码边界渲染', () => {
  it('R1: HTML 字符与 XSS 负载被彻底转义，绝不执行脚本', () => {
    const out = RichText.render('<script>alert("xss")</script> <img src=x onerror=alert(1)>');
    assert.ok(!out.includes('<script>'));
    assert.ok(!out.includes('<img'));
    assert.ok(out.includes('&lt;script&gt;'));
    assert.ok(out.includes('&lt;img'));
  });

  it('R2: 行内代码保护内部 ** 符号与 HTML 标签不被二次解析', () => {
    const out = RichText.render('Python 中使用 `def f(**kwargs): return "<a>"` 接收参数');
    assert.ok(out.includes('<code class="rt-code">def f(**kwargs): return &quot;&lt;a&gt;&quot;</code>'));
    assert.ok(!out.includes('<strong>'));
  });

  it('R3: 围栏代码块支持多行与内部列表标记(- )、HTML 转义及 lang 类名', () => {
    const md = '示例配置：\n```yaml\nservices:\n  - app\n  - <db>\n```\n说明结束。';
    const out = RichText.render(md);
    assert.ok(out.includes('<pre class="rt-pre lang-yaml"><code>services:\n  - app\n  - &lt;db&gt;</code></pre>'));
    assert.ok(!out.includes('<li>'));
  });

  it('R4: 裸露文本中的 Python **kwargs 与算术 2 ** 3 不被误判为加粗', () => {
    const out1 = RichText.render('计算 2 ** 3 + 4 ** 5 时要注意优先级');
    assert.ok(!out1.includes('<strong>'), out1);
    const out2 = RichText.render('函数签名 def foo(**args, **kwargs): 不能乱加粗');
    assert.ok(!out2.includes('<strong>'), out2);
    const out3 = RichText.render('函数 f(**a,**b) 也不能误加粗');
    assert.ok(!out3.includes('<strong>'), out3);
  });

  it('R5: 合法的 **加粗**（含中文粘连与代码混排）正确渲染且支持先保护代码再加粗', () => {
    const out = RichText.render('注意**核心区别**：用 `**kwargs` 时配合 **Temperature=0** 效果最稳');
    assert.ok(out.includes('<strong>核心区别</strong>'));
    assert.ok(out.includes('<code class="rt-code">**kwargs</code>'));
    assert.ok(out.includes('<strong>Temperature=0</strong>'));
  });

  it('R6: NUL 字符攻击无法伪造内部占位符', () => {
    const out = RichText.render('测试 \u0000RT_0\u0000 和 `<safe>`');
    assert.ok(!out.includes('\u0000'));
    assert.ok(out.includes('RT_0'));
    assert.ok(out.includes('&lt;safe&gt;'));
  });

  it('R7: renderInline 只做行内代码与加粗替换', () => {
    const out = RichText.renderInline('第一行\n**关键**：执行 `git status`');
    assert.ok(out.includes('<br>'));
    assert.ok(out.includes('<strong>关键</strong>'));
    assert.ok(out.includes('<code class="rt-code">git status</code>'));
  });
});

describe('scoring.js — 填空多同义答案与工程符号边界', () => {
  it('SF1: 支持竖线(|)多同义答案与大小写无关匹配', () => {
    const q = { type: 'fill', answer: 'UTF-8|utf8' };
    assert.strictEqual(Scoring.isRight(q, 'utf-8'), true);
    assert.strictEqual(Scoring.isRight(q, 'UTF8'), true);
    assert.strictEqual(Scoring.isRight(q, 'gbk'), false);
  });

  it('SF2: 技术关键符号(../, 0.0.0.0, git status)精确保留标点与空格分词语义', () => {
    assert.strictEqual(Scoring.isRight({ type: 'fill', answer: '../' }, '../'), true);
    assert.strictEqual(Scoring.isRight({ type: 'fill', answer: '../' }, './'), false);
    assert.strictEqual(Scoring.isRight({ type: 'fill', answer: '0.0.0.0' }, '0.0.0.0'), true);
    assert.strictEqual(Scoring.isRight({ type: 'fill', answer: '0.0.0.0' }, '0000'), false);
    assert.strictEqual(Scoring.isRight({ type: 'fill', answer: 'git status' }, '  git   STATUS '), true);
    assert.strictEqual(Scoring.isRight({ type: 'fill', answer: 'git status' }, 'gitstatus'), false);
  });

  it('SF3: caseSensitive=true 时严格区分大小写', () => {
    const q = { type: 'fill', answer: 'POST', caseSensitive: true };
    assert.strictEqual(Scoring.isRight(q, 'POST'), true);
    assert.strictEqual(Scoring.isRight(q, 'post'), false);
  });

  it('SF4: 同义列表多答案不因总长 > 30 误降级为自评，answerText 清晰展示 / 分隔', () => {
    const q = { type: 'fill', answer: 'Exponential Backoff|指数退避策略|退避重试' };
    assert.strictEqual(Scoring.isSelfAssess(q), false);
    assert.strictEqual(Scoring.answerText(q), 'Exponential Backoff / 指数退避策略 / 退避重试');
  });
});
