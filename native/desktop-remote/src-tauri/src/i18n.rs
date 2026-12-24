//! The texts of the shell itself: its menus, notifications and dialogs. The pages bring their own.

use std::sync::LazyLock;

use crate::shell::APP_NAME;

pub struct Strings {
    pub show: String,
    pub hide: String,
    /// What the desktop calls the global shortcut when it asks the user about it.
    #[cfg(target_os = "linux")]
    pub hotkey: String,
    /// As in native/shell-ui.
    pub this_computer: &'static str,
    pub switch_server: &'static str,
    pub servers: &'static str,
    pub check_for_updates: &'static str,
    pub open_dev_tools: &'static str,
    pub open_log: &'static str,
    pub quit: &'static str,
    /// As in the web app (`Chat.Notification`).
    pub reply_finished: &'static str,
    pub reply_failed: &'static str,
    pub approval_needed: &'static str,
    /// What the browser shows at the end.
    pub signed_in: String,
    /// These take a version. As in the Electron version (native/desktop/src/i18n.ts).
    pub up_to_date: fn(&str) -> String,
    pub update_downloading: fn(&str) -> String,
    pub update_ready: fn(&str) -> String,
    pub update_error: &'static str,
    pub restart_install: &'static str,
    pub later: &'static str,
    pub download: &'static str,
    pub ok: &'static str,
    #[cfg(target_os = "macos")]
    pub menu_bar: MenuBar,
}

#[cfg(target_os = "macos")]
pub struct MenuBar {
    pub file: &'static str,
    pub edit: &'static str,
    pub view: &'static str,
    pub window: &'static str,
    pub back: &'static str,
    pub reload: &'static str,
    pub zoom_in: &'static str,
    pub zoom_out: &'static str,
    pub reset_zoom: &'static str,
}

const EN: fn() -> Strings = || Strings {
    show: format!("Show {APP_NAME}"),
    hide: format!("Hide {APP_NAME}"),
    #[cfg(target_os = "linux")]
    hotkey: format!("Show or hide {APP_NAME}"),
    this_computer: "This computer",
    switch_server: "Switch server",
    servers: "Servers…",
    check_for_updates: "Check for Updates…",
    open_dev_tools: "Open Developer Tools",
    open_log: "Open Desktop Log",
    quit: "Quit",
    reply_finished: "Reply finished",
    reply_failed: "Reply failed",
    approval_needed: "An MCP tool is waiting for your approval",
    signed_in: format!("Return to {APP_NAME} to see the authorization result. You can close this tab."),
    up_to_date: |version| format!("{APP_NAME} {version} is up to date."),
    update_downloading: |version| format!("Version {version} is available and is being downloaded."),
    update_ready: |version| format!("Version {version} is ready to install."),
    update_error: "The update could not be completed. You can download the latest version from the releases page.",
    restart_install: "Restart and install",
    later: "Later",
    download: "Download",
    ok: "OK",
    #[cfg(target_os = "macos")]
    menu_bar: MenuBar {
        file: "File",
        edit: "Edit",
        view: "View",
        window: "Window",
        back: "Back",
        reload: "Reload",
        zoom_in: "Zoom In",
        zoom_out: "Zoom Out",
        reset_zoom: "Actual Size",
    },
};

const ZH_CN: fn() -> Strings = || Strings {
    show: format!("显示 {APP_NAME}"),
    hide: format!("隐藏 {APP_NAME}"),
    #[cfg(target_os = "linux")]
    hotkey: format!("显示或隐藏 {APP_NAME}"),
    this_computer: "此电脑",
    switch_server: "切换服务器",
    servers: "服务器…",
    check_for_updates: "检查更新…",
    open_dev_tools: "打开开发者工具",
    open_log: "打开桌面日志",
    quit: "退出",
    reply_finished: "回复已完成",
    reply_failed: "回复失败",
    approval_needed: "有 MCP 工具等待你确认",
    signed_in: format!("请返回 {APP_NAME} 查看授权结果。你可以关闭此标签页。"),
    up_to_date: |version| format!("{APP_NAME} {version} 已是最新版本。"),
    update_downloading: |version| format!("发现新版本 {version}，正在下载。"),
    update_ready: |version| format!("新版本 {version} 已准备好安装。"),
    update_error: "更新未能完成。你可以前往发布页面下载最新版本。",
    restart_install: "重启并安装",
    later: "稍后",
    download: "下载",
    ok: "确定",
    #[cfg(target_os = "macos")]
    menu_bar: MenuBar {
        file: "文件",
        edit: "编辑",
        view: "视图",
        window: "窗口",
        back: "返回",
        reload: "重新加载",
        zoom_in: "放大",
        zoom_out: "缩小",
        reset_zoom: "实际大小",
    },
};

pub static STRINGS: LazyLock<Strings> = LazyLock::new(|| {
    let is_chinese = sys_locale::get_locale().is_some_and(|locale| locale.to_lowercase().starts_with("zh"));
    if is_chinese { ZH_CN() } else { EN() }
});
