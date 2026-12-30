# Emby Tizen Lite

为三星 Tizen 电视开发的 Emby 客户端。首要目标是解决现有客户端播不了 MKV 的问题，
同时尽量复刻原 Emby 客户端的其他能力（功能复刻，界面为轻量电视版）。

## 为什么 MKV 会播不了

MKV 只是容器。能否播放取决于里面的视频、音频和字幕编码：

- H.264 / HEVC 视频 + AAC / AC3 / E-AC3 音频：三星 AVPlay 通常可直接播放。
- DTS / DTS-HD / TrueHD 音频：多数三星电视的内置应用不能解码，也不能透传；如果客户端错误地向 Emby 声明支持，服务器就会直连推送，电视随即黑屏、转圈或报错。
- PGS / VobSub 图形字幕：不能按文本字幕渲染，需要服务器烧录。

处理方式：原生 `webapis.avplay` 硬件解码 + 严格 DeviceProfile（声明 MKV 容器、
不声明 DTS/TrueHD），让 Emby 自动 remux/转码不兼容部分；自动优先可解码音轨和
中文文本字幕；直连被拒时自动强制 HLS 转码重试一次；信息键查看播放诊断。

## 支持的格式（0.3.0 起）

原则：电视能硬解的直连播放，电视不能的由 Emby 服务器 remux/转码，
所以下面没列到的格式也能播（走转码），只是多吃服务器性能。

| 类别 | 直连播放（电视硬解） | 服务器转码 |
|---|---|---|
| 容器 | MKV、MP4/M4V/MOV、TS/M2TS/MTS/TP/TRP、AVI/DivX、MPG/MPEG、VOB/VRO、FLV/F4V、ASF/WMV、3GP/3G2、SVI、RMVB/RM、WebM/OGV | 其他容器（如 ISO、BDMV 目录结构由服务器处理） |
| 视频编码 | H.264、HEVC（仅 MKV/MP4/TS 系容器）、AV1、VP8/VP9（WebM）、MPEG-4、MPEG-2/MPEG-1、VC-1、WMV3/2/1、MJPEG、H.263、FLV1、VP6、MS MPEG-4、RV30/RV40 | ProRes、DNxHD、H.264 10bit 高规格、杜比视界等 |
| 音频编码 | E-AC3、AC3、AAC、MP3/MP2、Opus、Vorbis、FLAC、ALAC、WMA、PCM、ADPCM、Cook | DTS/DTS-HD、TrueHD/Atmos、APE、DSF/DFF 等 |
| 音乐容器 | MP3、AAC、FLAC、Opus、OGG/OGA、WAV、M4A/M4B、WMA | APE、AIFF、DSF/DFF 等转 AAC |
| 字幕 | SRT、ASS/SSA、VTT、mov_text、TTXT、SMI/SAMI、SUB、MicroDVD（客户端渲染） | PGS、VobSub、DVB、XSub 图形字幕烧录 |

注意：2025 年后机型三星已移除 WMV/VC-1/WMA 硬解，2026 年后移除 RMVB；
这类文件直连会被电视拒绝，客户端会自动改用服务器转码重试，不会播不了。
老编码（MPEG-4/VC-1/WMV/RMVB 等）只声明到 1080p，超过自动转码。

## 已复刻的原客户端能力（0.5.1）

| 能力 | 状态 |
|---|---|
| 登录 / 多用户管理 | ✅（保存多个用户/服务器，确认键切换，红键删除；只存令牌，不存密码；服务器端设了密码/PIN 的用户每次切换（含开机进入）都要输入，没设的直接进入；设置按用户保存） |
| 首页：继续观看 + 下一集 + 最新添加 | ✅ |
| 我的媒体 / 各媒体库（电影、剧集、音乐、照片、家庭视频等） | ✅ |
| 搜索（电影、剧集、音乐、人物、照片等） | ✅ |
| 排序（名称/添加时间/年份/评分/首播/随机）与筛选（未看/已看/收藏/可继续） | ✅ |
| 收藏、播放列表、合集（含加入/新建） | ✅ |
| 类型、工作室、人物浏览与演职员作品 | ✅ |
| 为你推荐、相似内容、预告片/花絮 | ✅ |
| 详情：评分、类型、演职员、简介、章节、多版本切换 | ✅ |
| 标记已看/未看、收藏/取消收藏 | ✅ |
| 剧集：季/集、全部播放、随机播放、下一集自动播放 | ✅ |
| 音乐：专辑/艺术家/歌曲/播放列表、播放队列、循环 | ✅ |
| 照片：全屏查看、幻灯片 | ✅ |
| 直播电视：频道列表、当前节目、节目单、直播播放 | ✅（需服务器配置且可能需 Premiere） |
| DVR：录制节目/系列、录制列表、录制计划、取消/删除 | ✅（同上） |
| 播放：继续播放、音轨/字幕切换（播放中 ↑/↓）、章节、跳过片头、倍速、队列上/下一项 | ✅ |
| 字幕：SRT/ASS/VTT 客户端渲染、PGS 烧录、字号/背景设置 | ✅ |
| 设置：最大码率、默认播放模式、自动下一集、片头跳过、服务器信息 | ✅ |
| 被其他 Emby 客户端远程控制（WebSocket Play/Playstate/GeneralCommand） | ✅ |
| 服务器通知提醒 | ✅（未读通知、WatchingEye 等 DisplayMessage、服务器重启、媒体库更新、无法播放提醒；浮层展示，确认键关闭，关闭服务器通知时标记已读；设置可关） |
| 进度上报与继续观看同步 | ✅ |

## 尚未复刻 / 不适用电视端

- 离线下载、相机上传、投屏到其他设备、服务器管理（用户/媒体库/插件设置）
- SyncPlay 一起看、多服务器同时登录（可切换，不能同时）
- 在线字幕搜索下载、弹幕
- 杜比视界（三星电视本身不支持，靠服务器转码或 HDR10 兼容层）

## 安装测试

1. 电视开启开发者模式（与 Zencast 装机方式相同）。
2. 用 Apps2Samsung 安装最新 Release 的 `EmbyTizenLite-<版本>.wgt`（覆盖旧版即可），或把本仓库加为 Apps2Samsung 来源直接更新。
3. 输入 Emby 服务器地址（例如 `http://192.168.1.10:8096`）、用户名和密码登录。
4. 先播一个以前播不了的 MKV；若失败，按信息键把诊断发回（不要包含密码/令牌）。

遥控器：方向键移动，确认选择，返回上一级；播放中 ←/→ 快退/快进 30 秒，
↑/↓ 切音轨/字幕，频道 +/- 上/下一项，红键倍速，绿键跳过片头，黄键循环，
信息键诊断。浏览页顶部有搜索框和排序/筛选/刷新（在第一行按 ↑ 进入）。

## 本地打包与测试

```sh
./build.sh          # 输出 dist/EmbyTizenLite-<版本>.wgt（未签名，Apps2Samsung 安装时签名）
node tests/smoke.js # 假 Emby API 冒烟测试：首页/菜单/搜索/片头/设置/MKV 协商
```

## 已知限制

- 尚未在真实电视上验证；直播/DVR 还取决于服务器调谐器与 Premiere 状态。
- AV1、VP9、HEVC 实际支持取决于电视年份/型号；不支持时靠自动转码重试兜底。

## 仓库与自动构建

源码仓库：`humble-learner/emby-tizen-lite`。`dist/` 和 `.wgt` 不进仓库，
由 `build.sh` 生成；`icon.png` 在仓库中以 `icon.png.b64` 保存，打包时自动还原。

GitHub App 不能写入 `.github/workflows/`，所以自动构建模板放在
`docs/github-actions-build.yml`。把它复制为 `.github/workflows/build.yml`
并启用 Actions 后，每次推送到 `main` 会跑冒烟测试、打包 `.wgt`，
并在版本号变化时自动发布同名 Release，供 Apps2Samsung 读取更新。
