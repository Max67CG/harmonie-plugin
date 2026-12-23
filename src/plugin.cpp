// Audio läuft unverändert durch, MIDI-Noten gehen ans Fenster.
#include <atomic>
#include <cstring>
#include <mutex>

#include "public.sdk/source/vst/vstsinglecomponenteffect.h"

#include "pluginterfaces/base/ibstream.h"
#include "pluginterfaces/vst/ivstevents.h"
#include "public.sdk/source/main/pluginfactory.h"
#include "view.h"

using namespace Steinberg;
using namespace Steinberg::Vst;

namespace {

constexpr int32 kMaxState = 1 << 20;

class Griffbrett final : public SingleComponentEffect, public ViewClient {
public:
    static FUnknown* create(void*) { return static_cast<IAudioProcessor*>(new Griffbrett); }

    tresult PLUGIN_API initialize(FUnknown* context) SMTG_OVERRIDE {
        const tresult r = SingleComponentEffect::initialize(context);
        if (r != kResultOk) return r;
        addAudioInput(STR16("Audio In"), SpeakerArr::kStereo);
        addAudioOutput(STR16("Audio Out"), SpeakerArr::kStereo);
        addEventInput(STR16("MIDI In"), 16);
        return kResultOk;
    }

    tresult PLUGIN_API setProcessing(TBool) SMTG_OVERRIDE {
        for (auto& h : held) h = 0;
        return kResultOk;
    }

    tresult PLUGIN_API process(ProcessData& data) SMTG_OVERRIDE {
        if (data.inputEvents) {
            Event e;
            for (int32 i = 0, n = data.inputEvents->getEventCount(); i < n; ++i) {
                if (data.inputEvents->getEvent(i, e) != kResultOk) continue;
                if (e.type == Event::kNoteOnEvent) setNote(e.noteOn.pitch, e.noteOn.velocity > 0.f);
                else if (e.type == Event::kNoteOffEvent) setNote(e.noteOff.pitch, false);
            }
        }
        if (data.numSamples > 0 && data.numOutputs > 0) pass(data);
        return kResultOk;
    }

    tresult PLUGIN_API getState(IBStream* stream) SMTG_OVERRIDE {
        if (!stream) return kInvalidArgument;
        const std::string s = uiState();
        int32 size = static_cast<int32>(s.size());
        if (stream->write(&size, sizeof size) != kResultOk) return kResultFalse;
        return size ? stream->write(const_cast<char*>(s.data()), size) : kResultOk;
    }

    tresult PLUGIN_API setState(IBStream* stream) SMTG_OVERRIDE {
        if (!stream) return kInvalidArgument;
        int32 size = 0, got = 0;
        if (stream->read(&size, sizeof size, &got) != kResultOk || got != sizeof size) return kResultFalse;
        if (size < 0 || size > kMaxState) return kResultFalse;
        std::string s(static_cast<size_t>(size), '\0');
        if (size && (stream->read(s.data(), size, &got) != kResultOk || got != size)) return kResultFalse;
        {
            std::lock_guard<std::mutex> lock(stateMutex);
            state = std::move(s);
        }
        ++loads;
        return kResultOk;
    }

    IPlugView* PLUGIN_API createView(FIDString name) SMTG_OVERRIDE {
        if (!name || strcmp(name, ViewType::kEditor) != 0) return nullptr;
        return createWebView(static_cast<IAudioProcessor*>(this), *this);
    }

    NoteBits heldNotes() const override { return {held[0], held[1], held[2], held[3]}; }
    std::string uiState() const override {
        std::lock_guard<std::mutex> lock(stateMutex);
        return state;
    }
    void uiStateChanged(std::string json) override {
        if (json.size() > static_cast<size_t>(kMaxState)) return;
        {
            std::lock_guard<std::mutex> lock(stateMutex);
            if (json == state) return;
            state = std::move(json);
        }
        setDirty(true);
    }
    uint32_t loadCount() const override { return loads; }

private:
    void setNote(int16 pitch, bool on) {
        if (pitch < 0 || pitch > 127) return;
        const uint32_t bit = 1u << (pitch % 32);
        if (on) held[pitch / 32] |= bit;
        else held[pitch / 32] &= ~bit;
    }

    static void pass(ProcessData& data) {
        AudioBusBuffers& out = data.outputs[0];
        const int32 ins = data.numInputs > 0 ? data.inputs[0].numChannels : 0;
        const size_t bytes = static_cast<size_t>(data.numSamples) * sizeof(Sample32);
        out.silenceFlags = 0;
        for (int32 c = 0; c < out.numChannels; ++c) {
            Sample32* dst = out.channelBuffers32[c];
            if (!dst) continue;
            const int32 from = c < ins ? c : ins - 1;
            const Sample32* src = from >= 0 ? data.inputs[0].channelBuffers32[from] : nullptr;
            if (!src) {
                memset(dst, 0, bytes);
                out.silenceFlags |= uint64(1) << c;
                continue;
            }
            if (src != dst) memmove(dst, src, bytes);
            if (data.inputs[0].silenceFlags & (uint64(1) << from)) out.silenceFlags |= uint64(1) << c;
        }
    }

    std::atomic<uint32_t> held[4]{};
    std::atomic<uint32_t> loads{0};
    mutable std::mutex stateMutex;
    std::string state;
};

} // namespace

BEGIN_FACTORY_DEF("Max67CG", "https://github.com/Max67CG/harmonie-plugin", "")
DEF_CLASS2(INLINE_UID(0x6B1F4E0A, 0x93C24D57, 0xA8E15C3B, 0x7D20F496),
           PClassInfo::kManyInstances, kVstAudioEffectClass, "Griffbrett", 0,
           PlugType::kFxAnalyzer, PLUGIN_VERSION, kVstVersionString, Griffbrett::create)
END_FACTORY
