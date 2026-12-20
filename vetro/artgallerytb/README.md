# ArtGalleryTB for Vetro

Adds root features to the [ArtGalleryTB](https://github.com/dchwilk/ArtGalleryTB) gallery on a Samsung TV with Vetro.
The gallery works without this Shard. With it, the gallery settings show a section for The Frame.

- **Instead of Art Mode.** When The Frame switches to Art Mode from TV or another app, the gallery starts.
- **Power key in the gallery turns the TV off.** On The Frame the power key leads to Art Mode. Pressed in the gallery,
  the TV turns off instead. Without this option, the key shows Samsung's Art Mode.
- **Screen off when nobody is in the room.** Any motion sensor that reaches an MQTT broker can be used: zigbee2mqtt,
  Shelly, Tasmota, ESPHome or an automation in Home Assistant. Motion turns the screen back on.
- **Screen off at night**, between two times, while the gallery is on screen.
- **MQTT.** Every setting of the Shard and of the gallery (brightness, seconds per picture, mat color, frame style,
  museums and more), next and previous picture, picture info on screen, the picture on screen with its details,
  screen on and off, turning the TV off, and Home Assistant discovery.

"Screen off" turns the panel off. The TV keeps running, so the gallery continues at once when the screen comes back.

## Permissions

`exec`: the screen, Art Mode and starting the gallery are only reachable as root.

## Commands it runs

| Command | Why |
| --- | --- |
| `busctl … org.tizen.system.deviced.display GetAmbientMode` and `GetState` | Reads whether Art Mode is on and whether the screen is on. Every 2.5 seconds while "Instead of Art Mode" or the power key option is on, otherwise every 10 seconds. |
| `busctl … org.tizen.system.deviced.display ChangeState s lcdoff` / `lcdon` | Turns the screen off and on. |
| `app_launcher -l \| grep …` | Finds the ArtGalleryTB app, or TizenBrew when the app is not installed. |
| `app_launcher -s <app id>` | Starts the gallery. |
| `/usr/bin/input_keyevent XF86PowerOff down`, 3 seconds later `up` | Turns the TV off, the way holding the power key does: after the power key in the gallery, or the `off` command. |
| `date +%z` | The TV's time zone, for the night times. |

## Network

- **127.0.0.1, port 8738.** A small HTTP service for the gallery on the same TV. It only listens on the TV itself and
  answers the ArtGalleryTB app, pages from cdn.jsdelivr.net and dchwilk.github.io (where TizenBrew loads the gallery)
  and pages on localhost. A page in the TV's browser from those hosts could therefore change pictures, the screen
  and the gallery settings, but never the MQTT broker.
- **Your MQTT broker**, only when you enter one. Nothing else.

## MQTT topics

The prefix is `artgallerytb` unless you change it.

| Topic | Direction | Payload |
| --- | --- | --- |
| `artgallerytb/motion` | to the TV | `ON` / `OFF`. A topic of your own sensor can be set as well, JSON with `occupancy`, `motion` or `presence` is understood. |
| `artgallerytb/screen/set` | to the TV | `ON` / `OFF` |
| `artgallerytb/command` | to the TV | `start`, `next`, `previous`, `info`, `shuffle`, `reload`, `off` |
| `artgallerytb/set/<key>` | to the TV | one setting, for example `artgallerytb/set/brightness` with `60` |
| `artgallerytb/set` | to the TV | several settings as JSON, for example `{"brightness": 60, "frame_style": "modern", "night": true}` |
| `artgallerytb/state/<key>` | from the TV | the current value of each setting, retained |
| `artgallerytb/settings` | from the TV | all settings as JSON, retained |
| `artgallerytb/screen`, `artmode`, `gallery` | from the TV | `ON` / `OFF`, retained |
| `artgallerytb/artwork` | from the TV | the picture on screen as JSON: `title`, `artist`, `date`, `museum`, `origin`, `medium`, `size`, `credit`, `image`, retained |
| `artgallerytb/availability` | from the TV | `online` / `offline` |

### Settings

| Key | Values |
| --- | --- |
| `replace_art_mode`, `power_off`, `motion`, `night` | `ON` / `OFF` |
| `motion_minutes` | 1 to 240 |
| `night_from`, `night_until` | a time like `23:00` |
| `brightness` | 20 to 100, in steps of 5. Dims the picture, not the backlight. |
| `brightness_enabled`, `random_mat_color`, `info` | `ON` / `OFF`. `info` shows the picture info on screen. |
| `interval` | seconds per picture, 5 to 86400 |
| `mat_color` | `eggshell`, `sand`, `stone`, `anthracite`, `light grey`, `white`, `black`, `blue grey`, `pink` |
| `frame_style` | `klassisch`, `modern`, `smart`, `crop`, `cropMax`, `none`, `cropMaxBorderless` |
| `language` | `auto`, `de`, `en`, `fr`, `es`, `it`, `pl` |
| `museums` | a list like `rijks, nga, met`. Empty loads every museum. |

Gallery settings reach the gallery at once while it is on screen, otherwise when it starts next. Retained messages on
the `set` topics are ignored, so an old value never comes back after a reconnect. The TV cannot resolve `.local` names:
enter the broker's IP address.

## Data it keeps

`config.json`: the settings on its page, including the broker address, user name and password. The password is never
sent back to the page. Installing the Shard again from a file can reset them.
