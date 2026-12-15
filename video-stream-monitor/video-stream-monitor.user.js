// ==UserScript==
// @name         Video Stream Monitor
// @name:zh-CN   视频流监控
// @name:zh-TW   影像流監控
// @namespace    https://github.com/shuiyind/mycode
// @version      1.6.1
// @description  Real-time monitoring of IP location, smooth network speed, and MB/s conversion for YouTube/Bilibili.
// @author       shuiyind
// @match        *://www.bilibili.com/video/*
// @match        *://www.youtube.com/*
// @grant        GM_xmlhttpRequest
// @connect      ipapi.co
// @connect      ip-api.com
// @run-at       document-end
// @downloadURL  https://raw.githubusercontent.com/shuiyind/mycode/main/video-stream-monitor/video-stream-monitor.user.js
// @updateURL    https://raw.githubusercontent.com/shuiyind/mycode/main/video-stream-monitor/video-stream-monitor.user.js
// ==/UserScript==

(function () {
    'use strict';

    // ==================== 配置 ====================
    const TICK_INTERVAL = 1000;       // 主循环间隔 ms
    const ENHANCE_INTERVAL = 500;     // 原生统计增强间隔 ms（仅 YouTube）
    const IP_CACHE_TTL = 5 * 60 * 1000; // IP 缓存有效期 5 分钟
    const SPEED_WINDOW_SIZE = 5;      // 速度滑动窗口大小
    const PANEL_KBPS_FRESH_MS = 3000; // 面板速度数据有效期

    // ==================== 语言检测 ====================
    const userLang = navigator.language || 'en';
    const isCN = userLang.includes('zh-CN');
    const isTW = userLang.includes('zh-TW') || userLang.includes('zh-HK');
    const isBili = window.location.host.includes('bilibili');

    // ==================== 状态 ====================
    let locationInfo = isTW ? "擷取中" : (isCN ? "获取中" : "Fetching...");
    let smoothSpeedText = "0.00 MB/s";
    const ipCache = new Map(); // hostname -> { result, ts }
    let lastBufferedEnd = 0;
    let lastBufferedTime = Date.now();
    let panelVideoKbps = 0;
    let panelVideoKbpsAt = 0;
    let paused = false; // 标签页隐藏时暂停

    // 环形缓冲：O(1) 入队/出队，替代数组 shift
    const speedRing = new Float64Array(SPEED_WINDOW_SIZE);
    let speedRingLen = 0;
    let speedRingIdx = 0;

    function pushSpeed(v) {
        speedRing[speedRingIdx] = v;
        speedRingIdx = (speedRingIdx + 1) % SPEED_WINDOW_SIZE;
        if (speedRingLen < SPEED_WINDOW_SIZE) speedRingLen++;
    }

    function avgSpeed() {
        if (speedRingLen === 0) return null;
        let sum = 0;
        for (let i = 0; i < speedRingLen; i++) sum += speedRing[i];
        return sum / speedRingLen;
    }

    // ==================== UI ====================
    const infoSpan = document.createElement('span');
    infoSpan.id = 'native-monitor-info';
    infoSpan.style.cssText = "margin:0 15px;white-space:nowrap;font-size:13px;color:#00ff00;display:inline-block;vertical-align:middle;font-weight:bold;text-shadow:1px 1px 1px rgba(0,0,0,0.8);pointer-events:none;z-index:100;";

    function injectUI() {
        if (!document.getElementById('native-monitor-info')) {
            const target = isBili
                ? (document.querySelector('.bpx-player-control-bottom-right') ||
                   document.querySelector('.squirtle-controller-right') ||
                   document.querySelector('.bilibili-player-video-control-bottom-right'))
                : document.querySelector('.ytp-right-controls');

            if (target) {
                if (!isBili) infoSpan.style.lineHeight = "48px";
                target.prepend(infoSpan);
            }
        }
    }

    // ==================== IP 定位 ====================
    function getCachedLocation(hostname) {
        const entry = ipCache.get(hostname);
        if (entry && Date.now() - entry.ts < IP_CACHE_TTL) return entry.result;
        return null;
    }

    function setCachedLocation(hostname, result) {
        ipCache.set(hostname, { result, ts: Date.now() });
        // 防止缓存无限增长
        if (ipCache.size > 20) {
            const oldest = [...ipCache.entries()].sort((a, b) => a[1].ts - b[1].ts)[0];
            ipCache.delete(oldest[0]);
        }
    }

    function fetchPreciseLocation(hostname = '') {
        if (hostname) {
            const cached = getCachedLocation(hostname);
            if (cached) { locationInfo = cached; return; }
        }

        const apiUrl = hostname
            ? `http://ip-api.com/json/${hostname}?lang=zh-CN`
            : `https://ipapi.co/json/`;

        GM_xmlhttpRequest({
            method: "GET",
            url: apiUrl,
            timeout: 3000,
            onload: (res) => {
                try {
                    const data = JSON.parse(res.responseText);
                    const country = data.country_code || data.countryCode || "";
                    const city = data.city || "";
                    const result = `[${country} ${city}]`.replace(/\s\]/, ']').trim();
                    if (country) {
                        locationInfo = result;
                        if (hostname) setCachedLocation(hostname, result);
                    } else if (hostname) {
                        fetchPreciseLocation('');
                    }
                } catch (e) {
                    if (hostname) fetchPreciseLocation('');
                }
            },
            onerror: () => { if (hostname) fetchPreciseLocation(''); }
        });
    }

    fetchPreciseLocation('');

    // ==================== 速度采集 ====================
    const isStreamUrl = (name) =>
        name.includes('googlevideo.com') || name.includes('bilivideo.com') || name.includes('bilivideo.cn');

    const perfObserver = new PerformanceObserver(list => {
        list.getEntries().forEach(entry => {
            if (!isStreamUrl(entry.name)) return;
            try {
                const url = new URL(entry.name);
                fetchPreciseLocation(url.hostname);
            } catch (e) { /* ignore */ }
            if (entry.transferSize > 0 && entry.duration > 0) {
                const speed = entry.transferSize / (1024 * 1024) / (entry.duration / 1000);
                pushSpeed(speed);
            }
        });
    });
    try {
        perfObserver.observe({ entryTypes: ['resource'] });
    } catch (e) {
        console.warn('[Video Stream Monitor] PerformanceObserver not supported');
    }

    // ==================== 原生统计增强（YouTube） ====================
    function enhanceNativeStats() {
        const selectors = '.ytp-sfn-content tr, .ytp-sfn-content > div';

        document.querySelectorAll(selectors).forEach(line => {
            const text = line.innerText;
            if ((text.includes('Speed') || text.includes('速度')) && text.includes('Kbps')) {
                let dataNode = line.querySelector('span:last-child, .info-data, .content');
                if (!dataNode) dataNode = line;

                let existingAddon = dataNode.querySelector('.mbps-addon');
                let rawText = dataNode.innerText;
                if (existingAddon) {
                    rawText = rawText.replace(/\(\d+(\.\d+)?\s*MB\/s\)\s*$/, '');
                }

                const nums = rawText.replace(/,/g, '').match(/[\d.]+/g);
                if (nums) {
                    const kbps = parseFloat(nums[nums.length - 1]);
                    if (!isNaN(kbps) && kbps > 0) {
                        const mbpsValue = (kbps / 8000).toFixed(2);

                        if (!existingAddon) {
                            existingAddon = document.createElement('span');
                            existingAddon.className = 'mbps-addon';
                            existingAddon.style.cssText = "color:#00ff00;font-weight:bold;margin-left:5px;";
                            dataNode.appendChild(existingAddon);
                        }
                        existingAddon.innerText = `(${mbpsValue} MB/s)`;
                    }
                }
            }
        });
    }

    // ==================== B站统计面板适配 ====================
    // 新版播放器（4.10.x）统计面板的 Speed 行带 SVG 迷你图，类名选择器易失效；
    // 这里不依赖类名：按 Kbps 文本节点定位 Video Speed / Audio Speed 两行，
    // 在值节点的兄弟位置插入 MB/s 标注（兄弟节点可避免解析时自我污染）。
    function enhanceBiliSpeedLines() {
        const root = document.querySelector('.bpx-player-container') || document.body;
        const textNodes = [];
        (function walk(n) {
            n.childNodes.forEach(c => {
                if (c.nodeType === 3) textNodes.push(c);
                else if (c.nodeType === 1) walk(c);
            });
        })(root);

        const seen = new Set();
        for (const tn of textNodes) {
            if (!(tn.nodeValue || '').includes('Kbps')) continue;

            let row = tn.parentElement;
            for (let i = 0; i < 6 && row; i++) {
                const rowText = row.textContent || '';
                // 行内应恰好含一个 Kbps 值：排除含多行的面板级容器，避免误挂到 DataRate 等行
                if (/(Speed|速度)/i.test(rowText) &&
                    (rowText.match(/Kbps/g) || []).length === 1 &&
                    rowText.length < 200) break;
                row = row.parentElement;
            }
            const rowText = row ? (row.textContent || '') : '';
            if (!row || !/(Speed|速度)/i.test(rowText) ||
                (rowText.match(/Kbps/g) || []).length !== 1 || seen.has(row)) continue;
            seen.add(row);

            const matched = rowText.replace(/,/g, '').match(/([\d.]+)\s*Kbps/);
            const kbps = matched ? parseFloat(matched[1]) : NaN;
            if (!isNaN(kbps) && kbps > 0 && /video\s*speed/i.test(rowText)) {
                panelVideoKbps = kbps;
                panelVideoKbpsAt = Date.now();
            }
            if (isNaN(kbps) || kbps <= 0) continue;

            let addon = tn.parentElement.nextElementSibling;
            if (!addon || !addon.classList || !addon.classList.contains('mbps-addon')) {
                addon = document.createElement('span');
                addon.className = 'mbps-addon';
                addon.style.cssText = "color:#00ff00;font-weight:bold;margin-left:5px;";
                tn.parentElement.after(addon);
            }
            // 相等时不赋值：避免 innerText 写入触发 characterData 变异、observer 自循环
            const newText = `(${(kbps / 8000).toFixed(2)} MB/s)`;
            if (addon.innerText !== newText) addon.innerText = newText;
        }
    }

    // 面板每秒重渲染 Speed 行（迷你图/数值刷新），注入的标注会被重渲染抹掉，
    // 与主循环的每秒扫描错相就形成 1 秒闪烁；用 MutationObserver 捕获重渲染，
    // 80ms 防抖后补回标注，把消失窗口压到感知不到的级别。
    let biliPanelObserver = null;
    let biliEnhanceDebounce = null;

    function setupBiliPanelObserver() {
        if (!isBili || biliPanelObserver) return;
        const root = document.querySelector('.bpx-player-container');
        if (!root) return;
        biliPanelObserver = new MutationObserver(() => {
            if (biliEnhanceDebounce) return;
            biliEnhanceDebounce = setTimeout(() => {
                biliEnhanceDebounce = null;
                enhanceBiliSpeedLines();
            }, 80);
        });
        biliPanelObserver.observe(root, { childList: true, subtree: true, characterData: true });
    }

    // ==================== B站码率估算 ====================
    function getStreamBitrate(video) {
        try {
            const data = window.__playinfo__ && window.__playinfo__.data;
            const streams = (data && data.dash && data.dash.video) || [];
            const vw = video.videoWidth, vh = video.videoHeight;
            if (!vw || !vh || !streams.length) return 0;
            const match = streams.find(s => s.width === vw && s.height === vh)
                || streams.find(s => Math.abs(s.height - vh) <= 8);
            return match ? (match.bandwidth || 0) : 0;
        } catch (e) { return 0; }
    }

    function estimateBiliSpeed(video) {
        if (!video.buffered.length) return null;
        const now = Date.now();
        const dt = (now - lastBufferedTime) / 1000;
        const end = video.buffered.end(video.buffered.length - 1);
        const growth = end - lastBufferedEnd;
        lastBufferedTime = now;
        lastBufferedEnd = end;
        if (dt <= 0 || growth <= 0) return 0;
        const bitrate = getStreamBitrate(video);
        if (!bitrate) return null;
        return (growth * bitrate) / 8 / (1024 * 1024);
    }

    // ==================== 标签页可见性 ====================
    document.addEventListener('visibilitychange', () => {
        paused = document.hidden;
        if (!paused) {
            // 恢复时重置时间戳，避免计算异常
            lastBufferedTime = Date.now();
        }
    });

    // ==================== 主循环（单一 interval） ====================
    let enhanceTimer = null;

    setInterval(() => {
        if (paused) return;

        injectUI();
        if (isBili) {
            setupBiliPanelObserver();
            enhanceBiliSpeedLines();
        }

        const video = document.querySelector('video');
        let speed = null;

        // 优先级：B站面板实测 > transferSize 实测 > B站码率估算
        if (panelVideoKbps > 0 && Date.now() - panelVideoKbpsAt < PANEL_KBPS_FRESH_MS) {
            speed = panelVideoKbps / 8000;
        } else {
            const avg = avgSpeed();
            if (avg !== null) {
                speed = avg;
            } else if (isBili && video && !video.paused) {
                speed = estimateBiliSpeed(video);
            }
        }

        if (speed !== null) {
            smoothSpeedText = speed.toFixed(2) + " MB/s";
        }
        infoSpan.textContent = `${locationInfo} | ${smoothSpeedText}`;
    }, TICK_INTERVAL);

    // YouTube 需要额外的统计增强循环
    if (!isBili) {
        enhanceTimer = setInterval(enhanceNativeStats, ENHANCE_INTERVAL);
    }
})();
