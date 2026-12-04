'use strict';
// Runs synchronizations one at a time and keeps the status shown to the user.
//
// - Only one synchronization or settings operation runs at a time in this window.
// - Local changes schedule a synchronization shortly afterwards (debounced).
// - A periodic timer checks storage for incoming changes.
const { statusKindForError } = require('./status');

const DEBOUNCE_MS = 1500;
const MIN_INTERVAL_SECONDS = 15;

class SyncController {
    /**
     * @param {object} options
     * @param {ReturnType<import('./engine').createSyncEngine>} options.engine
     * @param {() => void} options.onChange called whenever status or busy state changes
     * @param {() => void} options.beforeRun refresh local SSH data before synchronizing
     * @param {(message: string) => void} options.showError
     * @param {() => number} options.intervalSeconds
     */
    constructor({ engine, onChange, beforeRun, showError, intervalSeconds }) {
        this.engine = engine;
        this.onChange = onChange;
        this.beforeRun = beforeRun;
        this.showError = showError;
        this.intervalSeconds = intervalSeconds;
        this.statusText = 'Cloud sync disabled';
        this.statusKind = 'idle';
        this.busy = false;
        this.syncing = false;
        this.rerunRequested = false;
        this.debounceTimer = undefined;
        this.intervalTimer = undefined;
        this.disposed = false;
    }

    setStatus(text, kind = 'idle') {
        this.statusText = text;
        this.statusKind = kind;
        this.onChange();
    }

    /** Throw if a synchronization or settings operation is running in this window. */
    assertIdle(message = 'Sync is running') {
        if (this.busy) throw new Error(message);
    }

    /**
     * Run `operation` while no synchronization can start. Used for settings changes,
     * imports and restores that must not interleave with a synchronization.
     */
    async exclusive(operation) {
        this.assertIdle();
        this.busy = true;
        try {
            return await operation();
        } finally {
            this.busy = false;
            this.runRequestedSync();
        }
    }

    /**
     * Synchronize now.
     * @param {boolean} manual started by the user
     * @param {boolean} [throwOnFailure] rethrow errors instead of only reporting them
     */
    async run(manual, throwOnFailure = false) {
        if (this.busy) {
            this.rerunRequested = true;
            return;
        }
        if (this.engine.currentProvider() === 'local') return;
        this.busy = true;
        this.syncing = true;
        this.beforeRun();
        try {
            await this.engine.synchronize(manual);
        } catch (error) {
            this.setStatus('Sync failed — ' + error.message.slice(0, 150), statusKindForError(error.message));
            if (throwOnFailure) throw error;
            if (manual) this.showError(error.message);
        } finally {
            this.busy = false;
            this.syncing = false;
            this.onChange();
            this.runRequestedSync();
        }
    }

    runRequestedSync() {
        if (!this.rerunRequested) return;
        this.rerunRequested = false;
        this.schedule();
    }

    /** Synchronize shortly after local changes; repeated calls are combined. */
    schedule() {
        clearTimeout(this.debounceTimer);
        if (this.disposed || this.engine.currentProvider() === 'local') return;
        this.debounceTimer = setTimeout(() => this.run(false), DEBOUNCE_MS);
    }

    /** (Re)start the periodic check using the configured interval; 0 disables it. */
    startTimer() {
        clearInterval(this.intervalTimer);
        // Startup finishes asynchronously and may complete after the extension was disposed.
        if (this.disposed) return;
        const seconds = this.intervalSeconds();
        if (seconds > 0) {
            this.intervalTimer = setInterval(() => this.run(false), Math.max(MIN_INTERVAL_SECONDS, seconds) * 1000);
        }
    }

    dispose() {
        this.disposed = true;
        clearInterval(this.intervalTimer);
        clearTimeout(this.debounceTimer);
    }
}

module.exports = { SyncController };
