// SPDX-License-Identifier: MIT
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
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
            description: 'Left-click the top-bar icon to switch to the next connected profile. Right-click opens this window.',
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

        const rebuild = async expandIndex => {
            const {outputs, error} = await listOutputs();
            problem.label = error;
            problemGroup.visible = Boolean(error);
            rows.forEach(r => group.remove(r));
            rows = profiles.map((p, i) => this._row(p, i, outputs, profiles.length, {
                save,
                saveSoon,
                move: d => {
                    [profiles[i], profiles[i + d]] = [profiles[i + d], profiles[i]];
                    save();
                    rebuild();
                },
                remove: () => {
                    profiles.splice(i, 1);
                    save();
                    rebuild();
                },
            }));
            rows.forEach(r => group.add(r));
            if (expandIndex !== undefined)
                rows[expandIndex].expanded = true;
        };

        group.set_header_suffix(iconButton('list-add-symbolic', 'Add profile', async () => {
            const o = (await listOutputs()).outputs[0];
            profiles.push({name: 'New profile', icon: 'speaker-box-symbolic', sink: o?.sink ?? '', port: o?.port ?? ''});
            save();
            rebuild(profiles.length - 1);
        }));
        rebuild();
    }

    _row(p, i, outputs, count, actions) {
        const row = new Adw.ExpanderRow({title: p.name, use_markup: false});
        const up = iconButton('go-up-symbolic', 'Move up', () => actions.move(-1));
        const down = iconButton('go-down-symbolic', 'Move down', () => actions.move(1));
        up.sensitive = i > 0;
        down.sensitive = i < count - 1;
        // Adw.ExpanderRow shows suffixes in reverse order of adding.
        row.add_suffix(iconButton('user-trash-symbolic', 'Remove', () => actions.remove()));
        row.add_suffix(down);
        row.add_suffix(up);

        const nameRow = new Adw.EntryRow({title: 'Name', text: p.name});
        nameRow.connect('changed', () => {
            p.name = nameRow.text;
            row.title = p.name;
            actions.saveSoon();
        });
        row.add_row(nameRow);

        // Output: connected devices, plus this profile's own if it is not connected.
        const choices = [...outputs];
        let sel = choices.findIndex(o => normSink(o.sink) === normSink(p.sink) && o.port === p.port);
        if (sel < 0)
            sel = choices.findIndex(o => normSink(o.sink) === normSink(p.sink) && !p.port);
        if (sel < 0 && p.sink) {
            choices.push({sink: p.sink, port: p.port, label: `${p.sink}${p.port ? ` (${p.port})` : ''} — not connected`});
            sel = choices.length - 1;
        }
        const devRow = new Adw.ComboRow({
            title: 'Output',
            model: Gtk.StringList.new(choices.map(c => c.label)),
            selected: Math.max(sel, 0),
        });
        row.subtitle = choices[sel]?.label ?? '';
        devRow.connect('notify::selected', () => {
            const c = choices[devRow.selected];
            p.sink = c.sink;
            p.port = c.port;
            row.subtitle = c.label;
            actions.save();
        });
        row.add_row(devRow);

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
            actions.save();
        });
        row.add_row(iconRow);
        return row;
    }
}
