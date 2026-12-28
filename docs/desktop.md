# Desktop window

An optional Electron window for the local editor, tried on Windows only. The browser editor does not change and nothing is packaged or installed system-wide.

Do the [quick start](local-setup.md#quick-start) first, with the `HUMANOIT_HOME` variable set or `HUMANOIT_PREVIEW_HOME` saved in `.env.local`. Then, once:

```sh
npm --prefix desktop run setup
```

It installs Electron in `desktop/`, builds the editor if it changed, opens it once so this computer prepares the skin shader, and closes it. It is safe to run again. If an interrupted build leaves a lock behind, see [errors](local-setup.md#restart-without-rebuilding). After that:

```sh
npm --prefix desktop start
```

The window title shows how long each step took and whether the saved skin was reused. The same line goes to `launch-times.log` in the app's data folder.

The saved skin is prepared again after some updates, such as a changed skin shader or a newer Electron. That launch is slow. Run setup again after updating the checkout, because `start` opens the last build without checking it.

Run `start` again while it is open to get another copy. Each copy is a window with its own settings, drafts and pairings, up to as many as your memory allows. They share one app and one local server, so there is nothing to set up, and a crash of the whole app closes all of them.

The server takes the first free port of 5872, 5850 and 5848. Browser storage belongs to an address, so settings saved on one port do not show on another. Set `HUMANOIT_DESKTOP_PORT` to insist on one.
