# Journal - zzx (Part 2)

> Continuation from `journal-1.md` (archived at ~2000 lines)
> Started: 2026-12-20

---



## Session 77: Capacitor 9 升级与 Android 17 局域网适配
<!-- trellis-session: v=2 fp=f3263beabcb27178 -->

**Date**: 2026-12-20
**Task**: Capacitor 9 升级与 Android 17 局域网适配
**Branch**: `dev-v1.3`

### Summary

升级至 Capacitor 9.2.0、AGP 9.4.1 和 Android SDK 37，最低支持 Android 8。支持按需申请局域网权限和从系统设置恢复；Android 17 局域网附件改用应用内流式下载，禁用全局 Cookie 共享并校验文件完整性。同步原生壳规范。Native 30 项测试、Debug 与未签名 Release 构建通过，在 Android 16 和 17 模拟器验证连接、附件下载与重定向 Cookie 隔离。

### Git Commits

| Hash | Message |
|------|---------|
| `657bb8c` | feat(android): upgrade to Capacitor 9 and support Android 17 LAN access |
| `e9eaee9` | docs(trellis): document Android LAN permissions, attachment downloads and cookie isolation |

### Status

[OK] **Completed**


## Session 78: 远程 MCP OAuth 授权与按需续期
<!-- trellis-session: v=2 fp=506b6c9396c0918d -->

**Date**: 2026-12-21
**Task**: 远程 MCP OAuth 授权与按需续期
**Branch**: `dev-v1.3`

### Summary

完成 Web、桌面及 Android MCP OAuth 授权回跳，支持 DCR、预注册客户端、加密凭据和并发续期。同址重新授权保留助手选择，已派发工具不重发。Context7 公网跨源和 Notion 同源联调通过，覆盖真实续期、撤销及隔离。A1–A8 验收通过，根项目 2555 项测试、生产构建及原生测试与构建通过。未测 Windows、macOS 和 Android 实体设备；Android lint 有两项既有翻译错误。

### Git Commits

| Hash | Message |
|------|---------|
| `990d1da` | feat(mcp): support OAuth authorization and automatic token refresh across web and native apps |
| `2fe48d7` | docs(trellis): document MCP OAuth design, security contracts and acceptance results |

### Status

[OK] **Completed**
