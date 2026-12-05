// SPDX-License-Identifier: MIT
// Two icons in one top-bar button, output then input (the input one only when there are input
// profiles). Left click on an icon: switch to its next profile whose device is connected. Right
// click: open the settings. PipeWire moves streams that follow the default to the new device.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as Volume from 'resource:///org/gnome/shell/ui/status/volume.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {KINDS, normSink, readProfiles} from './common.js';
import {_, useLanguage} from './i18n.js';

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

// What the icon of each kind says: its accessible name, and when no profile's device is connected.
// Whole sentences per kind, so each language can word them its own way.
const TEXT = {
    output: {
        title: () => _('Clever Audio Toggle'),
        noProfiles: () => _('Clever Audio Toggle: no output profiles yet'),
        unknown: () => _('Clever Audio Toggle: the output in use is in no profile'),
        noneConnected: () => _('None of the output profiles’ devices is connected'),
    },
    input: {
        title: () => _('Clever Audio Toggle (input)'),
        noProfiles: () => _('Clever Audio Toggle: no input profiles yet'),
        unknown: () => _('Clever Audio Toggle: the input in use is in no profile'),
        noneConnected: () => _('None of the input profiles’ devices is connected'),
    },
};

// One icon, for one kind of profile, inside the shared top-bar button.
class Toggle {
    constructor(extension, kindName, box) {
        this._ext = extension;
        this._kind = KINDS[kindName];
        this._mixerKind = MIXER[kindName];
        this._text = TEXT[kindName];
        this._icon = new St.Icon({style_class: 'system-status-icon'});
        // A button of its own, so each icon has its own clicks and keyboard focus.
        this._button = new St.Button({
            // The theme's own top-bar button style: its highlight's size, shape and colours.
            style_class: 'panel-button ninozaur-audio-toggle-icon',
            child: this._icon,
            can_focus: true,
            button_mask: St.ButtonMask.ONE | St.ButtonMask.THREE,
        });
        this._button.connectObject('clicked', (_b, mouseButton) => {
            if (mouseButton === Clutter.BUTTON_SECONDARY)
                extension.openPreferences();
            else
                this.next();
        }, this);
        box.add_child(this._button);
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
        Main.notify(this._text.title(), this._text.noneConnected());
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
        this._button.accessible_name = p?.name ?? (unknown ? this._text.unknown() : this._text.noProfiles());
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

        // One top-bar button holding both icons, close together like the system ones: output, then input.
        this._panelButton = new PanelMenu.Button(0.5, 'Clever Audio Toggle', true);
        // The icons inside take the focus, the clicks and the hover highlight, each its own.
        this._panelButton.can_focus = false;
        this._panelButton.reactive = false;
        this._panelButton.track_hover = false;
        this._panelButton.add_style_class_name('ninozaur-audio-toggle');
        this._box = new St.BoxLayout({style_class: 'panel-status-indicators-box'});
        this._panelButton.add_child(this._box);
        this._toggles = [
            new Toggle(this, 'output', this._box),
            new Toggle(this, 'input', this._box),
        ];
        Main.panel.addToStatusArea(this.uuid, this._panelButton);
        const update = () => this._toggles.forEach(t => t.update());
        this.mixer.connectObject(
            ...[...MIXER.output.signals, ...MIXER.input.signals, 'stream-added', 'stream-removed', 'state-changed']
                .flatMap(signal => [signal, update]),
            this);
        this.settings.connectObject(
            `changed::${KINDS.output.key}`, update,
            `changed::${KINDS.input.key}`, update,
            'changed::language', () => this._useLanguage(),
            this);
        update();
        if (this.settings.get_string('language'))
            this._useLanguage();
    }

    disable() {
        this.mixer.disconnectObject(this);
        this.settings.disconnectObject(this);
        this._toggles.forEach(t => t.destroy());
        this._toggles = null;
        this._box.destroy();
        this._box = null;
        this._panelButton.destroy();
        this._panelButton = null;
        this.mixer = null;
        this.settings = null;
        this._ownIcons = null;
    }

    // A language chosen in the settings: the texts change once its translations load.
    async _useLanguage() {
        await useLanguage(this.path, this.settings.get_string('language'));
        this._toggles?.forEach(t => t.update());
    }

    icon(name) {
        return this._ownIcons.has(name)
            ? new Gio.FileIcon({file: Gio.File.new_for_path(`${this.path}/icons/${name}.svg`)})
            : new Gio.ThemedIcon({name});
    }
}
