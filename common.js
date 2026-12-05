// SPDX-License-Identifier: MIT

// The two kinds of profiles. `key` is the settings key; a profile's `sink` field holds a
// PipeWire sink name for outputs and a source name for inputs.
export const KINDS = {
    output: {key: 'profiles', noun: 'output', defaultIcon: 'audio-card-symbolic'},
    input: {key: 'input-profiles', noun: 'input', defaultIcon: 'audio-input-microphone-symbolic'},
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
