#pragma once

#include <array>
#include <cstdint>
#include <string>

#include "public.sdk/source/common/pluginview.h"

// 128 Bits, eines je MIDI-Note.
using NoteBits = std::array<uint32_t, 4>;

// Was das Fenster vom Plugin braucht.
struct ViewClient {
    virtual ~ViewClient() = default;
    virtual NoteBits heldNotes() const = 0;
    virtual std::string uiState() const = 0;           // UTF-8-JSON, leer beim ersten Start
    virtual void uiStateChanged(std::string json) = 0;
    virtual uint32_t loadCount() const = 0;            // steigt, wenn Live einen Zustand lädt
};

// owner hält das Plugin am Leben, solange das Fenster existiert.
Steinberg::IPlugView* createWebView(Steinberg::FUnknown* owner, ViewClient& client);
