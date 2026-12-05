// SVG path data for the sidebar icons (24x24 viewBox, stroked with currentColor).
(function (sidebar) {
    'use strict';

    const CLOUD_OUTLINE = '<path d="M6 18a4 4 0 0 1-1-8 7 7 0 0 1 13-1 5 5 0 0 1 0 9H6z"/>';

    sidebar.icons = {
        // Row types
        host: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8m-4-4v4"/>',
        server: '<rect x="3" y="3" width="18" height="8" rx="2"/><rect x="3" y="13" width="18" height="8" rx="2"/><path d="M7 7h1m-1 10h1"/>',
        terminal: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3m6 0h4"/>',
        group: '<path d="M3 6h7l2 3h9v11H3z"/>',
        folder: '<path d="M3 6h7l2 3h9l-3 11H3z"/>',
        favorites: '<path d="m12 3 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z"/>',
        recent: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',

        // Row and menu actions
        open: '<path d="M13 4h7v7m0-7-9 9M9 4H4v16h16v-5"/>',
        connect: '<path d="m8 5 7 7-7 7m7-7H3"/>',
        more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
        add: '<path d="M3 6h7l2 3h9v11H3zM12 11v6m-3-3h6"/>',
        warning: '<path d="M12 3 2 20h20z"/><path d="M12 10v4m0 3v.5"/>',
        plug: '<path d="M9 3v5m6-5v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4"/>',
        sort: '<path d="M7 4v16m0 0-3-3m3 3 3-3M14 6h7M14 12h5M14 18h3"/>',
        tag: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.2"/>',
        play: '<path d="M7 4v16l13-8z"/>',
        list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h1m-1 6h1m-1 6h1"/>',
        note: '<path d="M5 3h10l4 4v14H5z"/><path d="M9 12h6m-6 4h4"/>',
        link: '<path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1"/><path d="M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1"/>',
        copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>',
        edit: '<path d="m4 16 12-12 4 4L8 20H4z"/>',
        palette: '<circle cx="12" cy="12" r="9"/><circle cx="8" cy="9" r="1"/><circle cx="15" cy="8" r="1"/><circle cx="16" cy="15" r="1"/>',
        trash: '<path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15"/>',
        check: '<path d="m5 12 4 4 10-10"/>',
        back: '<path d="m15 6-6 6 6 6"/>',
        right: '<path d="m9 6 6 6-6 6"/>',
        down: '<path d="m6 9 6 6 6-6"/>',

        // Toolbar
        search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
        newHost: '<rect x="3" y="4" width="15" height="12" rx="2"/><path d="M10.5 16v4M7 20h7M19 11v8m-4-4h8"/>',
        refresh: '<path d="M20 10a8 8 0 1 0-2 8m2-14v6h-6"/>',
        sync: '<path d="M4 10a8 8 0 0 1 14-5l2 3m0-5v5h-5M20 14a8 8 0 0 1-14 5l-2-3m0 5v-5h5"/>',
        settings: '<circle cx="12" cy="12" r="3"/><path d="M10 2h4l.7 3 2 .9 2.7-1.3 2 3.5-2 2.2v2.4l2 2.2-2 3.5-2.7-1.3-2 .9-.7 3h-4l-.7-3-2-.9-2.7 1.3-2-3.5 2-2.2v-2.4l-2-2.2 2-3.5 2.7 1.3 2-.9z"/>',

        // Synchronization states
        cloud: '<path d="M6 18a4 4 0 0 1-1-8 7 7 0 0 1 13-1 5 5 0 0 1 0 9z"/>',
        cloudOff: '<path d="M5 5l14 14M6 18a4 4 0 0 1-1-8m3-2a7 7 0 0 1 10 1 5 5 0 0 1 3 6"/>',
        cloudCheck: CLOUD_OUTLINE + '<path d="m9 13 2 2 4-4"/>',
        cloudUpload: CLOUD_OUTLINE + '<path d="M12 16v-6m-3 3 3-3 3 3"/>',
        cloudError: CLOUD_OUTLINE + '<path d="M12 10v3m0 2v.1"/>',
        cloudSync: CLOUD_OUTLINE + '<g class="spin"><path d="M9 13a3 3 0 0 1 5-2l1 1m0-3v3h-3M15 13a3 3 0 0 1-5 2l-1-1m0 3v-3h3"/></g>',
    };

    /** Create a sidebar icon; unknown names fall back to the host icon. */
    sidebar.icon = (name) => window.WebviewDom.createIcon(sidebar.icons, name, 'host');
})(window.SshOrganizerSidebar = window.SshOrganizerSidebar || {});
