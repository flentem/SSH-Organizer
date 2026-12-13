'use strict';
// A small in-memory stand-in for the parts of the VS Code API the extension uses.
// It lets tests activate the real extension in plain Node.js.
const Module = require('module');
const path = require('path');

const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

/** A Memento backed by a Map that may be shared between simulated windows. */
function createMemento(storage = new Map()) {
    return {
        storage,
        get: (key, defaultValue) => (storage.has(key) ? clone(storage.get(key)) : defaultValue),
        update: async (key, value) => {
            if (value === undefined) storage.delete(key);
            else storage.set(key, clone(value));
        },
        keys: () => [...storage.keys()],
        setKeysForSync() {},
    };
}

function createSecretStorage(secrets = new Map()) {
    return {
        secrets,
        get: async (key) => secrets.get(key),
        store: async (key, value) => { secrets.set(key, value); },
        delete: async (key) => { secrets.delete(key); },
    };
}

function createWebview() {
    const listeners = [];
    return {
        html: '',
        options: {},
        cspSource: 'vscode-resource:',
        messages: [],
        asWebviewUri: (uri) => ({ toString: () => 'vscode-resource:' + uri.fsPath }),
        postMessage(message) {
            this.messages.push(clone(message));
            return Promise.resolve(true);
        },
        onDidReceiveMessage(listener) {
            listeners.push(listener);
            return { dispose() {} };
        },
        /** Simulate a message sent by the Webview's script. */
        receive(message) {
            return Promise.all(listeners.map((listener) => listener(message)));
        },
    };
}

/**
 * Create a fake `vscode` module.
 * @param {object} options
 * @param {Record<string, object>} [options.userSettings] `section.key` -> value (user level)
 * @param {Record<string, object>} [options.workspaceSettings] `section.key` -> value (workspace level)
 * @param {object[]} [options.workspaceFolders]
 * @param {string[]} [options.installedExtensions] ids listed in `vscode.extensions.all`
 * @param {{ all: { tabs: object[] }[] }} [options.tabGroups] the open editor tabs
 */
function createFakeVscode({ userSettings = {}, workspaceSettings = {}, workspaceFolders, installedExtensions = [], remoteName, tabGroups } = {}) {
    const commands = new Map();
    const dialogs = { warnings: [], inputs: [], quickPicks: [], saveDialogs: [], openDialogs: [] };
    const shown = { errors: [], information: [], warnings: [] };
    const views = {};
    const panels = [];
    const openedExternal = [];
    const terminals = [];
    const clipboard = { text: '' };
    const quickPicks = [];
    const statusBarItems = [];
    const diagnosticCollections = [];
    const workspaceFolderListeners = [];

    const configuration = (section) => ({
        get(key, defaultValue) {
            const name = section + '.' + key;
            if (Object.hasOwn(workspaceSettings, name)) return workspaceSettings[name];
            if (Object.hasOwn(userSettings, name)) return userSettings[name];
            return defaultValue;
        },
        inspect(key) {
            const name = section + '.' + key;
            return { key: name, globalValue: userSettings[name], workspaceValue: workspaceSettings[name] };
        },
        async update(key, value) {
            userSettings[section + '.' + key] = value;
        },
    });

    const Uri = {
        file: (fsPath) => ({ scheme: 'file', fsPath, path: fsPath, toString: () => 'file://' + fsPath }),
        parse: (value) => ({ scheme: value.split(':')[0], toString: () => value }),
        from: (components) => ({ ...components, toString: () => `${components.scheme}://${components.authority}${components.path}` }),
    };

    const vscode = {
        Uri,
        ThemeIcon: class ThemeIcon {
            constructor(id) { this.id = id; }
        },
        ViewColumn: { One: 1 },
        QuickPickItemKind: { Separator: -1, Default: 0 },
        StatusBarAlignment: { Left: 1, Right: 2 },
        DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
        Range: class Range {
            constructor(startLine, startCharacter, endLine, endCharacter) { Object.assign(this, { startLine, startCharacter, endLine, endCharacter }); }
        },
        Diagnostic: class Diagnostic {
            constructor(range, message, severity) { Object.assign(this, { range, message, severity }); }
        },
        languages: {
            createDiagnosticCollection(name) {
                const collection = { name, entries: new Map(), set(uri, list) { this.entries.set(uri.fsPath, list); }, clear() { this.entries.clear(); }, dispose() {} };
                diagnosticCollections.push(collection);
                return collection;
            },
        },
        ThemeColor: class ThemeColor {
            constructor(id) { this.id = id; }
        },
        ConfigurationTarget: { Global: 1 },
        workspace: {
            workspaceFolders,
            getConfiguration: configuration,
            onDidChangeConfiguration: () => ({ dispose() {} }),
            onDidChangeWorkspaceFolders(listener) {
                workspaceFolderListeners.push(listener);
                return { dispose() {} };
            },
        },
        window: {
            // Only some tests simulate the editor tabs (VS Code 1.67+); others have no tab API.
            tabGroups,
            showErrorMessage: (message) => shown.errors.push(message),
            setStatusBarMessage: (message) => { shown.statusBar = message; return { dispose() {} }; },
            showInformationMessage: (message) => shown.information.push(message),
            showWarningMessage: async (message, ...rest) => {
                shown.warnings.push(message);
                return rest.length ? dialogs.warnings.shift() : undefined;
            },
            showInputBox: async () => dialogs.inputs.shift(),
            // Queue a value, or a function that chooses from the offered items.
            showQuickPick: async (items, options) => {
                const next = dialogs.quickPicks.shift();
                return typeof next === 'function' ? next(await items, options) : next;
            },
            showSaveDialog: async () => dialogs.saveDialogs.shift(),
            showOpenDialog: async () => dialogs.openDialogs.shift(),
            createQuickPick() {
                const handlers = {};
                const on = (name) => (handler) => { handlers[name] = handler; return { dispose() {} }; };
                const quickPick = {
                    items: [], selectedItems: [], visible: false, disposed: false,
                    show() { this.visible = true; quickPicks.push(this); },
                    hide() { this.visible = false; handlers.hide?.(); },
                    dispose() { this.disposed = true; },
                    onDidAccept: on('accept'), onDidTriggerItemButton: on('button'), onDidHide: on('hide'),
                    /** Simulate choosing an item and pressing Enter. */
                    accept(item) { this.selectedItems = [item]; handlers.accept?.(); },
                    /** Simulate clicking one of an item's buttons. */
                    triggerButton(item, button) { handlers.button?.({ item, button }); },
                };
                return quickPick;
            },
            createStatusBarItem(id, alignment, priority) {
                const item = { id, alignment, priority, text: '', visible: false, show() { this.visible = true; }, hide() { this.visible = false; }, dispose() { this.disposed = true; } };
                statusBarItems.push(item);
                return item;
            },
            createTerminal(options) {
                const terminal = { options, shown: false, show() { this.shown = true; } };
                terminals.push(terminal);
                return terminal;
            },
            registerWebviewViewProvider(id, provider) {
                views[id] = provider;
                return { dispose() {} };
            },
            createWebviewPanel(viewType, title, column, options) {
                let disposeListener = () => {};
                const panel = {
                    viewType,
                    title,
                    options,
                    webview: createWebview(),
                    revealed: 0,
                    reveal() { this.revealed++; },
                    onDidDispose(listener) { disposeListener = listener; return { dispose() {} }; },
                    dispose() { disposeListener(); },
                };
                panels.push(panel);
                return panel;
            },
        },
        commands: {
            registerCommand(name, handler) {
                commands.set(name, handler);
                return { dispose() {} };
            },
            executeCommand: async (name, ...args) => commands.get(name)?.(...args),
        },
        extensions: { getExtension: () => ({}), all: installedExtensions.map((id) => ({ id })) },
        env: {
            remoteName,
            clipboard: {
                writeText: async (text) => { clipboard.text = text; },
                readText: async () => clipboard.text,
            },
            openExternal: async (uri) => {
                openedExternal.push(uri.toString());
                return true;
            },
        },
    };

    /** Resolve the sidebar view the way VS Code does when it becomes visible. */
    function showSidebar(id = 'sshOrganizer') {
        const webview = createWebview();
        const view = { webview, onDidDispose: () => ({ dispose() {} }) };
        views[id].resolveWebviewView(view);
        return webview;
    }

    /** Simulate File › Add Folder to Workspace: replace the folders and notify listeners. */
    function setWorkspaceFolders(folders) {
        vscode.workspace.workspaceFolders = folders;
        for (const listener of workspaceFolderListeners) listener({ added: folders, removed: [] });
    }

    return { vscode, commands, dialogs, shown, views, panels, openedExternal, terminals, clipboard, quickPicks, statusBarItems, diagnosticCollections, showSidebar, setWorkspaceFolders };
}

/**
 * Activate the real extension against a fake VS Code.
 * Pass the same `globalStorage`/`secretStorage` Maps to simulate several windows of one
 * VS Code profile, or a later restart.
 */
function activateExtension({ globalStorage = new Map(), secretStorage = new Map(), workspaceStorage = new Map(), ...fakeOptions } = {}) {
    const fake = createFakeVscode(fakeOptions);
    const context = {
        subscriptions: [],
        globalState: createMemento(globalStorage),
        workspaceState: createMemento(workspaceStorage),
        secrets: createSecretStorage(secretStorage),
    };
    const extensionPath = path.resolve(__dirname, '..', '..', 'src', 'extension.js');
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        if (request === 'vscode') return fake.vscode;
        return originalLoad.call(this, request, parent, isMain);
    };
    try {
        // Fresh module instances for every simulated window.
        for (const key of Object.keys(require.cache)) {
            if (key.includes(path.sep + 'src' + path.sep)) delete require.cache[key];
        }
        require(extensionPath).activate(context);
    } finally {
        Module._load = originalLoad;
    }
    return {
        ...fake,
        context,
        globalStorage,
        secretStorage,
        workspaceStorage,
        run: (name, ...args) => fake.commands.get('sshOrganizer.' + name)(...args),
        dispose: () => context.subscriptions.forEach((subscription) => subscription?.dispose?.()),
    };
}

module.exports = { createFakeVscode, createMemento, createSecretStorage, createWebview, activateExtension };
