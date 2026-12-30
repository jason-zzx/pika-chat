# Office 附件流式解析与资源上限

## Goal

用户上传一份很小但合法的 docx/xlsx/pptx/epub，就能让整个服务崩溃或长时间不响应。改为边读边解析、读够就停，让单个文档的内存和耗时不再随文件变大而失控。

这是 [12-30-docker-memory-optimization](../12-30-docker-memory-optimization/prd.md) 的前置任务：那边以 512 MB 容器为目标，必须先消除这里的崩溃。

## 现状

测量方法、完整数据和原型代码见 [research/office-memory.md](./research/office-memory.md)。

- **触发面**：聊天附件（`src/server/files/file.service.ts:260`，中转上传和 S3 直传都走）、知识库（`src/server/services/knowledge.service.ts:70`）、对话导入（`src/server/services/conversation-import.service.ts:254`）。演示模式的访客也能上传。
- **现有保护不够**：`archiveInflateFailure`（`src/server/files/extract/zip.ts`）只限制解压总量 100 MiB，没有考虑解析后的放大。
- **512 MB 容器实测**（现有镜像，`POST /api/files`）：

| 文件 | 大小 | 解压后 | 结果 |
|---|---|---|---|
| docx | 18 KB | 5 MiB | 进程崩溃 |
| pptx | 19 KB | 5 MiB | 进程崩溃 |
| xlsx（16 万行 × 10 列） | 5.9 MB | 50 MiB | 进程崩溃 |
| epub | 18 KB | 5 MiB | 45 秒仍未完成，期间健康检查无响应 |

- **内存原因**：四种格式都先把整个 XML 建成对象，再截取前 100,000 字符。docx 峰值约为 XML 大小的 70 倍，xlsx 每个单元格约 240 字节。
- **耗时原因**：`node-html-markdown`（docx、epub 使用）的耗时随长度约成平方增长，且同步执行：1 MiB 约 3.6 秒，2 MiB 约 12.8 秒，5 MiB 约 108 秒。
- **崩溃后果**：所有进行中的生成中断；两个 compose 文件都没有 `restart` 策略，容器不会自动恢复。

## Requirements

### R1 · docx
- 边读边转换正文，达到文字上限即停。
- 与正文无关的部件（批注、主题、图表、`customXml` 等）不读取，数量和大小都不影响结果。
- **保留全部现有格式**（用户决定，2026-12-30）：标题、列表、表格、链接、脚注尾注、文本框、粗体、斜体、删除线和上下标。
- 上下标现在其实会丢失（`x²` 输出为 `x2`），改为输出 `x<sup>2</sup>`、`H<sub>2</sub>O`。

### R2 · xlsx
- 流式读取工作表，按工作簿顺序输出 `## 工作表名` 加 CSV，达到上限即停。
- 只在内存里保留实际用到的共享字符串；文字表再大也不整张读入，工作表再多也只扫描一次。
- 输出长度逐格累计，稀疏的列和重复引用的长字符串都不能绕过上限。
- 日期、百分比等按单元格格式输出，空列保留逗号，空行跳过，与现在一致。

### R3 · pptx
- 流式读取每张幻灯片和备注，达到上限即停，单张幻灯片内也一样。
- 幻灯片顺序、`## Slide N`、`Notes:` 和损坏页跳过的规则不变。

### R4 · epub
- 达到上限即停，单个超长章节也不能长时间占用事件循环。
- 章节顺序、去重、标题转 Markdown 和缺章节的处理不变。

### R5 · 对外行为不变
- `ExtractionResult` 的 `ok` / `empty` / `failed` 语义、100,000 字符上限和 `truncated` 标志不变。
- 知识库仍按 500,000 字符判断 `tooLong`，超限时提前停止；来源位置（工作表、幻灯片、标题）和 `coverage` 不变。
- 100 MiB 解压上限和“非 ZIP 一律拒绝”的检查保留。损坏的文件仍为 `failed`，不抛错。

### R6 · 排队
- Office 和 epub 解析一次只进行一份，与 PDF 的做法相同，避免多份文件叠加后长时间阻塞。
- 几乎没有文字的恶意文件要尽早停止，不能让其他文件长时间排队。

### R7 · 依赖
- 只新增 `saxes`（ISC，仓库已通过 jsdom 间接安装 6.0.0）。读 ZIP 改用已有的 `yauzl`。mammoth 固定为 1.13.1 并加一个小补丁，修复警告去重的平方级耗时。mammoth、`node-html-markdown`、`@xmldom/xmldom`、JSZip 和 SheetJS 都保留，只是每次只处理一小段。

## 可接受的差异

- 长 docx 分段转换，脚注编号每段从 1 重新开始，脚注紧跟所在段落，不再集中在文末。好处是截断时不会丢掉前面内容的脚注。跨段的编号列表也会重新编号。
- 超长表格可能分成几张，后面几张没有原来的表头。
- 单个表格行超过约 512 KiB 时会在行内断开，保留文字，但表格结构会乱。常见于整篇内容放在一个单元格里的文档。
- 单个段落的 XML 超过约 640 KiB 时，整个文件按 `failed` 处理。
- docx 和 epub 的标记远多于文字时（XML 超过 16 MiB 加每字 256 字节），按 `failed` 处理。
- docx 每段的链接地址合计超过 256 KiB 时，多出的链接变为普通文字；过宽的表格（每次转换的结果超过 256K 字符）不再对齐，内容不变。
- xlsx 的图表工作表不再输出。旧代码会列出图表缓存的数字，这些数据通常在普通工作表里已有。
- epub 章节嵌套超过 1,000 层时跳过该章节，主要影响大量 `<p>` 不闭合的无效 XHTML。
- docx 的样式和编号部件合计超过约 512 KiB 时，放不下的部分略去：文字都在，但标题或列表可能变成普通段落。
- xlsx 不再补行尾的空列逗号（`1,,` 变为 `1`），行首和行中的空列不变。这一条对所有表格生效。
- 短文档（docx 正文 XML 不足 128 KiB，epub 单章不足 64 KiB）一般不会被分段；换行、表格单元格和脚注多的会提前一些。
- xlsx 里超过 10 万行都是空白字符串时，按 `failed` 处理。

## Acceptance Criteria

测试保持简短：以现有用例为主，每种格式只补关键的一两条。

- [x] AC1：512 MB 容器（不设 `NODE_OPTIONS`）逐个上传 `doc-95.docx`、`numbers-90.xlsx`、`strings-90.xlsx`、`deck-25.pptx`、`book-5.epub`，均返回 201，进程不退出，健康检查最慢不超过 1 秒。
- [x] AC2：同一容器同时上传这 5 个文件，再同时上传 5 份 `numbers-90.xlsx`（每份 10.7 MB），进程不退出。
- [x] AC3：现有 `extract/*.test.ts` 和 `file.service*.test.ts` 的断言不放宽。新增用例：docx 全部格式一条、docx 分段一条、xlsx 日期/百分比/空列/共享字符串一条、epub 长章节一条、超大单块返回 `failed` 一条、ZIP 条目名编码和尾部多余字节一条。
- [x] AC4：用真实文档对比新旧输出（实际用了 662 份公开文档），除「可接受的差异」外没有其他差别。
- [x] AC5：`pnpm lint`、`pnpm typecheck`、`pnpm test` 和 `DOCKER_BUILD=1 pnpm build` 通过。
- [x] AC6：`.trellis/spec/backend/chat-attachments.md` 更新分段解析的约定。

## Out of Scope

- PDF 解析（已有自己的解压预算和队列）。
- 把解析放到子进程或 worker。
- 图片内联发送的内存占用，见 Docker 内存任务。
- 旧版 `.doc` / `.xls` / `.ppt` 支持。
- compose 文件的 `restart` 策略。
