# ArtGalleryTB

ArtGalleryTB turns a Samsung TV into a picture frame for paintings from public museum collections. It works much like the art mode on The Frame: one artwork at a time, with a mat around it and a soft shadow at the edge, as if the picture were hanging behind glass. You don't need a Samsung Art Store subscription, an account or an API key.

![Green Wheat Fields, Auvers by Vincent van Gogh with an eggshell mat](docs/screenshots/gallery-eggshell.jpg)

You pick the museums and the kind of art you like. The gallery mixes the collections, changes the picture every 30 seconds and can be controlled with the normal TV remote. It also runs in any web browser, including on phones and tablets.

## Try it in your browser

[Open the gallery](https://dchwilk.github.io/ArtGalleryTB/app/index.html)

The slideshow starts on its own. On the first visit it shows paintings from the National Gallery of Art and the Rijksmuseum. That combination was chosen because the first picture appears within a few seconds and the gallery keeps working even if one of the two museums is down. You can change the selection in the menu at any time.

An internet connection is needed, since the images come straight from the museums.

## Languages

The gallery is available in German, English, French, Spanish, Italian and Polish. It follows the language of your TV or browser. If that language isn't one of the six, it uses English. To choose a language yourself, open the menu and go to **Settings**, then **Language**.

## Install it on a Samsung TV with TizenBrew

You need [TizenBrew](https://github.com/reisxd/TizenBrew) on the TV. If it isn't installed yet, follow the [TizenBrew installation guide](https://github.com/reisxd/TizenBrew/blob/main/docs/README.md#installation).

Once TizenBrew is running:

1. Open the **Module Manager**.
2. Select **Add GitHub Module**.
3. Enter `dchwilk/ArtGalleryTB` as the module name. A full web address isn't needed.
4. Confirm and wait until the module has been added.
5. Go back to the TizenBrew home screen.
6. Select **ArtGalleryTB** and press OK.

### Updates

TizenBrew loads GitHub modules through jsDelivr, which caches the files. A new version can therefore take a while to show up, and restarting the TV doesn't clear that cache.

If you want a specific release, add the module with its tag, for example `dchwilk/ArtGalleryTB@v0.5.2`. The tag has to exist in this repository. An exact commit ID works as well. The version you are running is shown in the menu bar. After changing the module, close TizenBrew and start it again.

### As a TV app instead

Each release also has a TV app attached: `ArtGalleryTB-<version>.wgt`. It starts without TizenBrew and has the app files on the TV, so jsDelivr's cache plays no part. The file is unsigned. Sign and install it with your own Samsung certificate, for example with Apps2Samsung or Tizen Studio.

## Android TV, Fire TV, phones and tablets

Each release also has an Android app attached: `ArtGalleryTB-<version>.apk`. It runs on Android TV, Fire TV and on phones and tablets from Android 5 on, and appears on the TV home screen like other apps. The screen stays on while the gallery runs.

To install it on a Fire TV, turn on **Apps from Unknown Sources** in the developer options, then load the APK with an app such as Downloader, or with `adb install` from a computer. On other Android devices, open the downloaded file and allow the installation.

## The Frame with Vetro

On a Samsung TV with [Vetro](https://github.com/andrearicci93/vetro), the Shard `artgallerytb-<version>.vplugin` from the release adds what a normal app can't do:

- The gallery shows up instead of Samsung's Art Mode.
- The power key in the gallery turns the TV off.
- The screen turns off when nobody is in the room, with any motion sensor that reaches an MQTT broker, and at night.
- Over MQTT every setting can be read and changed, including brightness, mat color, frame style and museums. Next picture, picture info and turning the TV off work as commands, and the picture on screen is published with its details. Home Assistant finds everything on its own.

Install it in the Vetro dashboard under **Vetro Shards**, **Install from a file**, and switch it on. The gallery then shows a section for The Frame in its settings. The broker is set on the Shard's page in the dashboard. Topics and settings are listed in the [Shard's README](vetro/artgallerytb/README.md). The gallery works the same without the Shard.

## Choosing artwork

Press **Back** on the remote to open the menu. The tabs on the left let you pick museums, kinds of art, a time period and a region of origin. Within one tab, every ticked option is included. Across tabs, a work has to match all of them. A tab where nothing is ticked doesn't restrict anything.

Under **Properties** you can limit the selection to landscape images, to images close to the shape of a TV screen, or to images with at least 1600 pixels on the long edge. Some works have no known type, origin or date. They are left out when you filter by that group, unless you tick the option to include them.

**Save** and **Back** in the menu bar both close the menu and apply your changes. If nothing matches your filters, the gallery tells you which filter would bring results back. It never changes your choices by itself.

![Waterloo Bridge, London, at Sunset by Claude Monet with an anthracite mat](docs/screenshots/gallery-anthracite.jpg)

Under **Settings** you can change how long each picture is shown, the mat color and the frame style, dim the picture, shuffle the order and switch the language. All settings are saved on the device.

## Museums

Museums with their own open interface:

* National Gallery of Art, Washington (selected on first start)
* Rijksmuseum, Amsterdam (selected on first start)
* Art Institute of Chicago
* Metropolitan Museum of Art, New York
* J. Paul Getty Museum, Los Angeles
* museum-digital, a portal for many German museums
* Minneapolis Institute of Art
* Princeton University Art Museum

Museums without such an interface, through the public domain scans on Wikimedia Commons:

* Musée du Louvre, Paris
* Museo del Prado, Madrid
* Galleria degli Uffizi, Florence
* Musée d'Orsay, Paris
* National Gallery, London
* Kunsthistorisches Museum, Vienna
* Belvedere, Vienna
* Alte Pinakothek, Munich
* Gemäldegalerie, Berlin
* Gemäldegalerie Alte Meister, Dresden
* Städel Museum, Frankfurt
* Mauritshuis, The Hague
* Van Gogh Museum, Amsterdam
* Yale Center for British Art
* Nationalmuseum, Stockholm

The Wikimedia Commons collections contain paintings only, and only files that are marked as public domain or CC0. Their descriptions are sometimes short. The Minneapolis Institute of Art currently offers its images in 800 pixels only, which is fine with a mat but looks soft when the picture fills the whole screen.

The Cleveland Museum of Art, SMK in Copenhagen and the Staatliche Kunsthalle Karlsruhe are switched off for now, because their services currently don't work with the gallery. Saved settings that only contained these museums move to the default selection. More details are in [docs/MUSEUMS.md](docs/MUSEUMS.md).

## Remote control

During the slideshow:

| Button | Action |
|---|---|
| Left / Right | Previous or next image |
| Up | Show or hide the artwork information |
| Hold Up for 3 seconds | Fullscreen on or off, where supported |
| Down | Hide the artwork information |
| OK | Change the frame style |
| Green, Play or Play/Pause | Change the mat color |
| Yellow, Channel Up or Rewind | Show each image 15 seconds longer |
| Blue, Channel Down or Fast Forward | Show each image 15 seconds shorter |
| Back or Red | Open or close the menu |

In the menu, the arrow buttons move between items and OK selects. If your remote has no color buttons, the same actions are available as buttons under **Settings**. On Android TV and Fire TV, Back and the menu button open and close the menu. Holding Back for five seconds closes the app.

On a computer, the arrow keys and Enter work the same way. **M** or **Esc** opens the menu, **G** changes the mat color and **N** shuffles.

## Phones, tablets and touch screens

Open the gallery link in the browser. There are no buttons on top of the picture, only invisible touch areas:

| Gesture on the picture | Action |
|---|---|
| Swipe left or right | Next or previous image |
| Tap the left or right quarter | Previous or next image |
| Tap the middle or swipe down | Open the menu |
| Tap the bottom quarter or swipe up | Show or hide the artwork information |

Turning the device keeps the current picture and your settings.

![Lake Lucerne by Albert Bierstadt with a stone mat and the artwork information shown](docs/screenshots/gallery-stone-info.jpg)

## When no picture appears

Show the artwork information (Up on the remote, or tap the bottom of the screen). As long as no picture is on screen, it lists what the gallery is doing, which museums answered, which ones failed and why, and how many works have arrived so far. The same information about unavailable museums is shown under **Settings**, below the number of loaded works.

Usually it helps to tick another museum or remove a filter and press **Save**. A combination of several narrow filters can leave nothing to show. Pictures that fail to load are skipped.

If something still doesn't work, please [open an issue](https://github.com/dchwilk/ArtGalleryTB/issues) and mention your TV model or browser and what happened.

## License

The code is licensed under [GPL-3.0](LICENSE). The images have their own rights information, which the gallery shows with each work. ArtGalleryTB is an independent project and is not affiliated with Samsung, Wikimedia or any of the museums listed above.

The screenshots show works from the National Gallery of Art, Washington, which are in the public domain.
