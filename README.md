# Clever Audio Toggle for GNOME Shell

A GNOME Shell extension (GNOME 50): one top-bar icon that switches the sound output to the next profile
on each click, for example speakers ↔ headphones.

![Settings: two profiles, headphones and speakers](docs/settings.png)

- A profile is a name, an output device (and port, if it has several) and an icon. The icon in the top
  bar shows the profile in use.
- A click skips profiles whose device isn't connected. The icon is faded when the output in use is in
  none of the profiles.
- Right-click opens the settings, where you add and edit profiles, and drag them into order. With no profiles yet, a click
  opens them too.

## Install

It needs `pactl` for the settings window (in `pipewire-pulse`, `pulseaudio-utils` or `libpulse`, by
distribution). Keyboard: focus the top bar (Ctrl+Alt+Tab) and press Enter or Space on the icon.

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
