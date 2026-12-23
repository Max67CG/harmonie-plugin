cmake_minimum_required(VERSION 3.25)
project(Griffbrett VERSION 0.1.0 LANGUAGES C CXX RC)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

set(SMTG_ENABLE_VST3_PLUGIN_EXAMPLES OFF CACHE BOOL "" FORCE)
set(SMTG_ENABLE_VSTGUI_SUPPORT OFF CACHE BOOL "" FORCE)
set(SMTG_CREATE_PLUGIN_LINK OFF CACHE BOOL "" FORCE)
set(SMTG_USE_STATIC_CRT ON CACHE BOOL "" FORCE)

include(FetchContent)
# VST3-SDK von Steinberg (MIT-Lizenz)
FetchContent_Declare(vst3sdk
  GIT_REPOSITORY https://github.com/steinbergmedia/vst3sdk.git
  GIT_TAG v3.8.1_build_84
  GIT_SHALLOW TRUE)
# WebView2-SDK von Microsoft (BSD-artige Lizenz)
FetchContent_Declare(webview2
  URL https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/1.0.4402.50
  DOWNLOAD_NAME webview2.zip)
FetchContent_MakeAvailable(vst3sdk webview2)
smtg_enable_vst3_sdk()

# Oberfläche zu einer einzigen HTML-Datei zusammenfassen und in die DLL einbetten
set(UI "${CMAKE_CURRENT_SOURCE_DIR}/ui")
set(UI_FILES "${UI}/index.html" "${UI}/style.css" "${UI}/theory.js" "${UI}/app.js")
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS ${UI_FILES})
file(READ "${UI}/index.html" HTML)
file(READ "${UI}/style.css" CSS)
file(READ "${UI}/theory.js" THEORY)
file(READ "${UI}/app.js" APP)
string(REPLACE "<link rel=\"stylesheet\" href=\"style.css\">" "<style>${CSS}</style>" HTML "${HTML}")
string(REPLACE "<script src=\"theory.js\"></script>" "<script>${THEORY}</script>" HTML "${HTML}")
string(REPLACE "<script src=\"app.js\"></script>" "<script>${APP}</script>" HTML "${HTML}")
if(HTML MATCHES "src=\"|href=\"")
  message(FATAL_ERROR "Oberfläche wurde nicht vollständig eingebettet")
endif()
file(WRITE "${CMAKE_CURRENT_BINARY_DIR}/ui.html" "${HTML}")
file(WRITE "${CMAKE_CURRENT_BINARY_DIR}/ui.rc" "UI_HTML RCDATA \"ui.html\"\n")

smtg_add_vst3plugin(Griffbrett
  src/plugin.cpp
  src/view.cpp
  src/view.h
  "${vst3sdk_SOURCE_DIR}/public.sdk/source/vst/vstsinglecomponenteffect.cpp"
  "${CMAKE_CURRENT_BINARY_DIR}/ui.rc")
target_compile_options(Griffbrett PRIVATE $<$<COMPILE_LANGUAGE:CXX>:/utf-8>)
target_compile_definitions(Griffbrett PRIVATE UNICODE _UNICODE NOMINMAX PLUGIN_VERSION="${PROJECT_VERSION}")
target_include_directories(Griffbrett PRIVATE "${webview2_SOURCE_DIR}/build/native/include")
target_link_libraries(Griffbrett PRIVATE sdk
  "${webview2_SOURCE_DIR}/build/native/x64/WebView2LoaderStatic.lib" version shlwapi ole32)
