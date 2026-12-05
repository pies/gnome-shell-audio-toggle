// SPDX-License-Identifier: MIT
import Gettext from 'gettext';

// Translations (po/), for every file. GNOME Shell binds the domain from metadata.json.
export const {gettext: _} = Gettext.domain('ninozaur-audio-toggle');

// The two kinds of profiles. `key` is the settings key; a profile's `sink` field holds a
// PipeWire sink name for outputs and a source name for inputs.
export const KINDS = {
    output: {key: 'profiles', defaultIcon: 'audio-card-symbolic'},
    input: {key: 'input-profiles', defaultIcon: 'audio-input-microphone-symbolic'},
};

// PipeWire sometimes adds numeric suffixes to device names (".2", ".4"), so
// names are compared without them.
export function normSink(name) {
    return (name ?? '').replace(/\.\d+(?=\.|$)/g, '');
}

export function readProfiles(settings, kind = KINDS.output) {
    return settings.get_value(kind.key).deepUnpack()
        .map(([name, icon, sink, port]) => ({name, icon, sink, port}));
}
