// SPDX-License-Identifier: MIT
// Two top-bar icons, one for the output and one for the input (shown only when there are input
// profiles). Left click: switch to the next profile whose device is connected. Right click: open
// the settings. PipeWire moves streams that follow the default to the new device.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as Volume from 'resource:///org/gnome/shell/ui/status/volume.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {KINDS, normSink, readProfiles} from './common.js';

// How the mixer lists, reports and sets the default device of each kind.
const MIXER = {
    output: {
        devices: m => m.get_sinks(),
        current: m => m.get_default_sink(),
        use: (m, d) => m.set_default_sink(d),
        signals: ['default-sink-changed', 'active-output-update'],
    },
    input: {
        devices: m => m.get_sources(),
        current: m => m.get_default_source(),
        use: (m, d) => m.set_default_source(d),
        signals: ['default-source-changed', 'active-input-update'],
    },
};

// One top-bar button for one kind of profile.
class Toggle {
    constructor(extension, kindName, role) {
        this._ext = extension;
        this._kind = KINDS[kindName];
        this._mixerKind = MIXER[kindName];
        this._title = kindName === 'input' ? 'Clever Audio Toggle (input)' : 'Clever Audio Toggle';
        this._button = new PanelMenu.Button(0.5, this._title, true);
        this._icon = new St.Icon({style_class: 'system-status-icon'});
        this._button.add_child(this._icon);
        this._button.connectObject(
            'button-press-event', (_a, event) => {
                if (event.get_button() === Clutter.BUTTON_SECONDARY)
                    extension.openPreferences();
                else
                    this.next();
                return Clutter.EVENT_STOP;
            },
            'key-press-event', (_a, event) => {
                const key = event.get_key_symbol();
                if (key !== Clutter.KEY_Return && key !== Clutter.KEY_KP_Enter && key !== Clutter.KEY_space)
                    return Clutter.EVENT_PROPAGATE;
                this.next();
                return Clutter.EVENT_STOP;
            },
            'touch-event', (_a, event) => {
                if (event.type() === Clutter.EventType.TOUCH_BEGIN)
                    this.next();
                return Clutter.EVENT_STOP;
            },
            this);
        Main.panel.addToStatusArea(role, this._button);
    }

    destroy() {
        this._button.disconnectObject(this);
        this._icon.destroy();
        this._icon = null;
        this._button.destroy();
        this._button = null;
    }

    _profiles() {
        return readProfiles(this._ext.settings, this._kind);
    }

    _deviceFor(profile) {
        const want = normSink(profile.sink);
        return this._mixerKind.devices(this._ext.mixer).find(d => normSink(d.get_name()) === want) ?? null;
    }

    // Index of the active profile: same device and port, else same device with no port set.
    _currentIndex(profiles) {
        const device = this._mixerKind.current(this._ext.mixer);
        if (!device)
            return -1;
        const name = normSink(device.get_name());
        const port = device.get_port()?.port ?? '';
        const same = profiles.map((p, i) => [p, i]).filter(([p]) => normSink(p.sink) === name);
        const exact = same.find(([p]) => p.port && p.port === port);
        const loose = same.find(([p]) => !p.port);
        return (exact ?? loose ?? [null, -1])[1];
    }

    next() {
        const profiles = this._profiles();
        if (profiles.length === 0) {
            this._ext.openPreferences();
            return;
        }
        const cur = this._currentIndex(profiles);
        for (let k = 1; k <= profiles.length; k++) {
            const p = profiles[(cur + k + profiles.length) % profiles.length];
            const device = this._deviceFor(p);
            if (!device)
                continue;
            // A port with nothing plugged in (e.g. an empty headphone jack) is skipped like a missing device.
            if (p.port && device.get_ports().find(sp => sp.port === p.port)?.available === false)
                continue;
            if (p.port && device.get_port()?.port !== p.port)
                device.change_port(p.port);
            this._mixerKind.use(this._ext.mixer, device);
            this.update();
            return;
        }
        Main.notify(this._title, `None of the ${this._kind.noun} profiles’ devices is connected`);
    }

    update() {
        const profiles = this._profiles();
        // The input icon is only for people who set up input profiles.
        this._button.visible = this._kind === KINDS.output || profiles.length > 0;
        const p = profiles[this._currentIndex(profiles)];
        this._icon.gicon = this._ext.icon(p?.icon || this._kind.defaultIcon);
        // Profiles set up, but the device in use is in none of them: a faded icon.
        const unknown = !p && profiles.length > 0;
        this._icon.opacity = unknown ? 128 : 255;
        this._button.accessible_name = p?.name ??
            (unknown ? `${this._title}: the ${this._kind.noun} in use is in no profile` : `${this._title}: no profiles yet`);
    }
}

export default class AudioToggle extends Extension {
    enable() {
        this.settings = this.getSettings();
        this.mixer = Volume.getMixerControl();
        // Icons shipped in icons/, looked up once: they win over the theme's.
        this._ownIcons = new Set();
        const dir = Gio.File.new_for_path(`${this.path}/icons`);
        for (const info of dir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null))
            this._ownIcons.add(info.get_name().replace(/\.svg$/, ''));

        this._toggles = [
            new Toggle(this, 'output', this.uuid),
            new Toggle(this, 'input', `${this.uuid}-input`),
        ];
        const update = () => this._toggles.forEach(t => t.update());
        this.mixer.connectObject(
            ...[...MIXER.output.signals, ...MIXER.input.signals, 'stream-added', 'stream-removed', 'state-changed']
                .flatMap(signal => [signal, update]),
            this);
        this.settings.connectObject(
            `changed::${KINDS.output.key}`, update,
            `changed::${KINDS.input.key}`, update,
            this);
        update();
    }

    disable() {
        this.mixer.disconnectObject(this);
        this.settings.disconnectObject(this);
        this._toggles.forEach(t => t.destroy());
        this._toggles = null;
        this.mixer = null;
        this.settings = null;
        this._ownIcons = null;
    }

    icon(name) {
        return this._ownIcons.has(name)
            ? new Gio.FileIcon({file: Gio.File.new_for_path(`${this.path}/icons/${name}.svg`)})
            : new Gio.ThemedIcon({name});
    }
}
