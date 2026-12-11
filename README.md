# Clever Audio Toggle for GNOME Shell

A GNOME Shell extension (GNOME 50): a top-bar icon that switches the sound output to the next profile
on each click, for example speakers ↔ headphones, and optionally a second one that does the same for the
microphone.

![The two top-bar icons and the settings: two output profiles, headphones and speakers, and one input profile](docs/settings.png)

- A profile is a name, a device (and port, if it has several) and an icon. The icon in the top bar
  shows the profile in use.
- The first time the settings open, every connected output is already there as a profile, named and
  with an icon: rename, reorder or remove them.
- A click also stops on a profile whose device isn't connected (or whose port has nothing plugged in): the
  icon turns red, sound stays where it is, and the device is used as soon as it connects. The profile you
  chose is also used again when its device reconnects, e.g. Bluetooth headphones that turned themselves off.
- Bluetooth headphones in headset mode (mono, call quality) show a yellow icon. Hover over a red or yellow
  icon for what is wrong and how to fix it.
- The icon is faded when the device in use is in none of the profiles.
- In the settings, a profile whose device is paired Bluetooth headphones or speakers has a Connect or
  Disconnect button.
- Each profile in the settings shows what its sound is like: e.g. 48 kHz · 32-bit · stereo, or for
  Bluetooth "Music mode (A2DP), LDAC codec" or "Headset mode (HSP/HFP), mSBC codec: mono, call quality".
- Each icon is used once per list, so the top-bar icon always tells which profile is on. There are
  icons for headphones, earbuds, several kinds of speakers and microphones, and numbered headphones
  and speakers (1–5) for several of the same kind.
- Outputs and inputs have separate profiles. The input icon shows only once there is an input profile,
  always to the right of the output icon.
- In English, Polish, Ukrainian, German, French, Spanish, Brazilian Portuguese, Italian, Simplified Chinese and Japanese, following the desktop's language, or the one chosen in the settings.
- Right-click opens the settings, where you add and edit profiles, and drag them into order. With no
  output profiles yet, a click opens them too.

## Install

It needs `pactl` for the settings window (in `pipewire-pulse`, `pulseaudio-utils` or `libpulse`, by
distribution). Keyboard: focus the top bar (Ctrl+Alt+Tab) and press Enter or Space on an icon.

```sh
git clone https://github.com/pies/gnome-shell-audio-toggle
cd gnome-shell-audio-toggle
glib-compile-schemas schemas
# The translations (needs gettext)
for po in po/*.po; do l=$(basename "$po" .po); mkdir -p locale/$l/LC_MESSAGES; msgfmt -o locale/$l/LC_MESSAGES/ninozaur-audio-toggle.mo "$po"; done
mkdir -p ~/.local/share/gnome-shell/extensions
ln -s "$PWD" ~/.local/share/gnome-shell/extensions/audio-toggle@ninozaur.com
```

Log out and back in, then: `gnome-extensions enable audio-toggle@ninozaur.com`.

## Translations

The texts are in `po/`. After changing the code, update the template and the translations:

```sh
xgettext --from-code=UTF-8 --language=JavaScript -k_ -kN_ --no-location -o po/ninozaur-audio-toggle.pot *.js
for po in po/*.po; do msgmerge -U --backup=none "$po" po/ninozaur-audio-toggle.pot; done
```

A new language is a new `po/<language>.po`; pull requests are welcome.

## Changes

See [CHANGELOG.md](CHANGELOG.md) for what is new in each version.

## License

MIT, see [LICENSE](LICENSE).
