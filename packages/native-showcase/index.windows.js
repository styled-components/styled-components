import 'react-native/Libraries/Core/InitializeCore';
import { AppRegistry, NativeModules } from 'react-native';
import { WindowsApp } from './src/windows/WindowsApp';

// RNW 0.85 Composition posts requestAnimationFrame unthrottled to the UI queue.
// Route rAF through our DwmFlush-backed VsyncModule so animations and FpsMeter
// pace to the actual display refresh rate.
const vsync = NativeModules.VsyncModule;
if (vsync && typeof vsync.requestFrame === 'function') {
  let nextId = 1;
  let scheduled = false;
  const pending = new Map();

  global.requestAnimationFrame = callback => {
    const id = nextId++;
    pending.set(id, callback);
    if (!scheduled) {
      scheduled = true;
      vsync.requestFrame(() => {
        scheduled = false;
        const batch = Array.from(pending.values());
        pending.clear();
        const now = performance.now();
        for (const fn of batch) {
          fn(now);
        }
      });
    }
    return id;
  };

  global.cancelAnimationFrame = id => {
    pending.delete(id);
  };
}

AppRegistry.registerComponent('NativeShowcase', () => WindowsApp);
