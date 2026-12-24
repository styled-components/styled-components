import 'react-native/Libraries/Core/InitializeCore';
import { AppRegistry, NativeModules } from 'react-native';
import { WindowsApp } from './src/windows/WindowsApp';

const vsync = NativeModules.VsyncModule;
if (vsync && typeof vsync.requestFrame === 'function') {
  let nextId = 1;
  let scheduled = false;
  const pending = new Map();

  const flushFrame = () => {
    scheduled = false;
    const ids = Array.from(pending.keys());
    const now = performance.now();
    for (const id of ids) {
      const fn = pending.get(id);
      if (!fn) continue;
      pending.delete(id);
      try {
        fn(now);
      } catch (err) {
        const errorUtils = globalThis.ErrorUtils;
        if (errorUtils && typeof errorUtils.reportFatalError === 'function') {
          errorUtils.reportFatalError(err);
        } else {
          console.error(err);
        }
      }
    }
  };

  global.requestAnimationFrame = callback => {
    const id = nextId++;
    pending.set(id, callback);
    if (!scheduled) {
      scheduled = true;
      vsync.requestFrame(flushFrame);
    }
    return id;
  };

  global.cancelAnimationFrame = id => {
    pending.delete(id);
  };
}

AppRegistry.registerComponent('NativeShowcase', () => WindowsApp);
