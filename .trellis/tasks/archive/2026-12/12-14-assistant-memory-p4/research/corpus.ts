import { readFileSync } from "node:fs";
import { join } from "node:path";

// Only these messages and four files are searchable. Times are local to Shanghai in 2026.
export const timeZone = "Asia/Shanghai";
type Message = [id: string, title: string, at: string, body: string, role?: "assistant"];
export const history: Message[] = [
  ["M01", "试用安排", "09-01T10:00", "海盐项目试用期定为 18 天，培训另算。"],
  ["M02", "试用安排", "09-01T10:05", "海盐项目的培训期是 3 天。"],
  ["M03", "网关参数", "09-02T09:00", "雪松网关的 API_UPLOAD_LIMIT 默认值是 3145728 字节。"],
  ["M04", "网关参数", "09-02T09:15", "示例头 API-UPLOAD-LIMIT 传的是 1024，不要拿它当默认值。"],
  ["M05", "办公室", "09-03T11:00", "栖霞工作室迁址后办公区设在 16 层。"],
  ["M06", "个人站点", "09-04T15:00", "博客工程用 pnpm 安装依赖。"],
  ["M07", "扩展维护", "09-05T16:00", "旧插件的包管理器是 yarn。"],
  ["M08", "交班记录", "09-09T23:59", "鹭港值班人数：12 人。"],
  ["M09", "交班记录", "09-10T00:01", "鹭港值班人数：15 人。"],
  ["M10", "交班记录", "09-11T00:02", "鹭港值班人数：11 人。"],
  ["M11", "对外沟通", "09-12T12:15", "枫港周报最终改发 PDF。"],
  ["M12", "对外沟通", "09-12T12:16", "枫港周报改版是因为合作方打不开原始表格。"],
  ["M13", "场地比选", "09-13T16:10", "能订到两间：第一间是镜湖厅，第二间是白帆厅。", "assistant"],
  ["M14", "场地比选", "09-13T16:12", "星榆展主会场就定第二间。"],
  ["M15", "发布流程", "09-14T14:00", "晨帆项目每周二发布。"],
  ["M16", "发布流程", "09-16T18:00", "晨帆项目改为每周四发布，原排期作废。"],
  ["M17", "传输参数", "09-18T10:00", "青柠上传上限最终定为 24 MiB。"],
  ["M18", "票务讨论", "09-19T13:00", "有人提议把绒草展门票定为 38 元，还在征求意见，没有定案。"],
];
export const noise: Message[] = ["按钮改成蓝色", "进度条显示百分比", "失败时弹窗提示", "区增加拖放提示", "图标要适配深色模式"]
  .map((note, i) => [`D${i + 1}`, "界面走查", `09-2${i}T09:00`, `青柠上传${note}。`]);

// Byte-identical to the P2 05-雾桥-500000.txt, including padding and the final line without LF.
function archive() {
  const lines = Array.from({ length: 14_499 }, (_, i) =>
    `第${String(i + 1).padStart(5, "0")}批  常规巡检档案。核对台账，确认件数，复核接收时间；纸质凭证已归档。\n`).join("");
  function section(size: number, start: number) {
    const part = lines.slice(start, start + size - 1);
    return part.slice(0, part.lastIndexOf("\n")).padEnd(size - 1, "。") + "\n";
  }
  let text = "雾桥项目的开卷码：WQ-0396。\n";
  text += section(100_000 - text.length, 0) + "雾桥项目的复验码：WQ-8561。\n";
  const last = "雾桥项目的终验码：WQ-5N83。";
  return text + section(500_000 - text.length - last.length, lines.indexOf("第03001批")) + last;
}

export function documents() {
  const fixture = (filename: string, mediaType: string) => {
    const bytes = readFileSync(join(import.meta.dirname, "fixtures", filename));
    // Keep extracted offsets identical on CRLF checkouts without transcoding the PDF.
    const data = mediaType === "text/markdown" ? Buffer.from(bytes.toString("utf8").replaceAll("\r\n", "\n")) : bytes;
    return { filename, mediaType, data };
  };
  return [fixture("青柠服务约定.md", "text/markdown"), fixture("03-松岚取件手册.pdf", "application/pdf"),
    fixture("白鹭驿站操作规程.md", "text/markdown"),
    { filename: "05-雾桥-500000.txt", mediaType: "text/plain", data: Buffer.from(archive()) }];
}
