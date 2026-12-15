// ==UserScript==
// @name         M-Team 繁简转换 (OpenCC 优化版)
// @namespace    https://github.com/shuiyind/mycode
// @version      1.7.0
// @description  简体字站点 M-Team 繁体转简体，基于 OpenCC-JS 零渲染延迟
// @author       shuiyind
// @match        https://*.m-team.cc/*
// @match        https://*.m-team.io/*
// @updateURL    https://raw.githubusercontent.com/shuiyind/mycode/main/m-team-t2s/m-team-t2s.user.js
// @downloadURL  https://raw.githubusercontent.com/shuiyind/mycode/main/m-team-t2s/m-team-t2s.user.js
// @grant        none
// @require      https://cdn.jsdelivr.net/npm/opencc-js@1.0.5/dist/umd/t2cn.js
// @run-at       document-start
// ==/UserScript==

(function () {
    'use strict';

    // 排除标签：这些元素内的文本不应被转换
    const EXCLUDE_TAGS = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'PRE', 'INPUT', 'NOSCRIPT']);

    // 覆盖 CJK 统一表意文字（基本区 + 扩展A）及兼容表意文字
    const CJK_RE = /[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/;

    let converter = null;
    const pendingNodes = new Set(); // 待处理节点集合，避免重复入队
    let flushTimer = null;
    const FLUSH_DELAY = 16; // ~1帧，合并高频 DOM 变更

    // 延迟初始化转换器（等待 @require 加载完成）
    function initConverter() {
        if (!converter && typeof OpenCC !== 'undefined') {
            converter = OpenCC.Converter({ from: 'hk', to: 'cn' });
        }
        return converter;
    }

    // 向上遍历判断是否在排除标签内
    function isExcluded(node) {
        let el = node.parentElement;
        while (el) {
            if (EXCLUDE_TAGS.has(el.tagName)) return true;
            el = el.parentElement;
        }
        return false;
    }

    // 转换单个文本节点
    function convertTextNode(node) {
        const val = node.nodeValue;
        if (!val || !CJK_RE.test(val)) return;
        const res = converter(val);
        if (res !== val) node.nodeValue = res;
    }

    // 将节点加入待处理队列
    function enqueue(node) {
        if (!initConverter()) return;
        if (node.nodeType === Node.TEXT_NODE) {
            if (isExcluded(node)) return;
            pendingNodes.add(node);
        } else if (node.nodeType === Node.ELEMENT_NODE) {
            const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
            let textNode;
            while ((textNode = walker.nextNode())) {
                if (!isExcluded(textNode)) pendingNodes.add(textNode);
            }
        }
        scheduleFlush();
    }

    // 批量处理待转换节点（合并同一帧内的多次触发）
    function flush() {
        flushTimer = null;
        if (!converter) { initConverter(); if (!converter) return; }
        for (const node of pendingNodes) {
            if (node.isConnected) convertTextNode(node);
        }
        pendingNodes.clear();
    }

    function scheduleFlush() {
        if (flushTimer) return;
        flushTimer = setTimeout(flush, FLUSH_DELAY);
    }

    // DOM 变更监听：批量收集 + 定时 flush
    const observer = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
            for (const node of mutation.addedNodes) {
                enqueue(node);
            }
            if (mutation.type === 'characterData') {
                const target = mutation.target;
                if (target.nodeType === Node.TEXT_NODE && target.isConnected && !isExcluded(target)) {
                    pendingNodes.add(target);
                    scheduleFlush();
                }
            }
        }
    });

    // 页面标题转换（防抖，避免 SPA 路由切换时频繁触发）
    let titleTimer = null;
    function convertTitle() {
        if (!initConverter()) return;
        if (!CJK_RE.test(document.title)) return;
        const newTitle = converter(document.title);
        if (newTitle !== document.title) document.title = newTitle;
    }

    function scheduleTitleConvert() {
        if (titleTimer) return;
        titleTimer = setTimeout(() => { titleTimer = null; convertTitle(); }, 50);
    }

    // === 启动 ===
    function start() {
        initConverter();

        if (document.body) {
            enqueue(document.body);
            observer.observe(document.body, {
                childList: true, subtree: true, characterData: true
            });
        } else {
            const bodyObserver = new MutationObserver(() => {
                if (document.body) {
                    bodyObserver.disconnect();
                    enqueue(document.body);
                    observer.observe(document.body, {
                        childList: true, subtree: true, characterData: true
                    });
                }
            });
            bodyObserver.observe(document.documentElement, { childList: true });
        }

        const titleTarget = document.querySelector('title') || document.documentElement;
        new MutationObserver(scheduleTitleConvert).observe(titleTarget, {
            childList: true, characterData: true, subtree: true
        });
        scheduleTitleConvert();
    }

    // @require 加载可能晚于 document-start，轮询等待（最多 3 秒）
    if (typeof OpenCC === 'undefined') {
        let tries = 0;
        const poll = setInterval(() => {
            tries++;
            if (typeof OpenCC !== 'undefined' || tries > 60) {
                clearInterval(poll);
                initConverter();
                start();
            }
        }, 50);
    } else {
        start();
    }
})();