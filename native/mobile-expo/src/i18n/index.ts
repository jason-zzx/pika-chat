const zhCN = {
  common: {
    cancel: "取消",
    save: "保存",
    delete: "删除",
    retry: "重试",
    back: "返回",
    close: "关闭",
    edit: "编辑",
    reset: "恢复默认",
    version: (v: string) => `版本 v${v}`,
  },
  attachment: {
    title: "添加附件",
    camera: "拍照",
    photo: "从相册选择",
    file: "选择文件",
  },
  servers: {
    welcomeTitle: "欢迎使用 Pika Chat",
    welcomeSubtitle: "连接你自建的 Pika Chat 服务器开始对话",
    addServer: "添加服务器",
    manageServers: "管理服务器",
    switchServer: "切换服务器",
    editServer: "编辑服务器",
    nameLabel: "名称（可选）",
    namePlaceholder: "留空默认使用主机名",
    urlLabel: "服务器地址",
    urlPlaceholder: "https://chat.example.com",
    invalidUrl: "请输入有效的 http:// 或 https:// 地址",
    connectAndSave: "连接并保存",
    saveAnyway: "仍然保存",
    checking: "正在检查服务器…",
    connectingTo: (name: string) => `正在连接 ${name}`,
    connectFailedTitle: "无法连接到服务器",
    connectFailedHint: "请检查网络状态或服务器地址后重试。",
    notPikaError: "目标地址未返回有效的 Pika Chat 健康检查响应。",
    webviewUnsupported: "请更新 Android System WebView 后再连接服务器。",
    lanDeniedTitle: "未允许访问局域网",
    lanDeniedBody:
      "连接局域网服务器需要“附近的设备”权限。请在应用设置的“权限”中允许后重试。",
    openAppSettings: "前往系统设置",
    incompatibleTitle: "需要升级服务端",
    incompatibleBody: (version?: string) =>
      version
        ? `当前服务端版本为 v${version}，不支持新版移动端接口。请升级服务端后再连接。`
        : "该服务端版本过旧，不支持新版移动端接口。请升级服务端后再连接。",
    currentBadge: "当前",
    deleteTitle: "删除服务器",
    deleteMessage: (name: string) =>
      `删除「${name}」将清除该服务器的本地登录会话与缓存，是否继续？`,
    emptyList: "暂无已保存的服务器",
  },
  hub: {
    search: "搜索",
    backToChat: "回到聊天",
    favorites: "收藏",
    recentTopics: "最近话题",
    newTopic: "新对话",
    awaitingApproval: "等待确认",
    generating: "生成中",
    draft: "草稿",
    emptyTopics: "还没有话题，点右下角开始新对话",
    loadTopicsFailed: "加载话题失败",
    loadMoreFailed: "加载更多失败",
    actionFailed: "操作失败，请稍后重试",
    topicActions: "话题操作",
    favorite: "收藏话题",
    unfavorite: "取消收藏",
    rename: "重命名",
    renameTitle: "重命名话题",
    renamePlaceholder: "输入新标题",
    deleteTopicTitle: "删除话题",
    deleteTopicMessage: (title: string) =>
      `确定删除话题「${title}」吗？此操作无法撤销。`,
    deleteAssistant: "删除助手",
    deleteAssistantLastHint: "至少保留一个助手",
    deleteAssistantTitle: "删除助手",
    deleteAssistantMessage: (name: string, count: number) =>
      count > 0
        ? `删除助手「${name}」会同时删除其下 ${count} 个话题，此操作无法撤销。`
        : `确定删除助手「${name}」吗？`,
    accountTitle: "账号",
    roleSuperAdmin: "超级管理员",
    roleAdmin: "管理员",
    roleUser: "成员",
    roleGuest: "访客",
    signOut: "退出登录",
    signOutFailed: "退出登录失败，请稍后重试",
    themeTitle: "外观模式",
    themeLight: "浅色",
    themeDark: "深色",
    themeSystem: "跟随系统",
    settingsTitle: "设置",
    demoUsageTitle: "Demo 今日剩余额度",
    demoUsageLine: (m: number, s: number, u: number) =>
      `模型 ${m} · 搜索 ${s} · 上传 ${u}`,
  },
  search: {
    placeholder: "搜索话题标题或消息内容…",
    emptyHint: '支持多关键词与 "精确短语" 搜索',
    noResults: (q: string) => `未找到与「${q}」相关的结果`,
    topicsGroup: "话题",
    messagesGroup: "消息",
    failed: "搜索失败，请重试",
  },
  chat: {
    loadFailedTitle: "聊天页面加载失败",
    rendererCrashedTitle: "聊天页面意外终止",
    loadFailedHint: "可点击下方重试，或向右滑动返回导航页切换话题与服务器。",
  },
  embed: {
    defaultTitle: "设置",
    routes: {
      "/settings/general": "通用",
      "/settings/models": "默认模型",
      "/settings/providers": "服务商",
      "/settings/search": "搜索",
      "/settings/extensions": "技能与 MCP",
      "/settings/files": "文件",
      "/settings/shares": "我的分享",
      "/settings/account": "账户",
      "/settings/users": "用户",
      "/settings/about": "关于",
    } as Record<string, string>,
  },
  sheets: {
    clearSearch: "清除搜索",
    messageCount: (n: number) => `${n} 条消息`,
    copyImage: "复制",
    copiedImage: "已复制图片",
    copyImageFailed: "复制图片失败",
    editImage: "编辑此图",
    saveImage: "保存",
    shareImage: "分享",
    imageLoadFailed: "图片加载失败",
    decreaseCount: "减少张数",
    increaseCount: "增加张数",
    customSizePlaceholder: "1024x768",
  },
} as const;

const en = {
  common: {
    cancel: "Cancel",
    save: "Save",
    delete: "Delete",
    retry: "Retry",
    back: "Back",
    close: "Close",
    edit: "Edit",
    reset: "Reset",
    version: (v: string) => `Version v${v}`,
  },
  attachment: {
    title: "Add attachment",
    camera: "Take photo",
    photo: "Choose from photos",
    file: "Choose file",
  },
  servers: {
    welcomeTitle: "Welcome to Pika Chat",
    welcomeSubtitle: "Connect to your self-hosted Pika Chat server to begin",
    addServer: "Add server",
    manageServers: "Manage servers",
    switchServer: "Switch server",
    editServer: "Edit server",
    nameLabel: "Name (optional)",
    namePlaceholder: "Defaults to hostname",
    urlLabel: "Server URL",
    urlPlaceholder: "https://chat.example.com",
    invalidUrl: "Enter a valid http:// or https:// URL",
    connectAndSave: "Connect & save",
    saveAnyway: "Save anyway",
    checking: "Checking server…",
    connectingTo: (name: string) => `Connecting to ${name}`,
    connectFailedTitle: "Could not reach server",
    connectFailedHint: "Check your connection or server URL and try again.",
    notPikaError: "The server did not return a valid Pika Chat health check.",
    webviewUnsupported:
      "Please update Android System WebView to connect to a server.",
    lanDeniedTitle: "Local network access is off",
    lanDeniedBody:
      "To connect over the local network, allow Nearby devices in app permissions, then try again.",
    openAppSettings: "Open settings",
    incompatibleTitle: "Server update required",
    incompatibleBody: (version?: string) =>
      version
        ? `This server is running v${version} and does not support the new mobile API. Update the server before connecting.`
        : "This server is too old and does not support the new mobile API. Update the server before connecting.",
    currentBadge: "Current",
    deleteTitle: "Delete server",
    deleteMessage: (name: string) =>
      `Deleting "${name}" clears its local login session and cache. Continue?`,
    emptyList: "No saved servers",
  },
  hub: {
    search: "Search",
    backToChat: "Back to chat",
    favorites: "Favorites",
    recentTopics: "Recent topics",
    newTopic: "New chat",
    awaitingApproval: "Approval",
    generating: "Generating",
    draft: "Draft",
    emptyTopics: "No topics yet. Tap below to start a new chat.",
    loadTopicsFailed: "Failed to load topics",
    loadMoreFailed: "Failed to load more",
    actionFailed: "Action failed. Please try again.",
    topicActions: "Topic actions",
    favorite: "Favorite",
    unfavorite: "Remove favorite",
    rename: "Rename",
    renameTitle: "Rename topic",
    renamePlaceholder: "Enter new title",
    deleteTopicTitle: "Delete topic",
    deleteTopicMessage: (title: string) =>
      `Delete "${title}"? This action cannot be undone.`,
    deleteAssistant: "Delete assistant",
    deleteAssistantLastHint: "Keep at least one assistant",
    deleteAssistantTitle: "Delete assistant",
    deleteAssistantMessage: (name: string, count: number) =>
      count > 0
        ? `Deleting "${name}" also deletes its ${count} topic(s). This cannot be undone.`
        : `Delete "${name}"?`,
    accountTitle: "Account",
    roleSuperAdmin: "Super admin",
    roleAdmin: "Admin",
    roleUser: "Member",
    roleGuest: "Guest",
    signOut: "Sign out",
    signOutFailed: "Sign out failed. Please try again.",
    themeTitle: "Appearance",
    themeLight: "Light",
    themeDark: "Dark",
    themeSystem: "System",
    settingsTitle: "Settings",
    demoUsageTitle: "Demo daily remaining",
    demoUsageLine: (m: number, s: number, u: number) =>
      `Models ${m} · Search ${s} · Uploads ${u}`,
  },
  search: {
    placeholder: "Search topics or messages…",
    emptyHint: 'Supports keywords and "exact phrases"',
    noResults: (q: string) => `No results for "${q}"`,
    topicsGroup: "Topics",
    messagesGroup: "Messages",
    failed: "Search failed. Please retry.",
  },
  chat: {
    loadFailedTitle: "Could not load chat",
    rendererCrashedTitle: "Chat renderer stopped",
    loadFailedHint:
      "Tap Retry below, or swipe right to return to Hub and switch topics or servers.",
  },
  embed: {
    defaultTitle: "Settings",
    routes: {
      "/settings/general": "General",
      "/settings/models": "Default models",
      "/settings/providers": "Providers",
      "/settings/search": "Search",
      "/settings/extensions": "Skills & MCP",
      "/settings/files": "Files",
      "/settings/shares": "My shares",
      "/settings/account": "Account",
      "/settings/users": "Users",
      "/settings/about": "About",
    } as Record<string, string>,
  },
  sheets: {
    clearSearch: "Clear search",
    messageCount: (n: number) => `${n} messages`,
    copyImage: "Copy",
    copiedImage: "Image copied",
    copyImageFailed: "Failed to copy image",
    editImage: "Edit image",
    saveImage: "Save",
    shareImage: "Share",
    imageLoadFailed: "Failed to load image",
    decreaseCount: "Decrease count",
    increaseCount: "Increase count",
    customSizePlaceholder: "1024x768",
  },
} as const;

export function getLocaleKind(): "zh" | "en" {
  return Intl.DateTimeFormat()
    .resolvedOptions()
    .locale.toLowerCase()
    .startsWith("zh")
    ? "zh"
    : "en";
}

export function getMessages() {
  return getLocaleKind() === "zh" ? zhCN : en;
}

export function resolveEmbedTitle(href: string): string {
  const m = getMessages().embed;
  const clean = href.split("?")[0]?.split("#")[0] ?? href;
  for (const [prefix, title] of Object.entries(m.routes)) {
    if (clean === prefix || clean.startsWith(`${prefix}/`)) {
      return title;
    }
  }
  return m.defaultTitle;
}
