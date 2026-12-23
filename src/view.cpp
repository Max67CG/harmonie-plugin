// Fenster des Plugins: ein WebView2, das die eingebettete Oberfläche zeigt.
#include <windows.h>
#include <shlobj.h>
#include <wrl.h>

#include <WebView2.h>

#include <algorithm>
#include <memory>

#include "base/source/fstring.h"
#include "view.h"

using namespace Steinberg;
using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;

namespace {

constexpr int kWidth = 1280, kHeight = 780, kMinWidth = 900, kMinHeight = 560;
constexpr UINT_PTR kTimer = 1;
const wchar_t* kClassName = L"GriffbrettView";

HINSTANCE module() {
    HMODULE m = nullptr;
    GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                       reinterpret_cast<LPCWSTR>(&module), &m);
    return m;
}

std::wstring widen(const std::string& s) {
    if (s.empty()) return {};
    const int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0);
    std::wstring w(static_cast<size_t>(n), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), w.data(), n);
    return w;
}

std::string narrow(const std::wstring& w) {
    if (w.empty()) return {};
    const int n = WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()), nullptr, 0, nullptr, nullptr);
    std::string s(static_cast<size_t>(n), '\0');
    WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()), s.data(), n, nullptr, nullptr);
    return s;
}

std::wstring embeddedPage() {
    const HMODULE m = module();
    const HRSRC r = FindResourceW(m, L"UI_HTML", RT_RCDATA);
    if (!r) return {};
    const auto* p = static_cast<const char*>(LockResource(LoadResource(m, r)));
    return p ? widen(std::string(p, SizeofResource(m, r))) : std::wstring();
}

std::wstring dataFolder() {
    PWSTR p = nullptr;
    std::wstring s;
    if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, nullptr, &p))) s = std::wstring(p) + L"\\Griffbrett";
    CoTaskMemFree(p);
    return s;
}

class WebPluginView final : public CPluginView {
public:
    WebPluginView(FUnknown* o, ViewClient& c) : owner(o), client(c) {
        const double scale = GetDpiForSystem() / 96.0;
        rect = ViewRect(0, 0, static_cast<int32>(kWidth * scale), static_cast<int32>(kHeight * scale));
    }

    tresult PLUGIN_API isPlatformTypeSupported(FIDString type) SMTG_OVERRIDE {
        return type && strcmp(type, kPlatformTypeHWND) == 0 ? kResultTrue : kResultFalse;
    }
    tresult PLUGIN_API canResize() SMTG_OVERRIDE { return kResultTrue; }
    tresult PLUGIN_API checkSizeConstraint(ViewRect* r) SMTG_OVERRIDE {
        if (!r) return kInvalidArgument;
        const double scale = GetDpiForSystem() / 96.0;
        r->right = std::max(r->right, r->left + static_cast<int32>(kMinWidth * scale));
        r->bottom = std::max(r->bottom, r->top + static_cast<int32>(kMinHeight * scale));
        return kResultTrue;
    }

    tresult PLUGIN_API attached(void* parent, FIDString type) SMTG_OVERRIDE {
        if (isPlatformTypeSupported(type) != kResultTrue) return kResultFalse;
        WNDCLASSW wc{};
        wc.lpfnWndProc = proc;
        wc.hInstance = module();
        wc.lpszClassName = kClassName;
        wc.hCursor = LoadCursor(nullptr, IDC_ARROW);
        wc.hbrBackground = CreateSolidBrush(RGB(0xcf, 0xcd, 0xc6));
        if (!RegisterClassW(&wc)) DeleteObject(wc.hbrBackground); // schon registriert
        hwnd = CreateWindowExW(0, kClassName, L"", WS_CHILD | WS_VISIBLE | WS_CLIPCHILDREN, 0, 0, rect.getWidth(),
                               rect.getHeight(), static_cast<HWND>(parent), nullptr, module(), this);
        if (!hwnd) return kResultFalse;
        alive = std::make_shared<bool>(true);
        comReady = SUCCEEDED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED));
        startWebView();
        return CPluginView::attached(parent, type);
    }

    tresult PLUGIN_API removed() SMTG_OVERRIDE {
        close();
        return CPluginView::removed();
    }

    tresult PLUGIN_API onSize(ViewRect* r) SMTG_OVERRIDE {
        const tresult res = CPluginView::onSize(r);
        if (hwnd) MoveWindow(hwnd, 0, 0, rect.getWidth(), rect.getHeight(), TRUE);
        return res;
    }

    ~WebPluginView() override { close(); }

private:
    void close() {
        if (alive) *alive = false; // laufende WebView2-Rückrufe greifen danach nicht mehr zu
        alive.reset();
        web.Reset();
        if (controller) controller->Close();
        controller.Reset();
        if (hwnd) {
            KillTimer(hwnd, kTimer);
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
            DestroyWindow(hwnd);
            hwnd = nullptr;
            if (comReady) CoUninitialize();
            comReady = false;
        }
        pageReady = false;
    }

    void fail() {
        CreateWindowExW(0, L"STATIC",
                        L"Die Oberfläche konnte nicht starten. Bitte die Microsoft Edge WebView2-Laufzeit installieren.",
                        WS_CHILD | WS_VISIBLE, 20, 20, 800, 40, hwnd, nullptr, module(), nullptr);
    }

    void startWebView() {
        std::weak_ptr<bool> token = alive;
        const auto ok = [token] { const auto a = token.lock(); return a && *a; };
        const HRESULT hr = CreateCoreWebView2EnvironmentWithOptions(
            nullptr, dataFolder().c_str(), nullptr,
            Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
                [this, ok](HRESULT res, ICoreWebView2Environment* env) -> HRESULT {
                    if (!ok()) return S_OK;
                    if (FAILED(res) || !env) { fail(); return S_OK; }
                    env->CreateCoreWebView2Controller(
                        hwnd, Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
                                  [this, ok](HRESULT r2, ICoreWebView2Controller* c) -> HRESULT {
                                      if (!ok()) { if (c) c->Close(); return S_OK; }
                                      if (FAILED(r2) || !c) { fail(); return S_OK; }
                                      controller = c;
                                      setupPage(ok);
                                      return S_OK;
                                  }).Get());
                    return S_OK;
                }).Get());
        if (FAILED(hr)) fail();
    }

    template <class Ok> void setupPage(Ok ok) {
        controller->get_CoreWebView2(&web);
        if (!web) { fail(); return; }
        ComPtr<ICoreWebView2Settings> settings;
        web->get_Settings(&settings);
        if (settings) {
            settings->put_AreDefaultContextMenusEnabled(FALSE);
            settings->put_AreDevToolsEnabled(FALSE);
            settings->put_IsStatusBarEnabled(FALSE);
            settings->put_IsZoomControlEnabled(FALSE);
        }
        EventRegistrationToken t;
        web->add_WebMessageReceived(
            Callback<ICoreWebView2WebMessageReceivedEventHandler>(
                [this, ok](ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
                    LPWSTR raw = nullptr;
                    if (ok() && SUCCEEDED(args->TryGetWebMessageAsString(&raw)) && raw) onMessage(raw);
                    CoTaskMemFree(raw);
                    return S_OK;
                }).Get(), &t);
        fit();
        web->NavigateToString(embeddedPage().c_str());
        SetTimer(hwnd, kTimer, 30, nullptr);
    }

    void onMessage(const std::wstring& m) {
        if (m == L"ready") {
            pageReady = true;
            sendState();
            sendNotes(client.heldNotes());
        } else if (m == L"space") {
            const HWND host = GetParent(hwnd);
            SetFocus(host);
            PostMessageW(host, WM_KEYDOWN, VK_SPACE, 0x00390001);
            PostMessageW(host, WM_KEYUP, VK_SPACE, static_cast<LPARAM>(0xC0390001));
        } else if (m.rfind(L"state:", 0) == 0) {
            client.uiStateChanged(narrow(m.substr(6)));
        }
    }

    void sendState() {
        seenLoads = client.loadCount();
        const std::string s = client.uiState();
        if (!s.empty()) web->PostWebMessageAsJson((L"{\"type\":\"load\",\"state\":" + widen(s) + L"}").c_str());
    }
    void sendNotes(const NoteBits& bits) {
        sent = bits;
        std::wstring list;
        for (int n = 0; n < 128; ++n)
            if (bits[n / 32] & (1u << (n % 32))) list += (list.empty() ? L"" : L",") + std::to_wstring(n);
        web->PostWebMessageAsJson((L"{\"type\":\"midi\",\"notes\":[" + list + L"]}").c_str());
    }
    void tick() {
        if (!pageReady || !web) return;
        if (client.loadCount() != seenLoads) sendState();
        const NoteBits now = client.heldNotes();
        if (now != sent) sendNotes(now);
    }
    void fit() {
        RECT r{};
        GetClientRect(hwnd, &r);
        if (controller) controller->put_Bounds(r);
    }

    static LRESULT CALLBACK proc(HWND h, UINT msg, WPARAM w, LPARAM l) {
        if (msg == WM_NCCREATE)
            SetWindowLongPtrW(h, GWLP_USERDATA,
                              reinterpret_cast<LONG_PTR>(reinterpret_cast<CREATESTRUCTW*>(l)->lpCreateParams));
        if (auto* self = reinterpret_cast<WebPluginView*>(GetWindowLongPtrW(h, GWLP_USERDATA))) {
            if (msg == WM_SIZE) self->fit();
            if (msg == WM_TIMER && w == kTimer) { self->tick(); return 0; }
        }
        return DefWindowProcW(h, msg, w, l);
    }

    IPtr<FUnknown> owner;
    ViewClient& client;
    HWND hwnd = nullptr;
    ComPtr<ICoreWebView2Controller> controller;
    ComPtr<ICoreWebView2> web;
    std::shared_ptr<bool> alive;
    NoteBits sent{};
    uint32_t seenLoads = 0;
    bool pageReady = false, comReady = false;
};

} // namespace

IPlugView* createWebView(FUnknown* owner, ViewClient& client) { return new WebPluginView(owner, client); }
