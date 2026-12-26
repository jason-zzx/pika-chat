const zhCN = {
  attachment: {
    title: "添加附件",
    camera: "拍照",
    photo: "从相册选择",
    file: "选择文件",
  },
  debug: {
    hubTitle: "P1 验证工作区（Hub）",
    connect: "连接",
    originPlaceholder: "http://localhost:3101",
    openChat: "回到聊天",
    openEmbed: "打开嵌入设置（服务商）",
    openAuth: "打开登录页",
    closeOverlay: "关闭嵌入页",
    checkHealth: "检测 /api/health",
    readPrefs: "读取主题偏好",
    clearProfile: "清空当前 Profile",
    refreshWeb: "发送 refresh 事件",
    themeLabel: "主题",
    lastEvent: "最近事件",
  },
} as const;

const en = {
  attachment: {
    title: "Add attachment",
    camera: "Take photo",
    photo: "Choose from photos",
    file: "Choose file",
  },
  debug: {
    hubTitle: "P1 Verification Hub",
    connect: "Connect",
    originPlaceholder: "http://localhost:3101",
    openChat: "Back to chat",
    openEmbed: "Open embed settings (Providers)",
    openAuth: "Open sign-in page",
    closeOverlay: "Close embed page",
    checkHealth: "Check /api/health",
    readPrefs: "Read preferences",
    clearProfile: "Clear profile",
    refreshWeb: "Send refresh event",
    themeLabel: "Theme",
    lastEvent: "Last event",
  },
} as const;

export function getMessages() {
  return Intl.DateTimeFormat()
    .resolvedOptions()
    .locale.toLowerCase()
    .startsWith("zh")
    ? zhCN
    : en;
}
