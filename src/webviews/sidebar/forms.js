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
        commands: 'Saved commands',
        forwards: 'Port forwards',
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
     * @param {() => void} dependencies.requestIdentityFile ask the extension for a file picker
     */
    sidebar.createForms = function createForms({ state, closeMenus, postForm, requestIdentityFile }) {
        let container = null;
        /** The key file field of the open form, filled in by the file picker. */
        let identityFileInput = null;

        function dismiss() {
            container?.remove();
            container = null;
            identityFileInput = null;
        }

        /** Put the path chosen in the extension's file picker into the open form. */
        function setIdentityFile(path) {
            if (identityFileInput && typeof path === 'string') identityFileInput.value = path;
        }

        /** Every SSH alias in the list, for the jump host suggestions. */
        function knownAliases() {
            const aliases = new Set();
            const visit = (rows) => {
                for (const row of rows) {
                    if (row.alias) aliases.add(row.alias);
                    visit(row.children || []);
                }
            };
            visit(state.rows || []);
            return [...aliases].sort();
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
            function addField(label, value, type = 'text', parent = form) {
                const wrapper = createElement('label', '', label);
                const input = createElement('input');
                input.type = type;
                input.value = value ?? '';
                wrapper.append(input);
                parent.append(wrapper);
                return input;
            }

            /**
             * An editable list of small records, e.g. saved commands: one card per entry with a
             * remove button, and an add button below.
             * @param {{ key: string, label: string, placeholder?: string, type?: string }[]} fields
             * @returns {() => object[]} reads the entries
             */
            function addListEditor(entries, fields, addLabel, maximum) {
                const container = createElement('div', 'list-editor');
                const addButton = createElement('button', 'list-add', addLabel);
                addButton.type = 'button';
                const cards = [];

                function addCard(entry = {}) {
                    const card = createElement('div', 'list-card');
                    const inputs = {};
                    for (const field of fields) {
                        if (field.type === 'checkbox') {
                            const wrapper = createElement('label', 'checkbox');
                            const input = createElement('input');
                            input.type = 'checkbox';
                            input.checked = entry[field.key] === true;
                            wrapper.append(input, document.createTextNode(field.label));
                            card.append(wrapper);
                            inputs[field.key] = input;
                            continue;
                        }
                        if (field.type === 'select') {
                            const wrapper = createElement('label', '', field.label);
                            const select = createElement('select');
                            for (const [value, label] of field.options) {
                                const option = createElement('option', '', label);
                                option.value = value;
                                select.append(option);
                            }
                            select.value = entry[field.key] || field.options[0][0];
                            wrapper.append(select);
                            card.append(wrapper);
                            inputs[field.key] = select;
                            continue;
                        }
                        inputs[field.key] = addField(field.label, entry[field.key], field.type || 'text', card);
                        if (field.placeholder) inputs[field.key].placeholder = field.placeholder;
                    }
                    const remove = createElement('button', 'list-remove');
                    remove.type = 'button';
                    remove.title = 'Remove';
                    remove.setAttribute('aria-label', 'Remove');
                    remove.append(sidebar.icon('trash'));
                    remove.onclick = () => {
                        card.remove();
                        cards.splice(cards.indexOf(record), 1);
                        addButton.disabled = false;
                    };
                    card.append(remove);
                    const record = { inputs };
                    cards.push(record);
                    container.append(card);
                    addButton.disabled = cards.length >= maximum;
                    return inputs;
                }

                for (const entry of entries) addCard(entry);
                addButton.onclick = () => Object.values(addCard())[0].focus();
                form.append(container, addButton);
                return () => cards.map(({ inputs }) => Object.fromEntries(Object.entries(inputs)
                    .map(([key, input]) => [key, input.type === 'checkbox' ? input.checked : input.value])));
            }

            /** Collapsible key file and jump host fields; written to the local SSH config only. */
            function addSshOptionFields(options = {}) {
                const details = createElement('details', 'advanced');
                details.append(createElement('summary', '', 'Key file and jump host'));
                details.open = Boolean(options.identityFile || options.proxyJump);
                form.append(details);

                const identityFile = addField('SSH key file (optional)', options.identityFile, 'text', details);
                identityFile.placeholder = '~/.ssh/id_ed25519';
                const browse = createElement('button', 'browse', 'Browse…');
                browse.type = 'button';
                browse.onclick = () => requestIdentityFile();
                identityFile.parentElement.append(browse);
                identityFileInput = identityFile;
                if (options.multipleIdentityFiles) {
                    details.append(createElement('p', 'hint', 'This host has several key files. They stay as they are unless you change this field.'));
                }

                const proxyJump = addField('Jump host (optional)', options.proxyJump, 'text', details);
                proxyJump.placeholder = 'bastion or deploy@jump.example.com';
                const suggestions = createElement('datalist');
                suggestions.id = 'known-hosts';
                for (const alias of knownAliases()) {
                    const option = createElement('option');
                    option.value = alias;
                    suggestions.append(option);
                }
                proxyJump.setAttribute('list', suggestions.id);
                details.append(suggestions,
                    createElement('p', 'hint', 'Stored in the SSH configuration of this computer only; not synchronized.'));
                return () => ({ identityFile: identityFile.value, proxyJump: proxyJump.value });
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
                const readOptions = addSshOptionFields();
                return () => ({
                    alias: alias.value,
                    hostname: hostname.value,
                    user: user.value,
                    port: Number(port.value),
                    group: group.value || null,
                    folder: folder.value,
                    ...readOptions(),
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
                const readOptions = addSshOptionFields(node.sshOptions);
                form.append(createElement('p', 'hint', isEdit
                    ? 'Other SSH directives are preserved.'
                    : 'Copies the connection details, key file, jump host and organizer metadata.'));
                return () => ({ alias: alias.value, hostname: hostname.value, user: user.value, port: Number(port.value), ...readOptions() });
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

            if (action === 'commands') {
                form.append(createElement('p', 'hint', 'One-click commands for this host, run in a terminal over SSH. Synchronized with your other computers, encrypted.'));
                form.append(createElement('p', 'hint', 'Write {{name}} or {{name:default}} to be asked for a value when the command runs, e.g. journalctl -u {{service:nginx}}. '
                    + 'Answers become part of the command line; let the server ask for passwords itself.'));
                return addListEditor(node.commands?.length ? node.commands : [{}], [
                    { key: 'name', label: 'Name', placeholder: 'Tail nginx errors' },
                    { key: 'command', label: 'Command', placeholder: 'tail -f /var/log/nginx/error.log' },
                    { key: 'root', label: 'Run as root (through sudo)', type: 'checkbox' },
                    { key: 'after', label: 'After it ran', type: 'select', options: [['stay', 'Stay connected in a shell'], ['close', 'Show the result, then close']] },
                ], 'Add command', 30);
            }

            if (action === 'forwards') {
                form.append(createElement('p', 'hint', 'Reach a port on (or behind) this server from your computer, for example a database or an admin panel. The local port listens on this computer only. Synchronized, encrypted.'));
                return addListEditor(node.forwards?.length ? node.forwards : [{ remoteHost: 'localhost' }], [
                    { key: 'name', label: 'Name', placeholder: 'Database' },
                    { key: 'localPort', label: 'Local port', placeholder: '5432', type: 'number' },
                    { key: 'remoteHost', label: 'Remote host (seen from the server)', placeholder: 'localhost' },
                    { key: 'remotePort', label: 'Remote port', placeholder: '5432', type: 'number' },
                ], 'Add port forward', 20);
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

        return { open, dismiss, isOpen, showResult, setIdentityFile };
    };
})(window.SshOrganizerSidebar = window.SshOrganizerSidebar || {});
