#import "StdPatch.h"

static void GGPPNoDictationApply(GGPPPatch *patch) {
    if (!GGPPEffectiveOn(patch)) {
        GGPPChromeRestoreDictation();
    }
}

GGPP_PATCH(GGPPNoDictationPatch) {
    .key = @"noDictation",
    .defaultOn = YES,
    .order = 10,
    .title = @"NoDictation",
    .detail = @"Hide the composer microphone with layer-hide and a clear click cover. Task mode skips the cover.",
    .section = @"Composer",
    .symbol = @"mic.slash",
    .apply = GGPPNoDictationApply,
};
