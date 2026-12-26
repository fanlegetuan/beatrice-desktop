<h1 align="center">Beatrice Native Client (NSH)</h1>

<p align="center">
  <strong>基于 Native Shell (<code>nsh</code>) + Rust 重写的 Beatrice 轻量原生桌面客户端</strong>
</p>

<p align="center">
  100% 兼容官方 <a href="https://github.com/Lickks/beatrice"><strong>Lickks/beatrice</strong></a> 服务端与管理端 · 后端零改动 · 单进程超低内存占用
</p>

<p align="center">
  <a href="#与官方-beatrice-的关系">与官方关系</a> ·
  <a href="#性能与内存对比">性能对比</a> ·
  <a href="#快速使用">快速使用</a> ·
  <a href="#从源码构建">从源码构建</a> ·
  <a href="#致谢与许可证">许可证 (Apache-2.0)</a>
</p>

---

## 项目简介

本项目是 [Beatrice](https://github.com/Lickks/beatrice) 桌面客户端的独立原生替代实现，将原版基于 Electron / Chromium 的桌面客户端完整迁移至 **[Native Shell (`nsh` v0.11.1)](https://github.com/longbridge/nsh) + TSX UI + Rust (`beatrice-native`)**。

- **与官方服务端 100% 协议兼容**：直接对接原版 Beatrice Control Plane（`/auth/*`、`/team/v1/*`、SSE `/team/v1/events`）与 Execution Node（JSON-RPC `/rpc`、WebSocket `/cc-mgr`、`/codex-app-server`、`/term`、`/ssh-term`），**无需对服务端和管理端做任何修改**。
- **开箱即用的轻量原生体验**：单进程原生渲染（无多进程 Chromium 内存复制），Windows 下采用本地 `.ttf` 磁盘直映射、WAL SQLite 持久化与 DPAPI 凭据加密。

---

## 与官方 Beatrice 的关系

- **服务端与网页管理端**：请直接前往官方仓库 [**Lickks/beatrice**](https://github.com/Lickks/beatrice) 部署与维护。
- **桌面客户端**：本仓库仅提供兼容的轻量原生桌面客户端。部署好官方 Beatrice 服务端后，直接下载本仓库发布的客户端并填写服务器地址登录即可。

---

## 性能与内存对比

以下为 Windows 11 同机实测对比（相同账号、同等 Solo + Team 功能）：

| 指标 | 原版 Electron 客户端 | 本项目（NSH + Rust） | 对比 |
| --- | ---: | ---: | --- |
| 进程数 | 10 个进程（Chromium 多进程） | **1 个进程** | 单进程原生 |
| 空闲状态内存（任务管理器） | ~313.6 MB | **~46 MB** | **约降低 85%** |
| 前台最大化活跃内存 | 500–800+ MB（多会话） | **~107–110 MB** | **显著降低** |
| 最小化 / 托盘驻留内存 | ~150+ MB | **~10 MB** | 几乎零存在感 |
| 安装包体积（Windows） | ~120+ MB | **~42 MB** | 轻量化分发 |

---

## 核心特性

- **Solo 工作台**：支持 Claude Code 与 Codex 双引擎、流式 Markdown / KaTeX 数学公式 / 纯 Rust Mermaid 流程图渲染、原生语法高亮（`syntect`）、工具调用与权限审批卡片、多窗口与分屏隔离、任务历史搜索与定时自动化。
- **Team 协同工作台**：完整支持收件箱、任务看板/列表/甘特图、目标、项目与云端文件、唤醒/自动调度、数字员工与小队管理、1:1 对话、Skills、用量统计与空间设置，实时 SSE 增量同步。
- **右侧工具栏与本地桌面工具**：交互终端（PTY / SSH）、Git Diff 审查与文件浏览器、存档点、内嵌浏览器及客户端侧桌面工具桥接。
- **原生体验与安全加固**：11 套内置主题与动/静态壁纸、多语言（简体中文 / 繁體中文 / English）、Windows 系统托盘与全局快捷键、WAL SQLite 本地缓存与 Windows DPAPI 密钥域隔离加密。

---

## 快速使用

1. 按 [Lickks/beatrice](https://github.com/Lickks/beatrice) 文档部署服务端并在网页管理端开通账号。
2. 前往本仓库 **Releases** 页面下载对应平台的安装包（如 Windows 的 `Beatrice-setup.exe` 或绿色便携包 `Beatrice.zip`）。
3. 启动客户端，输入你的 Beatrice 服务器地址与账号密码即可登录使用。

---

## 从源码构建

### 环境要求

- **Native Shell CLI**：`nsh` `v0.11.1`（安装方式见 [nsh.dev](https://nsh.dev) / [longbridge/nsh](https://github.com/longbridge/nsh)）
- **Rust 工具链**：`stable`（需支持 Edition 2024）
- **Node.js**：`>= 22`（仅用于运行架构/契约校验与工具脚本，客户端运行不依赖 Node）

### 常用命令

```bash
# 1. 类型检查与 Rust 原生扩展校验
nsh check

# 2. 启动本地开发模式（热重载）
nsh dev

# 3. 打包 Windows 发行版（输出至 .nsh/out/Beatrice/、Beatrice.zip、Beatrice-setup.exe）
nsh package --target windows
```

### 质量门禁与测试

```bash
# 静态分层架构检查（0 循环依赖、0 跨层反向依赖）
node scripts/arch-guard.mjs

# 协议与守卫检查
node scripts/parity-audit.mjs --strict-guards

# 启动分片体积预算检查
node scripts/bundle-budget.mjs --build

# Rust 原生扩展单元测试
cargo test --manifest-path ext/beatrice-native/Cargo.toml --lib

# 完整客户端协议与 UI 回归测试（含 0 effect 二次重算告警门禁）
nsh test -j 6
```

---

## 仓库目录结构

| 目录 | 说明 |
| --- | --- |
| `App.tsx`, `src/app/` | 应用入口、壳层、多窗口、托盘与快捷键 |
| `src/state/` | 响应式状态、认证与 SSE 生命周期、WAL SQLite 持久化与 DPAPI 加密 |
| `src/transport/` | Control Plane REST/SSE 客户端、Execution Node JSON-RPC / WebSocket 适配器 |
| `src/agent/`, `src/desktop-tools/` | Claude Code / Codex 运行时适配与本地桌面工具实现 |
| `src/features/` | Solo、Team、右侧边栏与设置窗口 UI 模块 |
| `src/components/`, `src/theme/`, `src/i18n/` | 共享聊天/富文本/输入组件、主题与字体配置、多语言字典 |
| `ext/beatrice-native/` | Rust 原生扩展（SQLite WAL、DPAPI、Mermaid SVG、RaTeX 公式、代码高亮、本地主机工具） |
| `scripts/`, `tools/dev-proxy/` | 架构/预算/协议校验脚本、换牌工具与本地开发代理 |

---

## 品牌定制与素材说明

- 如需二次分发或替换为自定义品牌名称/应用 ID，可使用内置换牌脚本：`node scripts/rename-brand.mjs --help`。
- `assets/` 目录下的角色立绘、预设头像与壁纸沿用自上游 [Lickks/beatrice](https://github.com/Lickks/beatrice) 项目；如需商业二次分发，请根据实际需要自行替换品牌与角色视觉素材。

---

## 致谢与许可证

- **上游项目**：感谢 [**Lickks/beatrice**](https://github.com/Lickks/beatrice) 开源了完整的团队自托管 AI 工作台架构、服务端与桌面端设计。
- **原始桌面端来源**：感谢 [**makecindy/cindy**](https://github.com/makecindy/cindy)（XD Inc.）奠定的客户端体验与协议基础。
- **原生框架**：感谢 [**longbridge/nsh**](https://github.com/longbridge/nsh)（Native Shell）提供的高性能原生跨平台框架。

本项目采用 [**Apache License 2.0**](LICENSE) 开源许可，允许商用、修改与再分发。上游项目与第三方组件的版权及署名声明详见 [**NOTICE**](NOTICE)。
