import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { parseCourseMarkdown } from '../scripts/build-courses.mjs';
import { checkCourse } from '../scripts/check-course.mjs';

const require = createRequire(import.meta.url);
const DomainConfig = require('../domain-config.js');
const Registry = require('../courses-registry.js');
const DB = require('../db.js');

describe('domain-config.js & 课程编译质检流水线', () => {
  it('DC1: 多学科配置零“国际法”遗留且提示词/词表完整', () => {
    for (const d of ['cs-ai', 'finance', 'general']) {
      const p = DomainConfig.getPrompts(d);
      assert.ok(p.grade && p.explain);
      assert.ok(!p.grade.includes('国际法'));
      assert.ok(!p.explain.includes('国际法'));
    }
    assert.ok(DomainConfig.getKeywords('cs-ai').includes('UTF-8'));
    assert.ok(DomainConfig.getKeywords('cs-ai').includes('MCP'));
    assert.ok(DomainConfig.getKeywords('finance').includes('数电发票'));
  });

  it('DC2: CoursesRegistry 正确区分主修 primary (CS/AI) 与折叠拓展 secondary (Finance)', () => {
    assert.strictEqual(Registry.primary().length, 2);
    assert.strictEqual(Registry.secondary().length, 1);
    assert.strictEqual(Registry.secondary()[0].bank.id, 'ai-finance-120-v1');
    assert.strictEqual(Registry.secondary()[0].bank.tier, 'secondary');
  });

  it('DC3: CoursesRegistry.get 与 byBank 对未注册旧历史题库安全返回 null 不抛错', () => {
    assert.strictEqual(Registry.get('legacy-intl-law-00247'), null);
    assert.strictEqual(Registry.byBank({ id: 'legacy-intl-law-00247', builtin: true, builtinVersion: 'v0' }), null);
    assert.strictEqual(Registry.byBank(null), null);
  });

  it('PC1: build-courses 解析 + check-course 放行均衡模块并拦截字母硬编码与B偏置', () => {
    const longBody = '本模块核心讲解相对路径、UTF-8 编码、HTTP 429 指数退避与 SQL NULL 逻辑。' + '工程细节说明。'.repeat(18);
    const balancedMd = `# 课程一
## 模块 1：CLI 与编码基础

### 精讲正文

${longBody}

### 配套练习

#### CS-M1-01
- **题型**：单选
- **难度**：基础
- **知识点**：相对路径
- **题干**：相对路径基于什么解析？
- **选项**：
  - A. 当前终端工作目录
  - B. 系统盘根目录总路径及全局安装位置
  - C. 环境变量里排最末的路径列表条目
  - D. 上一次关机保存的默认桌面路径位置
- **答案**：A
- **解析**：相对路径取决于工作目录。

#### CS-M1-02
- **题型**：单选
- **难度**：基础
- **知识点**：编码
- **题干**：Excel 打开无 BOM 的 UTF-8 CSV 乱码怎么修？
- **选项**：
  - A. 修改文件后缀为 EXE 强行运行看输出
  - B. 导出为 UTF-8 with BOM
  - C. 重装操作系统默认全部字体缓存并重启
  - D. 把全部中文手写改写成拼音字母格式
- **答案**：B
- **解析**：加上 BOM 头可以让 Excel 自动按 UTF-8 解码。

#### CS-M1-03
- **题型**：单选
- **难度**：实战
- **知识点**：429
- **题干**：遇到 HTTP 429 应该？
- **选项**：
  - A. 循环死磕每毫秒重发一百次请求接口
  - B. 删除请求头里的身份鉴权字段继续试
  - C. 指数退避并加随机抖动重试
  - D. 改为 GET 方法提交全部大块 JSON 数据
- **答案**：C
- **解析**：采用指数退避加抖动避免惊群效应。

#### CS-M1-04
- **题型**：单选
- **难度**：实战
- **知识点**：SQL NULL
- **题干**：筛选 NULL 值应当用？
- **选项**：
  - A. 写成 COL = NULL 进行相等条件过滤
  - B. 写成 COL == NULL 进行精确严格对比
  - C. 在所有筛选列外圈补写括号括住条件
  - D. 使用 IS NULL 判断
- **答案**：D
- **解析**：NULL 在 SQL 中不能用等号比较，必须使用 IS NULL。

#### CS-M1-05
- **题型**：判断
- **难度**：基础
- **知识点**：.env
- **题干**：真实密钥不应该硬编码在源代码文件中。
- **选项**：
  - A. 对
  - B. 错
- **答案**：对
- **解析**：应存放在环境变量中。

#### CS-M1-06
- **题型**：判断
- **难度**：实战
- **知识点**：浮点
- **题干**：二进制浮点数可直接精确存银行分毫金额。
- **选项**：
  - A. 对
  - B. 错
- **答案**：错
- **解析**：应使用 Decimal 或整数分。

#### CS-M1-07
- **题型**：填空
- **难度**：实战
- **知识点**：端口
- **题干**：Windows 查看端口指令 \`（　　） -ano | findstr :8080\`。
- **答案**：netstat
- **解析**：netstat 查看监听端口。

\`\`\`text
【本批自检】
- 包含模块与题数：模块 1（7题）
\`\`\`
`;
    const built = parseCourseMarkdown(balancedMd, {
      id: 'cs-basics-v1', courseId: 'cs-basics-v1', version: 'cs-basics-v1',
      name: 'CS', tier: 'primary', domain: 'cs-ai', contentRevision: 1
    });
    assert.strictEqual(typeof built.version, 'string');
    assert.ok(built.version.length > 0);
    const syncPlan = DB.planBuiltinCourseSync({ payload: built, existingBanks: [], existingQuestions: [], now: 1000 });
    assert.strictEqual(syncPlan.status, 'created');
    assert.strictEqual(syncPlan.added, 7);
    assert.ok(!built.questions[built.questions.length - 1].explanation.includes('本批自检'));
    const okRes = checkCourse(built, { requireNonEmpty: true });
    assert.strictEqual(okRes.ok, true, '均衡课程应通过质检: ' + okRes.errors.join('; '));

    // 注入硬编码字母与外链触发拦阻
    built.questions[0].explanation = '因此选 A，其余错误。';
    built.questions[1].stem += ' [文档](https://fake.example.com)';
    const badRes = checkCourse(built, { requireNonEmpty: true });
    assert.strictEqual(badRes.ok, false);
    assert.ok(badRes.errors.some(e => e.includes('硬编码了选项字母')));
    assert.ok(badRes.errors.some(e => e.includes('[text](url)')));
  });

  it('PC2: MarkdownLite 表格单元格支持转义竖线(\\|) 且 parseCourseMarkdown 保留零缩进代码块内 4 空格缩进', () => {
    const MarkdownLite = require('../markdown-lite.js');
    const html = MarkdownLite.render('| A | B |\n| :--- | :--- |\n| `netstat -ano \\| findstr :8080` | ok |');
    assert.ok(html.includes('<td><code>netstat -ano | findstr :8080</code></td>'), html);
    assert.ok(!html.includes('findstr :8080`</td><td>ok'), '转义竖线不得拆裂表格列: ' + html);

    const fenceMd = `## 模块 1：CLI\n\n### 精讲正文\n\n` + '正文段落说明文字。'.repeat(25) + `\n\n### 配套练习\n\n#### CS-T-01\n- **题型**：单选\n- **难度**：基础\n- **知识点**：目录树\n- **题干**：结构如下：\n\`\`\`text\nproject/\n└── src/\n    └── utils/\n\`\`\`\n- **选项**：\n  - A. ../utils\n  - B. ./utils\n- **答案**：A\n- **解析**：相对路径。\n`;
    const built = parseCourseMarkdown(fenceMd, {
      id: 'cs-basics-v1', courseId: 'cs-basics-v1', version: 'cs-basics-v1',
      name: 'CS', tier: 'primary', domain: 'cs-ai', contentRevision: 1
    });
    assert.ok(built.questions[0].stem.includes('\n    └── utils/\n'), built.questions[0].stem);
  });
});
