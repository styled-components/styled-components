// NativeShowcase.cpp : Defines the entry point for the application.
//

#include "pch.h"
#include "NativeShowcase.h"

#include "AutolinkedNativeModules.g.h"

#include "NativeModules.h"

#include <dwmapi.h>
#include <condition_variable>
#include <mutex>
#include <thread>
#include <vector>

#pragma comment(lib, "dwmapi.lib")

// Syncs JS requestAnimationFrame to the Windows compositor clock via DwmFlush
// (RNW 0.85 Composition Timing::StartRendering posts unthrottled to the UI queue).
REACT_MODULE(VsyncModule)
struct VsyncModule {
  ~VsyncModule() {
    {
      std::lock_guard<std::mutex> lock(m_mutex);
      m_stop = true;
    }
    m_cv.notify_all();
    if (m_thread.joinable()) {
      m_thread.join();
    }
  }

  REACT_METHOD(requestFrame)
  void requestFrame(std::function<void()> &&callback) noexcept {
    std::lock_guard<std::mutex> lock(m_mutex);
    m_pending.push_back(std::move(callback));
    if (!m_started) {
      m_started = true;
      m_thread = std::thread([this]() { RunLoop(); });
    }
    m_cv.notify_one();
  }

 private:
  void RunLoop() noexcept {
    for (;;) {
      {
        std::unique_lock<std::mutex> lock(m_mutex);
        m_cv.wait(lock, [this]() { return m_stop || !m_pending.empty(); });
        if (m_stop) {
          return;
        }
      }

      if (FAILED(DwmFlush())) {
        Sleep(16);
      }

      std::vector<std::function<void()>> batch;
      {
        std::lock_guard<std::mutex> lock(m_mutex);
        batch.swap(m_pending);
      }

      for (auto &cb : batch) {
        cb();
      }
    }
  }

  std::mutex m_mutex;
  std::condition_variable m_cv;
  std::vector<std::function<void()>> m_pending;
  std::thread m_thread;
  bool m_started{false};
  bool m_stop{false};
};

// A PackageProvider containing any turbo modules you define within this app project
struct CompReactPackageProvider
    : winrt::implements<CompReactPackageProvider, winrt::Microsoft::ReactNative::IReactPackageProvider> {
 public: // IReactPackageProvider
  void CreatePackage(winrt::Microsoft::ReactNative::IReactPackageBuilder const &packageBuilder) noexcept {
    AddAttributedModules(packageBuilder, true);
  }
};

// The entry point of the Win32 application
_Use_decl_annotations_ int CALLBACK WinMain(HINSTANCE instance, HINSTANCE, PSTR /* commandLine */, int showCmd) {
  // Initialize WinRT
  winrt::init_apartment(winrt::apartment_type::single_threaded);

  // Enable per monitor DPI scaling
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);

  // Find the path hosting the app exe file
  WCHAR appDirectory[MAX_PATH];
  GetModuleFileNameW(NULL, appDirectory, MAX_PATH);
  PathCchRemoveFileSpec(appDirectory, MAX_PATH);

  // Create a ReactNativeWin32App with the ReactNativeAppBuilder
  auto reactNativeWin32App{winrt::Microsoft::ReactNative::ReactNativeAppBuilder().Build()};

  // Configure the initial InstanceSettings for the app's ReactNativeHost
  auto settings{reactNativeWin32App.ReactNativeHost().InstanceSettings()};
  // Register any autolinked native modules
  RegisterAutolinkedNativeModulePackages(settings.PackageProviders());
  // Register any native modules defined within this app project
  settings.PackageProviders().Append(winrt::make<CompReactPackageProvider>());

    // When loading the JS bundle from a file (not Metro):
  // Set the path (on disk) where the .bundle file is located
  settings.BundleRootPath(std::wstring(L"file://").append(appDirectory).append(L"\\Bundle\\").c_str());

  // Set the name of the bundle file (without the .bundle extension)
  settings.JavaScriptBundleFile(L"index.windows");

  // JS Entry file to use when loading from Metro (Expo Metro serves from the monorepo root):
  settings.DebugBundlePath(L"packages/native-showcase/index");

  WCHAR metroHost[256];
  DWORD metroHostLen = GetEnvironmentVariableW(L"SC_METRO_HOST", metroHost, 256);
  if (metroHostLen > 0 && metroHostLen < 256) {
    settings.SourceBundleHost(metroHost);
  }

#if BUNDLE
  // Disable hot reload - bundle will be loaded from prebuilt bundle file.
  settings.UseFastRefresh(false);
#else
  // Enable hot reload - load the JS bundle from Metro
  settings.UseFastRefresh(true);
#endif
#if _DEBUG
  // For Debug builds
  // Enable Direct Debugging of JS
  settings.UseDirectDebugger(true);
  // Enable the Developer Menu
  settings.UseDeveloperSupport(true);
#else
  // For Release builds:
  // Disable Direct Debugging of JS
  settings.UseDirectDebugger(false);
  // Disable the Developer Menu
  settings.UseDeveloperSupport(false);
#endif

  // Get the AppWindow so we can configure its initial title and size
  auto appWindow{reactNativeWin32App.AppWindow()};
  appWindow.Title(L"NativeShowcase");
  appWindow.Resize({1000, 1000});

  // Get the ReactViewOptions so we can set the initial RN component to load
  auto viewOptions{reactNativeWin32App.ReactViewOptions()};
  viewOptions.ComponentName(L"NativeShowcase");

  // Start the app
  reactNativeWin32App.Start();
}
