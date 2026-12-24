use serde::{Deserialize, Serialize};
use tauri::window::Color;

/// `#rrggbb`.
#[derive(Clone, Deserialize, Serialize)]
#[serde(try_from = "String")]
pub struct Opaque(String);

impl TryFrom<String> for Opaque {
    type Error = &'static str;

    fn try_from(text: String) -> Result<Self, Self::Error> {
        is_hex(&text).then_some(Self(text)).ok_or("expected #rrggbb")
    }
}

impl From<&Opaque> for Color {
    fn from(color: &Opaque) -> Self {
        color.0.parse().expect("checked in try_from")
    }
}

/// `#rrggbb` or `rgba(r, g, b, a)`.
#[derive(Clone, Deserialize, Serialize)]
#[serde(try_from = "String")]
pub struct Paint(String);

impl TryFrom<String> for Paint {
    type Error = &'static str;

    fn try_from(text: String) -> Result<Self, Self::Error> {
        (is_hex(&text) || is_rgba(&text)).then_some(Self(text)).ok_or("expected #rrggbb or rgba(r, g, b, a)")
    }
}

fn is_hex(text: &str) -> bool {
    text.strip_prefix('#').is_some_and(|hex| hex.len() == 6 && hex.bytes().all(|byte| byte.is_ascii_hexdigit()))
}

fn is_rgba(text: &str) -> bool {
    let Some(channels) = text.strip_prefix("rgba(").and_then(|rest| rest.strip_suffix(')')) else { return false };
    let channels: Vec<_> = channels.split(", ").collect();
    let [red, green, blue, alpha] = channels[..] else { return false };
    [red, green, blue].iter().all(|channel| channel.parse::<u8>().is_ok())
        && alpha.parse::<f32>().is_ok_and(|alpha| (0.0..=1.0).contains(&alpha))
}

/// `DesktopThemeColors` in native/shell-ui/src/host.ts.
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Theme {
    pub is_dark: bool,
    background: Opaque,
    foreground: Paint,
    muted_foreground: Paint,
    popover: Opaque,
    popover_foreground: Paint,
    accent: Paint,
    accent_foreground: Paint,
    border: Paint,
    #[serde(skip_serializing_if = "Option::is_none")]
    titlebar_background: Option<Opaque>,
    #[serde(default)]
    titlebar_borderless: bool,
}

impl Theme {
    /// What the shell shows until a page has reported its colors.
    pub fn fallback(is_dark: bool) -> Self {
        let colors = if is_dark {
            ["#0a0a0a", "#fafafa", "#a3a3a3", "#171717", "#fafafa", "#262626", "#fafafa", "rgba(255, 255, 255, 0.1)"]
        } else {
            ["#fafafa", "#0a0a0a", "#737373", "#ffffff", "#0a0a0a", "#f5f5f5", "#0a0a0a", "#e5e5e5"]
        };
        let [background, foreground, muted, popover, popover_foreground, accent, accent_foreground, border] =
            colors.map(str::to_owned);
        Self {
            is_dark,
            background: Opaque(background),
            foreground: Paint(foreground),
            muted_foreground: Paint(muted),
            popover: Opaque(popover),
            popover_foreground: Paint(popover_foreground),
            accent: Paint(accent),
            accent_foreground: Paint(accent_foreground),
            border: Paint(border),
            titlebar_background: None,
            titlebar_borderless: false,
        }
    }

    pub fn background(&self) -> Color {
        (&self.background).into()
    }

    pub fn window_background(&self) -> Color {
        self.titlebar_background.as_ref().unwrap_or(&self.background).into()
    }
}

#[derive(Clone, Copy, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Light,
    Dark,
    #[default]
    System,
}

impl Mode {
    pub fn name(self) -> &'static str {
        match self {
            Self::Light => "light",
            Self::Dark => "dark",
            Self::System => "system",
        }
    }
}

/// The last server's choice of theme, which the shell pages mirror.
#[derive(Clone, PartialEq, Deserialize, Serialize)]
pub struct Appearance {
    pub mode: Mode,
    pub preset: String,
}

impl Default for Appearance {
    fn default() -> Self {
        Self { mode: Mode::System, preset: "default".into() }
    }
}

impl Appearance {
    fn is_valid(&self) -> bool {
        (1..=32).contains(&self.preset.len())
            && self.preset.bytes().all(|byte| matches!(byte, b'a'..=b'z' | b'0'..=b'9' | b'-'))
    }
}

/// `PageTheme` in native/shell-ui/src/page-theme.ts. Before the web app has written its cookie there is no mode.
#[derive(Deserialize)]
pub struct PageTheme {
    #[serde(flatten)]
    pub colors: Theme,
    mode: Option<Mode>,
    preset: String,
}

impl PageTheme {
    pub fn appearance(&self) -> Option<Appearance> {
        Some(Appearance { mode: self.mode?, preset: self.preset.clone() }).filter(Appearance::is_valid)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paints_are_hex_or_rgba() {
        let accepts = |text: &str| Paint::try_from(text.to_owned()).is_ok();
        assert!(accepts("#1a2B3c"));
        assert!(accepts("rgba(255, 0, 12, 0.125)"));
        assert!(!accepts("#fff"));
        assert!(!accepts("rgba(256, 0, 0, 1)"));
        assert!(!accepts("rgba(0, 0, 0, 1.5)"));
        assert!(!accepts("red; background: url(x)"));
    }

    #[test]
    fn page_theme_reads_the_web_apps_report() {
        let mut report = serde_json::to_value(Theme::fallback(true)).unwrap();
        report["preset"] = "ocean-2".into();
        report["mode"] = "dark".into();
        let theme: PageTheme = serde_json::from_value(report.clone()).unwrap();
        assert!(theme.appearance() == Some(Appearance { mode: Mode::Dark, preset: "ocean-2".into() }));

        report["preset"] = "../x".into();
        assert!(serde_json::from_value::<PageTheme>(report.clone()).unwrap().appearance().is_none());
        report.as_object_mut().unwrap().remove("mode");
        assert!(serde_json::from_value::<PageTheme>(report).unwrap().appearance().is_none());
    }
}
