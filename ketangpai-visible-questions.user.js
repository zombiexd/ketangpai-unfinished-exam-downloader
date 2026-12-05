// ==UserScript==
// @name         课堂派可见题目收集器
// @namespace    local.ketangpai.visible-questions
// @version      1.0.0
// @description  收集当前测试页已显示的题干和选项，按题号导出 Markdown。
// @match        https://www.ketangpai.com/*
// @noframes
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(() => {
    'use strict';

    const panelId = 'ktp-visible-questions';
    const routePrefix = '#/class_testPreview?';
    const storagePrefix = 'ktp-visible-questions:';
    let active;

    function isVisible(element) {
        return element.getClientRects().length > 0 &&
            getComputedStyle(element).visibility === 'visible';
    }

    function markdown(element) {
        const parts = [];
        function visit(node) {
            if (node.nodeType === Node.TEXT_NODE) {
                parts.push(node.nodeValue.replace(/\s+/g, ' '));
                return;
            }
            if (node.nodeType !== Node.ELEMENT_NODE) return;
            if (!isVisible(node) || node.matches('[aria-hidden="true"], script, style, input, button')) return;

            if (node.matches('.katex')) {
                const tex = node.querySelector('annotation[encoding="application/x-tex"]')?.textContent.trim();
                if (tex) {
                    const delimiter = node.closest('.katex-display') ? '$$' : '$';
                    const spacing = delimiter === '$$' ? '\n' : '';
                    parts.push(spacing + delimiter + tex + delimiter + spacing);
                    return;
                }
            }
            if (node.tagName === 'IMG') {
                const src = node.currentSrc || node.getAttribute('src');
                if (src) {
                    const url = new URL(src, location.href);
                    if (url.protocol === 'https:') parts.push(' ![题图](<' + url.href + '>) ');
                }
                return;
            }
            if (node.tagName === 'BR') parts.push('\n');
            for (const child of node.childNodes) visit(child);
            if (node.matches('p, div, li, tr, h2, h3')) parts.push('\n');
            if (node.matches('td, th')) parts.push(' | ');
        }
        visit(element);
        return parts.join('').split('\n').map(line => line.trim()).join('\n')
            .replace(/\n{3,}/g, '\n\n').trim();
    }

    function readQuestion() {
        const blocks = [...document.querySelectorAll('.preview-question-block')].filter(isVisible);
        if (blocks.length !== 1) return null;

        const card = blocks[0].querySelector('.card-box');
        const type = card?.firstElementChild;
        if (!type || !type.className.startsWith('plugins-testType-')) return null;
        const heading = [...type.children].find(el => el.className.endsWith('-title'));
        const body = [...type.children].find(el => el.className.endsWith('-content'));
        const stem = body?.querySelector('.content-box');
        const number = Number(heading?.innerText.match(/^\s*(\d+)\s*[.．、]/)?.[1]);
        if (!Number.isInteger(number) || number < 1 || !stem) return null;

        const title = markdown(stem);
        if (!title) return null;
        const choices = [...body.querySelectorAll('.el-radio__label, .el-checkbox__label')]
            .filter(label => isVisible(label) && !stem.contains(label))
            .map(label => markdown(label)).filter(Boolean);
        if (/单选|多选|判断/.test(heading.innerText) && choices.length < 2) return null;
        return { number, title: title.replace(new RegExp('^' + number + '[.．、]\\s*'), ''), choices };
    }

    function makeButton(label, onClick) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.addEventListener('click', onClick);
        return button;
    }

    function syncRoute() {
        active?.dispose();
        active = undefined;
        if (!location.hash.startsWith(routePrefix)) return;
        const id = new URLSearchParams(location.hash.slice(routePrefix.length)).get('testpaperid');
        if (!id) return;

        const key = storagePrefix + id;
        let questions = new Map();
        try {
            questions = new Map(JSON.parse(sessionStorage.getItem(key) || '[]'));
        } catch {
            // If session storage is unavailable, keep collecting in memory.
        }
        let collecting = false;
        let timer;
        let memoryOnly = false;
        let progress = '';

        const panel = document.createElement('aside');
        panel.id = panelId;
        panel.setAttribute('aria-label', '课堂派可见题目收集器');
        Object.assign(panel.style, {
            position: 'fixed', left: '16px', bottom: '16px', zIndex: '10000',
            background: '#fff', color: '#222', border: '1px solid #bbb',
            padding: '10px', borderRadius: '6px', font: '14px system-ui',
            display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px',
            maxWidth: 'calc(100vw - 32px)',
        });
        const status = document.createElement('span');
        status.setAttribute('role', 'status');

        function renderStatus() {
            const total = [...document.querySelectorAll('.answer-card li')]
                .filter(el => /^\d+$/.test(el.textContent.trim())).length;
            status.textContent = '已收集 ' + questions.size + (total ? '/' + total : '') + ' 题' +
                (progress ? ' · ' + progress : '') + (memoryOnly ? ' · 仅保存在当前页面' : '');
            exportButton.disabled = questions.size === 0;
        }

        function collect() {
            const question = readQuestion();
            if (!question) {
                progress = '等待识别当前题';
                renderStatus();
                return;
            }
            const existing = questions.get(question.number);
            if (JSON.stringify(existing) !== JSON.stringify(question)) {
                questions.set(question.number, question);
                try {
                    sessionStorage.setItem(key, JSON.stringify([...questions]));
                } catch {
                    memoryOnly = true;
                }
            }
            progress = '当前第 ' + question.number + ' 题';
            renderStatus();
        }

        const toggle = makeButton('开始收集', () => {
            collecting = !collecting;
            toggle.textContent = collecting ? '暂停收集' : '继续收集';
            if (collecting) collect();
            else {
                clearTimeout(timer);
                progress = '已暂停';
                renderStatus();
            }
        });
        const exportButton = makeButton('导出 Markdown', () => {
            if (collecting) collect();
            const rows = [...questions.values()].sort((a, b) => a.number - b.number);
            const content = ['# 课堂派测试题', ...rows.map(question =>
                ['## 第 ' + question.number + ' 题', question.title,
                    question.choices.map(choice => '- ' + choice.replace(/\n/g, ' ')).join('\n')]
                    .filter(Boolean).join('\n\n'))].join('\n\n') + '\n';
            const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
            const link = document.createElement('a');
            link.href = url;
            link.download = '课堂派测试题.md';
            document.body.append(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 30000);
        });
        panel.append(status, toggle, exportButton);
        document.body.append(panel);
        renderStatus();

        const root = document.getElementById('app');
        const observer = new MutationObserver(() => {
            if (!collecting) {
                renderStatus();
                return;
            }
            clearTimeout(timer);
            timer = setTimeout(collect, 250);
        });
        if (root) observer.observe(root, { childList: true, subtree: true, characterData: true, attributes: true });
        active = { dispose() {
            observer.disconnect();
            clearTimeout(timer);
            panel.remove();
        } };
    }

    window.addEventListener('hashchange', syncRoute);
    syncRoute();
})();
