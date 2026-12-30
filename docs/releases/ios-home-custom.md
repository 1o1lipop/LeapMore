# iOS 首页改版说明（基于上游 LeapMore 0.2.2 / 0.2.3）

本仓库包含一个针对 **iOS 前端** 的非官方改版分支 `v18-map023`。改动说明如下，方便对照上游与追溯来源。

## 来源与许可

- 上游项目：[MiRaToo/LeapMore](https://github.com/MiRaToo/LeapMore)，许可证 **GNU GPL v3.0（GPL-3.0-only）**。
- 前端基线：上游 `v0.2.2`（commit `f22b7a1`）。
- 地图渲染优化：移植自上游 `v0.2.3`（commit `a7abd25`、`e44ad70`）的瓦片层与手势优化。
- 本改版同为 **GPL-3.0-only** 衍生作品，保留原 `LICENSE` 与作者版权声明；本改版非官方版本，与上游作者及零跑汽车均无隶属关系，未修改任何后端服务。
- 改动范围仅限 iOS 前端代码与前端版本号；未改动 Android、鸿蒙，也未重新编译 iOS 原生二进制。

## 改动约定

- **深浅主题同步验证**：任何前端样式 / UI 改动（含卡片材质、边缘羽化、配色与布局）交付前，必须同时在浅色与深色模式下实际渲染并核对计算样式、截图与边缘像素，确认两套主题表现一致、无硬边或遗漏变量后才可出包，禁止只复核单一主题。

## 版本号与安装包

| 项目 | 值 |
|---|---|
| 应用内版本（`app/package.json`、`leapmore-build.json`） | `0.2.4` / Build `58` |
| IPA 原生底包 | 官方 `v0.2.2` iOS 安装包（原生 `Info.plist`：`0.2.2` / `39`） |
| 打包方式 | 不重编原生，只替换 `Payload/App.app/public` 前端资源 |
| 产物命名 | `LeapMore-v0.2.4-ios-home-v32.ipa` / `.zip` |
| 安装包下载 | [GitHub Releases · ios-home-v32](https://github.com/1o1lipop/LeapMore/releases/tag/ios-home-v32)（`.ipa` 与 `.zip` 内容相同） |

> 说明：应用内版本号对齐上游 0.2.4（对应已移植的充电显示修复）；原生二进制与签名保持官方 0.2.2 底包不变，因此系统设置中看到的原生版本仍为 0.2.2，上游 0.2.4 依赖原生的配对增强未包含在本包内。

### 版本命名与同步节奏（自 v31 起）

- 已正式同步到 GitHub 并发布 Release 的版本使用整数序号：`v31`、`v32`、`v33`……，产物命名为 `LeapMore-<应用内版本>-ios-home-vN.ipa` / `.zip`（当前 `LeapMore-v0.2.4-ios-home-v32.ipa`）。
- 在用户明确确认同步之前，对当前正式版本的每次本地修改或新增按 `v32-1`、`v32-2`、`v32-3`…… 命名（产物 `LeapMore-v0.2.4-ios-home-v32-1.ipa` 等）；**只生成 `/workspace/` 下的本地安装包，不推送 GitHub、不发布 Release、不更新公开的下载链接与版本表**。
- 用户确认同步时，才将这一批本地迭代合并为一个正式新版本并递增整数序号（v32 之后下一次同步为 `v33`），推送代码、发布对应 Release 并更新文档；之后新的本地迭代从 `v33-1` 开始。
- 应用内 `buildNumber` 可随每次本地改动递增以免缓存混淆，但与公开版本号的整数递增解耦。

### 本地迭代记录

| 本地版本 | Build | 同步状态 | 内容 | 依据 |
|---|---|---|---|---|
| `v31-1` | 57 | 已随 v32 同步 | 从上游 `v0.2.4`（`d3b11c2`）仅移植充电管理修复：`.uc-reading,.uc-metrics` 改为 `grid-template-columns: 1fr 1fr`、`max-width: clamp(220px,66vw,264px)`，避免电量 100% 时百分号与纯电续航数值重叠；`tests/browser-ui-refresh.mjs` 增加 320/375/430/390px 宽度下间距 ≥12px 断言 | 上游 `app/src/features/vehicle/charge.css` |
| `v32-1` | 59 | **未同步** | 消除首次打开 App 在黑色启动页后闪现约 2 帧白底的问题：`index.html` 增加同步内联脚本与样式，在外部 CSS/JS 加载前按 `localStorage['leapmore.theme']` 与系统深色偏好立即设置 `data-theme`、首屏底色（深色 `#13191f` / 浅色 `#ffffff`）及 `theme-color`，同时保留小组件窗口透明规则 | 用户录屏复现 |
| `v32-2` | 60 | **未同步** | 深色模式下温控页座舱背景与主背景 `#2c3743` 过渡生硬：`two-row-dark.webp` 四周由亮灰蓝平滑羽化至 `#2c3743`（左右 16%、上下 13% 距离带，中心座椅与方向盘细节不变），同时加深色专属 `.cabin-stage::before` 遮罩渐隐带（左右 20%、上下 14%）与 `opacity: .88`；浅色模式不变 | 用户截图反馈（含 v32-1 闪白修复） |
| `v32-3` | 61 | **未同步** | 温控页目标温度下方新增「空调风量」滑块：`ClimateControls` 放开 `manualFan` 门槛，所有具备有效风量范围（`fan.min < fan.max`）的车型均显示 `FanSlider`，取值为车况上报的风量档位，调整后随空调设置指令 170 一并下发 `windlevel`；同步更新 `browser-features.mjs` 多车型/尺寸断言，矮屏允许滚动容纳新增行。逐页复核深色模式其他页面，无同类图片硬边（三排深色座舱图上游已自带暗角羽化） | 用户需求 + 深色页复核 |
| `v32-4` | 62 | **未同步** | 浅色模式下首次打开 App 的闪黑缓解：`index.html` 初始 `color-scheme` 由 `light dark` 改为 `light`，内联脚本同步设置 `meta[name=color-scheme]` 为当前主题对应的 `light` / `dark`，内联样式加入 `color-scheme:only light`（深色 `dark`），避免 iOS 系统深色 + App 浅色时 WKWebView 在外部 CSS 加载前按系统深色绘制默认黑底 | 用户录屏复现 |
| `v32-5` | 63 | **未同步** | 经逐帧核对录屏确认浅色启动黑帧来自原生 `LaunchScreen.storyboardc` 中铺满屏幕的 `Splash` 启动图（黑底绿色 L+ 标志），与前端主题无关；按用户授权对 `Payload/App.app/Info.plist` 做最小改动：移除 `UILaunchStoryboardName`，改用 iOS 14+ `UILaunchScreen = {}` 系统默认启动背景（浅色为白、深色为黑），并移除已无引用的 `Base.lproj/LaunchScreen.storyboardc/` 三个 nib 文件。随后用 `ldid -w -S<原 entitlements>` 对主 bundle 做浅层 ad-hoc 重签（`flags=0x2`，与原包一致），重建 `_CodeSignature/CodeResources` 并核对 CodeDirectory 的 Info.plist / CodeResources / entitlements 槽位哈希全部匹配。不重编原生代码，Mach-O 代码段与子 bundle（Frameworks / LeapWidget）逐字节未变 | 用户录屏复现 + 逐帧验证 + 用户授权重签 |

| `v32-6` | 64 | **未同步** | 首页与大号组件的地图细节优化：① 图标模式（`.vehicle-surfaces[data-icons]`）下 `.tile-actions` 由 `justify-content:center` 改为 `flex-end`，「鸣笛寻车 / 驻车照片」圆按钮靠右下角对齐，不再压在地图中央；② 首页 `.map-pin` 定位圆标由 `54px` + `35px` 图标缩至 `42px` + `27px`（小屏 `46/32` → `36/24`）；③ `widgetMapSnapshot` 改用 2 倍像素密度画布 `640×504`（保持锚点比例 `0.74/0.60` 与原生裁剪公式一致），高德瓦片升 zoom 17、Apple MapKit 请求 `zoom:17, 1024×672` 并按 `options.scale=2` 原分辨率绘制，结束烤入的蓝点半径按 2x 画布缩至 `34/20/14`（视觉约缩小 30%），JPEG 质量 `.92`，`widgetMapRevision` 4→5 以刷新旧缓存 | 用户截图反馈 |
| `v32-7` | 65 | **未同步** | 地图与定位标二次微调：① `widgetMapSnapshot` 画布升至 3 倍密度 `960×756`，两条地图源同时升 zoom 18（高德 `density=3/4` 绘制 `192px` 瓦片、Apple MapKit `zoom:18, 1152×768` 按 `options.scale=2` 以 `density=3/2` 绘制），保持 v32-6 各自的地理框与 `0.74/0.60` 锚点不变，源像素密度更高；烤入蓝点半径由 `34/20/14`（2x）缩至 `36/21/14`（3x，视觉约再小 30%），`widgetMapRevision` 5→6；② 首页 `.map-pin` 再缩至 `34px` + `22px`（≤380px 为 `30px` + `19px`），App 内组件预览 `.widget-map .map-pin` 缩至 `28px` + `20px`；③ 首页底部四列里程条 `.mileage-cell` 改为 `align-items:center; text-align:center` 并对后续列改用对称 `padding-inline:5px`（≤359px 为 `3px`），文字与数值在各自列内居中 | 用户截图反馈 |
| `v32-8` | 66 | **未同步** | 「车辆位置」详情页地图中心蓝色车标缩小：`.location-page .amap-car` 保留 `44×44` 点击热区，改为透明按钮，可见圆标由 `::before` 绘制并缩至 `34×34`、白边 `2.5→2px`、蓝色光晕 `10/11→7/8px`；`AmapView.tsx` 中 `mapWindow` 车标图标由 `24→18px`，中心对齐不变 | 用户截图反馈 |
| `v32-9` | 67 | **未同步** | 「车辆位置」页蓝色车标再缩一档：可见圆标 `34→28×28px`、白边 `2→1.5px`、光晕 `7/8→5/6px`，车标 SVG `18→15px`；`44×44` 点击热区与居中不变 | 用户反馈仍偏大 |
| `v32-10` | 68 | **未同步** | 修正「车辆位置」页车标在 iOS WebKit 中与圆标不同心：可见圆标与 SVG 同用 `position:absolute; inset:0; margin:auto` 在 `44×44` 按钮内居中（取消 `translate(-50%,-50%)` 与按钮网格内容盒的差异），并对按钮设 `line-height:0; font-size:0`、对 SVG 设 `display:block`；尺寸与 v32-9 一致 | 用户反馈图标不在圆圈正中间 |
| `v32-11` | 69 | **未同步** | ① `carFill` 车形上窄下重，白色像素重心较 viewBox 中心低约 1pt、偏左约 0.5pt（几何中心已重合但视觉偏心），给「车辆位置」页车标 SVG 加 `transform: translate(.5px, -1px)` 光学补偿，实测重心偏差降至 0.05pt；同步放宽 `browser-features.mjs` 图标中心容差至 `<2px`；② 图标模式 `.vehicle-surfaces[data-icons] .tile-actions` 改回 `justify-content:center`，仅地图卡片 `.map-card > .tile-actions` 保持 `flex-end`，使「车内空调」卡片下方「预设 / 座椅」两个圆按钮左右等距居中（各 36.3px），地图「鸣笛寻车」仍靠右下 | 用户截图反馈 + 截图像素核对 |

| `v32-12` | 70 | **未同步** | 冷启动提速：全局 `<PublishWidget />` 的 3 倍密度大号组件地图快照改为延后生成。`Widgets.tsx` 新增 `useColdStartMapReady(defer)`：以模块加载时刻 `coldStartStamp` 为起点，经 `requestAnimationFrame` 等首帧绘制后再等待 `coldStartMapDelay=1800ms` 才放行地图查询；`useWidgetSummary` 增加 `deferColdStartMap` 参数，仅 `PublishWidget` 传 `true`，`WidgetPreview` 不延迟。冷启动先立即发布不含 `mapImage` 的完整车况摘要（原生组件显示「在 App 中查看」占位），约 1.8 秒后再生成 3x 地图并补发，避免 `MKMapSnapshotter`（2304×1536、`userInitiated`）和 30 张 zoom-18 瓦片与首页首屏争抢资源 | 用户反馈冷启动闪黑偶发偏长、首页加载变慢 |

| `v32-13` | 71 | **未同步** | 欢迎弹窗标题「欢迎使用 LeapMore」右侧红框处增加「修改版」小徽章：`Sheet` 新增可选 `titleBadge`，仅 `/welcome` 欢迎弹窗传入（协议页不显示）；`.welcome-sheet h2` 改为 flex 对齐、`.sheet-badge` 用 `12px` 字号 + `rgba(var(--accent-rgb),.12)` 底色与强调色描边，浅深主题自动适配 | 用户截图标注 |
| `v32-14` | 72 | **未同步** | 「修改版」徽章改为橙色系：浅色 `#b45309` 文字 + `--warning-surface`（`#fff0d4`）底色 + `rgba(255,166,0,.4)` 描边，深色 `#ffc266` 文字 + `--warning-surface`（`#493514`）底色 + `rgba(255,166,0,.45)` 描边；尺寸与位置不变 | 用户要求「弄成橙色的」 |
| `v32-15` | 72 | **未同步** | 原生展示版本号与本地构建对齐：主 App 与 `LeapWidget.appex` 的 `Info.plist` 中 `CFBundleShortVersionString` 由官方 `0.2.2` 改为 `0.2.4`、`CFBundleVersion` 由 `39` 改为 `72`（与 `app/package.json` 及 `leapmore-build.json` 一致）。因 `Info.plist` 受签名保护，先对 Widget 扩展做浅层 ad-hoc 重签，再重签主 App 使主包 `CodeResources` 记录到扩展新签名；其余原生资源（`Assets.car`、Mach-O 代码段）未动 | 用户发现安装确认页仍显示 0.2.2 |
| `v32-16` | 73 | **未同步** | 首页快捷按钮图标稳定化：① `controls.tsx` 的 `windows.unknown.icon` 由 `sideWindowOpen`（开窗样式）改为 `sideWindow`（与 `closed` 一致），车况未到达→已关时车窗图标不再从「开窗」跳成「关窗」；真实未关（`open`）仍显示 `sideWindowOpen`，安全与指令逻辑未变。② `home.css` 为 `.hero-actions .act .circ svg` 加 `display:block; transform:translateZ(0); backface-visibility:hidden`，把五个快捷图标固定在独立合成层，避免车况刷新时 iOS WebKit 重新光栅化引起的亚像素抖动；`App` 与 Widget 的 `CFBundleVersion` 同步升至 73 | 用户视频反馈后备箱图标抖动、车窗图标变化 |
| `v32-18` | 75 | **未同步** | 充电统计条数字滚动换行错位修复：① `records.css` 移除上游 `[data-charging] .dm-value { white-space:normal; max-width:100% }` 换行规则，改为固定四列网格 `minmax(92px,1fr) minmax(50px,.62fr) minmax(58px,.72fr) minmax(94px,1.18fr)`（≤374px 仍沿用既有 2×2 网格），首末大字号读数加 `white-space:nowrap`、标签锁定单行。② `data-motion.css` 为 `.dm-rolls` 加 `white-space:nowrap`，滚动数字层不再被列宽折成上下两行。行程统计条保持回退后的 v32-16 原样；`App` 与 Widget `CFBundleVersion` 同步升至 75（Build 74 用于已回退的 v32-17） | 用户视频反馈「累计用时和预估电费下面数字跳动错位」 |
| `v32-19` | 76 | **未同步** | 首页胎压卡与车辆控制卡底色彻底统一：`surfaces.css` 新增 `--tile-surface`（浅色 `#f4f8fa→#f1f6f8→#f2f7f9`、深色 `#252f3b→#202a34→#222c37`，取自车辆控制卡实测合成色），将 `.home-entries > :is(.entry, .home-mileage)` 从半透明玻璃组移出，改用不透明 `--tile-surface` 并关闭 `backdrop-filter`，`home.css` 总里程条同步；消除毛玻璃随页面 wash 采样造成的细微色差，充电管理卡绿色波形保留；`App` 与 Widget `CFBundleVersion` 同步升至 76 | 用户反馈「胎压信息卡片底色和车辆控制底色还是不太一样」，要求相同 |
| `v32-20` | 77 | **未同步** | 首页总里程条与胎压卡对齐：① `home.css` 去掉 `.home-entries .home-mileage` 的 `column-gap`（含 ≤359px 断点），四列等宽与分隔线重合，每格标签与读数精确居中于各自方格（此前因 gap 整体偏左约 4px）。② `Home.tsx` 胎压俯视车 SVG 加 `preserveAspectRatio="none"`，四轮外移至 `x=0/49.5`、纵向对齐上下读数行；`home.css` 中列 30px→68px、图标 28×58→68×66，四角读数向中列做对应位移（主档 `±9.5px`，矮屏/小屏按比例），使每个车轮落在对应胎压数值正中且不与车身重叠；`App` 与 Widget `CFBundleVersion` 同步升至 77（其中总里程条去 horizontal gap 已在 v32-21 按用户上次选择回退，胎压车横向拉伸亦已撤销） | 用户两张截图：「图一居中显示在方格内」「图二将车辆变大一点每个车轮对应到数字正中」 |
| `v32-45` | 102 | **未同步** | 收短遮阳帘三条横纹至官网比例：`Icon.tsx` 的 `roofShade` / `roofShadeOpen` 横纹由 `5.4u` 收至 `4.9u`、横纹线宽单独设 `1.4`（框体与斜翼仍为 `1.55`）、三条中心 y 改为 `9.4 / 12.4 / 15.4`，帘框由 `10.4×16` 微调至 `11×16`（斜翼起点 `6.5 / 17.5`），同高归一化实测横纹/框外宽 `0.481` 对齐官网 `0.509`（上一版 `0.574` 偏长）；`App` 与 Widget `CFBundleVersion` 同步升至 102 | 用户反馈遮阳帘三条横杠偏长，要求再对比 |
| `v32-44` | 101 | **未同步** | 按零跑官网重绘遮阳帘图标（`Icon.tsx` 的 `roofShade` / `roofShadeOpen`）：帘框由 `11×14.4 / rx3.3` 改为 `10.4×16 / rx3.2` 的窄长拱顶轮廓（宽高比 0.65 对齐官网），三条横纹改 `5.4u` 宽并按 `3.3u` 等距排布，两侧斜翼由 `2.1×2.2` 加长至 `2.8×3.3` 并上移至框高 31% 处、约 45° 外展；为避免窄框下相对线条过粗，遮阳帘 `<g stroke-width="1.55">` 微调线宽，其余四图标仍为 1.65。`App` 与 Widget `CFBundleVersion` 同步升至 101 | 用户反馈遮阳帘绘制不像官网，要求重绘 |
| `v32-43` | 100 | **未同步** | 按零跑官网重绘首页「解锁」「上锁」两枚锁形图标及通用 `lock` / `unlock`（`Icon.tsx` 共用 `padlockBody` + `padlockClosed` / `padlockOpen`）：锁体由 15×10 偏扁圆角矩形改为 13.1×9.5、圆角 1.7 的方挺轮廓（宽高比 1.38 对齐官网 1.35），锁孔改实心短竖胶囊 1.2×1.9 以免统一描边下糊成圆点；上锁锁梁居中窄半圆、解锁锁梁偏右且末端向右下弯出开口；与 v32-42 后备箱/车窗/遮阳帘同用 1.65 线宽与 `currentColor`，首页五按钮统一 23px 尺寸排放。`App` 与 Widget `CFBundleVersion` 同步升至 100 | 用户图一现有图标与图二零跑官网对照，要求与后备箱/车窗/遮阳帘风格统一、不扁 |
| `v32-42` | 99 | **未同步** | 按零跑官网重绘首页「后备箱」「车窗」「遮阳帘」三枚快捷功能图标及各自状态变体（`Icon.tsx`）：`tailgate` 改为上横线带右上抬门沿、斜向下折角接圆角竖线与锁扣圆环、左下短横穿圆环；`sideWindow` 改为左斜顶车身轮廓 + 贯穿腰线 + 右下方圆头小横点，`sideWindowVent/Half/Full/Open` 按同一窗框表达玻璃开度；`roofShade` 改为圆角竖向帘框 + 三条居中横纹 + 左右对称外展小斜翼，`roofShadeOpen` 收起横纹移至上方；浅/深主题统一走 `currentColor`。`App` 与 Widget `CFBundleVersion` 同步升至 99 | 用户图一现有图标与图二零跑官网对照 |
| `v32-41` | 98 | **未同步** | 全局统一四处空调预设图标来源，补齐首页「车内空调 → 预设」弹层的图标替换：`climatePresets.ts` 预设表第二项图标名由 `flame`（极速升温）、`wind`（风挡除霜）改为官网重绘后的 `sun`、`windshieldHeat`，`climatePresetIcon()` 收敛为直接返回预设表图标名；`HomeClimate.tsx`（首页预设弹层）、`controls.tsx`（启用预设确认弹窗）、`QuickControls.tsx`（快捷方式图标设置）全部改走 `climatePresetIcon()`，与 `pages.tsx` 空调页常用控制、`PreparationPresets.tsx` 一键备车预设共用同一数据源，全局不再有绕过映射直接取 `p[1]` 的位置。`App` 与 Widget `CFBundleVersion` 同步升至 98 | 用户截图反馈首页「车内空调」第一个功能按钮（预设）弹出层内图标未替换 + 全局引用排查 |
| `v32-40` | 97 | **未同步** | 按官网对照精修 v32-39 重绘的「极速降温」与「快速除味」两图标（`Icon.tsx`，空调电源三叶、极速升温、风挡除霜保持 v32-39 不变）：① `snow` 的 `snowBranches` 旋转角度由 `0/60/120` 扩至 `0/60/120/180/240/300`，补齐下半三条臂的 V 形末端分叉，使六条臂全部对称带叉，并按官网比例将 V 翼收至 `M10.1 4.5 12 6.6 13.9 4.5`、线宽 `1.9→1.5`；② `whirl` 按官网重排左侧三颗不等大灰点（`r=.8/.5/1.25`）与右侧上下两条带卷钩风线（上小钩、下大钩，线宽 `1.8`），替换原先偏粗的大钩与偏小灰点。浅/深与 `currentColor` 自适应。`App` 与 Widget `CFBundleVersion` 同步升至 97 | 用户反馈「重绘后极速降温和快速除味和零跑汽车官网的不太一样」+ 官网图二放大轮廓比对 |
| `v32-39` | 96 | **未同步** | 按零跑官网样式重绘空调页 `.climate-quick` 中「空调」开关之后的四个功能按钮图标（`Icon.tsx`，第一个空调电源 `climateFan` 三叶图标保持不动）：① `snow` 极速降温由三条简单交叉线改为六臂雪花（三条过中心直径 + 0°/60°/120° 旋转的对称 V 形末端分叉 `snowBranches`）；② `sun` 极速升温由空心圆改为实心圆 `r=3.3` + 8 条放射短线；③ `whirl` 快速除味由双螺旋改为左侧三颗渐透明灰点 + 右侧两条带向下回钩的水平风线；④ `windshieldHeat` 风挡除霜由闭合梯形改为底部开口的风挡轮廓（上沿微拱、两侧向下收窄）+ 三条伸出下沿的波浪线。四个图标同步作用于空调页常用控制、手动模式与一键备车预设；浅/深与 `currentColor` 自适应。`App` 与 Widget `CFBundleVersion` 同步升至 96 | 用户两张图：「车内空调下方的功能按钮图标我想让你帮我重绘制下，目前不太好看。第一个空调开关图标不要动。图一现在的样子，图二是零跑汽车官网的」 |
| `v32-38` | 95 | **未同步** | 扇形进度条适度放大，取 v32-37 的 22px 与 v32-36 的 28px 之间的中间尺寸：`fanArcRadius` 8.2→8.8、`strokeWidth` 2.8→3、图标容器与 SVG 22px→25px（≤359px 20px→22px）、中央数字 9.5px→10px（≤359px 保持 9px）；实际墨迹直径约 21.5px，比上一版放大约 22%，仍与「预设 / 座椅」图标协调且不贴满圆钮；9 档线性填充与弹层刻度保持 v32-37 不变（弧总长 `36.861px`，2 档 `8.191px`）。`App` 与 Widget `CFBundleVersion` 同步升至 95 | 用户反馈「扇形再大一点我看看」 |
| `v32-37` | 94 | **未同步** | 两项调整：① 扇形进度条缩小并与同排「预设 / 座椅」图标统一视觉大小：`fanArcRadius` 9.4→8.2、`strokeWidth` 3.2→2.8，图标容器与 SVG 28px→22px（≤359px 25px→20px），中央数字 10px→9.5px（≤359px 9px）；实测同排三个 SVG 为 `20×20 / 20×20 / 22×22`，扇形实际墨迹直径约 17.6px 与相邻图标一致，不再贴满圆钮。② 风量档位缺省统一为 **9 档**：`cabin.ts` 的 `validClimate`、`climateFanLevel`，`HomeClimate.tsx`、`pages.tsx`、`PreparationPresets.tsx` 五处缺省由 `{min:1,max:7}` 改为 `{min:1,max:9}`（与 `cabinLimits` 允许的 1–9 及空调详情页 1–9 刻度一致；车辆下发 `hvac.fan` 时仍以车辆配置为准，如演示 B10 为 1–5 档）。弧线填充按 `(level - min + 1)/(max - min + 1)` 随当前档位线性增长，1–9 档实测 `3.816 / 7.632 / 11.449 / 15.265 / 19.082 / 22.898 / 26.715 / 30.531 / 34.348`（弧总长 `34.348`，9 档恰好满弧），弹层刻度亦显示 1–9 且与滑条位置对齐。`App` 与 Widget `CFBundleVersion` 同步升至 94 | 用户附图反馈：「扇形是不是可以适当缩小点和旁边两个按钮统一大小？对了，目前有9档风量，进度条填充要正确」 |
| `v32-36` | 93 | **未同步** | 首页风量按钮去掉三片扇叶，改为**中央档位数字 + 外侧 240° 扇形进度条**：`FanLevelIcon` 移除 `fanRingBlade` 三叶路径，改绘以 12,12 为圆心、半径 9.4、从 150° 顺时针扫过 240°（下方留 120° 缺口）的圆角弧，底轨 `strokeOpacity=".17"`，填充弧用 `stroke-dasharray: var(--fan-arc-fill)`，长度按 `(level - min + 1)/(max - min + 1)` 随档位递增（1–7 档实测 `5.625 / 11.25 / 16.875 / 22.5 / 28.125 / 33.75 / 39.375`，满档恰好填满整段弧）；保留中央 10px 档位数字（top 52% 视觉居中），以 `currentColor` 继承浅/深主题与 `data-on` 高亮色；弹层进度条、长按拖动与首页固定/下拉阻尼均不变。`App` 与 Widget `CFBundleVersion` 同步升至 93 | 用户附图反馈：「还是去掉点扇叶吧，保留中间数字，数字外上边用扇形进度条式代替。进度条跟随风量档位填充颜色」 |
| `v32-35` | 92 | **未同步** | 两项修复：① 首页长按轻微上移固定：根因是 `.home` 的 `min-height` 按 `--app-height - nav-bottom - nav-bar-height - 4px` 计算，加上 `.with-nav .app-view` 的 `padding-bottom: calc(76px + var(--nav-bottom))` 后比视口多出 8px（393×852 实测 `scrollHeight=860` / `clientHeight=852`），长按后轻微上滑触发原生滚动并停在 `scrollTop=8`，整页上移 8px 且下拉刷新失效。`home.css` 将 `.home` min-height 减量由 4px 改为 12px 消除该 8px 溢出（总里程条 `1fr` 吸收余量，底部空间利用不变）；`usePageScroll.ts` 为 `/home` 增加 `pinned`：在 `scroll` 事件中将 `scrollTop` 钳回 0，并在非横向 `touchmove` 中 `preventDefault()` 抑制原生 UIScrollView 平移，仅保留 `--page-pull` 驱动的阻尼下拉刷新（320×568 / 375×667 / 393×852 / 430×932 长按上滑后 `scrollTop` 均为 0，下拉阻尼 `15.32px` 与刷新触发保持正常）。② 风量图标叶片美观度重做：`FanLevelIcon` 改为复用空调开关同一片三叶轮廓（`fanRingBlade` 取自 `Icon.tsx` 的 `fanBlades` 叶片路径），沿半径外移并放大（0°/120°/240° 完全旋转对称），视图框 `-4 -4 32 32`、`strokeWidth=1.9`、图标 28px（≤359px 25px），中央档位数字保持清晰且叶片不遮挡数字，浅/深与 `data-on` 态以 `currentColor` 同步；替代 v32-34 形状不规则、间距失衡的三片环带。`App` 与 Widget `CFBundleVersion` 同步升至 92 | 用户视频复现与反馈：「1.首页整体界面长按可以向上移动，请固定。2.风量图标按钮风扇叶子还是不够美观」 |
| `v32-34` | 91 | **未同步** | 按用户 4 张标注图与视频的三项视觉调整（第 1 项轻微上下拉动的阻尼/下拉刷新按用户确认保持原样）：① 右上角空调开关按钮去掉白底：`.fan-face` 改为 `var(--float)` + `var(--float-rim)`，与下方三个圆钮统一；开启态 `.fan-btn.on .fan-face` 浅色 `#e2efff` / 深色 `#294860` 主题色填色，图标保持 `.fan-btn.on svg` 旋转（2.8s 线性），关闭即停止；浅/深同步。② 首页风量按钮去掉实心叶子，改用与空调开关同源线条的**空心三叶环带图标**（`fanRingBlade` 绕中心 0°/120°/240°，`fill="none" stroke="currentColor" strokeWidth="1.65"`），中央保留档位数字且无轮毂遮罩，叶片完整、风格与空调开关一致，撤回 `Icon.tsx` 临时导出。③ 首页总里程条与导航栏之间的空白由总里程条自适应吸收：`.home` 改 `flex:1` + `min-height`，`.hero`/`.home-cards` 弹性平分余量，`.home-entries` 改 `grid-template-rows:auto 1fr; flex:1`，三格工具卡保持原高度（`clamp(74px,10.3vh,86px)`，符合 browser-home ≤90px 约束），总里程条 `height:auto` 拉伸填满底部（393×852 实测 62→112px、393×844 为 104px，总里程条底边距导航栏 4px，320×700 为 59px 无溢出）。`App` 与 Widget `CFBundleVersion` 同步升至 91 | 用户四条反馈：「首页长按上下拉动界面会动。看视频」「空调开关按钮填色颜色，不在白底色。开启动态关闭停止，改完打开空调发几秒视频」「不要实心叶子，改成个空调开关类似的图标」「红色标注处浪费了好多空间，充分利用」；并补充确认「下拉刷新要保留，阻尼效果也要有」 |
| `v32-33` | 90 | **未同步** | 修复真机长按拖拽首页卡片时弹出黑色链接拖拽预览（显示卡片文字 + `capacitor://localhost#/charging` 等 URL）的问题：根因是 iOS WKWebView 对 `<a href>` 的长按会启动原生链接拖拽，既有代码只设置了 `-webkit-touch-callout: none` 禁止长按菜单，未禁止原生拖拽。三层前端禁用：① `app.css` 为 `a`、`a *`、`img`、`svg` 增加 `-webkit-user-drag: none`；② `main.tsx` 在捕获阶段 `touchstart` 时对 `a[href], img, svg` 动态加 `draggable="false"`（在 iOS 判定拖拽前生效，覆盖所有静态与动态链接）；③ 捕获阶段全局 `dragstart` 调用 `preventDefault()`。应用内所有拖动均为 Pointer/Touch 事件，不使用 HTML5 原生拖拽，故不影响既有手势。`App` 与 Widget `CFBundleVersion` 同步升至 90 | 用户视频复现「长按拖拽」弹出 `capacitor://localhost#/...` 黑框并明确「不是点击，是长按拖拽」 |
| `v32-32` | 89 | **未同步** | 首页风量按钮叶片进一步饱满：`FanLevelIcon` 的三叶实心路径叠加同色 `stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"` 加厚轮廓，图标尺寸 24px→26px（≤359px 22px→24px），中心轮毂 12.5px→11px（≤359px 10px→9.5px），在保持两层极简结构与中央档位数字清晰的前提下显著增加叶片实心涂色面积，浅/深与激活态同步；`App` 与 Widget `CFBundleVersion` 同步升至 89 | 用户反馈「这个风扇叶子不能涂色更多一点吗？」 |
| `v32-31` | 88 | **未同步** | 首页风量按钮极简化：移除上一版外圈 250° 档位弧与空心描边环带叶片，改为**实心三叶风扇 + 中央轮毂档位数字**两层结构（`FanLevelIcon` 复用 `Icon.tsx` 导出的官方 `fanBlades` 三叶路径，以 `fill="currentColor"` 实心渲染；右上角空调开关仍为空心描边三叶，两者一眼区分且图标体系一致）。轮毂直径 12.5px（≤359px 10px），背景取 `--fan-hub` 变量并在 `.tile-actions button > span` 及其 `[data-on]` 浅/深态与按钮表面精确同步，消除此前 `background:inherit` 透明导致叶片线条与数字糊成一团的问题；叶片完整饱满、数字居中清晰，浅/深与激活态同步。`App` 与 Widget `CFBundleVersion` 同步升至 88 | 用户附截图反馈「风量图标按钮还是不符合我的要求，太杂乱了」 |
| `v32-30` | 87 | **未同步** | 按用户两张标注图修正：① 充电功率未充电时由「未充电」中文改为横杠「—」（与「充电后行驶」无数据一致），`Home.tsx` 移除 `mileage-idle` 分支并移除 `home.css` 中 `.mileage-idle` 字号覆盖，四格主读数恢复统一 `clamp(17px,4.8vw,21px)` / 矮屏 17px / ≤359px 15px；实测演示充电态显示 `6.3 kW`，与 `12,345 km`、`23.0 °C` 同字号同基线，未充电与充电后行驶均为「—」。② 首页风量按钮三叶风扇改为**三片完整闭合的环带弯叶**（`fanRingBlade` 绕中心旋转 0°/120°/240°，全部落在 r≈5.7–10 环带内），彻底移除上一版中央 10.5px 圆形遮罩，数字「2」显示在三叶中央留白内、叶片不再被截断；外圈 250° 档位弧保留，撤回上一版 `Icon.tsx` 的临时导出。320–430px 浅/深双主题均无溢出；`App` 与 Widget `CFBundleVersion` 同步升至 87 | 用户两张标注图：「未充电字体太小了吧…改成横杠？等充电显示功率的时候就没问题了吧？截图带充电功率的调整图」「这个数字外圈三叶风扇为什么没有完整？红色标注了」 |
| `v32-29` | 86 | **未同步** | 两项视觉重设计：① 总里程四格数值视觉等大：`.mileage-value b` 统一为 `clamp(16px,4.4vw,19px)`（矮屏 16px、≤359px 14px），「未充电」用 `.83em` + `font-weight:500` 做中文方块字的视觉等高校正（同 px 汉字墨迹高于阿拉伯数字，v32-28 同字号导致其显得过大），3× 截图核对四格读数墨迹高度与顶缘一致，仍沿用 v32-27 固定两行网格与 v32-26 左对齐。② 首页空调「风量」圆按钮重设计为**档位弧 + 三叶风扇 + 中央档位数字**：`FanDial` 外圈 250° 进度弧按当前档位比例点亮（区别于右上角纯三叶的空调开关按钮，`Icon.tsx` 导出 `fanBladesPath` 复用同一组叶片路径保证图标统一），中央 `.fan-level-badge` 圆形轮毂以 `background:inherit` 跟随浅/深主题与 `data-on` 态，保留中央数字；24px 图标（≤359px 22px）。320–430px 浅/深双主题均无溢出；`App` 与 Widget `CFBundleVersion` 同步升至 86 | 用户反馈「未充电字体好大，和其他对比格格不入。能不能总里程下面的数值统一大小？」「风量图标按钮需要重新设计，但要保留中间的数字，需要一眼就能知道按钮是调风量的」 |
| `v32-28` | 85 | **未同步** | 两项显示对齐与刻度补充：① 总里程第二格「未充电」统一为与其余读数相同的 `clamp(17px,4.8vw,21px)` 字号（矮屏 17px、≤359px 15px），移除原 `clamp(14.5px,4.1vw,17.5px)` 小字号，使四格读数共享同一基线；3× 截图墨迹实测「未充电」`y=81..134`、数字 `y=91..128/136`（含逗号下伸），视觉中心偏差仅 2px（3×），与上一版 14px 高差相比已齐平。② 空调详情页 `FanSlider` 的「− / +」图标由 `size=18` 改为 `size=20`，与 `TemperatureSlider` 的目标温度「− / +」完全一致（实测两行图标均 `20×20px`）；并在风量进度条下方新增 1–9 档位刻度（`margin-inline:46px` 对齐滑条thumb行程 `12.5px..100%-12.5px`，当前档以主题强调色高亮、点击可直接设档，超出车辆 `hvac.fan` 范围的档位灰显禁用）。320–430px 浅/深双主题均无溢出；`App` 与 Widget `CFBundleVersion` 同步升至 85 | 用户两张图：「未充电不在同一水平线上」「将风量右边的-和+同步目标温度-和+，在风量进度条下方添加1到9的数字」 |
| `v32-27` | 84 | **未同步** | 两项交互与对齐修复：① 风量档位弹层支持**连续拖动**：在渐变进度条上新增 30px 高的 `role="slider"` 触摸热区（Pointer Capture + `touch-action:none`），拇指与填充随手指连续移动（无级视觉反馈），顶部档位读数与刻度高亮实时跟随最近档位，松手后仅下发一次最近整数档位指令；同时保留点按刻度与方向键/Home/End 键盘操作，当前档位按主题显示焦点环与按压微放大。车端 `windlevel` 协议（`validClimate`）仅接受 1–7 整数档，故不能下发小数档位，但拖动过程连续、松手按最近档位生效。② 总里程条四格恢复**同一水平线**且保留 v32-26 的早期左对齐外观：`.mileage-cell` 改回固定两行网格（`14px 24px`，矮屏 `13px 24px`、小屏 `14px 20px`）、标签行 `display:flex; align-items:center`，消除「未充电」较小字号使第二格内容变矮、居中后标签下移约 2px 的问题；后三格仍为 `padding-left:10px`（≤359px 5px），四格标签与读数顶缘实测完全一致（`lTop=708.5px`、`bTop=724.5px`）。320–430px 浅/深双主题均无溢出；`App` 与 Widget `CFBundleVersion` 同步升至 84 | 用户反馈「空调风量进度不支持长按拖动吗？能不能设计成进度条式的那种无极调风量」及截图「充电功率不在同一水平线」 |
| `v32-26` | 83 | **未同步** | 更正总里程还原版本：用户参考图经像素比对（3× 截图：分隔线间距 250/251px、后三格文字距分隔线 31px≈10px 逻辑像素、首格文字距卡片左缘 44px≈14px）确认为 **037dca1（v32-8 居中改动）之前的早期左对齐版**，而非 v32-22（v32-22 把四格统一改为 `padding-inline:4px`）。`home.css` 精确回退到该版：`.mileage-cell` 恢复弹性列 `display:flex; flex-direction:column; justify-content:center; gap:2px`（移除 v32-24/25 的固定两行网格 `14px 24px`，消除「未充电」与数字的字形基线视觉错位），`.mileage-cell + .mileage-cell` 恢复 `padding-left:10px`（≤359px 5px），`.mileage-label`/`.mileage-value` 恢复自然行高与左对齐；`App` 与 Widget `CFBundleVersion` 同步升至 83 | 用户两张真机对比图：「总里程恢复的不对。图一才正确，图二是现有的不对」 |
| `v32-25` | 82 | **未同步** | 两项视觉重设计 + 总里程还原：① 首页空调「风量」圆按钮去掉三叶风扇与白色数字圆底，改为「风速仪表弧（随当前档位增长）+ 居中数字 + 底部三条渐短风线」的 `FanDial` 图标，定位为可调档位而非开关，浅/深主题及 `data-on` 高亮态均以 `currentColor` 同步，数字与图标中心偏差 `dx=0px / dy=-0.63px`。② 风量档位弹层由 4×2 按钮网格改为进度条式：「风量档位」+ 当前「2 档」大字读数、渐变填充进度条与圆形滑块、1–7 档可点击刻度与「低/高」标识，滑块中心与当前档刻度中心偏差 `-0.01px`，点击任一刻度即下发档位指令并关闭弹层。③ 总里程条按用户参考图还原为 v32-22 左对齐样式（`justify-items:start; text-align:left; padding-inline:4px`，「未充电」恢复 `clamp(14.5px,4.1vw,17.5px)` 较小字号），同时保留 v32-24 的固定两行网格（`14px 24px`）确保四格标签与读数严格同一水平线。320–430px 浅/深双主题均无溢出；`App` 与 Widget `CFBundleVersion` 同步升至 82 | 用户两张反馈：风量按钮图标重设计、档位弹层改进度条式；并附总里程参考图要求检索还原对应版本（确认 v32-22 左对齐版） |
| `v32-24` | 81 | **未同步** | 三项反馈调整：① 首页空调「风量」圆按钮取消「档」字，改为纯数字居中显示在风扇图标正中（13px 圆底与圆按钮底色同步跟随浅/深主题及 `data-on` 高亮态），`centerDx=centerDy=0`。② 风量档位弹层重设计：不再把全部档位挤成一排，改为「风量档位」标题 + 每行 4 个、上排风扇图标 / 下排纯数字（无「档」字）的紧凑网格，当前档位以主题强调色高亮；7 档时第二行 3 个自动居中、8 档时 4+4 齐整，320–430px 浅/深双主题均无溢出。③ 总里程四格保留 v32-23 居中排布，`.mileage-cell` 改为固定两行网格（`14px 24px`，矮屏 `13px 24px`、小屏 `14px 20px`），确保四个标签与四个读数严格同一水平线（含「未充电」中文字形）；数据源仅提供 `battery_min_temp`（云端信号 `1182` 最低单体温度），无法取得电池平均/当前温度，故将 v32-23 的「电池温度」展示名还原为准确的「电池最低温」（含充电管理、充电详情与统计）。`App` 与 Widget `CFBundleVersion` 同步升至 81 | 用户三张图反馈：数字放风扇正中去掉「档」字、风量弹层重设计、还原「电池最低温」并让四格同一水平线 |
| `v32-23` | 80 | **未同步** | 四项反馈修复：① 总里程长条恢复水平+垂直居中（回退 v32-22 左对齐），并统一四格读数字号与基线：移除 `.mileage-idle b` 的小字号覆盖（现与其余读数同为 `clamp(17px,4.8vw,21px)` / 矮屏 17px / 小屏 15px），`.mileage-value` 增加 `justify-content:center; min-height:24px`（小屏 20px），四格读数 top/bottom 完全一致。② 「电池最低温」展示名统一改为「电池温度」（`Home.tsx`、`ChargeDisplay.tsx`、`features/records/pages.tsx`、`Timeline.tsx`、`data/ha/schema.ts` 及相关测试断言；底层仍取 `batteryMinTemp` 最低单体温）。③ 修复空调座舱底图 `two-row-light.webp`/`two-row-dark.webp` 中遮挡方向盘中部与右侧的矩形硬边：以干净素材 `cabin_clean_v2.png` 恢复完整方向盘、羽化接缝并按浅→深局部线性色阶重建深色版，浅/深同步。④ 首页「车内空调」卡片底部新增第三个「风量」圆按钮，直接显示当前档位（如「2档」），点按弹出「风量档位」1–7 档选择并下发档位指令；图标模式下三按钮间距收紧至 6px（≤359px 为 4px、按钮 40px），避免溢出；`App` 与 Widget `CFBundleVersion` 同步升至 80 | 用户四项反馈：总里程居中且读数同水平线、改称电池温度、图二方向盘右侧画面缺失、图三空调卡片下方新增显示档位的风量按钮 |
| `v32-22` | 79 | **未同步** | 按用户最终决定：① 胎压信息卡**不作调整**，完整回退 v32-20/v32-21 对胎压卡片的所有改动（`Home.tsx` SVG 与 `home.css` 胎压网格、读数位移、图标尺寸均回到 v32-19 基线：中列 30px、图标 28×58、矮屏 23×50、小屏 21×48、无 `transform`）。② 总里程长条四格文字改为**水平靠左对齐、垂直保持居中**（12/27 用户选定），`.mileage-cell` 由 `align-items:center; text-align:center` 改为 `align-items:flex-start; text-align:left; justify-content:center`，四格统一 `padding-inline:4px`（取消仅有后三格的 `padding-inline:5px/3px`），使每格标签与数值左缘重合、四格相对分隔线左偏移完全一致；`App` 与 Widget `CFBundleVersion` 同步升至 79 | 用户反馈「算了胎压信息，不作调整。总里程方格中的所有文字该是靠左对齐吧。水平也要对齐」 |
| `v32-21` | 78 | **未同步** | 按用户反馈修正 v32-20：① 胎压车标去掉 `preserveAspectRatio="none"`、恢复原始车身路径与四轮坐标（宽高比 0.434 与原版一致，不变形），仅等比放大容器至 `44×66`（车身 19.8×52.2→25.8×59.4px）；中列 68→44px、四角读数内收 `±3.5px`（矮屏 40px/`±5px`、小屏 36px/`±4px`），使左轮位于左读数「0」之后、右轮位于右读数「2」之前并保持约 5.3px 间距（上下同理），不贴紧、不重叠。② 总里程条恢复 `column-gap:8px`（≤359px 为 4px），回退 v32-20 的水平精确居中改动，保持 12/27 用户选定的垂直居中布局；`App` 与 Widget `CFBundleVersion` 同步升至 78 | 用户反馈胎压轮胎「靠近 0 后面 / 靠近 2 前面但不要贴太紧、车辆不要变形」及「总里程居中不太美观，按上次选择」 |

- 未同步上游 0.2.4 的其余改动：HTTP 加密配对的 IPv6 / 域名 / 端口映射依赖原生 `BackendTransport.swift` 等放宽 `isLANBase` 校验，而本 IPA 仅替换 `public`、原生仍是官方 0.2.2，单独改前端会造成「表单放行、原生拒绝」；详情地图加载遮罩依赖上游 0.2.3 对 `AmapView.tsx` 的 232 行改动与新增 `TripMapReveal.tsx`，与当前 v18 界面分支分叉过大，未整搬。
- 当前本地产物：`LeapMore-v0.2.4-ios-home-v32-45-shade-dashes-signed.ipa` / `.zip`（仅 `/workspace/`，无 GitHub Release；已累积包含 v32-1 闪白修复、v32-2 座舱边缘羽化、v32-3 风量滑块、v32-4 首屏 `color-scheme` 锁定、v32-5 启动屏白底修正 + 重签与 v32-6～v32-11 首页、车辆位置页与大号组件的定位标、同心对齐、空调卡片按钮居中和地图清晰度优化，v32-12 冷启动地图快照延后、v32-13 欢迎弹窗「修改版」徽章、v32-14 橙色徽章、v32-15 原生版本号 0.2.4、v32-16 快捷图标稳定化、v32-18 充电统计条滚动错位修复、v32-19 首页工具卡底色统一、v32-23 总里程居中同基线/座舱方向盘底图修复/首页风量档位按钮，v32-24 风扇中央数字与 4×2 风量弹层、还原「电池最低温」与四格固定行高对齐，v32-25 风速仪表弧按钮与进度条式风量弹层，及 v32-26 总里程精确还原至 037dca1 之前的左对齐版（后三格 `padding-left:10px`、弹性列），v32-27 风量进度条连续拖动下发与总里程四格同水平线对齐，及 v32-28「未充电」同字号基线对齐、空调详情页风量 −/+ 与温度同步并新增 1–9 档位刻度，v32-29 总里程数值视觉等大与首页风量「档位弧+三叶风扇+中央数字」按钮重设计，v32-30 未充电改横杠「—」/充电显示功率数字与风量按钮三叶完整闭合，v32-31 风量按钮极简为实心三叶 + 中央轮毂数字，v32-32 叶片加厚放大、涂色更饱满，v32-33 禁用 iOS 长按链接原生拖拽预览，v32-34 空调开关去白底改主题填色+空心三叶风量图标+总里程条吸收底部空白，v32-35 首页长按固定并消除 8px 溢出、风量按钮叶片改为与空调开关同源的对称三叶，v32-36 风量按钮改扇形进度条随档位填充，v32-37 扇形缩小与相邻按钮统一并修正为 9 档风量，v32-38 扇形适度放大至中间尺寸，v32-39 按官网重绘空调页四个功能按钮图标（空调电源三叶不动），v32-40 精修「极速降温」六臂全对称 V 叉与「快速除味」三灰点/双卷钩风线以对齐官网，v32-41 全局统一首页预设弹层/确认弹窗/快捷方式图标来源至官网重绘四图标，v32-42 按官网重绘首页「后备箱」「车窗」「遮阳帘」三图标及状态变体，v32-43 按官网重绘首页「解锁」「上锁」并统一五按钮方挺线宽风格，v32-44 精修遮阳帘窄长帘框/三横纹/长斜翼对齐官网，v32-45 收短遮阳帘三条横纹至官网比例；胎压信息卡按用户最终决定不作调整，保持 v32-19 原样）；`v31-1` 产物已由 v32 正式包取代，`v32-5` 未重签版本已由 `v32-5-signed` 取代，`v32-17` 行程统计条固定列已按用户要求回退。
- 风量滑块是否最终改变车端档位取决于车端在自动空调模式下是否接受指令 170 的 `windlevel`；上游原按车型硬件权限（ability 6 / 权限 12）隐藏该控件，放开仅影响显示与指令下发，不改变空调模式判定。
- 曾被测试后放弃的共享车哨兵放开改动（早期本地迭代，已回退并归档移出 `/workspace`），原因是零跑云端拒绝向共享账号下发哨兵指令 400，前端无法绕过云端授权。

## 提交记录与改动清单

| 提交 | 构建号 | 内容 |
|---|---|---|
| `8342c2e` | 44 | v18 首页改造（v1–v18 累计） |
| `2f2d296` | 45 | 回到 v18 界面，移植 0.2.3 地图瓦片层与手势优化 |
| `cb38dea` | 46 | 首页电量绿色调亮；前端版本号改为 0.2.3 |
| `db73ce0` | 47 | 移除打开应用时的新版本提醒及设置项 |
| `2e93ca3` | 48 | 修复从统计等标签切回首页偶发空白 |
| `35b7a51` | — | 新增本修改说明文档与上游署名 |
| `112f1fa` | — | README 首页展示改版说明 |
| `073d9dd` | 49 | 关于页添加「非官方版本」标识，移除「检查更新」「下载安装包」按钮，强化「官方下载渠道」标题 |
| `e35effb` | 50 | 首页电量进度条按剩余电量分档配色（≤20 红、21–60 黄、>60 绿） |
| `c5298c5` | 51 | 浅色模式黄色提亮（`#ca8a04` → `#eab308`）；同步至 GitHub |
| `8744790` | 52 | 首页控车区新增独立「上锁」按钮，与「解锁」并列；同步至 GitHub |
| `e096f25` | 53 | 修复长时间后台恢复时车窗按钮闪烁；补充 WebView 重载说明；同步至 GitHub |
| `cd25c2a` | 54 | 温控页两排座舱背景换为写实白色座舱，调整按钮坐标；同步至 GitHub |
| `7341ba3` | 55 | 温控页按钮横向排列并居中对齐、移除主驾/副驾文字（该版深色模式曾改为 iOS 风格纯黑，已在 v31 撤销）；同步至 GitHub |
| `75f5b8b` | 56 | 撤销 iOS 风格纯黑深色主题，恢复 v29 原深色配色；保留温控页布局与按钮对齐；同步至 GitHub |
| `4922ec9` | 57 | v31-1：移植上游 0.2.4 充电 100% 重叠修复与多宽度间距断言（本地迭代） |
| 本次 | 58 | 应用内版本对齐 `0.2.4`，合并本地迭代正式发布 `ios-home-v32`；同步至 GitHub |

> 曾尝试把整个前端整体迁到上游 0.2.3（v19），因真机操作明显卡顿已弃用；当前分支自 v20 起回到 v18 界面，仅移植 0.2.3 的地图优化。

### 1. 首页改造（`8342c2e`）

- **首页布局**：三张方形卡片 + 长条卡片的新首页布局；首页地图、车辆状态、续航/里程等卡片重排（`Home.tsx`、`home.css`、`VehicleSurfaces.tsx`）。
- **胎压**：四轮的胎压卡片改为 kPa 显示，新增胎压设置弹层；`data/tirePressure.ts` 增加状态解析（`Tires.tsx`、`tires.css`）。
- **车模**：调整车模旋转角度与背景融合；首页车模视角与小组件中的车模细节；3D 查看器首页取景参数（`viewer/view.html`、`viewer/view.js`、`cloud3d.ts`）。
- **地图配色**：新增深色地图烘焙调色矩阵 `mapDarkTone.ts`（含软调色参数）；深色模式下已烘焙瓦片不再重复叠加滤镜；地图与首页迷你地图增加 `isolation: isolate` 防止层叠串色（`AmapWebMap.tsx`、`AmapView.tsx`、`app.css`）。
- **小组件**：修复 iOS 深色高德地图配色（`widgetMapTint.ts`、`widgetMap.ts`、`Widgets.tsx`），深色使用专用调色，其余平台沿用上游逻辑。
- **手势与动效**：修复长按误触发滑动、右滑边缘返回、滑动抖动；滑动时首页定位图标与寻车按钮不再消失；标签横滑排除地图卡片区域；横滑切换页跳过整页入场动画（`useTabSwipe.ts`、`App.tsx`）。
- **寻车按钮**：按车型是否带车顶激光雷达区分文案——激光雷达车型显示「寻车」，其余显示「鸣笛寻车」（`lidarVision.ts`、`vehicleLidar.ts`）。
- **其他**：长按预览交互细节、`a, a * { -webkit-touch-callout: none }`、里程概览数据整理（`useMileageOverview.ts`）等。

### 2. 地图性能优化（`2f2d296`，移植自上游 0.2.3）

- 瓦片不再逐个由 React 重算位置：整层使用 `translate3d/scale` 变换，跨过瓦片网格边界时才重渲染（`AmapView.tsx` 新增 `TileGrid`）。
- 拖动/缩放时 `pointermove` 用 `requestAnimationFrame` 合并，每帧最多更新一次相机，手势结束时补最后一帧。
- 手势开始/点选轨迹时只测量一次布局，避免每帧调用 `getBoundingClientRect()` 触发重排。
- 静态地图与 Apple 地图快照改用 GPU 变换定位，并防止旧响应覆盖新画面（`AmapWebMap.tsx`、`AppleMap.tsx`）。

### 3. 电量绿色调亮（`cb38dea`）

- 首页电量条与电量文字共用的绿色 `--sky-ok` 由 `#086844` 改为亮绿色 `#22c55e`；深色模式 `#65e3a0` 保持不变。

### 4. 移除新版本提醒（`db73ce0`）

- 启动和回到前台时不再显示「发现新版本」顶部提示，个人后端的自动版本提醒也一并关闭。
- 移除「我的 → 关于 → 打开时提醒新版本」设置项。
- 保留关于页手动「检查更新」按钮，可查看版本状态与更新说明，但不会自动弹窗（该按钮在下方 v24 中已整体移除）。

### 5. 修复切回首页偶发空白（`2e93ca3`）

- 现象：在统计页滑动后点击「车辆」返回首页，有概率首页内容整块空白，滑动一下才恢复。
- 处理：iOS 上切换底部标签时取消整页入场动画，避免 WebKit 合成层丢失；切换顶部标签后约 0.6 秒内把意外套用的旧滚动位置拉回顶部（用户开始触摸/滑动即停止）；`.vehicle-surfaces` 增加 `position: relative; isolation: isolate` 稳定层叠上下文。

### 6. 关于页调整（`073d9dd`）

- 标题「LeapMore」右侧新增胶囊形「非官方版本」标识，适配浅色与夜间主题。
- 移除「检查更新」和「下载安装包」两个按钮，同时清理相关更新检查状态、下载逻辑与更新详情弹层。
- 小标题「下载渠道」改为「官方下载渠道」，字号加大到 17px、字重 700、颜色改为主文字色，更醒目；下方四个渠道链接保持不变。

### 7. 电量进度条分档配色（`e35effb`）

- 首页续航下方的电量条与百分比文字按剩余电量自动变色：≤ 20% 红、21%–60% 黄、> 60% 绿，电量未知时维持默认绿色。
- 浅色模式：红 `#dc2626`、黄 `#ca8a04`、绿 `#22c55e`；夜间模式：红 `#ff7b7b`、黄 `#ffd24d`、绿 `#65e3a0`。
- 充电流光高光由绿色改为中性白色，避免在红、黄电量条上出现绿色反光。

### 8. 浅色模式黄色提亮（Build 51）

- 浅色模式下 21%–60% 档的黄色由 `#ca8a04` 调亮为 `#eab308`，更鲜亮醒目；夜间模式 `#ffd24d` 保持不变。
- 该颜色同时作用于电量条填充和「42%」等电量百分比文字。

### 9. 控车区新增独立「上锁」按钮（Build 52）

- 首页控车按钮区由 4 个改为 5 个，顺序为：解锁、上锁、后备箱、车窗、遮阳帘。原来随车门状态在「解锁 / 上锁」之间切换的单一按钮，改为「解锁」与「上锁」两个固定按钮并列。
- 「解锁」按钮始终发送解锁指令（`locked: false`），并保留未锁状态下的高亮与红点提示；「上锁」按钮始终发送上锁指令（`locked: true`）。
- 两个按钮共用原有确认弹层、操作密码验证、云端回执与后台等待逻辑；车门指令等待确认期间两个按钮同时禁用，避免重复发送。
- 车辆控制面板里的「车门」切换按钮（压缩模式）与桌面小组件行为保持不变。
- 5 个按钮在 320–430px 宽度下均分显示，无文字截断或横向溢出。

### 10. 修复后台恢复时车窗按钮闪烁（Build 53）

- 现象：App 在后台挂起较久（超过车况新鲜度阈值）再进入前台，车窗按钮会闪一下。
- 原因：车况报告超过 30 分钟后 `scenario` 判为 `stale`，或页面重载后车窗状态尚未读回时，车窗快捷按钮会被短暂禁用；`.home button:disabled` 的 `opacity: .46` 让按钮先变淡，前台刷新完成再恢复，看上去像闪一下。该新鲜度限制是上游的安全设计，用于避免基于过期车况下发车窗指令。
- 处理：新增 `windowRefreshing` 标记，仅在「车窗状态未知」或「直连模式车况过期」这类短暂的刷新等待期给按钮加 `data-window-refreshing`，并让这段禁用状态保持 `opacity: 1`。安全拦截逻辑完全不变（`canToggleWindow` 仍为 false，不会下发指令），权限不足、行驶中等硬性禁用仍会正常置灰。
- 影响范围：仅首页 / 控制面板车窗快捷按钮的视觉呈现，不涉及指令发送、确认弹层、车窗开度选项、桌面小组件与其他按钮。

### 11. 温控页座舱背景替换为写实白色座舱（Build 54）

- 将两排座舱背景 `public/cabin/two-row-light.webp`、`two-row-dark.webp` 由原简笔灰白车舱替换为写实白色真皮座舱（前排座椅、中央扶手与杯架、后排座椅等细节），并同时提供浅色与深色两版。
- 新背景取自用户提供的官方 App 座舱截图（图三），去除原界面按钮与标注后重建干净底图；按钮叠层所在区域的重建瑕疵由本应用同名控件覆盖。
- 同步调整 `src/app.css` 中两排座舱的画布比例（`4/5` → `3/4`）与控件坐标：方向盘加热按钮独立 `--wheel-x`，座椅按钮中心由 39% 调至 27.5%，左右对称偏移 23.4%；≤650px 高度的小屏另设紧凑坐标与 40px 开关尺寸，避免控件互相重叠或越界。
- 三排座舱背景、压缩模式「座椅与加热」面板、桌面小组件与其他页面不变；所有控车逻辑与按钮行为不变。
- 素材版权说明：新座舱背景图源自官方 App 截图，版权归原作者 / 零跑汽车所有，仅供个人使用；本仓库 GPL-3.0 许可仅适用于代码，不覆盖该图片素材。

### 12. 温控页控件对齐（Build 55）

- 移除两排温控页座舱图中的「主驾」「副驾」文字标签（`aria-label` 无障碍标签仍保留），「座椅与加热」压缩面板不受影响。
- 主驾 / 副驾的「座椅加热」「座椅通风」由竖向排列改为横向并排（左加热、右通风），整组与背景座椅靠背中心对齐；横向按钮宽 48px，深色模式下带分隔线。
- 「方向盘加热」按钮中心对齐背景方向盘中心（横向 26.1%、纵向 14%），同时修正原先 70px 顶部夹取导致的偏高问题；背景图方向盘区域的重建改为逐列插值，消除十字形伪影。
- ≤650px 高度的小屏将横向座椅按钮收窄至 42px，避免主驾/副驾两组之间或与后视镜按钮碰撞。
- 该版曾把深色模式改为 iOS 风格纯黑，已在 Build 56 撤销（见下节）。

### 13. 撤销纯黑深色主题，恢复原深色配色（Build 56）

- v30 将深色模式改为纯黑 `#000000`、深灰卡片与白色文字，实际观感不合适，本次完整回退该主题改动。
- 恢复 v29 的深色配色：页面底色 `--night-floor: #13191f`、卡片 `#202831` / `#2c3743`、文字 `#edf3f8` / `#aebdca`、天空渐变 `#151d24`–`#202427`、温控按钮 `--tile-face: #33373c` 与浅色文字 `#c3c7cd`，以及原标签栏底色与温控页卡片背景。
- 保留 v30 的温控页布局调整（无「主驾 / 副驾」文字、座椅按钮横向居中、方向盘加热居中、小屏按钮收窄）和背景图方向盘伪影修复；深色背景图本身色调未变，继续使用。
- 对应浏览器测试中的深色文字颜色断言恢复为 `rgb(237, 243, 248)`。

### 14. 对齐上游 0.2.4 并同步发布 v32（本次，Build 58）

- 上游 0.2.4（`d3b11c2`）含三块改动：充电管理 100% 显示修复、HTTP 加密配对 IPv6 / 域名 / 端口映射增强、行程与充电详情地图加载遮罩。
- 仅移植第一块（`charge.css` 的 `.uc-reading,.uc-metrics` 改为 `grid-template-columns: 1fr 1fr`、`max-width: clamp(220px,66vw,264px)`），避免电量 100% 时百分号与纯电续航数值重叠；`tests/browser-ui-refresh.mjs` 增加 320/375/430/390px 下间距 ≥12px 断言。
- HTTP 配对增强依赖上游同步修改的 iOS / Android / Harmony 原生 `BackendTransport` 的 `isLANBase` 校验（≤28 字符 IPv4 → ≤266 字符支持 IPv6/域名），本改版原生仍是官方 0.2.2，不能通过只替换 `public` 生效，故不搬。
- 详情地图加载遮罩依赖上游 0.2.3 对 `AmapView.tsx` 的 232 行改动与新增 `TripMapReveal.tsx`，与当前 v18 界面 + 0.2.3 地图性能移植版分叉过大，未整搬。
- 应用内版本号对齐 `0.2.4`（Build 58），本地迭代 `v31-1` 一并正式同步为 `v32`。

## 未改动与已知事项

- 关于页已移除「检查更新」「下载安装包」按钮；保留下来的官网与下载渠道链接仍指向官方（上游 `MiRaToo/LeapMore`），本分支尚未改接本仓库。
- 自动版本提醒已关闭；关于页的手动「检查更新」「下载安装包」按钮已按 v24 移除。
- Android 与鸿蒙端的界面与功能未同步上述改动。
- 上游 0.2.3 / 0.2.4 的其余功能（驻车照片能力判定、行程长图、小组件自定义、HTTP 加密配对 IPv6/域名/端口映射、详情地图加载遮罩等）不在本分支内；关于页显示的 `0.2.4` 仅代表已移植的充电修复，不含上游依赖原生改动的配对能力。
- 首次打开 App 的约 2 帧白闪来自原生 WKWebView 默认白底与黑色启动屏的衔接；本地 `v32-1` 通过 `index.html` 内联首屏底色把页面解析后的底色统一为当前主题，可消除 / 缩短页面侧白底。若白底出现在 HTML 解析之前（由原生 `UIWindow` / WKWebView 背景色决定），仅替换 `Payload/App.app/public` 无法彻底消除，需原生层设置 WebView 背景色或调整启动屏。
- 浅色模式下首次打开约 0.1–0.3s 的黑底过渡来自原生 `Base.lproj/LaunchScreen.storyboardc` 上铺满屏幕的 `Splash` 启动图（黑底绿色 L+ 标志），并非 `systemBackgroundColor` 随系统深色变化；即使系统已是浅色，该图片仍为黑底，前端 `index.html` 在 WKWebView 加载后才执行，无法覆盖。本地 `v32-4` 将首屏 `color-scheme` 锁为当前主题，保证 WKWebView 首帧底色正确；`v32-5` 经用户授权把 `Info.plist` 的 `UILaunchStoryboardName` 替换为 `UILaunchScreen = {}`，使启动屏使用系统默认背景色（浅色白 / 深色黑），不再显示黑底 Splash 图。由于启动屏只能跟随系统外观、无法读取 App 内 `localStorage` 主题，若「系统浅色 + App 内手动深色」仍会有短暂浅色启动屏；`v32-5-signed` 已完成 ad-hoc 重签并清空旧启动屏 nib，只需在设备上删除旧 App 后重装，以免 iOS 沿用缓存的旧启动屏快照。
- **iOS 长时间后台挂起后的页面重载无法在前端彻底修复**：原生 `Info.plist` 虽含 `processing` / `bluetooth-central` / `location` 后台模式，App 进程可保留，但系统仍可能回收 WKWebView 的 WebContent 进程；回到前台时 WebKit 会重新加载页面，React 状态与查询缓存清空，于是 3D 车模 iframe 与首页数据都像冷启动一样重新加载。彻底解决需要原生层做状态恢复 / 后台保活，本改版只替换 `Payload/App.app/public`、不重编原生，因此不做该改动。前端持久化车况与车模缓存虽能缓解首屏空白，但会短暂显示旧车况，可能影响控车状态判断与行程 / 充电记录，风险高于收益，本版本未启用。

### 17. 启动图实验结论：回退 v32-5（Build 63）

- Build 67（`Assets.car` Zip 渐变）与 Build 68（`bytesPerRow=5472` 16 字节对齐）真机录屏均为整屏均匀纯白 `[255,254,255]`，无淡蓝灰渐变，说明 iOS CoreUI 拒绝加载由 `Deepmap2`（MLEC version=3、compression=11）改写为 `Zip` 的 `Splash` 图像并回退 `systemBackgroundColor`。
- 结论：不改系统编译资源，正式交付回退 `v32-5-signed`（Build 63），保留 v32-1～v32-5 全部前端改动与跟随系统主题的启动屏行为；Build 66/67/68 启动图实验包归档，不作为交付版本。

## 验证

- v32-45-shade-dashes 实测：`npm run build`（Build 102）、`npm test` 404 项、`browser-home`、`browser-pull-refresh`、`browser-comfort` 全通过；393×852 浅/深双主题 CDP 实测首页 `.hero-actions` 五枚 SVG 逐字节一致，同高归一化像素测量官网横纹 `110px / 帘框外宽 216px = 0.509`、v32-44 `116 / 202 = 0.574`、v32-45 `103 / 214 = 0.481`，交付图含官网 / v32-45 浅色 / v32-45 深色同高放大对照与五按钮整排浅深效果。产物 8,160,945 字节，SHA-256 `c899b35f3c4b107436bf7d5e4974b0517d4bc0c8edb694b644fedab161120e41`；主 App 与 Widget `0.2.4 / 102`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变，仅替换 `Payload/App.app/public`。
- v32-44-shade-icon 实测：`npm run build`（Build 101）、`npm test` 404 项、`browser-home`、`browser-pull-refresh`、`browser-comfort` 全通过；393×852 浅/深双主题 CDP 实测首页 `.hero-actions` 五枚 SVG 逐字节一致，遮阳帘与官网同高放大并排核对（官网 / v32-44 浅色 / v32-44 深色三列 + 五按钮整排浅深），帘框宽高比、顶部拱弧、三条横纹间距与两侧斜翼角度均对齐官网。产物 8,160,959 字节，SHA-256 `78792cf588c08fe59f3c8720910a4b1947e39711967b61c5e32aebeb7978bcde`；主 App 与 Widget `0.2.4 / 101`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变，仅替换 `Payload/App.app/public`。
- v32-43-padlock-icons 实测：`npm run build`（Build 100）、`npm test` 404 项、`browser-home`、`browser-pull-refresh`、`browser-comfort` 全通过；393×852 浅/深双主题 CDP 实测首页 `.hero-actions` 五枚 SVG 逐字节一致（解锁/上锁同用 `padlockBody`，官网同尺度对齐核对锁体宽高比 1.38 vs 官网 1.35、锁梁与锁孔比例）；对照图 `v32-43-解锁上锁图标重绘-官网对照与五按钮浅深效果.png` 含现有/官网/v32-43 浅深四行及五按钮整排浅深效果。产物 8,160,928 字节，SHA-256 `2cdf7ff0de34e1e31fdc80c30d1d0be9bf3877e773fad1a4bc48c4f57c43e000`；主 App 与 Widget `0.2.4 / 100`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变，仅替换 `Payload/App.app/public`。
- v32-42-shortcut-icons 实测：`npm run build`（Build 99）、`npm test` 404 项、`browser-home`、`browser-pull-refresh`、`browser-comfort` 全通过；393×852 浅/深双主题 CDP 实测首页 `.hero-actions` 中「后备箱」「车窗」「遮阳帘」三枚 SVG 逐字节一致，并归一化包围盒与官网图二并排核对（对照图 `v32-42-后备箱车窗遮阳帘图标重绘-官网对照与浅深效果.png` 四行：现有 / 官网 / v32-42 浅色 / v32-42 深色），三枚形状与官网一致。产物 8,160,944 字节，SHA-256 `8eab24934af0ffa5e78855d07cbba4492e7088091a128e76b0565069d08302e5`；主 App 与 Widget `0.2.4 / 99`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变，仅替换 `Payload/App.app/public`。
- v32-41-preset-icons 实测：`npm run build`（Build 98）、`npm test` 404 项、`browser-home`、`browser-pull-refresh`、`browser-comfort` 全通过；393×852 浅/深双主题 CDP 实测首页「空调预设」弹层四个按钮与 `/climate` 页 `.climate-quick` 同名按钮的 SVG `innerHTML` 逐字节一致（极速降温 526、极速升温 197、快速除味 388、风挡除霜 178 字节），浅/深对照图 `v32-41-首页空调预设弹层图标全局统一-官网对照与浅深效果.png` 已核对，四项均与官网图二一致；全局检索确认无其他绕过 `climatePresetIcon()` 直接取 `p[1]` 的图标消费点。产物 8,160,921 字节，SHA-256 `570599146f5ce54f67207d3fafec73336b675f2bc26fc4845519f9fd719ef1a6`；主 App 与 Widget `0.2.4 / 98`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变。
- v32-40-climate-icons-official 实测：`npm run build`（Build 97）、`npm test` 404 项、`browser-home`、`browser-pull-refresh`、`browser-comfort` 全通过；393×852 浅/深双主题 CDP 核对 `/climate` 页 `.climate-quick` 五个按钮标签为「空调 | 极速降温 | 极速升温 | 快速除味 | 风挡除霜」，首按钮 `climateFan` 路径长度仍为 640 字节（未改动），官网参考 / v32-39 / v32-40 浅深对照图 `v32-40-极速降温与快速除味图标重绘-官网对照与浅深效果.png` 及放大轮廓并排图已核对：极速降温六臂均带对称 V 叉，快速除味左侧三颗不等大灰点 + 上小下大双卷钩风线与官网一致；首页扇形进度条、9 档填充、首页固定与下拉阻尼保持 v32-39 原样。产物 8,160,920 字节，SHA-256 `634bd9024e851cfb2e3ed8da87610c0c762b5c2f89756aaab17e89b205ace5d0`；主 App 与 Widget `0.2.4 / 97`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变。
- v32-39-climate-icons 实测：`npm run build`（Build 96）、`npm test` 404 项、`browser-home`、`browser-pull-refresh`、`browser-comfort` 全通过；393×852 浅/深双主题 CDP 核对 `/climate` 页 `.climate-quick` 五个按钮标签为「空调 | 极速降温 | 极速升温 | 快速除味 | 风挡除霜」，首按钮 `climateFan` 路径长度 640 字节与 v32-38 一致（未改动），官网参考 / 重绘前 / 重绘后浅深四行对照图 `v32-39-空调功能图标重绘-官网对照与浅深效果.png` 已核对，四个功能图标与官网图二形态一致；首页扇形进度条、9 档填充、首页固定与下拉阻尼均保持 v32-38 原样。产物 8,160,871 字节，SHA-256 `1df70366e23941222b350df3c71912d3a8917e7d6c1a0b83a55bd97aaa54bdf0`；主 App 与 Widget `0.2.4 / 96`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变。
- v32-38-fan-arc-medium 实测：`npm run build`（Build 95）、`npm test` 404 项、`browser-home`、`browser-pull-refresh`、`browser-comfort` 全通过；393×852 浅/深双主题 CDP 验证弹层仍为 `1,2,3,4,5,6,7,8,9` 档、弧填充总长 `36.861px`（2 档 `8.191px`），22px / 25px / 28px 三尺寸浅/深对比图 `v32-38-扇形尺寸三档对比-浅色与深色.png` 已核对，25px 为中间值、与相邻图标协调；首页固定、下拉阻尼、长按禁拖拽保持原样。产物 8,160,763 字节，SHA-256 `204878fe274557799f48444ae4438657d71dd7d033a4d3576f67291342e1d5fc`；主 App 与 Widget `0.2.4 / 95`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变。
- v32-37-fan-arc-9gears 实测：`npm run build`（Build 94）、`npm test` 404 项、`browser-home`、`browser-pull-refresh`、`browser-comfort` 全通过；393×852 浅/深双主题经弹层实设 1/3/5/7/9 档并等车端确认，弧线填充 `3.816 / 11.449 / 19.082 / 26.715 / 34.348`（总长 `34.348`，恰好每档 1/9、9 档满弧），弹层刻度实测 `1,2,3,4,5,6,7,8,9`，同排图标 SVG 尺寸 `20×20 / 20×20 / 22×22`、扇形墨迹与相邻图标视觉统一，浅/深对比图 `v32-37-扇形缩小与9档进度条-浅色与深色.png` 与九档填充图 `v32-37-9档风量填充验证.png` 已核对；首页固定、下拉阻尼、长按禁拖拽保持 v32-35 原样。产物 8,160,767 字节，SHA-256 `9e98d6e73e9f9e9747ecddfaa4a829900d96018bfc744f1bed2bd02c3024e2c1`；主 App 与 Widget `0.2.4 / 94`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变。
- v32-36-fan-arc-gauge 实测：`npm run build`（Build 93）、`npm test` 404 项、`browser-home`、`browser-pull-refresh`、`browser-comfort` 全通过；393×852 浅/深双主题经风量档位弹层依次实设 1 / 3 / 5 / 7 档并等车端确认，弧线填充长度 `5.625 / 16.875 / 28.125 / 39.375`（总长 `39.375`，1 档为 1/7、7 档满弧），1 档未高亮态灰色填充、3 档起 `data-on` 以 `currentColor` 显示浅蓝/深蓝填充，数字始终居中清晰，浅/深对比图 `v32-36-风量扇形进度条-浅色与深色.png` 与档位变化图 `v32-36-风量档位1至7进度填充.png` 已核对；首页固定与下拉阻尼、长按禁拖拽、弹层进度条拖动均保持 v32-35 原样。产物 8,160,761 字节，SHA-256 `432870ccb37f090ff2e959e8c01446b00488fe2471e18412541883f5907ef84a`；主 App 与 Widget `0.2.4 / 93`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变。
- v32-35-home-pin-fan-blades 实测：`npm run build`（Build 92）、`npm test` 404 项、`browser-home`、`browser-pull-refresh`、`browser-comfort` 全通过；393×852 复现用户视频中的问题（旧版长按上滑后 `scrollTop=8`、`scrollHeight=860`，整页上移 8px 且随后下拉刷新失效），修复后 `scrollHeight=clientHeight=852`，320×568 / 375×667 / 393×852 / 430×932 四种尺寸长按 400ms 后向上拖动，`scrollTop` 全程保持 0、`--page-pull` 无 upward 位移；下拉 80px 阻尼 `translate=0px 15.3191px`、刷新指示 `dragging` 正常，3 秒 10fps 验证视频 `v32-35-首页固定与下拉阻尼验证.mp4`；浅/深双主题首页 2× 与风量按钮 6× 截图前后对比确认新三叶完全旋转对称、与空调开关轮廓统一、数字「2」居中清晰且无遮挡。产物 8,160,775 字节，SHA-256 `345376929af8e8cfb3025e92639d42e51f6c037f2e0f67c016c718214f543a27`；主 App 与 Widget `0.2.4 / 92`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变。
- v32-34-climate-polish 实测：`npm run build`（Build 91）、`npm test` 404 项、`browser-home`、`browser-comfort` 全通过；393×852 与 393×844、320×700 浅/深双主题 CDP 截图无溢出（`scrollHeight=clientHeight`）、总里程条距导航栏 4px。空调开关经「确认发送」并等待车辆确认后：`on=true`、`svg.getAnimations()=["running"]`、深色填色 `rgb(41,72,96)`；关闭后 `on=false`、`anims=[]`、底色 `rgba(25,35,45,0.91)`；已录 3 秒 @10fps 开启动效 `v32-34-空调开启动效.mp4`（30 帧）。下拉刷新阻尼手势仍触发（`pull-indicator[data-pull=dragging]`），保持 v32-33 原逻辑。产物 8,160,643 字节，SHA-256 `cb9746ab02c5554893480a127b65e31926d407a523388eafe2f0ee78693d3333`；主 App 与 Widget `0.2.4 / 91`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变。
- v32-33-no-drag 实测：`npm run build`（Build 90）、`npm test` 404 项、`browser-home`、`browser-comfort` 全通过；CDP DOM 验证首页 4 个 `a[href^="#/"]` 在 `touchstart` 后全部带 `draggable="false"`、`dragstart` 被 `preventDefault()`、`-webkit-user-drag: none` 生效；393×852 浅/深首页截图与 v32-32 视觉一致。产物 8,160,512 字节，SHA-256 `5984093b793a57d5e76f040b01d426ce6e891e656a8959e07d18d3c2c43edcc8`；主 App 与 Widget `0.2.4 / 90`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变。
- v32-32-fan-full 实测：`npm run build`（Build 89）、`npm test` 404 项、`browser-home`、`browser-comfort` 全通过；393×852 与 320×700 浅/深双主题 CDP 3×/6× 截图核对：三片实心叶涂色面积较 v32-31 明显增大且形状饱满圆润，中央档位数字「2」与轮毂清晰、无截断，浅/深与激活态同步；320px `home-mileage` `scrollWidth=296=clientWidth` 无溢出。产物 8,160,388 字节，SHA-256 `ee6fff4300a89f9b109d3f6330e63f7b6e205cb71f9b323053f2f88cb9913ba8`；主 App 与 Widget `0.2.4 / 89`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变。
- v32-31-fan-solid 实测：`npm run build`（Build 88）、`npm test` 404 项、`browser-home`、`browser-comfort` 全通过；393×852 与 320×700 浅/深双主题 CDP 3×/6× 截图核对：风量按钮仅实心三叶 + 中央档位数字两层，与右上角空心三叶空调开关明显区分，轮毂与按钮表面同色无接缝，数字清晰、叶片完整无截断，浅/深及激活态同步；320px `home-mileage` `scrollWidth=296=clientWidth` 无溢出。产物 8,160,397 字节，SHA-256 `dd879a94927ea9ad22a0232977b1eb6214d793762f9b54f9dc95edbc8c6fa326`；主 App 与 Widget `0.2.4 / 88`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变。
- v32-30-fan-blades 实测：`npm run build`（Build 87）、`npm test` 404 项、`browser-home`、`browser-comfort` 全通过；393×852 与 320×700 浅/深双主题 CDP 3× 截图：未充电态总里程条为 `12,345 km / — / 23.0 °C / —`，演示充电态为 `12,345 km / 6.3 kW / 23.0 °C / —`，横杠与数字同字号同基线、充电功率数字与其余读数大小一致；风量按钮三片完整闭合环带弯叶无中央遮罩，数字「2」居中清晰，浅/深与激活态 `currentColor` 同步；320px `home-mileage` `scrollWidth=296=clientWidth` 无溢出。产物 8,160,703 字节，SHA-256 `63174daf5f7c22dbe98b857ee1e2a59f04a33e4a72191fc66f42604ebf9c584c`；主 App 与 Widget `0.2.4 / 87`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变。
- v32-29-fan-dial 实测：`npm run build`（Build 86）、`npm test` 404 项、`browser-home`、`browser-comfort` 全通过；393×852 与 320×700 浅/深双主题 CDP 3× 截图核对：总里程四格读数视觉高度一致（「未充电」`.83em`/500 与数字 `clamp(16px,4.4vw,19px)`/600 墨迹齐平，标签与读数仍严格同水平线），`home-mileage` 在 320px 下 `scrollWidth=296=clientWidth` 无溢出；首页风量按钮为 250° 档位弧 + 三叶风扇（复用 `fanBladesPath`）+ 10.5px 圆形中央轮毂数字，浅/深与 `data-on` 态底色同步、`currentColor` 同步。产物 8,160,675 字节，SHA-256 `9126a95f9f53c3b511f8e8c0416fb079e946e1d776b4464181093fcd4f4bc312`；主 App 与 Widget `0.2.4 / 86`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变。
- v32-28-fan-scale 实测：`npm run build`（Build 85）、`npm test` 404 项、`browser-home`、`browser-comfort` 全通过；390×844 浅/深双主题 CDP + 3× 墨迹量化：总里程四格标签 `lTop=708.5px`、读数 `<b>` `top=724.5px / bottom=745.45px`、字号均 `18.72px`（「未充电」与数字视觉中心差 2px/3×，已齐平）；空调详情页温度行与风量行 `−/+` 图标均 `20×20px`，1–9 刻度中心 `154.75..311.5px` 与滑条 thumb 行程 `154.75..311.75px` 对齐，点击 4 档即更新为「4 档」；320/359/375/390/430 断点浅/深均无溢出。主 App 与 Widget `0.2.4 / 85`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变。
- v32-27-drag-align 实测：`npm run build`（Build 84）、`npm test` 404 项、`browser-home`、`browser-comfort` 全通过；390×844 浅/深双主题按用户参考图相同读数（10,437 km / 未充电 / 9.0 °C / —）3× 截图与几何量化：四格标签 `lTop=708.5px`、读数 `<b>` `bottom` 同始于 `724.5px`（「未充电」因小字号底缘 `742.39px`，其余 `745.45px`），四格同一水平线且后三格左内偏移保持 `10px`；风量弹层 `292×125.89px`、轨道宽 `260px`、`role="slider"` 热区 `260×30px`，模拟按住从 2 档连续拖至 6 档采样 `--fan-pos` `25%→38.08%→51.92%→68.08%→85%`、滑块中心 `93→127→163→205→249px`、读数 `2→3→4→5→6 档`，松手弹出「确认发送空调设置？风量 6 档」，确认后按钮徽章更新为 `6`；320/359/375/390/430 断点浅/深均无溢出、四格标签对齐。主 App 与 Widget `0.2.4 / 84`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变。
- v32-26-mileage-restore 实测：`npm run build`（Build 83）、`npm test` 404 项、`browser-home`、`browser-comfort` 全通过；393×852 浅/深双主题按用户参考图相同读数（10,437 km / 未充电 / 8.0 °C / 8.0 km）3× 截图比对：分隔线间距 252.6/252.9px（参考图 250/251px），后三格文字距分隔线 30px（参考图 31px），首格文字距卡片左缘 42px（参考图 44px），四格标签与数值左缘逐格对齐，`未充电` 与数字字形墨迹基线差与参考图一致；320/359/375/393/430 断点浅/深均无溢出（后三格 padding 10px / ≤359px 5px）。主 App 与 Widget `0.2.4 / 83`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变。
- v32-25-fan-dial 实测：`npm run build`（Build 82）、`npm test` 404 项、`browser-home`、`browser-comfort` 全通过（`browser-demo` 仅 `.location-card` 表面样式为 v32-19 底色统一后的既有过时断言，与本轮改动无关）；393×852 浅/深双主题 CDP 采样：风量按钮 `FanDial` 数字与图标中心偏差 `dx=0px / dy=-0.63px`，进度条弹层 `292×117.9px`、滑块中心与当前档刻度中心偏差 `-0.01px`；总里程四格标签与读数左内偏移均为 `4px`，四格标签 `labelY=716.5px`、读数 `<b>` `top=732.5px`、主读数 `bottom=753.61px`（「未充电」为 `750.53px`，字号 `16.113px`），严格同一水平线；320/359/375/393/430 断点浅/深均无溢出。主 App 与 Widget `0.2.4 / 82`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变。
- v32-24-fan-mileage 实测：`npm run build`（Build 81）、`pnpm typecheck`、`npm test` 404 项、`browser-home`、`browser-comfort` 全通过（`browser-demo` 仅 `.location-card` 表面样式为 v32-19 底色统一后的既有过时断言，与本轮改动无关）；393×852 浅/深双主题 CDP 采样：风量按钮数字与风扇图标中心偏差 `centerDx=centerDy=0px`，圆底与按钮底色同步（浅色 `rgb(255,255,255)` / 深色 `rgb(25,35,45)`，`data-on` 高亮 `#e2efff` / `#294860`）；风量档位弹层 `272×162.4px`，4 列两行（1–4 / 5–7 第二行自动居中，8 档时为 4+4）、上排风扇下排纯数字、当前档位主题强调色高亮，320/359/375/390/430 断点浅/深均无溢出；总里程四格模拟「未充电」中文字形后标签 `labelY=716.5px, height=14px`、读数 `valueY=732.5px, height=24px`、`<b>` `top=732.5px / bottom=753.61px` 四格完全一致，标签还原为「总里程 / 充电功率 / 电池最低温 / 充电后行驶」。主 App 与 Widget `0.2.4 / 81`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变。
- v32-23-polish 实测：`npm run build`（Build 80）、`pnpm typecheck`、`npm test` 404 项、`browser-home`、`browser-comfort` 全通过（`browser-demo` 的 `.location-card` 表面样式断言为 v32-19 底色统一后的既有过时断言，与本轮改动无关）；393×852 浅/深双主题 CDP 采样：总里程四格标签与读数居中偏差均 0px，四个读数 `top=732.5px`、`bottom=753.61px`、字号均 `18.864px`（完全同一水平线），标签为「总里程 / 充电功率 / 电池温度 / 充电后行驶」，充电管理页同步显示「电池温度」；首页空调卡三按钮（预设、座椅、风量「2档」）在 320/359/375/393/430 断点均不溢出，点按风量按钮弹出「风量档位」1–7 档（当前 2 档高亮）；座舱两排底图两条竖直硬边已消除、方向盘轮廓完整。主 App 与 Widget `0.2.4 / 80`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变。
- v32-22-mileage-left 实测：`npm run build`（Build 79）、`pnpm typecheck`、`npm test` 404 项、`browser-home`、`browser-comfort` 全通过；393×852 浅/深双主题 CDP 采样，总里程四格 `labelX === valueX`、左内偏移均为 4px（一致），垂直内容中心与格中心偏差 ≤0.01px，各格数值均在格内无跨格重叠；320/359/375/393/430 断点左内偏移均为 4px、垂直偏差 ≤0.01px、无溢出；胎压卡与 v32-19 基线逐样式一致（`grid-template-columns: 36.5px 30px 36.5px`，图标 `28×58`，无 `transform`）。主 App 与 Widget `0.2.4 / 79`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变。
- v32-21-tire-shape 实测：`npm run build`（Build 78）、`pnpm typecheck`、`npm test` 404 项、`browser-home`、`browser-comfort` 全通过；393×852 浅/深双主题 CDP 采样，胎压车身宽高比 0.434（与原始 39.6:90 一致，无拉伸变形）、车身 25.75×59.4px（原 19.8×52.2px），左右轮与对应读数「0 后 / 2 前」的间距均为 5.31px（上下两排一致）；320×568、359×700、375×667、430×932 断点间距 4.2–8.4px、无数字或车身重叠，总里程条保持垂直居中且水平 `column-gap` 已恢复（8px / ≤359px 4px）。主 App 与 Widget `0.2.4 / 78`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变。
- v32-20-align 实测：`npm run build`（Build 77）、`pnpm typecheck`、`npm test` 404 项、`browser-home`、`browser-comfort` 全通过；393×852 浅/深双主题 CDP 采样，总里程条四格内容中心与格中心偏差 ≤0.01px（此前约 -4px），胎压车车身 42.5×59.4px（原 19.8×52.2px）、四轮中心与四角读数中心的水平差 4.2px / 垂直差 5.7px，四角读数均未与车身或卡片边界重叠；320×568、359×700、375×667、430×932 断点均无溢出，水平差 ≤7.3px，里程条四格偏差 ≤0.01px。主 App 与 Widget `0.2.4 / 77`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变。
- v32-19-tile-uniform 实测：`npm run build`（Build 76）、`pnpm typecheck`、`npm test` 404 项、`browser-home`、`browser-comfort` 全通过；393×852 浅/深双主题 CDP 采样，胎压卡与车辆控制卡四点 RGB 完全一致（浅色 `[243,248,250] / [242,247,249] / [242,247,249] / [241,246,248]`，深色 `[35,45,56] / [33,43,53] / [35,45,56] / [32,42,52]`，色差 0），三张工具卡与总里程条共用 `--tile-surface`、`backdrop-filter:none`，充电管理卡绿色波形保留。主 App 与 Widget `0.2.4 / 76`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变。
- v32-18-fee-stable 实测：`npm run build`（Build 75）、`pnpm typecheck`、`npm test` 404 项全通过；393×852 浅/深双主题 CDP 复现并验证行程→充电切换 90ms 滚动中及稳定态：四列标签均单行（17px）、首末大字号读数与中间读数均单行（35/24/24/35px），滚动中列位 `[22, 122.3, 187.6, 262]` 与稳定态完全一致；375px 四列 `[21.2, 121.2, 182.5, 252.4]`、320px 2×2 `[18.1, 18.1, 164, 164]` 均无折行。主 App 与 Widget `0.2.4 / 75`，两层 `CodeResources` 全匹配（101/99、4/3），Mach-O 代码段与 `Assets.car` 未变。
- v32-16-icon-stable 实测：`npm run build`（Build 73）、`pnpm typecheck`、`npm test` 404 项、`browser-home`、`browser-comfort`、`browser-local-session --window-control-only`、`--door-lock-timeout-only` 通过，`browser-features.mjs` 仅关于页既有失败；393×852 浅/深双主题快捷按钮特写核对五个 SVG 均为 `display:block; transform:matrix(1,0,0,1,0,0); backface-visibility:hidden`，车窗为关闭态图标（与未知态一致）；视频逐帧分析确认后备箱图标质心在车况刷新前后无位移（`112.53,197.20 → 112.52,197.21`），车窗图标在车况到达帧从 `sideWindowOpen` 跳为 `sideWindow`，本次已统一。主 App 与 Widget `CFBundleShortVersionString=0.2.4`、`CFBundleVersion=73`，两层签名全匹配、代码段未变。
- v32-15-version 实测：主 App 与 `LeapWidget.appex` 的 `CFBundleShortVersionString=0.2.4`、`CFBundleVersion=72`；两层 `CodeDirectory` 均为 `flags=0x2, hashSize=32, hashType=2`，Info.plist / CodeResources 特殊槽位哈希匹配，主包 CodeResources 101/99 项、Widget 扩展 4/3 项全匹配；两个 Mach-O 代码段逐字节未变，`Assets.car` 与 `public`（69 文件，含 Build 72）与 v32-14 一致。
- v32-14-orange-badge 实测：`npm run build`（Build 72）、`pnpm typecheck`、`npm test` 404 项、`browser-home`、`browser-comfort`、`browser-widget-confirm` 通过；393×852 浅/深双主题截图核对「修改版」徽章为橙色系（浅色文字 `rgb(180,83,9)` / 底色 `rgb(255,240,212)` / 描边 `rgba(255,166,0,.4)`，深色文字 `rgb(255,194,102)` / 底色 `rgb(73,53,20)` / 描边 `rgba(255,166,0,.45)`），尺寸 `52.6×22px`、位置 `x=220.8px` 与 v32-13 一致；安装包仅 `public` 与 ad-hoc 重签变化，`Info.plist`、`Assets.car`、Mach-O 代码段逐字节未变。
- v32-13-welcome 实测：`npm run build`（Build 71）、`pnpm typecheck`、`npm test` 404 项、`browser-home`、`browser-comfort`、`browser-widget-confirm` 通过；393×852 浅/深双主题欢迎弹窗实测「修改版」徽章 `52.6×22px`、距标题文字 `10px`、位置 `x=220.8px` 与标注红框吻合，浅色 `#286bb5` / 深色 `#8ac0fa` 强调色自适应；安装包仅 `public` 与 ad-hoc 重签变化，`Info.plist`、`Assets.car`、Mach-O 代码段逐字节未变。
- v32-12-coldstart 实测：`npm run build`（Build 70）、`pnpm typecheck`、`npm test` 404 项、`browser-home`、`browser-comfort`、`browser-widget-confirm` 通过，`browser-features.mjs` 定位标与其余断言通过（关于页第 950 行既有失败除外）；393×852 浅/深双主题首页与车辆位置页截图核对，空调按钮左右距各 `36.3px`、地图按钮距右 `12px`、定位标热区 `44×44` / SVG `15×15` / 光学补偿 `translate(.5px,-1px)`，与 v32-11 一致；安装包仅 `public` 与 ad-hoc 重签变化，`Info.plist`、`Assets.car`、Mach-O 代码段逐字节未变。
- v32-11-mapui 实测：`npm run build`（Build 69）、`pnpm typecheck`、`npm test` 404 项、`browser-home`、`browser-comfort` 通过，`browser-features.mjs` 定位标与其余断言通过（关于页第 950 行既有失败除外）；393×852 浅/深双主题实测图标模式「车内空调」卡片下方两圆按钮距卡片左右各 `36.3px`、地图卡片按钮仍距右 `12px`；「车辆位置」页车标白色像素重心与圆心偏差由 `(-0.5pt, +1.02pt)` 降至 `(-0.01pt, +0.05pt)`；安装包仅 `public` 与 ad-hoc 重签变化，`Info.plist`、`Assets.car`、Mach-O 代码段逐字节未变。
- v32-10-mapui 实测：`npm run build`（Build 68）、`pnpm typecheck`、`npm test` 404 项、`browser-home`、`browser-comfort` 通过，`browser-features.mjs` 车辆位置页定位标断言通过（第 949 行关于页既有失败除外）；393×852 浅/深双主题实测 `.location-page .amap-car` 点击热区 `44×44`、圆标与 SVG 均为 `position:absolute; inset:0; margin:auto` 同心居中、可见圆标 `28×28`、SVG `15×15`，中心偏差 0px；安装包仅 `public` 与 ad-hoc 重签变化，`Info.plist`、`Assets.car`、Mach-O 代码段逐字节未变。
- v32-9-mapui 实测：`npm run build`（Build 67）、`pnpm typecheck`、`npm test` 404 项、`browser-home`、`browser-comfort` 通过，`browser-features.mjs` 车辆位置页定位标断言通过（第 949 行关于页既有失败除外）；393×852 浅/深双主题实测 `.location-page .amap-car` 点击热区 `44×44`、可见圆标 `28×28` + `1.5px` 白边、光晕 `5/6px`、车标 SVG `15×15`，中心偏差 0px；安装包仅 `public` 与 ad-hoc 重签变化，`Info.plist`、`Assets.car`、Mach-O 代码段逐字节未变。
- v32-8-mapui 实测：`npm run build`（Build 66）、`pnpm typecheck`、`npm test` 404 项、`browser-home`、`browser-comfort` 通过，`browser-features.mjs` 车辆位置页定位标居中与点击尺寸断言（第 487–488 行）通过（第 949 行关于页「无公开安装包时不拼接虚假下载地址」为 v24 移除更新按钮后的既有失败）；393×852 浅/深双主题实测 `.location-page .amap-car` 点击热区 `44×44`、可见圆标 `34×34` + `2px` 白边、光晕 `7/8px`、车标 SVG `18×18`，中心偏差 0px；安装包仅 `public` 与 ad-hoc 重签变化，`Info.plist`、`Assets.car`、Mach-O 代码段逐字节未变。
- v32-7-mapui 实测：`npm run build`（Build 65）、`pnpm typecheck`、`npm test` 404 项、`browser-home`、`browser-comfort` 全部通过；393×852 浅/深双主题 CDP 实测图标模式 `.tile-actions` 末按钮距右 12px / 距底 10px、首页 `.map-pin` 为 `34×34`、底部 `.mileage-cell` 四列 `align-items:center; text-align:center` 且标签与数值中心偏差 ≤0.01px；`widgetMapSnapshot` 3x 画布 `960×756`、`widgetMapRevision=6`，Apple 与高德各自的地理框与 v32-6 等价，仅源像素密度与蓝点尺寸变化；安装包仅 `public` 与 ad-hoc 重签变化，`Info.plist`、`Assets.car`、Mach-O 代码段逐字节未变。
- v32-6-mapui 实测：`npm run build`、`pnpm typecheck`、`npm test` 404 项、`browser-home`、`browser-comfort` 通过；393×852 浅/深双主题在图标模式下实测地图卡片 `.tile-actions` 按钮靠右下对齐（距右边 12px、距底 10px），`.map-pin` 为 `42×42` 居中于锚点，无错位；`widgetMapSnapshot` 2 倍画布与原生 `LeapWidget.swift` 锚点比例、覆盖范围等价，仅像素密度翻倍；安装包 8,159,725 字节，SHA-256 `23f33dd6b09125bb5faee4e38d2887824c918c75f331828919a98e78c72e8e7d`，浅层 ad-hoc `flags=0x2`、CodeResources 101/99 项全匹配、Mach-O 代码段未变。
- `pnpm typecheck` 通过；`npm test` 404 项通过（含地图暗色调、小组件地图色调、胎压测试）。
- v32-5-signed 实测：在 v32-5 基础上移除 3 个旧启动屏 nib、浅层 ad-hoc 重签主 bundle（`App` 与 `_CodeSignature/CodeResources` 变化，`App` 仅 load commands 与签名区变化、代码段 `8192..__LINKEDIT` 逐字节不变，entitlements 保持 `group.com.leapmore.app`），CodeDirectory `flags=0x2(adhoc)` 与 v32 / v32-4 一致，slot -1（Info.plist）、slot -3（CodeResources）、slot -5（entitlements）哈希及 CodeResources 的 101 项 `files` / 99 项 `files2` 全部匹配；`CFBundleIdentifier=com.leapmore.app`、显示名 `LeapMore`、可执行文件 `App`、原生版本 `0.2.2 / 39` 均与旧包一致，故 iOS 视为同一 App，删除旧 App 后重装不会残留双图标或旧启动屏快照。产物 8,159,702 字节，SHA-256 `64ec139867304a669de089d1a60ece6cee017f89b0a41c1a905730e3131192de`；仍需真机删除旧 App 重装后确认浅色启动白底。
- v32-4 实测：`npm run build`、`npm test` 404 项通过；`browser-home`、`browser-comfort` 通过；阻断全部外部 CSS/JS 后实测「系统深色 + App 浅色」首屏为 `color-scheme: light only`、`body: rgb(255, 255, 255)`、`meta[name=color-scheme]: light`，「系统深色 + App 深色」为 `dark` / `rgb(19, 25, 31)` / `dark`，「系统浅色 + 跟随系统」为 `light only` / `rgb(255, 255, 255)`，`widget-control` 保持透明；安装包 `leapmore-build.json` 为 `0.2.4` / Build 62。
- v32-3 实测：`npm run build`、`npm test` 404 项通过；`browser-home`、`browser-comfort` 通过；`browser-features.mjs` 温控多车型/尺寸/主题断言（含两行滑块、风量调节、布局对齐）及控车、预设、地图、主题等其余断言通过（关于页两处既有断言除外）；393×852 深色 C10 实测风量滑块紧接目标温度下方，车况上报 2 档，点「提高风量」变为 3 档并出现「发送空调设置」；安装包 `leapmore-build.json` 为 `0.2.4` / Build 61。
- v32-2 实测：`npm run build`、`npm test` 404 项通过；`browser-home`、`browser-comfort` 通过；无头浏览器深色温控页截图对比确认座舱图四边已融入 `#2c3743`、座椅与按钮位置不变，浅色温控页效果未变；`browser-features.mjs` 关于页既有失败与本次无关；安装包 `leapmore-build.json` 为 `0.2.4` / Build 60。
- v32-1 实测：`npm run build`、`npm test` 404 项通过；阻断所有外部 CSS/JS 后用无头浏览器验证深色系统首屏 `getComputedStyle(body).backgroundColor` 已为 `rgb(19, 25, 31)`、浅色为 `rgb(255, 255, 255)`、`widget-control` 窗口保持透明；`browser-home`、`browser-comfort` 通过；安装包 `leapmore-build.json` 为 `0.2.4` / Build 59。
- v32 实测：`npm run build`（含 `tsc --noEmit`）通过；`npm test` 404 项通过；`tests/browser-ui-refresh.mjs` 中 100% 电量在 320/375/430/390px 下间距 ≥12px 断言通过（该测试随后在常用地址新增按钮断言处遇既有失败，与本次无关）；`tests/browser-home.mjs`、`tests/browser-comfort.mjs` 通过；安装包内 `leapmore-build.json` 为 `0.2.4` / Build 58。
- v31 实测：`npm run build`（含 `tsc --noEmit`）通过；`npm test` 404 项通过；`tests/browser-home.mjs`、`tests/browser-comfort.mjs` 通过；`tests/browser-features.mjs` 深色文字描边断言恢复为 `rgb(237, 243, 248)` 并通过（关于页「无公开安装包时不拼接虚假下载地址」断言为 v24 移除更新按钮后的既有失败，与本次无关）；无头浏览器确认深色 `--night-floor: #13191f`、`--card: #202831`、`--text: #edf3f8`、`--tile-face: rgba(48, 52, 58, .64)`，温控页仍无「主驾 / 副驾」文字且座椅横向居中。
- v30 实测：`npm run typecheck` 通过；`npm test` 404 项通过；`tests/browser-home.mjs`、`tests/browser-comfort.mjs` 通过；`tests/browser-features.mjs` 中深色文字颜色断言曾同步更新为白色；320–430px 宽度温控页 7 个座舱按钮无重叠、不越界；方向盘与座椅按钮中心与背景对齐。
- v29 实测：`tests/browser-home.mjs` 通过；无头浏览器在 320/360/375/390/430px 宽度下验证温控页 7 个座舱按钮无重叠、不越界；浅色 / 深色两版背景与方向盘加热、座椅加热交互均正常；`npm run typecheck`、`npm test` 404 项通过。
- v28 实测：`tests/browser-home.mjs` 通过；`tests/browser-local-session.mjs --door-lock-timeout-only`、`--window-control-only` 通过；无头浏览器验证车窗按钮在刷新等待期保持 `opacity: 1`，其他被禁用按钮仍为 `0.46`。
- v27 实测：无头浏览器验证首页「解锁 / 上锁」两个按钮的确认弹层、发送、状态回显（车门未锁 / 车门已锁）及 320–430px 布局。
- 浏览器测试覆盖首页、演示流程、功能页、标签滑动、下拉刷新、地图密钥与瓦片缩放。
- 安装包内 37 个原生文件（App 二进制、签名、Assets、小组件等）与官方 0.2.2 底包逐字节一致，仅 `public` 前端资源更新。
