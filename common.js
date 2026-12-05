// SPDX-License-Identifier: MIT
// PipeWire sometimes adds numeric suffixes to sink names (".2", ".4"), so
// names are compared without them.
export function normSink(name) {
    return (name ?? '').replace(/\.\d+(?=\.|$)/g, '');
}

export function readProfiles(settings) {
    return settings.get_value('profiles').deepUnpack()
        .map(([name, icon, sink, port]) => ({name, icon, sink, port}));
}
