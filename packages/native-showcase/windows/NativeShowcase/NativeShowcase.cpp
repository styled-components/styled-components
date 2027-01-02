#include "pch.h"
#include "NativeShowcase.h"

#include "AutolinkedNativeModules.g.h"

#include "NativeModules.h"

#include <dwmapi.h>
#include <chrono>
#include <condition_variable>
#include <mutex>
#include <thread>
#include <vector>

#pragma comment(lib, "dwmapi.lib")

REACT_MODULE(VsyncModule)
struct VsyncModule {
  ~VsyncModule() {
    {
      std::lock_guard<std::mutex> lock(m_mutex);
      m_stop = true;
      m_pending.clear();
    }
    m_cv.notify_all();
    if (m_thread.joinable()) {
      m_thread.join();
    }
  }

  REACT_METHOD(requestFrame)
  void requestFrame(std::function<void()> &&callback) {
    std::lock_guard<std::mutex> lock(m_mutex);
    if (m_stop) {
      return;
    }
    m_pending.push_back(std::move(callback));
    if (!m_started) {
      m_started = true;
      m_thread = std::thread([this]() { RunLoop(); });
    }
    m_cv.notify_one();
  }

 private:
  void RunLoop() {
    std::vector<std::function<void()>> batch;
    for (;;) {
      {
        std::unique_lock<std::mutex> lock(m_mutex);
        m_cv.wait(lock, [this]() { return m_stop || !m_pending.empty(); });
        if (m_stop) {
          return;
        }
      }

      auto const flushStart = std::chrono::steady_clock::now();
      HRESULT const hr = DwmFlush();
      auto const flushElapsed = std::chrono::steady_clock::now() - flushStart;
      if (FAILED(hr) || flushElapsed < std::chrono::milliseconds(1)) {
        Sleep(16);
      }

      {
        std::lock_guard<std::mutex> lock(m_mutex);
        if (m_stop) {
          return;
        }
        batch.swap(m_pending);
      }

      for (auto &cb : batch) {
        cb();
      }
      batch.clear();
    }
  }

  std::mutex m_mutex;
  std::condition_variable m_cv;
  std::vector<std::function<void()>> m_pending;
  std::thread m_thread;
  bool m_started{false};
  bool m_stop{false};
};

struct CompReactPackageProvider
    : winrt::implements<CompReactPackageProvider, winrt::Microsoft::ReactNative::IReactPackageProvider> {
 public:
  void CreatePackage(winrt::Microsoft::ReactNative::IReactPackageBuilder const &packageBuilder) noexcept {
    AddAttributedModules(packageBuilder, true);
  }
};

_Use_decl_annotations_ int CALLBACK WinMain(HINSTANCE instance, HINSTANCE, PSTR, int showCmd) {
  UNREFERENCED_PARAMETER(instance);
  UNREFERENCED_PARAMETER(showCmd);

  winrt::init_apartment(winrt::apartment_type::single_threaded);

  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);

  WCHAR appDirectory[MAX_PATH];
  GetModuleFileNameW(NULL, appDirectory, MAX_PATH);
  PathCchRemoveFileSpec(appDirectory, MAX_PATH);

  auto reactNativeWin32App{winrt::Microsoft::ReactNative::ReactNativeAppBuilder().Build()};

  auto settings{reactNativeWin32App.ReactNativeHost().InstanceSettings()};
  RegisterAutolinkedNativeModulePackages(settings.PackageProviders());
  settings.PackageProviders().Append(winrt::make<CompReactPackageProvider>());

  settings.BundleRootPath(std::wstring(L"file://").append(appDirectory).append(L"\\Bundle\\").c_str());
  settings.JavaScriptBundleFile(L"index.windows");
  settings.DebugBundlePath(L"packages/native-showcase/index");

  WCHAR metroHost[256];
  DWORD metroHostLen = GetEnvironmentVariableW(L"SC_METRO_HOST", metroHost, 256);
  if (metroHostLen > 0 && metroHostLen < 256) {
    settings.SourceBundleHost(metroHost);
  }

#if BUNDLE
  settings.UseFastRefresh(false);
#else
  settings.UseFastRefresh(true);
#endif
#if _DEBUG
  settings.UseDirectDebugger(true);
  settings.UseDeveloperSupport(true);
#else
  settings.UseDirectDebugger(false);
  settings.UseDeveloperSupport(false);
#endif

  auto appWindow{reactNativeWin32App.AppWindow()};
  appWindow.Title(L"NativeShowcase");
  appWindow.Resize({1000, 1000});

  auto viewOptions{reactNativeWin32App.ReactViewOptions()};
  viewOptions.ComponentName(L"NativeShowcase");

  reactNativeWin32App.Start();
}
