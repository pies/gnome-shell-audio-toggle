# Clever Audio Toggle for GNOME Shell

A GNOME Shell extension (GNOME 50): a top-bar icon that switches the sound output to the next profile
on each click, for example speakers ↔ headphones, and optionally a second one that does the same for the
microphone.

![The two top-bar icons and the settings: two output profiles, headphones and speakers, and one input profile](docs/settings.png)

- A profile is a name, a device (and port, if it has several) and an icon. The icon in the top bar
  shows the profile in use.
- The first time the settings open, every connected output is already there as a profile, named and
  with an icon: rename, reorder or remove them.
- A click skips profiles whose device isn't connected, or whose port has nothing plugged in. The icon is faded when the device in use is in
  none of the profiles.
- Each icon is used once per list, so the top-bar icon always tells which profile is on. There are
  icons for headphones, earbuds, several kinds of speakers and microphones, and numbered headphones
  and speakers (1–5) for several of the same kind.
- Outputs and inputs have separate profiles. The input icon shows only once there is an input profile,
  always to the right of the output icon.
- Right-click opens the settings, where you add and edit profiles, and drag them into order. With no
  output profiles yet, a click opens them too.

## Install

It needs `pactl` for the settings window (in `pipewire-pulse`, `pulseaudio-utils` or `libpulse`, by
distribution). Keyboard: focus the top bar (Ctrl+Alt+Tab) and press Enter or Space on an icon.

```sh
git clone https://github.com/pies/gnome-shell-audio-toggle
cd gnome-shell-audio-toggle
glib-compile-schemas schemas
mkdir -p ~/.local/share/gnome-shell/extensions
ln -s "$PWD" ~/.local/share/gnome-shell/extensions/audio-toggle@ninozaur.com
```

Log out and back in, then: `gnome-extensions enable audio-toggle@ninozaur.com`.

## License

MIT, see [LICENSE](LICENSE).
