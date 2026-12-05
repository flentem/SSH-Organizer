// Graphical forms shown on top of the sidebar list (add/edit host, rename, move, ...).
// Values are validated again by the extension host; these forms only collect input.
(function (sidebar) {
    'use strict';

    const { createElement } = window.WebviewDom;

    const FORM_TITLES = {
        addGroup: 'Create group',
        rename: 'Rename',
        addFolder: 'Add remote folder',
        move: 'Move to group',
        color: 'Custom icon color',
        newHost: 'Add SSH host',
        editHost: 'Edit SSH connection',
        duplicateHost: 'Duplicate connection',
        notes: 'Notes and link',
    };

    /** Label of the single text field used by the simple forms. */
    const SIMPLE_FIELD_LABELS = {
        addGroup: 'Group name',
        rename: 'Display name',
        addFolder: 'Absolute path',
        color: 'HEX color (#RRGGBB)',
    };

    /**
     * @param {object} dependencies
     * @param {{ settings: object }} dependencies.state
     * @param {() => void} dependencies.closeMenus
     * @param {(action: string, node: object | undefined, value: unknown) => void} dependencies.postForm
     */
    sidebar.createForms = function createForms({ state, closeMenus, postForm }) {
        let container = null;

        function dismiss() {
            container?.remove();
            container = null;
        }

        function isOpen() {
            return Boolean(container);
        }

        function groupOptions() {
            return [{ id: '', name: 'Ungrouped' }, ...(state.settings.groups || [])];
        }

        function createGroupSelect() {
            const select = createElement('select');
            for (const group of groupOptions()) {
                const option = createElement('option', '', group.name);
                option.value = group.id;
                select.append(option);
            }
            return select;
        }

        /**
         * Build the fields of a form.
         * @returns {() => unknown} reads the value to submit
         */
        function buildFields(form, action, node) {
            function addField(label, value, type = 'text') {
                const wrapper = createElement('label', '', label);
                const input = createElement('input');
                input.type = type;
                input.value = value ?? '';
                wrapper.append(input);
                form.append(wrapper);
                return input;
            }

            function addPortField(value) {
                const port = addField('Port', value, 'number');
                port.min = '1';
                port.max = '65535';
                port.required = true;
                return port;
            }

            if (action === 'newHost') {
                form.append(createElement('p', 'hint', 'Create a new connection in your local SSH configuration. Existing SSH authentication is used; no passwords or private keys are stored here.'));
                const alias = addField('Connection name / SSH alias', '');
                alias.placeholder = 'my-server';
                alias.required = true;
                const hostname = addField('Hostname or IP address', '');
                hostname.placeholder = 'server.example.com';
                hostname.required = true;
                const user = addField('SSH username (optional)', '');
                user.placeholder = 'deploy';
                const port = addPortField('22');
                const groupLabel = createElement('label', '', 'Group');
                const group = createGroupSelect();
                groupLabel.append(group);
                form.append(groupLabel);
                const folder = addField('Remote folder (optional)', '');
                folder.placeholder = '/var/www/example.com';
                return () => ({
                    alias: alias.value,
                    hostname: hostname.value,
                    user: user.value,
                    port: Number(port.value),
                    group: group.value || null,
                    folder: folder.value,
                });
            }

            if (action === 'editHost' || action === 'duplicateHost') {
                const isEdit = action === 'editHost';
                const target = node.target || {};
                const alias = addField('SSH alias', isEdit ? node.alias : node.alias + '-copy');
                alias.readOnly = isEdit;
                alias.required = true;
                const hostname = addField('Hostname or IP address', target.hostname || '');
                hostname.required = true;
                const user = addField('SSH username (optional)', target.user || '');
                const port = addPortField(target.port || 22);
                form.append(createElement('p', 'hint', isEdit
                    ? 'Other SSH directives and authentication settings are preserved.'
                    : 'Copies basic connection details and organizer metadata. Configure SSH authentication separately.'));
                return () => ({ alias: alias.value, hostname: hostname.value, user: user.value, port: Number(port.value) });
            }

            if (action === 'notes') {
                form.append(createElement('p', 'hint', 'For example the customer contact, what runs on this server, or its admin panel. Synchronized with your other computers, encrypted.'));
                const noteLabel = createElement('label', '', 'Note');
                const note = createElement('textarea');
                note.rows = 6;
                note.maxLength = 2000;
                note.value = node.note || '';
                noteLabel.append(note);
                form.append(noteLabel);
                const link = addField('Link (optional)', node.link || '', 'url');
                link.placeholder = 'https://admin.example.com';
                return () => ({ note: note.value, link: link.value });
            }

            if (action === 'move') {
                const select = createGroupSelect();
                select.setAttribute('aria-label', 'Group');
                form.append(select);
                return () => select.value || null;
            }

            let initialValue = '';
            if (action === 'rename') initialValue = node.label;
            else if (action === 'color' && /^#[a-f0-9]{6}$/i.test(node.color || '')) initialValue = node.color;
            const input = addField(SIMPLE_FIELD_LABELS[action], initialValue);
            return () => input.value;
        }

        /**
         * Open a form. `node` is the row the form applies to; omitted for toolbar actions.
         * @param {string} action
         * @param {object} [node]
         */
        function open(action, node) {
            closeMenus();
            dismiss();
            container = createElement('section', 'formbox');
            document.body.append(container);

            const back = createElement('button');
            back.title = 'Back to hosts';
            back.setAttribute('aria-label', 'Back to hosts');
            back.append(sidebar.icon('back'));
            back.onclick = (event) => {
                event.stopPropagation();
                dismiss();
            };
            container.append(back, createElement('h3', '', FORM_TITLES[action]));

            const form = createElement('form');
            container.append(form);
            const readValue = buildFields(form, action, node);

            const error = createElement('div', 'error');
            error.setAttribute('role', 'status');
            const footer = createElement('div', 'footer');
            const save = createElement('button', 'primary', action === 'newHost' ? 'Add host' : 'Save');
            save.type = 'submit';
            const cancel = createElement('button', '', 'Cancel');
            cancel.type = 'button';
            cancel.onclick = dismiss;
            footer.append(save, cancel);
            form.append(error, footer);

            form.onsubmit = (event) => {
                event.preventDefault();
                save.disabled = true;
                error.textContent = action === 'newHost' ? 'Adding host…' : 'Saving…';
                postForm(action, node, readValue());
            };
            form.querySelector('input, select, textarea')?.focus();
        }

        /**
         * Show the extension host's answer to a submitted form or other request.
         * @returns {boolean} false when an error arrived but no form is open to show it
         */
        function showResult(result) {
            if (result.ok) {
                dismiss();
                return true;
            }
            if (!container) return false;
            const error = container.querySelector('.error');
            const save = container.querySelector('button.primary');
            if (error) error.textContent = result.error;
            if (save) save.disabled = false;
            return true;
        }

        return { open, dismiss, isOpen, showResult };
    };
})(window.SshOrganizerSidebar = window.SshOrganizerSidebar || {});
