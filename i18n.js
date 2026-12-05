// SPDX-License-Identifier: MIT
// Translations (po/): the desktop's language, or the one chosen in the settings.
//
// GNOME Shell binds the gettext domain from metadata.json, which gives the desktop's language. The
// shell can't switch languages for one extension, so a chosen language is read from its compiled
// file in locale/ into a table here, separately in the shell and in the settings window.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gettext from 'gettext';

const DOMAIN = 'ninozaur-audio-toggle';
const desktop = Gettext.domain(DOMAIN);

Gio._promisify(Gio.File.prototype, 'load_contents_async');

// The languages there are translations for, by their own names.
export const LANGUAGES = [
    ['en', 'English'],
    ['pl', 'Polski'],
    ['uk', 'Українська'],
    ['de', 'Deutsch'],
    ['fr', 'Français'],
    ['es', 'Español'],
    ['pt_BR', 'Português (Brasil)'],
    ['it', 'Italiano'],
    ['zh_CN', '简体中文'],
    ['ja', '日本語'],
];

let table = null; // null: the desktop's language
let chosen = '';
let latest = 0; // the last useLanguage() call: an older one finishing later changes nothing

export function _(text) {
    return table ? table.get(text) ?? text : desktop.gettext(text);
}

// Marks text for translation where it is defined; _() translates it where it is shown.
export const N_ = text => text;

// lang: a code from LANGUAGES, or '' for the desktop's language. Resolves once the language is in use.
export async function useLanguage(extensionPath, lang) {
    const call = ++latest;
    const code = LANGUAGES.some(([c]) => c === lang) ? lang : '';
    let next = null;
    if (code === 'en')
        next = new Map();
    else if (code)
        next = await readMo(`${extensionPath}/locale/${code}/LC_MESSAGES/${DOMAIN}.mo`);
    if (call !== latest)
        return;
    chosen = code;
    table = next;
}

// The language in use as two letters ("pl"); English if the desktop's is none of ours or unset.
export function languageCode() {
    if (chosen)
        return chosen.slice(0, 2);
    const lang = GLib.get_language_names().find(l => /^[a-z]{2}([_.@]|$)/.test(l));
    return lang ? lang.slice(0, 2) : 'en';
}

// A compiled gettext file (.mo) as a Map from English to the translation; null if it can't be read,
// and then the desktop's language is used.
async function readMo(path) {
    let bytes;
    try {
        const result = await Gio.File.new_for_path(path).load_contents_async(null);
        bytes = result.find(r => r instanceof Uint8Array);
    } catch {
        return null;
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const little = view.getUint32(0, true) === 0x950412de;
    if (!little && view.getUint32(0, false) !== 0x950412de)
        return null;
    const u32 = offset => view.getUint32(offset, little);
    const count = u32(8), originals = u32(12), translations = u32(16);
    const decoder = new TextDecoder();
    const string = (tableAt, i) => {
        const length = u32(tableAt + 8 * i), at = u32(tableAt + 8 * i + 4);
        return decoder.decode(bytes.subarray(at, at + length));
    };
    const map = new Map();
    for (let i = 0; i < count; i++) {
        const original = string(originals, i);
        if (original) // the empty one is the file's header
            map.set(original, string(translations, i));
    }
    return map;
}
