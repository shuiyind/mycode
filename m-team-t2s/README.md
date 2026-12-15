# M-Team 繁简转换 (OpenCC 高性能版)

针对 M-Team 专门优化的繁体转简体脚本，采用批量渲染技术，实现零延迟、无感知的阅读体验。

### 🚀 一键安装
[![Install](https://img.shields.io/badge/Install-Click%20to%20Install-green?style=for-the-badge&logo=tampermonkey)](https://raw.githubusercontent.com/shuiyind/mycode/main/m-team-t2s/m-team-t2s.user.js)

### ✨ 功能特点
- **零延迟转换**：采用 `document-start` 注入与批量 `MutationObserver` + 帧合并 flush，节点渲染即转换，消除视觉闪烁。
- **精准识别**：基于 [OpenCC-JS](https://github.com/BYVoid/OpenCC) 港台标准字典，支持一简多繁的智能处理。
- **智能过滤**：自动排除 `CODE`、`PRE`、`NOSCRIPT`、输入框等区域，确保技术参数与代码原样保留。
- **动态适配**：完美支持 M-Team 的异步加载列表、悬停预览弹窗及翻页功能。
- **扩展字符集**：覆盖 CJK 基本区、扩展A区及兼容表意文字。

### 🛠 技术细节
- **注入时机**：`document-start`。
- **转换引擎**：OpenCC-JS (hk -> cn)。
- **优化策略**：`TreeWalker` 遍历 + `Set` 去重收集 + 16ms 帧合并批量 flush，避开逐节点同步转换，极低 CPU 占用。
- **加载容错**：轮询等待 OpenCC 就绪（最多 3 秒），修复 `document-start` 时转换器未初始化的竞态。

### 📝 更新日志

* **v1.7.0** (2026-12-15):
    * MutationObserver 改为 Set 收集 + 16ms 帧合并批量 flush，避免逐节点同步转换。
    * CJK 正则扩展到扩展A区（\u3400-\u4dbf）及兼容表意文字（\uf900-\ufaff）。
    * 增加 OpenCC 加载轮询，修复 document-start 时转换器未就绪的竞态条件。
    * 标题转换增加 50ms 防抖，避免 SPA 路由切换时频繁触发。
    * 排除标签增加 NOSCRIPT。
* **v1.6.0**:
    * 重构监听逻辑，消除转换延迟闪烁。
* **v1.0.0**:
    * 初始版本发布。

### 📄 开源协议
MIT License