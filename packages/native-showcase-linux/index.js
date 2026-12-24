import 'react-native/Libraries/Core/InitializeCore';
import { AppRegistry } from 'react-native';
import { DesktopApp } from '../native-showcase/src/desktop/DesktopApp';

AppRegistry.registerComponent('NativeShowcase', () => DesktopApp);
