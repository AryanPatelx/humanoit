# Desktop window

An optional Electron window for the local editor, tried on Windows only. The browser editor does not change and nothing is packaged or installed system-wide.

Do the [quick start](local-setup.md#quick-start) first, with the `HUMANOIT_HOME` variable set or `HUMANOIT_PREVIEW_HOME` saved in `.env.local`. Then, once:

```sh
npm --prefix desktop run setup
```

It installs Electron in `desktop/`, builds the editor if it changed, opens it once so this computer prepares the skin shaders, and closes it. It waits for the full skin with feet and hands, which can take a few minutes after the editor looks ready. It is safe to run again. If an interrupted build leaves a lock behind, see [errors](local-setup.md#restart-without-rebuilding). After that:

```sh
npm --prefix desktop start
```

The window title shows how long each step took and whether the saved skin was reused. The same line goes to `launch-times.log` in the app's data folder.

The saved skin is prepared again after some updates, such as a changed skin shader or a newer Electron. That launch is slow. Run setup again after updating the checkout, because `start` opens the last build without checking it.

The window uses port 5872. If another program has it, set `HUMANOIT_DESKTOP_PORT` to 5848 or 5850.
