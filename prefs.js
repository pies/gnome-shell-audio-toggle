// SPDX-License-Identifier: MIT
import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import {Bluetooth, bluetoothAddress, errorText} from './bluetooth.js';
import {KINDS, normSink, readProfiles} from './common.js';
import {_, N_, LANGUAGES, useLanguage} from './i18n.js';

// What the settings window shows for each kind: the list's title and text, the device word, the
// pactl list, the icons to choose from and a new profile's icon.
const UI = {
    output: {
        title: N_('Outputs'),
        description: N_('Left-click the top-bar icon to switch to the next output; one that is not connected turns the icon red and is used once it connects. Right-click opens this window. Drag a profile to change the order (or Alt+Up and Alt+Down).'),
        add: N_('Add output profile'),
        editTitle: N_('Edit output profile'),
        device: N_('Output'),
        pactl: 'sinks',
        // The numbered ones last.
        icons: [
            [N_('Headphones'), 'audio-headphones-symbolic'],
            [N_('Headset'), 'audio-headset-symbolic'],
            [N_('Earbuds'), 'earbuds-symbolic'],
            [N_('Speaker box'), 'speaker-box-symbolic'],
            [N_('Speaker pair'), 'speaker-pair-symbolic'],
            [N_('Tower speaker'), 'tower-speaker-symbolic'],
            [N_('Subwoofer'), 'subwoofer-symbolic'],
            [N_('Smart speaker'), 'smart-speaker-symbolic'],
            [N_('Soundbar'), 'soundbar-symbolic'],
            [N_('Laptop'), 'laptop-symbolic'],
            [N_('Phone'), 'phone-symbolic'],
            [N_('Sound card'), 'audio-card-symbolic'],
            [N_('Bluetooth'), 'bluetooth-active-symbolic'],
            [N_('Headphones 1'), 'headphones-1-symbolic'],
            [N_('Headphones 2'), 'headphones-2-symbolic'],
            [N_('Headphones 3'), 'headphones-3-symbolic'],
            [N_('Headphones 4'), 'headphones-4-symbolic'],
            [N_('Headphones 5'), 'headphones-5-symbolic'],
            [N_('Speaker box 1'), 'speaker-box-1-symbolic'],
            [N_('Speaker box 2'), 'speaker-box-2-symbolic'],
            [N_('Speaker box 3'), 'speaker-box-3-symbolic'],
            [N_('Speaker box 4'), 'speaker-box-4-symbolic'],
            [N_('Speaker box 5'), 'speaker-box-5-symbolic'],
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
        title: N_('Inputs'),
        description: N_('With at least one input profile, a second top-bar icon switches between them the same way.'),
        add: N_('Add input profile'),
        editTitle: N_('Edit input profile'),
        device: N_('Input'),
        pactl: 'sources',
        icons: [
            [N_('Microphone'), 'audio-input-microphone-symbolic'],
            [N_('Studio microphone'), 'studio-microphone-symbolic'],
            [N_('Microphone on an arm'), 'desk-microphone-symbolic'],
            [N_('Stage microphone'), 'stage-microphone-symbolic'],
            [N_('Headset'), 'audio-headset-symbolic'],
            [N_('Earbuds'), 'earbuds-symbolic'],
            [N_('Webcam'), 'camera-web-symbolic'],
            [N_('Laptop'), 'laptop-symbolic'],
            [N_('Phone'), 'phone-symbolic'],
            [N_('Bluetooth'), 'bluetooth-active-symbolic'],
            [N_('Sound card'), 'audio-card-symbolic'],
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
// After a Bluetooth device connects or disconnects, PipeWire needs a moment to add or remove it.
const DEVICES_SETTLE_MS = 3000;

// A short profile name for a device: "FiiO K3 Analogue Stereo" → "FiiO K3".
function shortName(description) {
    // English and Polish device descriptions; others stay whole.
    return description.replace(/\s+(Analogue|Analog|Digital|Analogowe|Cyfrowe)\s+(Stereo|Mono|Surround)\b.*$/i, '').trim() ||
        description;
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
async function pactlJson(what) {
    const proc = Gio.Subprocess.new(['pactl', '-f', 'json', 'list', what],
        Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
    const [out, err] = await proc.communicate_utf8_async(null, null);
    if (!proc.get_successful())
        throw new Error(err.trim() || `pactl exited with ${proc.get_exit_status()}`);
    return JSON.parse(out);
}

// Sample rates of the Bluetooth headset-mode codecs, in kHz.
const HEADSET_KHZ = {MSBC: 16, CVSD: 8, 'LC3-SWB': 32, LC3_SWB: 32};

function khz(hz) {
    return _('%s kHz').replace('%s', (hz / 1000).toLocaleString(undefined, {maximumFractionDigits: 1}));
}

// What a device's sound is like, in one line. Bluetooth: the card's mode and codec (PipeWire's
// virtual Bluetooth output always says 48 kHz stereo). Others: rate, sample size and channels.
function quality(s, cards) {
    const address = s.properties?.['api.bluez5.address'];
    if (s.properties?.['device.api'] === 'bluez5' && address) {
        const card = cards.find(c => c.name === `bluez_card.${address.replace(/:/g, '_')}`);
        const active = card?.profiles?.[card.active_profile];
        if (!active)
            return '';
        const codec = /codec ([^)]+)\)/.exec(active.description ?? '')?.[1] ?? '';
        const shownCodec = codec === 'MSBC' ? 'mSBC' : codec;
        if (card.active_profile.startsWith('a2dp'))
            return _('Music mode (A2DP), %s codec').replace('%s', shownCodec);
        if (/^(headset|handsfree)[-_]head[-_]unit/.test(card.active_profile)) {
            const rate = HEADSET_KHZ[codec];
            let text = _('Headset mode (HSP/HFP), %s codec: mono, call quality').replace('%s', shownCodec);
            if (rate)
                text = `${text} (${khz(rate * 1000)})`;
            const music = Object.entries(card.profiles).some(([name, cp]) => name.startsWith('a2dp') && cp.available !== false);
            return music ? `${text}. ${_('Music mode is available.')}` : text;
        }
        return '';
    }
    // "s32le 2ch 48000Hz"
    const m = /^(\w+?)(?:le|be)? (\d+)ch (\d+)Hz/.exec(s.sample_specification ?? '');
    if (!m)
        return '';
    const [, format, channels, rate] = m;
    const bits = /^float(\d+)/.exec(format) ? _('%s-bit float').replace('%s', /\d+/.exec(format)[0])
        : /^s(\d+)/.exec(format) ? _('%s-bit').replace('%s', /^s(\d+)/.exec(format)[1]) : format;
    const n = Number(channels);
    const layout = n === 1 ? _('mono') : n === 2 ? _('stereo') : _('%s channels').replace('%s', String(n));
    return [khz(Number(rate)), bits, layout].join(' · ');
}

async function listDevices(kindName) {
    try {
        const list = await pactlJson(UI[kindName].pactl);
        const cards = list.some(s => s.properties?.['device.api'] === 'bluez5') ? await pactlJson('cards') : [];
        const devices = [];
        for (const s of list) {
            if (s.properties?.['device.class'] === 'monitor' || s.name.endsWith('.monitor'))
                continue;
            // `name` and `icon` are suggestions for a new profile.
            const ports = s.ports ?? [];
            const bus = s.properties?.['device.bus'];
            const formFactor = s.properties?.['device.form_factor'] ?? '';
            if (ports.length <= 1) {
                const port = ports[0];
                devices.push({sink: s.name, port: '', label: s.description, quality: quality(s, cards), name: shortName(s.description),
                    icon: guessIcon(kindName, `${s.name} ${s.description} ${formFactor} ${port?.type ?? ''} ${port?.name ?? ''}`, bus)});
                continue;
            }
            for (const p of ports) {
                devices.push({sink: s.name, port: p.name, label: `${s.description} — ${p.description}`, quality: quality(s, cards), name: p.description,
                    icon: guessIcon(kindName, `${s.name} ${p.type ?? ''} ${p.name}`, bus)});
            }
        }
        return {devices, error: ''};
    } catch (e) {
        logError(e, 'Clever Audio Toggle: pactl');
        const missing = e.matches?.(GLib.SpawnError, GLib.SpawnError.NOENT);
        return {devices: [], error: missing
            ? _('pactl is not installed, so the devices cannot be listed. Install it (pipewire-pulse, pulseaudio-utils or libpulse) and open this window again.')
            : _('Cannot list the devices: %s').replace('%s', e.message)};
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

// A profile row's subtitle: its device, and on a second line what its sound is like.
function subtitle(device) {
    if (!device)
        return '';
    return device.quality ? `${device.label}\n${device.quality}` : device.label;
}

function iconButton(icon, tooltip, onClick) {
    const b = new Gtk.Button({icon_name: icon, tooltip_text: tooltip, valign: Gtk.Align.CENTER});
    b.add_css_class('flat');
    b.connect('clicked', onClick);
    return b;
}

export default class AudioTogglePrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const page = new Adw.PreferencesPage();
        window.add(page);
        this._bluetooth = new Bluetooth();
        window.connect('close-request', () => {
            this._bluetooth?.destroy();
            this._bluetooth = null;
            return false;
        });
        this._fillPage(window, page).catch(logError);
    }

    // The page's groups, in the language from the settings. A language change builds them again.
    async _fillPage(window, page, oldGroups = []) {
        const settings = this.getSettings();
        await useLanguage(this.path, settings.get_string('language'));
        // The old groups go only now, so the page isn't empty while the language loads.
        oldGroups.forEach(g => page.remove(g));
        const groups = [];
        const addGroup = group => {
            groups.push(group);
            page.add(group);
        };
        Gtk.IconTheme.get_for_display(window.get_display()).add_search_path(`${this.path}/icons`);

        // Shown above the profiles when the devices can't be listed.
        const problemGroup = new Adw.PreferencesGroup({visible: false});
        const problem = new Gtk.Label({wrap: true, xalign: 0, css_classes: ['error']});
        problemGroup.add(problem);
        addGroup(problemGroup);
        const showProblem = error => {
            problem.label = error;
            problemGroup.visible = Boolean(error);
        };

        for (const kindName of ['output', 'input'])
            addGroup(this._profileGroup(settings, kindName, window, showProblem));

        // The language: the desktop's, or one of the translations. A change builds this page again in it.
        const language = new Adw.PreferencesGroup();
        const codes = ['', ...LANGUAGES.map(([code]) => code)];
        const languageRow = new Adw.ComboRow({
            title: _('Language'),
            model: Gtk.StringList.new([_('System default'), ...LANGUAGES.map(([, name]) => name)]),
        });
        languageRow.selected = Math.max(0, codes.indexOf(settings.get_string('language')));
        languageRow.connect('notify::selected', () => {
            settings.set_string('language', codes[languageRow.selected]);
            GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                // All of it drawn again after: a partial redraw can leave traces of the longer old texts.
                this._fillPage(window, page, groups).then(() => window.queue_draw()).catch(logError);
                return GLib.SOURCE_REMOVE;
            });
        });
        language.add(languageRow);
        addGroup(language);

        // The version at the bottom. From a git checkout (or a copy of one, as development reloads
        // make), also its commit and date, so an old copy is easy to spot.
        const about = new Adw.PreferencesGroup();
        const version = new Gtk.Label({css_classes: ['dim-label', 'caption'], selectable: true,
            label: _('Version %s').replace('%s', this.metadata['version-name'] ?? String(this.metadata.version ?? ''))});
        about.add(version);
        addGroup(about);
        this._commit().then(commit => {
            if (commit)
                version.label = `${version.label} (${commit})`;
        }).catch(() => {});
    }

    // "3c495f3, 2026-12-11 22:01" when the extension's folder is a git checkout, else ''.
    async _commit() {
        if (!GLib.file_test(`${this.path}/.git`, GLib.FileTest.EXISTS))
            return '';
        const proc = Gio.Subprocess.new(['git', '-C', this.path, 'log', '-1', '--format=%h, %cd',
            '--date=format-local:%Y-%m-%d %H:%M'], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
        const [out] = await proc.communicate_utf8_async(null, null);
        return proc.get_successful() ? out.trim() : '';
    }

    // The list of one kind's profiles: add, edit, remove, and drag into order.
    _profileGroup(settings, kindName, window, showProblem) {
        const kind = KINDS[kindName];
        const ui = UI[kindName];
        const group = new Adw.PreferencesGroup({title: _(ui.title), description: _(ui.description)});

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

        // Bluetooth watches of the rows shown now; stopped when the rows are built again.
        let unwatch = [];
        let settleTimer = 0;
        window.connect('close-request', () => {
            if (settleTimer)
                GLib.source_remove(settleTimer);
            settleTimer = 0;
            return false;
        });
        // A device came or went: list the devices again once PipeWire has caught up.
        const rebuildSoon = () => {
            if (settleTimer)
                GLib.source_remove(settleTimer);
            settleTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, DEVICES_SETTLE_MS, () => {
                settleTimer = 0;
                rebuild();
                return GLib.SOURCE_REMOVE;
            });
        };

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
            unwatch.forEach(stop => stop());
            unwatch = [];
            const editors = [];
            rows = profiles.map((p, i) => this._row(p, i, devices, ui, kind.key, editors, {
                save,
                saveSoon,
                move,
                // Icons the other profiles in this list use.
                iconsTaken: p => new Set(profiles.filter(x => x !== p).map(x => x.icon)),
                bluetooth: this._bluetooth,
                watch: (path, callback) => unwatch.push(this._bluetooth.watch(path, callback)),
                rebuildSoon,
                toast: text => window.add_toast(new Adw.Toast({title: text})),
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

        const addButton = iconButton('list-add-symbolic', _(ui.add), async () => {
            const d = (await listDevices(kindName)).devices[0];
            const icon = pickIcon(ui, d?.icon ?? ui.newIcon, new Set(profiles.map(x => x.icon)));
            if (!icon)
                return;
            profiles.push({name: d?.name ?? _('New profile'), icon, sink: d?.sink ?? '', port: d?.port ?? ''});
            save();
            rebuild(profiles.length - 1);
        });
        group.set_header_suffix(addButton);
        start();
        return group;
    }

    // Connect or Disconnect, for a profile whose device is a paired Bluetooth device. Hidden until
    // BlueZ has said which device it is and whether it is connected.
    _bluetoothButton(row, address, actions) {
        const button = new Gtk.Button({valign: Gtk.Align.CENTER, visible: false});
        row.add_suffix(button);
        let device = null;
        let busy = false;
        const show = () => {
            button.label = device.connected ? _('Disconnect') : _('Connect');
            button.sensitive = !busy;
        };
        actions.bluetooth.find(address).then(found => {
            if (!found)
                return;
            device = found;
            actions.watch(device.path, connected => {
                if (connected === device.connected)
                    return;
                device.connected = connected;
                show();
                // The row's device appears or goes "not connected" once PipeWire catches up.
                actions.rebuildSoon();
            });
            show();
            button.visible = true;
        }).catch(logError);
        button.connect('clicked', async () => {
            busy = true;
            button.sensitive = false;
            button.label = device.connected ? _('Disconnecting…') : _('Connecting…');
            const name = row.title;
            try {
                await (device.connected ? actions.bluetooth.disconnect(device.path) : actions.bluetooth.connect(device.path));
            } catch (e) {
                actions.toast(_('%s: %s').replace('%s', name).replace('%s', errorText(e)));
            }
            busy = false;
            show();
        });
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
            choices.push({sink: p.sink, port: p.port, label: _('%s — not connected').replace('%s', `${p.sink}${p.port ? ` (${p.port})` : ''}`)});
            sel = choices.length - 1;
        }
        row.subtitle = subtitle(choices[sel]);

        const edit = () => this._edit(row, rowIcon, p, choices, Math.max(sel, 0), ui, actions);
        editors.push(edit);
        row.connect('activated', edit);
        const address = bluetoothAddress(p.sink);
        if (address && actions.bluetooth)
            this._bluetoothButton(row, address, actions);
        row.add_suffix(iconButton('document-edit-symbolic', _('Edit'), edit));
        row.add_suffix(iconButton('user-trash-symbolic', _('Remove'), () => actions.remove()));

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

        const nameRow = new Adw.EntryRow({title: _('Name'), text: p.name});
        nameRow.connect('changed', () => {
            p.name = nameRow.text;
            row.title = p.name;
            actions.saveSoon();
        });
        group.add(nameRow);

        const devRow = new Adw.ComboRow({title: _(ui.device), model: Gtk.StringList.new(choices.map(c => c.label))});
        devRow.selected = selected;
        devRow.connect('notify::selected', () => {
            const c = choices[devRow.selected];
            if (!c)
                return;
            p.sink = c.sink;
            p.port = c.port;
            row.subtitle = subtitle(c);
            actions.save();
        });
        group.add(devRow);

        // Icons another profile in the list uses aren't offered; this profile's own always is.
        const taken = actions.iconsTaken(p);
        const icons = ui.icons.filter(([, n]) => n === p.icon || !taken.has(n)).map(([l, n]) => [_(l), n]);
        if (!icons.some(([, n]) => n === p.icon))
            icons.push([p.icon, p.icon]);
        // Each choice shows its icon and name. Looked up by label, not position: the row's own display of
        // the chosen item has no position.
        const iconOf = new Map(icons);
        const iconFactory = widthChars => {
            const factory = new Gtk.SignalListItemFactory();
            factory.connect('setup', (_f, item) => {
                const box = new Gtk.Box({spacing: 10});
                box.append(new Gtk.Image());
                box.append(new Gtk.Label({xalign: 0, width_chars: widthChars}));
                item.child = box;
            });
            factory.connect('bind', (_f, item) => {
                const label = item.item.get_string();
                item.child.get_first_child().icon_name = iconOf.get(label);
                item.child.get_last_child().label = label;
            });
            return factory;
        };
        // The open list is as wide as its longest name: it only measures the items in view, so it could
        // otherwise cut off longer ones further down.
        // Chinese and Japanese characters count double: they are about twice as wide.
        const longest = Math.max(...icons.map(([l]) => [...l].reduce((n, c) => n + (c.codePointAt(0) >= 0x2E80 ? 2 : 1), 0)));
        const iconRow = new Adw.ComboRow({
            title: _('Icon'),
            model: Gtk.StringList.new(icons.map(([l]) => l)),
            factory: iconFactory(-1),
            list_factory: iconFactory(longest + 2),
        });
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
        const dialog = new Adw.Dialog({title: _(ui.editTitle), child: view, content_width: 480});
        // A name still being typed is saved when the dialog closes.
        dialog.connect('closed', () => actions.save());
        dialog.present(row.get_root());
    }
}
