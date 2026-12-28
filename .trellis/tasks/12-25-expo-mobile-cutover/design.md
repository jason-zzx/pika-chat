# P5 技术设计：Expo 切替 Capacitor 与双架构发布

> 需求与验收：[prd.md](prd.md) · 实施步骤：[implement.md](implement.md)
> 跨阶段设计：[总任务 design.md](../12-25-expo-mobile/design.md)

## 1. 设计原则

- **不写 Gradle 或 Expo 配置插件。** 分包、签名、R8 和资源压缩全部用现成的配置项与命令行属性完成，`android/` 保持纯生成物。
- **先验证升级，再删除旧工程。** 覆盖安装在 Expo 工程仍位于 `native/mobile-expo/` 时验证，通过后才删 Capacitor。
- **规格只有一处。** Android 契约集中在 `native-expo.md`，`native-shell.md` 只留链接。

## 2. 构建与发布

### 2.1 分包：每种架构构建一次

```bash
./gradlew assembleRelease -PreactNativeArchitectures=<abi> <签名属性>
cp app/build/outputs/apk/release/app-release.apk <目标文件名>
```

2026-12-27 在本机用现有工程和一次性密钥实测：

| 架构 | 耗时 | 体积 | 内容 |
| --- | --- | --- | --- |
| `arm64-v8a` | 96 s | 17.2 MB | 原生库 8.0、dex 4.4、JS 包 2.9 |
| `armeabi-v7a` | 8 s（原生代码已有缓存；干净副本中约 73–88 s） | 16.2 MB | 原生库 7.0，其余相同 |

耗时依赖已有的构建缓存，CI 首次构建会更久。第二次构建时 JS 打包和 R8 都是 `UP-TO-DATE`，只重新处理原生库，所以两次调用几乎不增加时间。

**没有采用 `splits.abi`**：它要改 `app/build.gradle`，在 CNG 下必须写配置插件；而且会同时影响 Debug 构建，还要另外处理模拟器用的 `x86_64`。用属性时，模拟器构建只需换成 `x86_64`。

两个 APK 的 `versionCode` 相同。应用不经过商店分发，用户也可以在两个包之间互相覆盖安装。

### 2.2 签名：AGP 的注入属性

```bash
-Pandroid.injected.signing.store.file=<p12>
-Pandroid.injected.signing.store.password=<密码>
-Pandroid.injected.signing.key.alias=pika-chat
-Pandroid.injected.signing.key.password=<同一密码>
```

- **必须用 `-P` 传入**，不能用 `ORG_GRADLE_PROJECT_android.injected...` 环境变量：`gradlew` 由 `sh` 运行，Ubuntu 的 `dash` 会丢掉名字带点的环境变量（已用 Debian 容器证实）。GitHub 会在日志中遮盖密钥，运行机也是单次使用的。
- 密钥文件缺失或为空时构建直接失败（已实测）。
- **漏传属性时不会失败**，而是用模板自带的调试密钥签名。这样的包一旦发布，老用户无法升级。因此发布流程对每个 APK 执行 `apksigner verify --print-certs`，核对证书 SHA-256：

  `1bab884c49a435a08fe0d890779cd30c43c4228046008eab27729332cdd33195`

  取自 GitHub 上的 v1.3.0 APK。它是公开信息，可以直接写进工作流。

`apksigner` 不在 `PATH` 中，核对步骤按下面的写法取最新的 build-tools（已实测：v1.3.0 通过，一次性密钥和调试密钥签名的包都被拒绝）：

```bash
apksigner="$(ls -d "$ANDROID_HOME"/build-tools/*/ | sort -V | tail -n 1)apksigner"
certs="$("$apksigner" verify --print-certs "$apk")"
grep -q "SHA-256 digest: $CERT_SHA256" <<< "$certs"
```

先存进变量再 `grep`，`apksigner` 自身失败时步骤就会停下。密钥与证书指纹都经 `env:` 传入，脚本里不拼接 `${{ secrets.* }}`。

### 2.3 压缩

在 `expo-build-properties` 中设置：

- `enableMinifyInReleaseBuilds: true`：Expo 模板已默认开启，写明是为了不受模板改动影响。
- `enableShrinkResourcesInReleaseBuilds: true`：新增。
- `useLegacyPackaging: true`：已有。

不关闭 GIF 与 WebP 支持：实测 arm64 包只减少 0.34 MB（2%），体积已经达标。

两处需要在 Release 包上验证：

- **R8 与 P4 功能**：P3 验收用过 Release 包，P4 只用了 Debug 包，所以知识库上传、ZIP 导入、设置中心等还没有经过 R8。若有类被误删，用 `extraProguardRules` 补保留规则。
- **资源压缩**：按名字动态查找的资源可能被误删，重点看 `assets/icons/*.xml` 图标和通知图标。若有误删，在模块的 `res/raw/` 放 `keep.xml`，不关闭整项压缩。

### 2.4 工作流

- `ci.yml` 的 `android`：`install --frozen-lockfile` → `typecheck` → `test` → `run prebuild` → `./gradlew :pika-webview:testDebugUnitTest assembleDebug -PreactNativeArchitectures=arm64-v8a`。Debug 只构建一种架构以缩短时间；Kotlin 单测此前从未进过 CI。
- **类型检查不能依赖根目录的包**：`native/mobile` 的 `tsconfig.json` 引入 `src/global.d.ts`，后者经 `@/lib/schemas/mcp` 引用了 `zod`，而 `android` 任务只安装移动端依赖，会报 16 个错误（已在干净副本中复现）。把 `PikaNativeMcpOAuth.prepare()` 的返回类型直接写成 `{ kind: "desktop"; port: number } | { kind: "android" }` 并删去该导入即可，已验证通过。它与 schema 是否一致仍由 `use-mcp.ts` 的调用处在 Web 类型检查中保证。同一副本中，单测、JS 打包和 prebuild 都不依赖根目录。
- `release.yml` 的 `build-android`：`install` → `run prebuild` → 解码密钥 → 循环构建两种架构、改名、核对证书 → 上传 `android-apk`。
- `cache-dependency-path` 改为 `native/mobile/pnpm-lock.yaml`。
- SDK 58 的 `expo prebuild` 每次都删除并重建 `android/`（只有 `--no-clean` 能关闭），所以不需要 `--clean`；`android/app/build` 里的 APK 也会一起删掉。**不能写成 `prebuild -- --clean`**：pnpm 会原样传递 `--`，Expo 就把 `--clean` 当成项目路径并报错退出（已实测）。
- `release-assets.mjs` 会移动所有非 `.sig` 文件，两个 APK 自动进入发布，无需改动。

## 3. 应用身份与升级

`app.config.ts` 的改动：

| 字段 | 现在 | 改为 |
| --- | --- | --- |
| `name` | `Pika Chat Dev` | `Pika Chat` |
| `scheme` | `pikachatdev` | `pikachat` |
| `android.package` | `io.github.jasonzzx.pikachat.dev` | `io.github.jasonzzx.pikachat` |
| `android.versionCode` | 未设置（1） | 由根 `package.json` 版本计算，先去掉 `-` 之后的预发布后缀 |
| `android.blockedPermissions` | 未设置 | `SYSTEM_ALERT_WINDOW`、`VIBRATE`、`READ_EXTERNAL_STORAGE`、`WRITE_EXTERNAL_STORAGE`（写全名） |

去掉读写存储权限不影响文件功能：它们由 Expo 模板和 `expo-file-system` 声明，但属于运行时权限，应用从未申请过，所以在 Android 8 及以上从来没有生效。选文件走系统选择器和照片选择器，拍照经 `FileProvider` 写入应用缓存；保存在 Android 10 及以上走 MediaStore，Android 8–9 走系统的「保存到」界面，都不需要该权限。

`pikachat` scheme 会被 Expo 注册为外部链接，而应用只有一个路由，所以 `+native-intent.tsx` 对所有外部链接都返回 `null`，否则网页能把应用带到 expo-router 的 404 页。MCP OAuth 回调一直使用正式包名的 scheme，不受影响；`.dev` 包消失后，也不再有两个应用争抢回调的问题。

覆盖安装时沿用的数据：

| 数据 | 旧版写法 | 新版 |
| --- | --- | --- |
| 服务器列表、外观 | `SharedPreferences("pika")` 字符串 | 键名与格式相同 |
| `connected_since` | Long | `PikaPrefs.get` 用 `toString()` 读取，P3 已兼容 |
| `asked_notif` | Boolean | 直接按 Boolean 读取 |
| 登录状态、草稿 | 以 origin 命名的 WebView Profile | Profile 名相同 |
| 通知渠道 | `replies`、`streaming` | ID 相同，用户的渠道设置保留 |

**发布后不能退回旧版**：新版把 `connected_since` 写成字符串，而旧版用 `getLong` 读取会崩溃。发布后出问题只能发新的 Expo 版本修复。发布前则可以直接回退提交。

**升级顺序**：新应用会拒绝没有 `mobileApi` 的服务端并提示升级。README 需要写明先升级服务端。

## 4. 补齐差异

### 4.1 登录页外观

在 `connectToServer` 写入 `pika_embed` 与 `NEXT_LOCALE` 的同一处，若 Profile 中没有 `pika_theme` 就写入 `<mode>:<resolved>:<preset>`，与服务端 `serializeThemeCookie` 的格式一致。

- 外观要用 `readAppearance()` 从存储读取，不能用 `themeRef`：冷启动会立即自动连接，这时 `PikaThemeProvider` 可能还没读完存储，拿到的是默认值。
- `resolved` 在 `system` 模式下取 `Appearance.getColorScheme()`。
- 只在缺少该 Cookie 时写入。登录后由账户偏好接管，P4 的外观同步逻辑不变。
- 顺带合并读写：`getCookie` 只读一次，`pika_embed`、`NEXT_LOCALE`、`pika_theme` 用一次 `setCookies` 写入，仍在健康检查和任何 WebView 挂载之前完成。`ensureMobileEmbedCookie` 只有这一个调用方，随之删除。

### 4.2 启动画面

新增 Expo 官方的 `expo-splash-screen`（`~58.0.16`）及其配置插件：

- 新增 `assets/splash.png`：1024×1024、透明底，由 `src/app/icon.svg` 导出，`#35564A` 圆形底加缩小到 0.8 倍的图案，尾巴不会被圆边切掉。`imageWidth: 160`，与旧版在 Android 12 及以上的图标大小一致。
- 不直接用现有图片：`ic_launcher_foreground.png` 只有 432 px，铺满 288 dp 画布时在高密度屏上要放大约 2.7 倍，而且可见部分是 192 dp，比旧版大；旧工程的 `ic_launcher_round.png` 只有 192 px，更模糊。
- `backgroundColor: "#fafafa"`，`dark.backgroundColor: "#0a0a0a"`。

现在的网格图来自 Expo 模板的默认资源。不装这个包就要自己写配置插件改主题，还要处理深色资源，得不偿失。

### 4.3 不移植第三方 Cookie

旧版的 `setAcceptThirdPartyCookies(true)` 没有对应功能：网页没有 iframe 和社交登录，S3 使用预签名地址。

## 5. 目录替换

- `git rm -r native/mobile` 后，用 `git status --ignored` 确认剩下的只有可重新生成的文件（`node_modules`、`dist`、Gradle 与 Capacitor 输出），再删除整个 `native/mobile/`。目录还在的话，下一步会移成 `native/mobile/mobile-expo`。
- `git mv` 会连同忽略文件一起移动，所以先删掉 `native/mobile-expo/` 下的 `android/`、`.expo/`、`node_modules/` 和 `modules/pika-webview/android/build/`，再 `git mv native/mobile-expo native/mobile`。
- 两个目录深度相同，`../../package.json`、`../../src/*`、`theme-tokens.css` 等相对路径都不用改。
- 移动后重新 `install` 与 `prebuild`：Gradle 与 CMake 缓存含绝对路径，不能沿用，`node_modules` 里也有。
- `package.json` 的 `name` 改为 `pika-chat-mobile`，`version` 改为 `0.0.0`，与其他原生包一致；版本只看根 `package.json`。`modules/pika-webview/android/build.gradle` 中写死的 `1.3.0` 同样改为 `0.0.0`。
- `native/pnpm-workspace.yaml` 去掉 `mobile` 并重新生成锁文件。
- Kotlin 与 TS 中解释旧数据格式的 Capacitor 注释保留，它们说明了为什么要这样读。

## 6. shell-ui 清理

桌面端是唯一剩下的宿主，删除以下 Android 专用内容：

- `host.ts`：`lan-denied`、`openAppSettings`、`setCanGoBack`；`checkServer` 的 `isCurrent` 参数和 `null` 返回值；`desktop` 改为必有。
- `main.ts`：`syncCanGoBack`、`appSettingsButton`、`lan-denied` 分支、非桌面的版本号 `<span>`；相应的 `?.` 与判断。
- `server-menu.ts`、`titlebar.ts` 与 `native/desktop/src/shell-frame.ts`：`desktop?.` 及其后的提前返回。
- `index.html`：viewport 中的 `viewport-fit=cover` 与 `interactive-widget=resizes-content`。
- `i18n.ts`：`lanDeniedTitle`、`lanDeniedBody`、`openAppSettings`（中英文）。
- `style.css`：`.permission-actions`、`.message .btn`、`.footer-version`、`safe-area-inset-*`、`max-width: 420px` 段（桌面窗口最小宽度为 640）。
- `package.json`：只有 `native/mobile` 引用的 `./app` 导出。

**保留** `onBack`（桌面的 `shell-frame.ts` 在用）、`canShellGoBack`（Esc 键在用）和 `style.css` 的 `max-width: 767px` 段：桌面窗口可以缩到 640，这段在桌面端会生效，删掉会改变返回按钮的大小。

`src/` 中 `window.pikaNative` 的可选方法不动，已安装的旧应用还会连接新服务端。

## 7. 规格与文档

- `native-expo.md`：标题、路径、包名改为正式值；去掉「并行迁移」措辞；新增「构建与发布」一节，写入第 2 节的契约和「发布后不能退回旧版」；P4 一节中 `ensureMobileEmbedCookie` 的描述改为合并后的 Cookie 同步，并写明首次连接会写入 `pika_theme`。
- `native-shell.md`：删除 `## Android shell` 整章和 `## Expo Android shell` 占位段，合并为一段说明加链接；`window.pikaNative` 与 MCP OAuth 小节中指向 `RemoteBridge.kt`、`PikaHostPlugin`、`MainActivity` 的内容改为新模块的对应文件；更新 `window.pikaShell`、工作区隔离与发布章节。
- `guides/index.md`：更新两行索引。
- README（中英文）：两个 APK 的选择方法（绝大多数手机选 `arm64-v8a`）、需要的服务端版本、技术栈改为 Expo。

## 8. 风险

| 风险 | 应对 |
| --- | --- |
| R8 或资源压缩误删代码、资源 | Release 包走主流程，覆盖 P4 功能并检查图标 |
| 误用调试密钥发布 | 发布流程核对证书指纹 |
| 覆盖安装丢数据 | 删除旧工程前，先用 GitHub 上的 v1.3.0 APK 实测 |
| 没有 32 位真机 | `armeabi-v7a` 只做静态核对，两个包的 dex 与 JS 相同；发版说明是否提示由用户决定 |
| CI 环境差异（NDK、CMake 下载） | 本机按原命令跑通；推送后再看 GitHub Actions |
