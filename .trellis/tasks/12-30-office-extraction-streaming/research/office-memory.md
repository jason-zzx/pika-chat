# Office 解析的内存与耗时测量

日期：2026-12-30。代码：`dev-v1.4`（`c5ca380`）。镜像：`localhost/pika-mem-profile:current`，由未修改的 `Dockerfile` 构建。

## 复现

```bash
node .trellis/tasks/12-30-office-extraction-streaming/research/gen-files.cjs <输出目录>
node .trellis/tasks/12-30-office-extraction-streaming/research/upload-bench.mjs <镜像> <文件> <端口> 512m
```

每个文件都是合法文档，且低于应用的 20 MiB 上传上限和 100 MiB 解压上限。内容是合成的：docx、pptx、epub 为重复的短段落，真实文档的放大倍数可能更低。每项只测一次。

## 1. 现有镜像，完整上传路径

| 文件 | 容器内存 | 结果 |
|---|---|---|
| docx，解压 1 MiB | 512 MB | 成功，4.0 秒；`VmHWM` 180 → 346 MB；健康检查最慢 3.6 秒 |
| docx，解压 5 MiB | 512 MB | 堆溢出，退出码 139 |
| docx，解压 60 MiB | 6 GB（堆上限 2240 MB） | 堆溢出，退出码 139 |
| docx，解压 95 MiB | 8 GB，堆上限设为 4240 MB，与不限内存的主机相当 | 75 秒未完成，`VmHWM` 5261 MB |
| pptx，解压 5 MiB、25 MiB | 512 MB | 堆溢出，退出码 139 |
| epub，单章 1 MiB | 512 MB | 成功，5.9 秒；健康检查最慢 5.7 秒 |
| epub，单章 5 MiB | 512 MB | 45 秒未完成，期间健康检查无响应 |
| xlsx，解压 50 MiB | 512 MB | 堆溢出，退出码 139 |
| xlsx，解压 90 MiB | 不限 | 成功，`VmHWM` 1310 MB |

V8 参数对 xlsx 的影响（容器不限内存，semi-space 均为 4 MB）：

| old-space 上限 | 解压 50 MiB | 解压 90 MiB |
|---|---|---|
| 256 MB | 崩溃 | 未测 |
| 384 MB | 成功，603 MB | 崩溃 |
| 不设 | 未测 | 成功，1232 MB |

## 2. 各解析库的峰值内存

`node:24-alpine` 容器，断网，`--max-semi-space-size=4`，数字含 Node 自身。exceljs、hucre 和原型读够 100,000 字符即停。

| xlsx | 162 万个数字单元格 | 20 万行，含文字、日期、百分比 | 90 MiB 文字表，50 行 |
|---|---|---|---|
| SheetJS 0.20.3（现用） | 634 MB | 477 MB | 817 MB |
| exceljs 4.4.0 流式 | 118 MB | 171 MB | 474 MB |
| hucre 1.4.0 流式 | 81 MB | 266 MB | 1370 MB |
| read-excel-file 9.3.34 | 250 MB | 347 MB | 未测 |
| officeparser 8.9.1 | 1369 MB | 793 MB | 未测 |
| yauzl + saxes 原型 | 74 MB | 79 MB | 68 MB |

calamine 0.1.0（WASM）为 202 MB / 175 MB，第三列未测。

| docx | 解压 10 MiB | 解压 25 MiB |
|---|---|---|
| mammoth 1.13.1（现用） | 629 MB | 1466 MB |
| officeparser 8.9.1 | 610 MB | 1533 MB |
| word-extractor 1.0.4（纯文本） | 102 MB | 145 MB |
| yauzl + saxes 原型 | 65 MB | 66 MB |

- SheetJS 官方不提供流式读取。`dense: true` 加 `sheetRows: 50000` 可把解压 50 MiB 的峰值从 618 MB 降到 265 MB（宿主机测量），仍要整份读入 XML。
- exceljs 和 hucre 输出未格式化的值：日期为 ISO 时间，`11.00%` 为 `0.11`。
- `@kreuzberg/node` 4.10.2 没有 musl 版本，不能用于 Alpine 镜像。

## 3. 单步测量

| 步骤 | 5 MiB | 10 MiB | 25 MiB |
|---|---|---|---|
| pptx：`@xmldom/xmldom` 解析一张幻灯片 | 275 MB / 1.0 秒 | 481 MB / 1.9 秒 | 1116 MB / 4.3 秒 |
| epub：`node-html-markdown` 转换一章 | 400 MB / 108 秒 | 超过 2 分钟，手动停止 | 超过 2 分钟，手动停止 |

`node-html-markdown` 在较小输入上的耗时（宿主机）：0.25 MiB 0.3 秒，0.5 MiB 1.1 秒，1 MiB 3.6 秒，2 MiB 12.8 秒，约成平方增长。docx 也会经过这一步：解压 2 MiB 的 docx，mammoth 用 0.4 秒，转 Markdown 用 6.3 秒。

由此得出分段转换的做法，见第 5 节。

## 4. 原型一：完全自写

xlsx 采用这个思路；docx 改用第 5 节的分段转换。只用于证明内存可行，格式不完整：xlsx 没有日期、百分比、空列和多工作表，docx 没有列表、样式和表格分隔行。

**xlsx 的关键**：先读行，最多 100,000 个单元格（每格至少占一个分隔符，所以必然够用），记下用到的共享字符串序号；再流式读 `sharedStrings.xml`，只保留这些序号，过了最大序号就停。

```js
const read = async (name, on, stop) => {
  const p = new SaxesParser(), d = new TextDecoder();
  on(p);
  for await (const c of await zip.openReadStreamPromise(parts.get(name))) {
    p.write(d.decode(c, { stream: true }));
    if (stop()) break;
  }
};
const rows = [], need = new Map();
let row, type, inV = false, v = "", cells = 0, chars = 0;
await read("xl/worksheets/sheet1.xml", (p) => {
  p.on("opentag", ({ name, attributes: a }) => {
    if (name === "row") row = [];
    else if (name === "c") type = a.t;
    else if (name === "v") { inV = true; v = ""; }
  });
  p.on("text", (s) => { if (inV) v += s; });
  p.on("closetag", ({ name }) => {
    if (name === "row") rows.push(row);
    if (name !== "v") return;
    inV = false; cells++;
    if (type === "s") { need.set(+v, ""); row.push(+v); }
    else { chars += v.length; row.push(v); }
  });
}, () => cells + chars > LIMIT);
const last = Math.max(...need.keys());
let i = -1, inT = false;
await read("xl/sharedStrings.xml", (p) => {
  p.on("opentag", ({ name }) => { if (name === "si") i++; else if (name === "t") inT = true; });
  p.on("text", (s) => { if (inT && need.has(i)) need.set(i, need.get(i) + s); });
  p.on("closetag", ({ name }) => { if (name === "t") inT = false; });
}, () => i > last);
```

上表来自第一版原型，其中的切分规则后来有修正，见第 6 节。

## 6. 原型三：修正后的完整版本

审查后把四种格式写成一份可运行的原型，并用恶意和不常见的文档检验。正式代码写成后，原型和对比脚本已删除，只保留生成这些文档的脚本：

```bash
R=.trellis/tasks/12-30-office-extraction-streaming/research
node $R/edge-cases.cjs <用例名> <输出文件>
node $R/upload-bench.mjs <镜像> <输出文件> <端口> 512m
```

大文件，堆上限 150 MB，宿主机单次测量，数字含 Node 自身：

| 文件 | 峰值 | 耗时 |
|---|---|---|
| docx，解压 95 MiB | 120 MB | 0.19 秒 |
| docx，一张 15 万行的表格 | 147 MB | 0.38 秒 |
| xlsx，数字，解压 90 MiB | 110 MB | 0.13 秒 |
| xlsx，20 万行，含文字和日期 | 101 MB | 0.18 秒 |
| xlsx，90 MiB 文字表 | 93 MB | 0.14 秒 |
| xlsx，100 张表共用 130 万条字符串 | 90 MB | 0.09 秒 |
| pptx，单张幻灯片 25 MiB | 67 MB | 0.02 秒 |
| epub，单章 5 MiB | 104 MB | 0.05 秒 |

输出对比（合成文档）：

- **docx**：短文档与现在完全相同，上下标除外。400 组内容切成 6 段，4000 行没有丢失或多出，只有脚注编号不同。
- **epub**：切成 3 段，9000 行完全相同。
- **xlsx**：文字、日期、百分比、千分位、空列、引号、换行、空行、布尔、错误值和多工作表都与 SheetJS 相同，唯一差别是不补行尾逗号。

恶意和不常见的文档，内存为解析期间的增量：

| 用例 | 结果 |
|---|---|
| 80 个 1 MB 的 `customXml` 部件 | 不读取，3 MB |
| 512 KiB 以上的样式部件 | 略去，47 MB，最长单步 0.17 秒；放宽到 1 MiB 时为 200 MB、0.42 秒 |
| 500 KB 的标签属性、20 万层嵌套 | 报错，1 MB 和 46 MB |
| 段落内嵌 40 段的文本框 | 每个文本框都完整 |
| 整篇放在一个表格单元格里 | 正常取出文字，35 MB |
| 3000 条脚注 | 89 MB，最长单步 1.2 秒 |
| 只在 XFD 列有值的 500 行 | 1 MB |
| 5 万个单元格引用同一条 1 万字的字符串 | 11 MB |
| 字符串表顺序与使用顺序相反 | 6 MB，第一行正确 |
| 同一单元格重复 340 万次 | 3 MB，修正前 172 MB |
| 500 万个样式 | 3 MB，修正前 94 MB |
| 单条 3200 万字的字符串 | 报错，2 MB，修正前 122 MB |
| 约 90 MiB 的密集空 `w:r` | 118 MB，12 秒后报错；不设比例上限时 62 秒，最长单步 0.46 秒 |
| 约 50 MiB 的空段落 docx | 83 MB，17 秒后报错；不设上限时 54 秒 |
| 约 90 MiB 的空标签 epub（两种） | 41–53 MB，5 秒后报错；不设上限时 26–28 秒 |
| 50 万字符，每个词都带完整字体设置，正文 XML 24.7 MiB | 正常读完，64 MB，7 秒 |
| 5 份密集 docx，并行 / 排队 | 约 140 / 120 MB，最长单步 1.6–2.0 / 0.4–0.6 秒 |

ZIP 兼容性：`yauzl` 默认把没有 UTF-8 标记的中文名读成乱码，并拒绝末尾有多余字节的归档；JSZip 两者都接受。声明大小小于实际大小的条目，`yauzl` 读取时会报错。

第二轮审查后又修正并复测：

- 注音文字原来会混进正文，现在与 SheetJS 相同；`_x000D_` 转义同样对齐。
- 脚注编号用单引号书写时原来会让整个文件失败，标签大写的 epub 也是。
- 单元格里的 `\r` 不加引号，SheetJS 就是这样输出的。
- `yauzl` 从内存读取时强制 `autoClose: false`，不需要手动关闭。
- 归档末尾的多余字节里恰好又有目录结束标记时，JSZip 现在也读不出内容，行为不变。

尚未验证：1904 日期系统、`d` 类型单元格、真实文档、应用内的完整上传路径。

## 7. 实现后的结果

`pika-office:new` 镜像，512 MB 容器，不设 `NODE_OPTIONS`，`upload-bench.mjs`：

| 上传 | 结果 | `VmHWM` | 健康检查最慢 |
|---|---|---|---|
| `doc-95.docx` | 201，0.4 秒 | 179 → 181 MB | 90 ms |
| `numbers-90.xlsx` | 201，0.2 秒 | 179 → 223 MB | 118 ms |
| `strings-90.xlsx` | 201，0.2 秒 | 179 → 206 MB | 92 ms |
| `deck-25.pptx` | 201，0.2 秒 | 181 → 181 MB | 120 ms |
| `book-5.epub` | 201，0.1 秒 | 181 → 181 MB | 94 ms |
| 以上 5 个同时 | 全部 201，0.5 秒 | 181 → 339 MB | 106 ms |
| 5 份 `numbers-90.xlsx` 同时 | 全部 201，1.5 秒 | 181 → 389 MB | 815 ms |

真实文档：Apache POI 的 659 份公开测试文件加 3 本古登堡计划的 epub，新旧代码逐份对比，没有崩溃。旧代码最慢 19.6 秒（`bug65649.docx`），新代码最慢约 0.4 秒。变为读不出内容的 6 份都是损坏文件或攻击样本。

第三轮审查（针对已写好的代码，新旧代码逐例对比）：

- 已修正的退化：`<dimension>` 写成 `1:10`、`a1:b2` 或 `$A$1:$B$2` 时每行多一个逗号；`Workbook.xml.rels` 等大小写不同的部件让整个 xlsx 变成“没有文字”；pptx 里不在 `<a:p>` 内的 `<t>` 被当成正文。
- 归档末尾 22 字节内出现目录结束标记的文件，旧代码读不出，现在可以读。标记出现在更靠前的注释或多余字节里时，新旧代码和单独的 `yauzl` 都读不出，不处理。
- 不改：单元格引用用小写（`r="a1"`）时，旧代码同样读不出；`\r` 不加引号，与 SheetJS 相同；整页超限后仍会读一小块备注，不影响结果。
- 不改：超限时前面的工作表不去掉首尾空白。改成逐表去掉后，含 6 万个空白字符的表会让整个文件 `failed`。
- 662 份真实文档的正文和状态没有变化。
