// SPDX-License-Identifier: MIT
// One top-bar icon. Left click: switch the default output to the next
// profile whose device is connected. Right click: open the settings.
// PipeWire moves playing streams that follow the default to the new output.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as Volume from 'resource:///org/gnome/shell/ui/status/volume.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {normSink, readProfiles} from './common.js';

export default class AudioToggle extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._mixer = Volume.getMixerControl();
        // Icons shipped in icons/, looked up once: they win over the theme's.
        this._ownIcons = new Set();
        const dir = Gio.File.new_for_path(`${this.path}/icons`);
        for (const info of dir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null))
            this._ownIcons.add(info.get_name().replace(/\.svg$/, ''));
        this._button = new PanelMenu.Button(0.5, 'Clever Audio Toggle', true);
        this._icon = new St.Icon({style_class: 'system-status-icon'});
        this._button.add_child(this._icon);
        this._button.connectObject(
            'button-press-event', (_a, event) => {
                if (event.get_button() === Clutter.BUTTON_SECONDARY)
                    this.openPreferences();
                else
                    this._next();
                return Clutter.EVENT_STOP;
            },
            'key-press-event', (_a, event) => {
                const key = event.get_key_symbol();
                if (key !== Clutter.KEY_Return && key !== Clutter.KEY_KP_Enter && key !== Clutter.KEY_space)
                    return Clutter.EVENT_PROPAGATE;
                this._next();
                return Clutter.EVENT_STOP;
            },
            'touch-event', (_a, event) => {
                if (event.type() === Clutter.EventType.TOUCH_BEGIN)
                    this._next();
                return Clutter.EVENT_STOP;
            },
            this);
        this._mixer.connectObject(
            'default-sink-changed', () => this._update(),
            'active-output-update', () => this._update(),
            'stream-added', () => this._update(),
            'stream-removed', () => this._update(),
            'state-changed', () => this._update(),
            this);
        this._settings.connectObject('changed::profiles', () => this._update(), this);
        Main.panel.addToStatusArea(this.uuid, this._button);
        this._update();
    }

    disable() {
        this._mixer.disconnectObject(this);
        this._settings.disconnectObject(this);
        this._mixer = null;
        this._settings = null;
        this._button.disconnectObject(this);
        this._icon.destroy();
        this._icon = null;
        this._button.destroy();
        this._button = null;
        this._ownIcons = null;
    }

    _sinkFor(profile) {
        const want = normSink(profile.sink);
        return this._mixer.get_sinks().find(s => normSink(s.get_name()) === want) ?? null;
    }

    // Index of the active profile: same sink and port, else same sink with no port set.
    _currentIndex(profiles) {
        const sink = this._mixer.get_default_sink();
        if (!sink)
            return -1;
        const name = normSink(sink.get_name());
        const port = sink.get_port()?.port ?? '';
        const same = profiles.map((p, i) => [p, i]).filter(([p]) => normSink(p.sink) === name);
        const exact = same.find(([p]) => p.port && p.port === port);
        const loose = same.find(([p]) => !p.port);
        return (exact ?? loose ?? [null, -1])[1];
    }

    _next() {
        const profiles = readProfiles(this._settings);
        if (profiles.length === 0) {
            this.openPreferences();
            return;
        }
        const cur = this._currentIndex(profiles);
        for (let k = 1; k <= profiles.length; k++) {
            const p = profiles[(cur + k + profiles.length) % profiles.length];
            const sink = this._sinkFor(p);
            if (!sink)
                continue;
            if (p.port && sink.get_port()?.port !== p.port)
                sink.change_port(p.port);
            this._mixer.set_default_sink(sink);
            this._update();
            return;
        }
        Main.notify('Clever Audio Toggle', 'None of the profiles’ devices is connected');
    }

    _update() {
        const profiles = readProfiles(this._settings);
        const p = profiles[this._currentIndex(profiles)];
        const name = p?.icon || 'audio-card-symbolic';
        this._icon.gicon = this._ownIcons.has(name)
            ? new Gio.FileIcon({file: Gio.File.new_for_path(`${this.path}/icons/${name}.svg`)})
            : new Gio.ThemedIcon({name});
        // Profiles set up, but the output in use is in none of them: a faded icon.
        const unknown = !p && profiles.length > 0;
        this._icon.opacity = unknown ? 128 : 255;
        this._button.accessible_name = p?.name ??
            (unknown ? 'Clever Audio Toggle: the output in use is in no profile' : 'Clever Audio Toggle: no profiles yet');
    }
}
