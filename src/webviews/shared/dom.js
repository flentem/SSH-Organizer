// DOM helpers shared by the sidebar and settings Webviews.
// Loaded as a classic script before each view's own scripts; exposes `window.WebviewDom`.
//
// Text is always assigned with textContent. The only markup inserted with innerHTML
// is the static SVG path data defined in this extension's own icon tables.
(function () {
    'use strict';

    const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

    /**
     * Create an element with an optional class name and text content.
     * @param {string} tag
     * @param {string} [className]
     * @param {string} [text]
     */
    function createElement(tag, className, text) {
        const element = document.createElement(tag);
        if (className) element.className = className;
        if (text) element.textContent = text;
        return element;
    }

    /**
     * Create a 24x24 stroke icon from a table of SVG path markup.
     * @param {Record<string, string>} iconTable
     * @param {string} name
     * @param {string} fallback icon to use when `name` is unknown
     */
    function createIcon(iconTable, name, fallback) {
        const svg = document.createElementNS(SVG_NAMESPACE, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '1.6');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.setAttribute('aria-hidden', 'true');
        svg.innerHTML = iconTable[name] || iconTable[fallback];
        return svg;
    }

    window.WebviewDom = { createElement, createIcon };
})();
