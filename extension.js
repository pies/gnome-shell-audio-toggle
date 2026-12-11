// SPDX-License-Identifier: MIT
// Two icons in one top-bar button, output then input (the input one only when there are input
// profiles). Left click on an icon: switch to its next profile whose device is connected. Right
// click: open the settings. PipeWire moves streams that follow the default to the new device.
// The profile chosen last is remembered: if its device disconnects and PipeWire falls back to
// another one, it is used again as soon as it reconnects. A click also stops on profiles whose
// device is not connected: the icon turns red, and the device is used once it connects. Bluetooth
// headphones in headset mode (mono, call quality) show a yellow icon. A tooltip explains both.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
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
    },
    input: {
        title: () => _('Clever Audio Toggle (input)'),
        noProfiles: () => _('Clever Audio Toggle: no input profiles yet'),
        unknown: () => _('Clever Audio Toggle: the input in use is in no profile'),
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
            track_hover: true,
            button_mask: St.ButtonMask.ONE | St.ButtonMask.THREE,
        });
        this._button.connectObject('clicked', (_b, mouseButton) => {
            if (mouseButton === Clutter.BUTTON_SECONDARY)
                extension.openPreferences();
            else
                this.next();
        }, this);
        this._button.connectObject('notify::hover', () => this._syncTip(), this);
        box.add_child(this._button);
        // The top bar has no tooltips; this one only explains a red or yellow icon.
        this._tip = new St.Label({style_class: 'dash-label ninozaur-audio-toggle-tip', visible: false});
        this._tip.clutter_text.line_wrap = true;
        this._tipText = '';
        Main.uiGroup.add_child(this._tip);
        // The profile in use when the extension starts counts as chosen.
        this._chosen = this._key(this._profiles()[this._currentIndex(this._profiles())]);
        this._lost = false;
        this._settleId = 0;
    }

    destroy() {
        if (this._settleId)
            GLib.source_remove(this._settleId);
        this._settleId = 0;
        this._button.disconnectObject(this);
        this._icon.destroy();
        this._icon = null;
        this._tip.destroy();
        this._tip = null;
        this._button.destroy();
        this._button = null;
    }

    _profiles() {
        return readProfiles(this._ext.settings, this._kind);
    }

    _key(profile) {
        return profile ? `${normSink(profile.sink)}|${profile.port}` : null;
    }

    // The profile's device, if it is connected and its port (if any) has something plugged in.
    _available(profile) {
        const device = this._deviceFor(profile);
        if (!device || (profile.port && device.get_ports().find(sp => sp.port === profile.port)?.available === false))
            return null;
        return device;
    }

    _use(profile, device) {
        if (profile.port && device.get_port()?.port !== profile.port)
            device.change_port(profile.port);
        this._mixerKind.use(this._ext.mixer, device);
    }

    // Devices came, went, or the default changed. Waits half a second for PipeWire to settle
    // (a device's removal and the switch to a fallback arrive as separate events).
    devicesChanged() {
        if (this._settleId)
            GLib.source_remove(this._settleId);
        this._settleId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
            this._settleId = 0;
            this._settle();
            return GLib.SOURCE_REMOVE;
        });
    }

    _settle() {
        this._settleChoice();
        this.update();
    }

    _settleChoice() {
        const profiles = this._profiles();
        const current = profiles[this._currentIndex(profiles)];
        const chosen = profiles.find(p => this._key(p) === this._chosen);
        if (!chosen) {
            // Nothing chosen yet, or its profile was removed: whatever is in use now counts.
            this._chosen = this._key(current);
            this._lost = false;
            return;
        }
        const device = this._available(chosen);
        if (!device) {
            // The chosen device went away; PipeWire uses a fallback until it returns.
            this._lost = true;
            return;
        }
        if (this._lost) {
            // It is back: use it again.
            this._lost = false;
            if (this._key(current) !== this._chosen)
                this._use(chosen, device);
            return;
        }
        // Connected all along: a change made elsewhere (e.g. in Quick Settings) is the new choice.
        this._chosen = this._key(current);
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

    // Bluetooth headphones in headset mode (HSP/HFP): mono, call quality. 'switchable' when the
    // connection also offers music mode (A2DP), 'stuck' when it does not; null otherwise.
    _poorQuality(device) {
        if (this._kind !== KINDS.output || !device)
            return null;
        const card = this._cardFor(device);
        if (!card || !/^(headset|handsfree)[-_]head[-_]unit/.test(card.profile ?? ''))
            return null;
        return card.get_profiles().some(cp => cp.profile.startsWith('a2dp')) ? 'switchable' : 'stuck';
    }

    // A Bluetooth device's card. Newer PipeWire puts a virtual output in front of the headphones
    // (bluez_output.AC:80:…) that stays the same in both modes and belongs to no card; the card
    // has the same name as the output.
    _cardFor(device) {
        const mixer = this._ext.mixer;
        const byIndex = mixer.lookup_card_id(device.get_card_index());
        if (byIndex || !device.get_name().startsWith('bluez_'))
            return byIndex;
        return mixer.get_cards().find(c => c.get_name() === device.get_description() &&
            c.get_profiles().some(cp => /head[-_]unit|a2dp/.test(cp.profile))) ?? null;
    }

    _syncTip() {
        if (!this._button.hover || !this._tipText) {
            this._tip.hide();
            return;
        }
        this._tip.text = this._tipText;
        this._tip.show();
        const [x, y] = this._button.get_transformed_position();
        const [w, h] = this._button.get_transformed_size();
        const monitor = Main.layoutManager.findMonitorForActor(this._button) ?? Main.layoutManager.primaryMonitor;
        const tipX = Math.min(Math.max(x + (w - this._tip.width) / 2, monitor.x + 4),
            monitor.x + monitor.width - this._tip.width - 4);
        this._tip.set_position(Math.round(tipX), Math.round(y + h + 4));
    }

    // The profile the icon shows: the chosen one while it waits for its device, else the one in use.
    _shownIndex(profiles) {
        const waiting = this._lost ? profiles.findIndex(p => this._key(p) === this._chosen) : -1;
        return waiting >= 0 ? waiting : this._currentIndex(profiles);
    }

    next() {
        const profiles = this._profiles();
        if (profiles.length === 0) {
            this._ext.openPreferences();
            return;
        }
        const p = profiles[(this._shownIndex(profiles) + 1 + profiles.length) % profiles.length];
        this._chosen = this._key(p);
        // A device that is not connected, or a port with nothing plugged in (e.g. an empty
        // headphone jack), waits: the icon turns red and the device is used once it connects.
        const device = this._available(p);
        this._lost = !device;
        if (device)
            this._use(p, device);
        this.update();
    }

    update() {
        const profiles = this._profiles();
        // The input icon is only for people who set up input profiles.
        this._button.visible = this._kind === KINDS.output || profiles.length > 0;
        const p = profiles[this._shownIndex(profiles)];
        this._icon.gicon = this._ext.icon(p?.icon || this._kind.defaultIcon);
        // Profiles set up, but the device in use is in none of them: a faded icon.
        const unknown = !p && profiles.length > 0;
        this._icon.opacity = unknown ? 128 : 255;
        // The chosen profile's device is not connected: a red icon. Connected in a poor mode: yellow.
        const waiting = !!p && this._lost && this._key(p) === this._chosen;
        const poor = p && !waiting ? this._poorQuality(this._mixerKind.current(this._ext.mixer)) : null;
        this._setClass('ninozaur-audio-toggle-waiting', waiting);
        this._setClass('ninozaur-audio-toggle-poor', !!poor);
        if (waiting)
            this._tipText = _('%s is not connected. It will be used as soon as it connects.').replace('%s', p.name);
        else if (poor === 'switchable')
            this._tipText = _('%s is in headset mode: mono, call quality. Music mode is available in Settings → Sound.').replace('%s', p.name);
        else if (poor === 'stuck')
            this._tipText = _('%s is in headset mode: mono, call quality. The connection offers no music mode now; turning the device off and on usually brings it back.').replace('%s', p.name);
        else
            this._tipText = '';
        this._button.accessible_name = this._tipText ||
            (p?.name ?? (unknown ? this._text.unknown() : this._text.noProfiles()));
        this._syncTip();
    }

    _setClass(name, on) {
        if (on)
            this._icon.add_style_class_name(name);
        else
            this._icon.remove_style_class_name(name);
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
        const changed = () => {
            update();
            this._toggles.forEach(t => t.devicesChanged());
        };
        this.mixer.connectObject(
            ...[...MIXER.output.signals, ...MIXER.input.signals, 'stream-added', 'stream-removed', 'card-added', 'card-removed', 'state-changed']
                .flatMap(signal => [signal, changed]),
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
