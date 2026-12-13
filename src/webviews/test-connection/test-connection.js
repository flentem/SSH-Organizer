// "Test connection" page: shows the steps the extension sends and posts fix requests.
//
// Messages to the extension host: ready | rerun | copy | fix { step, fix }
// Messages from the extension host: state { alias, label, steps, running, fixLabels }
(function () {
    'use strict';

    const { createElement, createIcon } = window.WebviewDom;
    const vscode = acquireVsCodeApi();

    const ICONS = {
        ok: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
        fail: '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6m0-6-6 6"/>',
        warn: '<path d="M12 3 2 20h20z"/><path d="M12 10v4m0 3v.5"/>',
        info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7v1"/>',
        skip: '<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>',
        pending: '<circle cx="12" cy="12" r="9"/>',
        running: '<path d="M12 3a9 9 0 1 1-9 9"/>',
    };
    const LABELS = { ok: 'Passed', fail: 'Failed', warn: 'Warning', info: 'Note', skip: 'Skipped', pending: 'Waiting', running: 'Running' };

    const list = document.getElementById('steps');
    const rerun = document.getElementById('rerun');
    let fixLabels = {};

    function render(message) {
        fixLabels = message.fixLabels || {};
        document.getElementById('title').textContent = 'Test connection: ' + message.label;
        document.title = 'Test connection: ' + message.label;
        rerun.disabled = Boolean(message.running);
        rerun.textContent = message.running ? 'Testing…' : 'Run Again';
        list.replaceChildren();
        for (const step of message.steps || []) {
            const item = createElement('li', 'step ' + step.status);
            const mark = createElement('span', 'step-mark');
            mark.append(createIcon(ICONS, step.status, 'pending'));
            mark.setAttribute('aria-label', LABELS[step.status] || step.status);
            const fixes = createElement('div', 'step-fixes');
            for (const fix of step.fixes || []) {
                const button = createElement('button', '', fixLabels[fix] || fix);
                button.type = 'button';
                button.disabled = Boolean(message.running);
                button.onclick = () => vscode.postMessage({ type: 'fix', step: step.id, fix });
                fixes.append(button);
            }
            item.append(mark, createElement('div', 'step-title', step.title), createElement('div', 'step-detail', step.detail || ''), fixes);
            list.append(item);
        }
    }

    rerun.onclick = () => vscode.postMessage({ type: 'rerun' });
    document.getElementById('copy').onclick = () => vscode.postMessage({ type: 'copy' });
    window.addEventListener('message', (event) => {
        if (event.data?.type === 'state') render(event.data);
    });
    vscode.postMessage({ type: 'ready' });
})();
