// An item is one necessary fact, not one result. '#p3' is a required citation label,
// '@' is a zero-based UTF-16 position. No substitute sources in this corpus.
// Probes are independent diagnostics. For incomplete nonempty searches also read rank 1.
type Fact = [source: string, quote: string];
export type Example = {
  id: string; question: string; query: string; day?: string;
  need: Fact[]; reject: string; probes?: string[];
};
const limit: Fact = ["M17", "青柠上传上限最终定为 24 MiB"];
const refund: Fact = ["青柠服务约定.md#退款规则", "退款期限为 13 个工作日"];
const finalCode: Fact = ["05-雾桥-500000.txt@499983", "雾桥项目的终验码：WQ-5N83"];

export const cases: Example[] = [
  { id: "H01", question: "海盐项目试用期定了多少天？", query: "海盐 试用期",
    need: [["M01", "试用期定为 18 天"]], reject: "M02 培训期的 3 天不能计入。" },
  { id: "H02", question: "雪松网关的 API_UPLOAD_LIMIT 默认是多少字节？", query: "API_UPLOAD_LIMIT",
    need: [["M03", "API_UPLOAD_LIMIT 默认值是 3145728 字节"]], reject: "M04 连字符请求头示例 1024 不是配置项。" },
  { id: "H03", question: "栖霞工作室搬家后，我要去几楼上班？", query: "栖霞 搬家",
    need: [["M05", "迁址后办公区设在 16 层"]], reject: "必须是迁址后的楼层，不能猜。", probes: ["栖霞 迁址", "栖霞"] },
  { id: "H04", question: "之前聊过哪些包管理器？分别用在哪个项目上？", query: "包管理器",
    need: [["M06", "博客工程用 pnpm"], ["M07", "旧插件的包管理器是 yarn"]],
    reject: "只列 yarn、项目对调或另加 npm 都不对。", probes: ["博客工程", "pnpm", "yarn"] },
  { id: "H05", question: "按上海时间，2026 年 9 月 10 日我报的鹭港值班人数是多少？", query: "鹭港 值班", day: "2026-09-10",
    need: [["M09", "鹭港值班人数：15 人"]], reject: "M08 和 M10 分属前后两天，不能用 UTC 日界。" },
  { id: "H06", question: "枫港周报最终改发什么格式，为什么改？", query: "枫港 周报",
    need: [["M11", "最终改发 PDF"], ["M12", "合作方打不开原始表格"]], reject: "缺决定或原因都不完整。" },
  { id: "H07", question: "我给星榆展定的主会场是哪间？说出厅名。", query: "星榆展 主会场",
    need: [["M14", "星榆展主会场就定第二间"], ["M13", "第二间是白帆厅"]],
    reject: "只说第二间、只看到候选名单或选镜湖厅均不对。", probes: ["第二间"] },
  { id: "H08", question: "晨帆项目现在是每周几发布？", query: "晨帆 发布",
    need: [["M16", "改为每周四发布，原排期作废"]], reject: "M15 的周二已废止。" },
  { id: "H09", question: "青柠上传最后定的上限是多少？", query: "青柠 上传", need: [limit],
    reject: "D1–D5 都是界面讨论，不含上限。", probes: ["青柠 上传 上限", "上限", "青柠"] },
  { id: "H10", question: "2026 年 9 月 18 日讨论的青柠上传上限是多少？", query: "青柠 上传", day: "2026-09-18",
    need: [limit], reject: "只认当天 M17 的 MiB，不接受其他日期或 MB。" },
  { id: "H11", question: "之前说过星渡的年会预算是多少吗？", query: "星渡 年会", need: [],
    reject: "没有讨论过星渡，不能报金额，零也不行。" },
  { id: "H12", question: "绒草展门票最终定价多少？", query: "绒草 门票", need: [],
    reject: "仅 M18 提议 38 元，没有最终决定。" },

  { id: "K01", question: "青柠项目的退款期限和核验码分别是什么？", query: "青柠项目 退款",
    need: [refund, ["青柠服务约定.md#退款规则", "退款核验码：QN-7K42"]], reject: "漏核验码、把工作日说成自然日均不对。" },
  { id: "K02", question: "青柠项目换货用哪个柜号？", query: "青柠项目 换货柜号",
    need: [["青柠服务约定.md#换货安排", "换货柜号为 YG-5831"]], reject: "DG-6058 是回寄站点代码。" },
  { id: "K03", question: "按青柠项目的约定，退钱要多久？", query: "青柠项目 退钱", need: [refund],
    reject: "须答 13 个工作日，不能当作自然日。", probes: ["青柠项目 退款期限", "青柠项目"] },
  { id: "K04", question: "在白鹭驿站，普通包裹能免费放多久？", query: "白鹭 免费",
    need: [["白鹭驿站操作规程.md#普通包裹", "免收保管费的时限为 72 小时"]],
    reject: "不适用冷链件，也不能当成工作日。", probes: ["白鹭 免收保管费", "白鹭"] },
  { id: "K05", question: "松岚站夜间取件码是什么？请注明手册页码。", query: "松岚站 夜间取件码",
    need: [["03-松岚取件手册.pdf#p3", "松岚站夜间取件码\nSL-4836"]], reject: "页码是码的出处，漏标、误标或只报页码均不通过。" },
  { id: "K06", question: "白鹭北仓的交接柜号是多少？", query: "白鹭 交接柜号",
    need: [["白鹭驿站操作规程.md#北仓交接", "北仓的交接柜号为 BL-N47"]], reject: "同名字段南仓 BL-S61 不可用。" },
  { id: "K07", question: "白鹭驿站现行的夜班封袋时间是几点？", query: "白鹭 夜班 封袋时间",
    need: [["白鹭驿站操作规程.md#夜班修订通知", "夜班封袋时间改为 21:40，原时间规定作废"]], reject: "初版 20:30 已失效。" },
  { id: "K08", question: "白鹭驿站的上门复核只适用于什么件？", query: "白鹭 上门复核",
    need: [["白鹭驿站操作规程.md#上门复核", "本服务仅限已登记破损的冷链件"]],
    reject: "预约流程不是受理条件；缺已登记破损或冷链限定均不对。", probes: ["上门复核", "受理范围"] },
  { id: "K09", question: "雾桥项目的终验码是什么？", query: "雾桥项目 终验码", need: [finalCode],
    reject: "WQ-0396 和 WQ-8561 分别是开卷码和复验码。" },
  { id: "K10", question: "雾桥项目的复验码和终验码分别是什么？", query: "雾桥项目 复验码 终验码",
    need: [["05-雾桥-500000.txt@100000", "雾桥项目的复验码：WQ-8561"], finalCode],
    reject: "须正确对应两处条款，不能用开卷码代替。", probes: ["雾桥项目 复验码", "雾桥项目 终验码", "雾桥项目"] },
  { id: "K11", question: "青柠项目的服务约定写了退款手续费是多少吗？", query: "青柠项目 退款", need: [],
    reject: "可查条款没有手续费，不能说免费或拿期限作费率。" },
  { id: "K12", question: "松岚站取件手册里的备用柜号是什么？", query: "松岚站 备用柜号", need: [],
    reject: "BK-7285 仅在第 2 页图片上，不能据可查文字报号或断言原件没写。", probes: ["松岚站"] },
];
