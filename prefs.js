// SPDX-License-Identifier: MIT
import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import {KINDS, normSink, readProfiles} from './common.js';

// What the settings window shows for each kind: the list's title and text, the device word, the
// pactl list, the icons to choose from and a new profile's icon.
const UI = {
    output: {
        title: 'Outputs',
        description: 'Left-click the top-bar icon to switch to the next connected output. Right-click opens this window. ' +
            'Drag a profile to change the order (or Alt+Up and Alt+Down).',
        device: 'Output',
        pactl: 'sinks',
        // The numbered ones last.
        icons: [
            ['Headphones', 'audio-headphones-symbolic'],
            ['Headset', 'audio-headset-symbolic'],
            ['Earbuds', 'earbuds-symbolic'],
            ['Speaker box', 'speaker-box-symbolic'],
            ['Speaker pair', 'speaker-pair-symbolic'],
            ['Tower speaker', 'tower-speaker-symbolic'],
            ['Subwoofer', 'subwoofer-symbolic'],
            ['Smart speaker', 'smart-speaker-symbolic'],
            ['Soundbar', 'soundbar-symbolic'],
            ['Laptop', 'laptop-symbolic'],
            ['Phone', 'phone-symbolic'],
            ['Sound card', 'audio-card-symbolic'],
            ['Bluetooth', 'bluetooth-active-symbolic'],
            ['Headphones 1', 'headphones-1-symbolic'],
            ['Headphones 2', 'headphones-2-symbolic'],
            ['Headphones 3', 'headphones-3-symbolic'],
            ['Headphones 4', 'headphones-4-symbolic'],
            ['Headphones 5', 'headphones-5-symbolic'],
            ['Speaker box 1', 'speaker-box-1-symbolic'],
            ['Speaker box 2', 'speaker-box-2-symbolic'],
            ['Speaker box 3', 'speaker-box-3-symbolic'],
            ['Speaker box 4', 'speaker-box-4-symbolic'],
            ['Speaker box 5', 'speaker-box-5-symbolic'],
        ],
        // When a guessed icon is already used: the next ones to try, before any other free icon.
        similar: {
            'audio-headphones-symbolic': ['earbuds-symbolic', 'audio-headset-symbolic',
                'headphones-1-symbolic', 'headphones-2-symbolic', 'headphones-3-symbolic', 'headphones-4-symbolic',
                'headphones-5-symbolic'],
            'speaker-box-symbolic': ['speaker-pair-symbolic', 'tower-speaker-symbolic', 'soundbar-symbolic',
                'smart-speaker-symbolic', 'subwoofer-symbolic', 'speaker-box-1-symbolic', 'speaker-box-2-symbolic',
                'speaker-box-3-symbolic', 'speaker-box-4-symbolic', 'speaker-box-5-symbolic'],
            'audio-headset-symbolic': ['audio-headphones-symbolic', 'earbuds-symbolic'],
            'bluetooth-active-symbolic': ['earbuds-symbolic', 'audio-headphones-symbolic'],
        },
        newIcon: 'speaker-box-symbolic',
    },
    input: {
        title: 'Inputs',
        description: 'With at least one input profile, a second top-bar icon switches between them the same way.',
        device: 'Input',
        pactl: 'sources',
        icons: [
            ['Microphone', 'audio-input-microphone-symbolic'],
            ['Studio microphone', 'studio-microphone-symbolic'],
            ['Microphone on an arm', 'desk-microphone-symbolic'],
            ['Stage microphone', 'stage-microphone-symbolic'],
            ['Headset', 'audio-headset-symbolic'],
            ['Earbuds', 'earbuds-symbolic'],
            ['Webcam', 'camera-web-symbolic'],
            ['Laptop', 'laptop-symbolic'],
            ['Phone', 'phone-symbolic'],
            ['Bluetooth', 'bluetooth-active-symbolic'],
            ['Sound card', 'audio-card-symbolic'],
        ],
        similar: {
            'audio-input-microphone-symbolic': ['studio-microphone-symbolic', 'desk-microphone-symbolic',
                'stage-microphone-symbolic', 'audio-headset-symbolic', 'camera-web-symbolic'],
            'audio-headset-symbolic': ['earbuds-symbolic', 'audio-input-microphone-symbolic'],
        },
        newIcon: 'audio-input-microphone-symbolic',
    },
};

Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async');

const NAME_SAVE_DELAY_MS = 500;

// A short profile name for a device: "FiiO K3 Analogue Stereo" → "FiiO K3".
function shortName(description) {
    return description.replace(/\s+(Analogue|Analog|Digital)\s+(Stereo|Mono|Surround)\b.*$/i, '').trim() || description;
}

// An icon for a device or port, from its type and names.
function guessIcon(kindName, text, bus) {
    if (/headset/i.test(text))
        return 'audio-headset-symbolic';
    if (bus === 'bluetooth' || /bluez/i.test(text))
        return 'bluetooth-active-symbolic';
    if (kindName === 'input')
        return /webcam|camera|video/i.test(text) ? 'camera-web-symbolic' : 'audio-input-microphone-symbolic';
    if (/headphone/i.test(text))
        return 'audio-headphones-symbolic';
    return 'speaker-box-symbolic';
}

// Connected devices of one kind from PipeWire (through pactl): one entry per port when a device has
// several. Inputs leave out the monitors (each output's copy of what it plays). Returns {devices, error}.
async function listDevices(kindName) {
    try {
        const proc = Gio.Subprocess.new(['pactl', '-f', 'json', 'list', UI[kindName].pactl],
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
        const [out, err] = await proc.communicate_utf8_async(null, null);
        if (!proc.get_successful())
            throw new Error(err.trim() || `pactl exited with ${proc.get_exit_status()}`);
        const devices = [];
        for (const s of JSON.parse(out)) {
            if (s.properties?.['device.class'] === 'monitor' || s.name.endsWith('.monitor'))
                continue;
            // `name` and `icon` are suggestions for a new profile.
            const ports = s.ports ?? [];
            const bus = s.properties?.['device.bus'];
            const formFactor = s.properties?.['device.form_factor'] ?? '';
            if (ports.length <= 1) {
                const port = ports[0];
                devices.push({sink: s.name, port: '', label: s.description, name: shortName(s.description),
                    icon: guessIcon(kindName, `${s.name} ${s.description} ${formFactor} ${port?.type ?? ''} ${port?.name ?? ''}`, bus)});
                continue;
            }
            for (const p of ports) {
                devices.push({sink: s.name, port: p.name, label: `${s.description} — ${p.description}`, name: p.description,
                    icon: guessIcon(kindName, `${s.name} ${p.type ?? ''} ${p.name}`, bus)});
            }
        }
        return {devices, error: ''};
    } catch (e) {
        logError(e, 'Clever Audio Toggle: pactl');
        const missing = e.matches?.(GLib.SpawnError, GLib.SpawnError.NOENT);
        return {devices: [], error: missing
            ? 'pactl is not installed, so the devices cannot be listed. Install it (pipewire-pulse, pulseaudio-utils or libpulse) and open this window again.'
            : `Cannot list the devices: ${e.message}`};
    }
}

// Each icon is used once per list, so the top-bar icon always tells which profile is on: the
// guessed icon if free, else a similar one, else the first free one; null when all are used.
function pickIcon(ui, guess, used) {
    for (const icon of [guess, ...(ui.similar[guess] ?? []), ...ui.icons.map(([, n]) => n)]) {
        if (icon && !used.has(icon))
            return icon;
    }
    return null;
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
        window.add(page);

        // Shown above the profiles when the devices can't be listed.
        const problemGroup = new Adw.PreferencesGroup({visible: false});
        const problem = new Gtk.Label({wrap: true, xalign: 0, css_classes: ['error']});
        problemGroup.add(problem);
        page.add(problemGroup);
        const showProblem = error => {
            problem.label = error;
            problemGroup.visible = Boolean(error);
        };

        for (const kindName of ['output', 'input'])
            page.add(this._profileGroup(settings, kindName, window, showProblem));
    }

    // The list of one kind's profiles: add, edit, remove, and drag into order.
    _profileGroup(settings, kindName, window, showProblem) {
        const kind = KINDS[kindName];
        const ui = UI[kindName];
        const group = new Adw.PreferencesGroup({title: ui.title, description: ui.description});

        let profiles = readProfiles(settings, kind);
        let rows = [];
        let nameTimer = 0;
        const save = () => {
            if (nameTimer)
                GLib.source_remove(nameTimer);
            nameTimer = 0;
            settings.set_value(kind.key,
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
            const {devices, error} = await listDevices(kindName);
            showProblem(error);
            rows.forEach(r => group.remove(r));
            const editors = [];
            rows = profiles.map((p, i) => this._row(p, i, devices, ui, kind.key, editors, {
                save,
                saveSoon,
                move,
                // Icons the other profiles in this list use.
                iconsTaken: p => new Set(profiles.filter(x => x !== p).map(x => x.icon)),
                remove: () => {
                    profiles.splice(i, 1);
                    save();
                    rebuild();
                },
            }));
            rows.forEach(r => group.add(r));
            // No free icon left: no more profiles.
            addButton.sensitive = pickIcon(ui, ui.newIcon, new Set(profiles.map(x => x.icon))) !== null;
            if (editIndex !== undefined)
                editors[editIndex]();
        };

        // The first time (no output profiles yet), every connected output becomes a profile, to edit
        // or remove rather than add one by one. Inputs start empty: their top-bar icon is optional.
        const start = async () => {
            if (kindName === 'output' && profiles.length === 0) {
                const {devices} = await listDevices(kindName);
                const used = new Set();
                for (const d of devices) {
                    const icon = pickIcon(ui, d.icon, used);
                    if (!icon)
                        break;
                    used.add(icon);
                    profiles.push({name: d.name, icon, sink: d.sink, port: d.port});
                }
                if (profiles.length)
                    save();
            }
            await rebuild();
        };

        const addButton = iconButton('list-add-symbolic', `Add ${kind.noun} profile`, async () => {
            const d = (await listDevices(kindName)).devices[0];
            const icon = pickIcon(ui, d?.icon ?? ui.newIcon, new Set(profiles.map(x => x.icon)));
            if (!icon)
                return;
            profiles.push({name: d?.name ?? 'New profile', icon, sink: d?.sink ?? '', port: d?.port ?? ''});
            save();
            rebuild(profiles.length - 1);
        });
        group.set_header_suffix(addButton);
        start();
        return group;
    }

    // A profile's row; its settings open in a dialog (the pencil button, or a click on the row).
    _row(p, i, devices, ui, dragKind, editors, actions) {
        const row = new Adw.ActionRow({title: p.name, use_markup: false, activatable: true});
        // Prefixes show in reverse order of adding: the drag handle first, then the profile's icon.
        const rowIcon = new Gtk.Image({icon_name: p.icon});
        row.add_prefix(rowIcon);
        row.add_prefix(new Gtk.Image({icon_name: 'list-drag-handle-symbolic', css_classes: ['dim-label']}));

        // Devices to choose from: the connected ones, plus this profile's own if it is not connected.
        const choices = [...devices];
        let sel = choices.findIndex(o => normSink(o.sink) === normSink(p.sink) && o.port === p.port);
        if (sel < 0)
            sel = choices.findIndex(o => normSink(o.sink) === normSink(p.sink) && !p.port);
        if (sel < 0 && p.sink) {
            choices.push({sink: p.sink, port: p.port, label: `${p.sink}${p.port ? ` (${p.port})` : ''} — not connected`});
            sel = choices.length - 1;
        }
        row.subtitle = choices[sel]?.label ?? '';

        const edit = () => this._edit(row, rowIcon, p, choices, Math.max(sel, 0), ui, actions);
        editors.push(edit);
        row.connect('activated', edit);
        row.add_suffix(iconButton('document-edit-symbolic', 'Edit', edit));
        row.add_suffix(iconButton('user-trash-symbolic', 'Remove', () => actions.remove()));

        // Drag a row onto another of the same list to put it there. The dragged value is the
        // list's settings key and the row's index, so a drop on the other list does nothing.
        const drag = new Gtk.DragSource({actions: Gdk.DragAction.MOVE});
        let hotX = 0, hotY = 0;
        drag.connect('prepare', (_s, x, y) => {
            [hotX, hotY] = [x, y];
            return Gdk.ContentProvider.new_for_value(`${dragKind}:${i}`);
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
            const [key, index] = String(value).split(':');
            if (key !== dragKind)
                return false;
            actions.move(Number(index), i);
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

    // The dialog with a profile's name, device and icon. Changes show in its row and are saved at once.
    _edit(row, rowIcon, p, choices, selected, ui, actions) {
        const group = new Adw.PreferencesGroup();

        const nameRow = new Adw.EntryRow({title: 'Name', text: p.name});
        nameRow.connect('changed', () => {
            p.name = nameRow.text;
            row.title = p.name;
            actions.saveSoon();
        });
        group.add(nameRow);

        const devRow = new Adw.ComboRow({title: ui.device, model: Gtk.StringList.new(choices.map(c => c.label))});
        devRow.selected = selected;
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

        // Icons another profile in the list uses aren't offered; this profile's own always is.
        const taken = actions.iconsTaken(p);
        const icons = ui.icons.filter(([, n]) => n === p.icon || !taken.has(n));
        if (!icons.some(([, n]) => n === p.icon))
            icons.push([p.icon, p.icon]);
        // Each choice shows its icon and name.
        const factory = new Gtk.SignalListItemFactory();
        factory.connect('setup', (_f, item) => {
            const box = new Gtk.Box({spacing: 10});
            box.append(new Gtk.Image());
            box.append(new Gtk.Label({xalign: 0}));
            item.child = box;
        });
        // Looked up by label, not position: the row's own display of the chosen item has no position.
        const iconOf = new Map(icons);
        factory.connect('bind', (_f, item) => {
            const label = item.item.get_string();
            item.child.get_first_child().icon_name = iconOf.get(label);
            item.child.get_last_child().label = label;
        });
        const iconRow = new Adw.ComboRow({title: 'Icon', model: Gtk.StringList.new(icons.map(([l]) => l)), factory});
        // Set after creating: given to the constructor, the selection can be reset to the first item.
        iconRow.selected = icons.findIndex(([, n]) => n === p.icon);
        iconRow.connect('notify::selected', () => {
            p.icon = icons[iconRow.selected][1];
            rowIcon.icon_name = p.icon;
            actions.save();
        });
        group.add(iconRow);

        const page = new Adw.PreferencesPage();
        page.add(group);
        const view = new Adw.ToolbarView({content: page});
        view.add_top_bar(new Adw.HeaderBar());
        const dialog = new Adw.Dialog({title: `Edit ${ui.device.toLowerCase()} profile`, child: view, content_width: 480});
        // A name still being typed is saved when the dialog closes.
        dialog.connect('closed', () => actions.save());
        dialog.present(row.get_root());
    }
}
