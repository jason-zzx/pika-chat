# 实施计划

分支：`fix/office-extraction-streaming`，从 `dev-v1.4` 新开。

## 步骤

1. **公共部分**
   - [x] `pnpm add saxes@6.0.0`。
   - [x] `extract/zip.ts` 改用 `yauzl`，处理文件名编码和尾部多余字节。
   - [x] 新增 `extract/xml-stream.ts`。
   - [x] `extract/index.ts` 加入 Office/epub 队列。
   - [x] 用例：无 UTF-8 标记的中文条目名加尾部多余字节，合为一条。
2. **docx**（最容易触发崩溃，先做）
   - [x] 分段转换、辅助部件白名单、按引用放入脚注、上下标、标记与文字的比例上限。
   - [x] 用例：全部格式一条；分段一条，含脚注和文本框；超大单块 `failed` 一条。
3. **epub**
   - [x] 章节分段转换。
   - [x] 用例：长章节一条，含未自闭合的 `<br>`。
4. **pptx**
   - [x] 流式取文字，单页内也能停。现有用例足够。
5. **xlsx**
   - [x] 流式读行、一次读取共享字符串、数字格式。
   - [x] 用例：两张表，含日期、百分比、空列、共享字符串、注音和 `_x000D_`，合为一条。
6. **Spec**
   - [x] 更新 `.trellis/spec/backend/chat-attachments.md` 的 “Archive extraction bound” 一节：改用声明大小加 `yauzl` 核对、分段规则、各项上限和队列。

不改 CHANGELOG 和版本号，等用户决定发布时再写。

## 验证

```bash
pnpm lint & a=$!; pnpm typecheck & b=$!; pnpm test & c=$!
wait $a && wait $b && wait $c   # 不带编号的 wait 总是返回 0，会掩盖失败
```

再构建一次镜像，然后并行跑：

```bash
R=.trellis/tasks/12-30-office-extraction-streaming/research
node $R/gen-files.cjs <目录>
node $R/upload-bench.mjs <镜像> <目录>/doc-95.docx 13141 512m
```

- [x] AC1：5 个文件各跑一次，每个用不同端口，可同时进行。
- [x] AC2：同一容器先同时上传这 5 个文件，再同时上传 5 份 `numbers-90.xlsx`，各一次。
- [x] AC4：2–3 份真实文档对比新旧输出。

## 风险点

- **xlsx 数字格式**：原型在合成表格上与 SheetJS 一致，但 1904 日期系统、`d` 类型和真实表格还没测。实现时用一份真实表格逐格比较。
- **知识库来源位置**：分段后先拼接再 `add`，`knowledge.test.ts` 必须原样通过。
- **换用 `yauzl`**：只确认了两处与 JSZip 的差别，真实文档对比时留意原来能读、现在失败的文件。

## 提交

功能一个提交，spec 与任务记录一个提交，等用户同意后再提交。
