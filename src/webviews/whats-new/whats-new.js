// What's New page. Messages to the host: ready | try { release, feature }.
(function () {
    'use strict';

    const { createElement } = window.WebviewDom;
    const vscode = acquireVsCodeApi();
    const container = document.getElementById('releases');

    window.addEventListener('message', (event) => {
        if (event.data?.type !== 'releases') return;
        container.replaceChildren();
        event.data.releases.forEach((release, releaseIndex) => {
            container.append(createElement('h2', '', 'Version ' + release.version));
            release.features.forEach((feature, featureIndex) => {
                const item = createElement('div', 'feature');
                const text = createElement('div');
                text.append(createElement('h3', '', feature.title), createElement('p', '', feature.description));
                const button = createElement('button', 'primary', feature.button);
                button.type = 'button';
                button.onclick = () => vscode.postMessage({ type: 'try', release: releaseIndex, feature: featureIndex });
                item.append(text, button);
                container.append(item);
            });
        });
    });
    vscode.postMessage({ type: 'ready' });
})();
