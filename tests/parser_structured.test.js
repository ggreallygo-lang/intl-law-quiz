import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Parser = require('../parser.js');
const Scoring = require('../scoring.js');

describe('parser.js — 围栏代码块保护与结构化课程 Markdown 导入', () => {
  it('PF1: 题干含 YAML/Markdown 代码块（内含 "- app" / "# 注释" / "1. 步骤"）不被切碎', () => {
    const md = `# 测试题库

## 第一章 容器基础

1. 审阅以下 docker-compose.yml 配置片段，哪个字段有问题？
\`\`\`yaml
# compose 配置示例
services:
  app:
    ports:
      - "8080:80"
    # 1. 这里不要用 root
\`\`\`
A. 端口映射反了
B. 缺少 image 字段
答案：B
`;
    const res = Parser.parseDocument(md);
    assert.strictEqual(res.questions.length, 1);
    const q = res.questions[0];
    assert.strictEqual(q.type, 'single');
    assert.deepStrictEqual(q.answer, ['B']);
    assert.ok(q.stem.includes('services:\n  app:'), '代码块缩进与换行应保留:\n' + q.stem);
    assert.ok(q.stem.includes('# compose 配置示例'));
    assert.strictEqual(q.options.length, 2);
  });

  it('PF2: 结构化 Gemini 课程批次（#### ID + 精讲正文 + 配套练习）完整导入四题型', () => {
    const md = `# 《计算机与工程基础实战》

## 模块 1：操作系统、文件路径与命令行（CLI）

### 精讲正文

这是精讲正文，里面可能有：
- A. 对照条目 1
- B. 对照条目 2

### 配套练习

#### CS-M1-01
- **题型**：单选
- **难度**：基础
- **知识点**：相对路径
- **题干**：在 Linux 中查看当前目录报错，日志如下：
\`\`\`text
# error log
A. path not found
\`\`\`
最可能的原因是？
- **选项**：
  - A. 工作目录不对
  - B. 内存不足
  - C. 磁盘损坏
  - D. 权限拒绝
- **答案**：A
- **解析**：相对路径取决于工作目录。

#### CS-M1-02
- **题型**：多选
- **难度**：实战
- **知识点**：.env
- **题干**：以下关于 \`.env\` 规范正确的有？
- **选项**：
  - A. 与源码分离
  - B. 提供示例模板
  - C. 密钥硬编码进代码
- **答案**：AB
- **解析**：敏感配置与业务代码分离。

#### CS-M1-03
- **题型**：判断
- **难度**：基础
- **知识点**：PATH
- **题干**：加入 PATH 后需重启终端生效。
- **选项**：
  - A. 对
  - B. 错
- **答案**：对
- **解析**：新会话读取新环境变量。

#### CS-M1-04
- **题型**：填空
- **难度**：实战
- **知识点**：端口定位
- **题干**：Windows 查 8080 端口占用命令是 \`（　　） -ano | findstr :8080\`。
- **答案**：netstat
- **解析**：使用 netstat。
`;

    const res = Parser.parseDocument(md);
    assert.strictEqual(res.questions.length, 4);
    assert.strictEqual(res.outline.length, 1);
    assert.strictEqual(res.outline[0].title, '操作系统、文件路径与命令行（CLI）');

    const [q1, q2, q3, q4] = res.questions;
    assert.strictEqual(q1.sourceId, 'CS-M1-01');
    assert.strictEqual(q1.type, 'single');
    assert.ok(q1.stem.includes('A. path not found'), '代码块内 A. 不应拆成选项');
    assert.strictEqual(q1.options.length, 4);
    assert.deepStrictEqual(q1.answer, ['A']);

    assert.strictEqual(q2.type, 'multiple');
    assert.deepStrictEqual(q2.answer, ['A', 'B']);
    assert.strictEqual(Scoring.isRight(q2, ['B', 'A']), true);

    assert.strictEqual(q3.type, 'judge');
    assert.strictEqual(q3.answer, true);
    assert.strictEqual(Scoring.isRight(q3, true), true);
    assert.strictEqual(Scoring.isRight(q3, false), false);

    assert.strictEqual(q4.type, 'fill');
    assert.strictEqual(q4.answer, 'netstat');
    assert.strictEqual(Scoring.isRight(q4, 'NETSTAT'), true);
  });
});
