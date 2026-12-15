# 🚀 Video Stream Monitor (视频流监控)

一个轻量级的油猴脚本，专为 YouTube 和 Bilibili 深度用户设计。实时监控视频流 CDN 节点地理位置、平滑下载网速，并增强原生统计面板。

---

## ✨ 功能特性

* **多端深度适配**：完美兼容 YouTube (Stats for nerds) 和 Bilibili (新旧版播放器) 的详细统计面板。
* **智能 IP 定位**：
    * 自动解析视频流 CDN 节点的地理位置（显示 `[国家 城市]`）。
    * **双重回退机制**：若无法直接获取视频节点 IP，则自动显示当前用户的出口 IP 位置，告别"获取中"卡死。
* **平滑网速显示**：采用环形缓冲滑动窗口算法，每秒更新平稳的 `MB/s` 数值，避免数据剧烈跳动。
* **面板增强**：在 YouTube/B站 原生的 `Kbps` 数据后自动追加绿色的 `(MB/s)` 换算标注；B站按文本定位 Video/Audio Speed 双行，兼容新版播放器的 SVG 迷你图结构。
* **多语言支持**：界面自适应浏览器语言（支持简/繁/英）。
* **省电模式**：标签页隐藏时自动暂停主循环，恢复后继续。

---

## 📥 安装方式

1.  首先确保已安装 [Tampermonkey](https://www.tampermonkey.net/) (油猴) 扩展。
2.  [点击此处安装脚本](https://raw.githubusercontent.com/shuiyind/mycode/main/video-stream-monitor/video-stream-monitor.user.js)
3.  **权限说明**：首次运行若弹出跨域请求警告，请选择 **"总是允许全部域名"** 以确保 IP 解析功能正常。

---

## 🛠 技术细节

* **数据接口**：地理位置由 `ipapi.co` 与 `ip-api.com` 动态提供。
* **性能优化**：通过 `PerformanceObserver` 监听资源请求，仅在视频流切换时触发位置更新；速度窗口使用 `Float64Array` 环形缓冲，O(1) 入队出队。
* **安全性**：仅获取视频 CDN 节点的 IP，不涉及用户敏感隐私。
* **缓存策略**：对已查询的视频节点主机名进行 5 分钟 TTL 缓存（上限 20 条），避免重复请求。

---

## 📝 更新日志

* **v1.6.1** (2026-12-15):
    * 修复统计面板 MB/s 标注 1 秒闪烁：面板每秒重渲染 Speed 行会抹掉注入的标注，新增播放器容器 MutationObserver（80ms 防抖）在重渲染后补回；标注文本相等时不写入，避免 observer 自循环。
* **v1.6.0** (2026-12-15):
    * B站统计面板适配新版播放器（4.10.x）：按 Kbps 文本节点定位 Video Speed / Audio Speed 两行并追加 MB/s 标注，不再依赖旧类名选择器。
    * 移除绑定旧类名的 B站信息面板 MutationObserver，改为主循环每秒扫描一次。
* **v1.5.1** (2026-12-15):
    * 移除 v1.5.0 误加的详情页悬浮徽章（需求方向调整：流量显示应适配统计面板的 Video/Audio Speed 行）。
* **v1.5.0** (2026-12-15):
    * B站详情页新增页面级流量悬浮徽章（右上角常驻），不再依赖播放器控制栏显隐。
    * 修复站内切换视频后播放器重建、徽章丢失的问题：注入逻辑改为每秒校验 DOM 存活并自动重注入。
* **v1.4.0** (2026-12-15):
    * 速度窗口改用 `Float64Array` 环形缓冲，O(1) 入队出队，替代数组 `shift()`。
    * IP 缓存增加 5 分钟 TTL 及容量上限 20 条，防止内存无限增长。
    * B站 `bootObserver` 移除 `subtree: true`，仅观察顶层 childList，降低全树监听开销。
    * 标签页隐藏时暂停主循环（`visibilitychange`），节省后台资源。
    * `injectUI` 成功后设置标记，停止每秒重复查询 DOM。
    * 提取配置常量为顶部变量，提升可读性与可维护性。
* **v1.3.2**:
    * 修复 YouTube 面板 MB/s 标签自我污染显示 0.00 的问题。
* **v1.3.1**:
    * 修复 B 站顶栏速度始终显示 0.00 MB/s：改为三级取数（面板实测 / transferSize / 码率估算）。
* **v1.3.0**:
    * 修复网速数值并非真实下载速度：改用 `PerformanceObserver` 的 `transferSize/duration` 计算。
    * 修复 B 站信息面板增强失效、速度不更新、Kbps 千分位解析错误等问题。
    * YouTube 行内无独立数据节点时回退到整行追加 MB/s 标签。
    * 修复视频节点 IP 查询无结果时位置卡"获取中"的问题。
* **v1.0.16**:
    * 优化 B 站页面性能，停用重复 `setInterval`，改由 `MutationObserver` 全权负责。
* **v1.0.0**:
    * 初始版本发布。

---

## 🤝 贡献与反馈

如果您在使用过程中发现任何 BUG 或有新的功能建议，欢迎提交 [Issues](https://github.com/shuiyind/mycode/issues) 或 Pull Request。
