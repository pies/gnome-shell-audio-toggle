// SPDX-License-Identifier: MIT
import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import {normSink, readProfiles} from './common.js';

const ICONS = [
    ['Headphones', 'audio-headphones-symbolic'],
    ['Speaker box', 'speaker-box-symbolic'],
    ['Speaker with waves', 'audio-speakers-symbolic'],
    ['Headset', 'audio-headset-symbolic'],
    ['Sound card', 'audio-card-symbolic'],
    ['Bluetooth', 'bluetooth-active-symbolic'],
    ['Display', 'video-display-symbolic'],
];

Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async');

const NAME_SAVE_DELAY_MS = 500;

// Connected outputs from PipeWire (through pactl): one entry per port when a sink has several.
// Returns {outputs, error}.
async function listOutputs() {
    try {
        const proc = Gio.Subprocess.new(['pactl', '-f', 'json', 'list', 'sinks'],
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
        const [out, err] = await proc.communicate_utf8_async(null, null);
        if (!proc.get_successful())
            throw new Error(err.trim() || `pactl exited with ${proc.get_exit_status()}`);
        const outputs = [];
        for (const s of JSON.parse(out)) {
            const ports = s.ports ?? [];
            if (ports.length <= 1) {
                outputs.push({sink: s.name, port: '', label: s.description});
                continue;
            }
            for (const p of ports)
                outputs.push({sink: s.name, port: p.name, label: `${s.description} — ${p.description}`});
        }
        return {outputs, error: ''};
    } catch (e) {
        logError(e, 'Clever Audio Toggle: pactl');
        const missing = e.matches?.(GLib.SpawnError, GLib.SpawnError.NOENT);
        return {outputs: [], error: missing
            ? 'pactl is not installed, so the outputs cannot be listed. Install it (pipewire-pulse, pulseaudio-utils or libpulse) and open this window again.'
            : `Cannot list the outputs: ${e.message}`};
    }
}

function iconButton(icon, tooltip, onClick) {
    const b = new Gtk.Button({icon_name: icon, tooltip_text: tooltip, valign: Gtk.Align.CENTER});
    b.add_css_class('flat');
    b.connect('clicked', onClick);
    return b;
}

export default class AudioTogglePrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        Gtk.IconTheme.get_for_display(window.get_display()).add_search_path(`${this.path}/icons`);
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage();
        const group = new Adw.PreferencesGroup({
            title: 'Profiles',
            description: 'Left-click the top-bar icon to switch to the next connected profile. Right-click opens this window. ' +
                'Drag a profile to change the order (or Alt+Up and Alt+Down).',
        });
        window.add(page);

        // Shown above the profiles when the outputs can't be listed.
        const problemGroup = new Adw.PreferencesGroup({visible: false});
        const problem = new Gtk.Label({wrap: true, xalign: 0, css_classes: ['error']});
        problemGroup.add(problem);
        page.add(problemGroup);
        page.add(group);

        let profiles = readProfiles(settings);
        let rows = [];
        let nameTimer = 0;
        const save = () => {
            if (nameTimer)
                GLib.source_remove(nameTimer);
            nameTimer = 0;
            settings.set_value('profiles',
                new GLib.Variant('a(ssss)', profiles.map(p => [p.name, p.icon, p.sink, p.port])));
        };
        // Typing a name saves once the typing stops, not on every key.
        const saveSoon = () => {
            if (nameTimer)
                GLib.source_remove(nameTimer);
            nameTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, NAME_SAVE_DELAY_MS, () => {
                nameTimer = 0;
                save();
                return GLib.SOURCE_REMOVE;
            });
        };
        window.connect('close-request', () => {
            if (nameTimer)
                save();
            return false;
        });

        // Takes the profile at `from` out and puts it at `to`.
        const move = async (from, to) => {
            if (from === to || from < 0 || from >= profiles.length || to < 0 || to >= profiles.length)
                return;
            profiles.splice(to, 0, ...profiles.splice(from, 1));
            save();
            await rebuild();
            rows[to]?.grab_focus();
        };

        const rebuild = async editIndex => {
            const {outputs, error} = await listOutputs();
            problem.label = error;
            problemGroup.visible = Boolean(error);
            rows.forEach(r => group.remove(r));
            const editors = [];
            rows = profiles.map((p, i) => this._row(p, i, outputs, editors, {
                save,
                saveSoon,
                move,
                remove: () => {
                    profiles.splice(i, 1);
                    save();
                    rebuild();
                },
            }));
            rows.forEach(r => group.add(r));
            if (editIndex !== undefined)
                editors[editIndex]();
        };

        group.set_header_suffix(iconButton('list-add-symbolic', 'Add profile', async () => {
            const o = (await listOutputs()).outputs[0];
            profiles.push({name: 'New profile', icon: 'speaker-box-symbolic', sink: o?.sink ?? '', port: o?.port ?? ''});
            save();
            rebuild(profiles.length - 1);
        }));
        rebuild();
    }

    // A profile's row; its settings open in a dialog (the pencil button, or a click on the row).
    _row(p, i, outputs, editors, actions) {
        const row = new Adw.ActionRow({title: p.name, use_markup: false, activatable: true});
        // Prefixes show in reverse order of adding: the drag handle first, then the profile's icon.
        const rowIcon = new Gtk.Image({icon_name: p.icon});
        row.add_prefix(rowIcon);
        row.add_prefix(new Gtk.Image({icon_name: 'list-drag-handle-symbolic', css_classes: ['dim-label']}));

        // Output: connected devices, plus this profile's own if it is not connected.
        const choices = [...outputs];
        let sel = choices.findIndex(o => normSink(o.sink) === normSink(p.sink) && o.port === p.port);
        if (sel < 0)
            sel = choices.findIndex(o => normSink(o.sink) === normSink(p.sink) && !p.port);
        if (sel < 0 && p.sink) {
            choices.push({sink: p.sink, port: p.port, label: `${p.sink}${p.port ? ` (${p.port})` : ''} — not connected`});
            sel = choices.length - 1;
        }
        row.subtitle = choices[sel]?.label ?? '';

        const edit = () => this._edit(row, rowIcon, p, choices, Math.max(sel, 0), actions);
        editors.push(edit);
        row.connect('activated', edit);
        row.add_suffix(iconButton('document-edit-symbolic', 'Edit', edit));
        row.add_suffix(iconButton('user-trash-symbolic', 'Remove', () => actions.remove()));

        // Drag a row onto another to put it there. The dragged value is the row's index.
        const drag = new Gtk.DragSource({actions: Gdk.DragAction.MOVE});
        let hotX = 0, hotY = 0;
        drag.connect('prepare', (_s, x, y) => {
            [hotX, hotY] = [x, y];
            return Gdk.ContentProvider.new_for_value(String(i));
        });
        drag.connect('drag-begin', (_s, d) => {
            // What follows the pointer: a plain copy of the row's header.
            const list = new Gtk.ListBox({css_classes: ['boxed-list']});
            list.set_size_request(row.get_width(), -1);
            const copy = new Adw.ActionRow({title: row.title, subtitle: row.subtitle, use_markup: false});
            copy.add_prefix(new Gtk.Image({icon_name: 'list-drag-handle-symbolic'}));
            list.append(copy);
            Gtk.DragIcon.get_for_drag(d).child = list;
            d.set_hotspot(hotX, hotY);
        });
        row.add_controller(drag);
        const drop = new Gtk.DropTarget({actions: Gdk.DragAction.MOVE});
        drop.set_gtypes([GObject.TYPE_STRING]);
        drop.connect('drop', (_t, value) => {
            actions.move(Number(value), i);
            return true;
        });
        row.add_controller(drop);

        // The same from the keyboard: Alt+Up and Alt+Down on a focused row.
        const keys = new Gtk.ShortcutController();
        for (const [trigger, to] of [['<Alt>Up', i - 1], ['<Alt>Down', i + 1]]) {
            keys.add_shortcut(new Gtk.Shortcut({
                trigger: Gtk.ShortcutTrigger.parse_string(trigger),
                action: Gtk.CallbackAction.new(() => {
                    actions.move(i, to);
                    return true;
                }),
            }));
        }
        row.add_controller(keys);

        return row;
    }

    // The dialog with a profile's name, output and icon. Changes show in its row and are saved at once.
    _edit(row, rowIcon, p, choices, selected, actions) {
        const group = new Adw.PreferencesGroup();

        const nameRow = new Adw.EntryRow({title: 'Name', text: p.name});
        nameRow.connect('changed', () => {
            p.name = nameRow.text;
            row.title = p.name;
            actions.saveSoon();
        });
        group.add(nameRow);

        const devRow = new Adw.ComboRow({
            title: 'Output',
            model: Gtk.StringList.new(choices.map(c => c.label)),
            selected,
        });
        devRow.connect('notify::selected', () => {
            const c = choices[devRow.selected];
            if (!c)
                return;
            p.sink = c.sink;
            p.port = c.port;
            row.subtitle = c.label;
            actions.save();
        });
        group.add(devRow);

        const icons = [...ICONS];
        if (!icons.some(([, n]) => n === p.icon))
            icons.push([p.icon, p.icon]);
        const iconRow = new Adw.ComboRow({
            title: 'Icon',
            model: Gtk.StringList.new(icons.map(([l]) => l)),
            selected: icons.findIndex(([, n]) => n === p.icon),
        });
        const preview = new Gtk.Image({icon_name: p.icon});
        iconRow.add_suffix(preview);
        iconRow.connect('notify::selected', () => {
            p.icon = icons[iconRow.selected][1];
            preview.icon_name = p.icon;
            rowIcon.icon_name = p.icon;
            actions.save();
        });
        group.add(iconRow);

        const page = new Adw.PreferencesPage();
        page.add(group);
        const view = new Adw.ToolbarView({content: page});
        view.add_top_bar(new Adw.HeaderBar());
        const dialog = new Adw.Dialog({title: 'Edit profile', child: view, content_width: 480});
        // A name still being typed is saved when the dialog closes.
        dialog.connect('closed', () => actions.save());
        dialog.present(row.get_root());
    }
}
