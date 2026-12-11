# Ubuntu / Debian package

Run on a Linux x64 machine, from repository root:

```bash
npm run build:linux
```

This command builds React first, then creates an x64 Debian package in `release/`:

- `md2_<version>_amd64.deb`
- `linux-unpacked/`

`desktop/package.json` is authoritative for product version. Like the Windows build, packaging requires `desktop/.env` (copy `desktop/.env.example`); it is bundled as `resources/.env`.

The package is not signed and is not verified by `verify_windows_package.mjs`.

## Install

```bash
sudo apt install ./release/md2_<version>_amd64.deb
```

The app installs to `/opt/MD²/`, adds an `md2` launcher to the application menu, and is removed with `sudo apt remove md2`.

## Smoke test

`release/linux-unpacked/md2` cannot start directly unless `chrome-sandbox` is owned by root with mode 4755; the package installer handles this. For a quick local check of the unpacked build only, run `./release/linux-unpacked/md2 --no-sandbox`.
