// ==UserScript==
// @name         Video Stream Monitor
// @name:zh-CN   视频流监控
// @name:zh-TW   影像流監控
// @namespace    https://github.com/shuiyind/mycode
// @version      1.5.0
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

    // B站详情页页面级悬浮徽章：常驻显示，不依赖播放器控制栏显隐
    const pageBadge = document.createElement('div');
    pageBadge.id = 'native-monitor-page-badge';
    pageBadge.style.cssText = "position:fixed;top:64px;right:12px;z-index:9999;pointer-events:none;padding:4px 10px;border-radius:4px;background:rgba(0,0,0,0.55);font-size:12px;color:#00ff00;font-weight:bold;white-space:nowrap;text-shadow:1px 1px 1px rgba(0,0,0,0.8);";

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
        if (isBili && !document.getElementById('native-monitor-page-badge')) {
            document.body.appendChild(pageBadge);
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

    // ==================== 原生统计增强 ====================
    function enhanceNativeStats() {
        const selectors = isBili
            ? '.bpx-player-info-panel .info-line, .bilibili-player-video-info-panel-line'
            : '.ytp-sfn-content tr, .ytp-sfn-content > div';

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

                        if (isBili && /video\s*speed/i.test(text)) {
                            panelVideoKbps = kbps;
                            panelVideoKbpsAt = Date.now();
                        }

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

    // ==================== B站信息面板观察 ====================
    function setupBiliObserver() {
        if (!isBili) return;

        let debounceTimer = null;
        const observer = new MutationObserver(function (mutations) {
            let shouldUpdate = false;
            for (const mutation of mutations) {
                if (shouldUpdate) break;
                if (mutation.type === 'characterData') { shouldUpdate = true; break; }
                for (const node of mutation.addedNodes) {
                    if (node.nodeType === 1 && node.querySelector &&
                        (node.classList.contains('info-line') || node.querySelector('.info-line'))) {
                        shouldUpdate = true; break;
                    }
                }
            }
            if (shouldUpdate && !debounceTimer) {
                debounceTimer = setTimeout(() => { debounceTimer = null; enhanceNativeStats(); }, 100);
            }
        });

        const attach = () => {
            const panel = document.querySelector('.bpx-player-info-panel');
            if (panel) {
                observer.observe(panel, { childList: true, subtree: true, characterData: true });
                bootObserver.disconnect();
                setTimeout(enhanceNativeStats, 50);
            }
        };

        // 仅观察 documentElement 的顶层 childList，不用 subtree 避免全树监听
        const bootObserver = new MutationObserver(attach);
        bootObserver.observe(document.documentElement, { childList: true, subtree: false });
        attach();
        setTimeout(() => bootObserver.disconnect(), 60000);
    }

    if (isBili) setupBiliObserver();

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
        const badgeText = `${locationInfo} | ${smoothSpeedText}`;
        infoSpan.textContent = badgeText;
        if (isBili) {
            pageBadge.textContent = badgeText;
            // 全屏时隐藏悬浮徽章，避免与控制栏徽章重复
            pageBadge.style.display = document.fullscreenElement ? 'none' : '';
        }
    }, TICK_INTERVAL);

    // YouTube 需要额外的统计增强循环
    if (!isBili) {
        enhanceTimer = setInterval(enhanceNativeStats, ENHANCE_INTERVAL);
    }
})();
