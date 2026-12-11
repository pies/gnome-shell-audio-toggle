// SPDX-License-Identifier: MIT
export {_} from './i18n.js';

// The two kinds of profiles. `key` is the settings key; a profile's `sink` field holds a
// PipeWire sink name for outputs and a source name for inputs.
export const KINDS = {
    output: {key: 'profiles', defaultIcon: 'audio-card-symbolic'},
    input: {key: 'input-profiles', defaultIcon: 'audio-input-microphone-symbolic'},
};

// PipeWire sometimes adds numeric suffixes to device names (".2", ".4"), so
// names are compared without them. A Bluetooth device is named after its
// address with colons in music mode (bluez_output.AC:80:0A:91:F0:82) and
// with underscores and a suffix in headset mode (bluez_output.AC_80_0A_91_F0_82.1),
// so the address is compared with underscores.
const BLUEZ = /^(bluez_(?:output|input)\.)([0-9A-Fa-f]{2}(?:[:_][0-9A-Fa-f]{2}){5})/;

export function normSink(name) {
    return (name ?? '')
        .replace(BLUEZ, (_m, prefix, mac) => prefix + mac.replace(/:/g, '_').toUpperCase())
        .replace(/\.\d+(?=\.|$)/g, '');
}

export function readProfiles(settings, kind = KINDS.output) {
    return settings.get_value(kind.key).deepUnpack()
        .map(([name, icon, sink, port]) => ({name, icon, sink, port}));
}
