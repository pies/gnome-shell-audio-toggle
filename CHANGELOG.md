# Changelog

## Unreleased

- Settings: the version at the bottom (with the commit when run from a git checkout).
- Settings: under each profile, what its sound is like: sample rate, sample size and channels, or for Bluetooth the mode (music or headset) and codec.
- Headphone and soundbar icons are centred (they sat 1–2 px low).
- The hover highlight round each icon is as wide as on the system's own icon-only buttons.
- Bluetooth headphones match their profile in both modes: music (A2DP) and headset (HSP/HFP), which PipeWire names differently. Before, after a reconnect in headset mode a click skipped them.
- The profile you chose is used again when its device reconnects (e.g. Bluetooth headphones that turned themselves off). A change made elsewhere, such as in Quick Settings, becomes the new choice.
- A click no longer skips profiles whose device isn't connected: the icon turns red, and the device is used as soon as it connects.
- Bluetooth headphones in headset mode (mono, call quality) show a yellow icon.
- Hovering over a red or yellow icon shows a tooltip that says what is wrong and how to fix it.
- Settings: a Connect or Disconnect button for each profile whose device is a paired Bluetooth device.

## 1.1 (2026-12-10)

- Inputs too: a second top-bar icon switches the microphone between input profiles. It shows once there is an input profile.
- Both icons sit in one top-bar button, styled like the system's own panel buttons, so the highlight matches any theme.
- First use: every connected output is already a profile, with a name and a guessed icon.
- A click skips outputs with nothing plugged in, such as an empty headphone jack.
- Settings: drag profiles into order (or press Alt+Up/Down), and edit a profile in a dialog.
- More icons (earbuds, speakers, microphones, laptop, numbered headphones and speakers), picked from a menu with pictures.
- Translations: Polish, Ukrainian, German, French, Spanish, Brazilian Portuguese, Italian, Chinese and Japanese.
- Language setting: the desktop's language (default) or one of the translations.

## 1.0 (2026-12-05)

- First release.
