# native-showcase-linux

Linux desktop harness for the styled-components v7 native showcase, running `@react-native-gtk/gtk` (`0.89.0-alpha.3`, GTK 4 / libadwaita, Fabric + Hermes) inside a minimal Fedora 45 container on Apple Container (`apple/container`).

This package is excluded from the root `pnpm-workspace.yaml` so its React Native 0.89.1 / React 19.3.1 / Linux `x86_64` prebuilt dependencies stay isolated from the root macOS/Windows workspace. Metro resolves `styled-components` and `styled-components/native` straight from `packages/styled-components/src/` and shares all showcase widgets from `packages/native-showcase/src/`.

## Prerequisites (macOS Apple Silicon)

1. Install Rosetta 2 (for the `x86_64` prebuilt GTK host binary):
   ```sh
   softwareupdate --install-rosetta --agree-to-license
   ```
2. Install and start Apple Container:
   ```sh
   brew install container
   container system start
   ```

## Usage

```sh
cd packages/native-showcase-linux

# 1. Build the minimal Fedora 45 image (GTK 4.24, libadwaita 1.10, Mesa lavapipe, Adwaita fonts)
bash scripts/container.sh build

# 2. Install Linux dependencies and configure CMake against @react-native-gtk/host-linux-x64
bash scripts/container.sh install

# 3. Boot the showcase headlessly and drive it with @react-native-gtk/automation
bash scripts/container.sh drive start
bash scripts/container.sh drive screenshot
bash scripts/container.sh drive open "native-showcase:///?focus=system-colors-board"
bash scripts/container.sh drive start --color-scheme dark
bash scripts/container.sh drive logs
bash scripts/container.sh drive stop

# Stop the background container when done
bash scripts/container.sh stop
```
