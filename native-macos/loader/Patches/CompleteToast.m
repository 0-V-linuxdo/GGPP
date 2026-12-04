#import "StdPatch.h"

static BOOL GGPPGeneratingVisible(void) {
    NSArray<NSView *> *views = GGPPFindViews(^BOOL(NSView *view) {
        return GGPPHasLabel(view, @"Stop generating") ||
               GGPPHasLabel(view, @"停止生成") ||
               (GGPPHasLabel(view, @"Stop") && GGPPHasLabel(view, @"generating"));
    });
    return views.count > 0;
}

static void GGPPNotifyReplyFinished(NSString *source) {
    GGPPNotifyGemini(@"Gemini", @"Reply finished");
    GGPPLog(@"%@ reply finished inactive=%d", source, ![NSApp isActive]);
}

static void GGPPCompleteToastApply(GGPPPatch *patch) {
    if (!GGPPEffectiveOn(patch)) {
        return;
    }
    static BOOL generating;
    BOOL now = GGPPGeneratingVisible();
    if (generating && !now && ![NSApp isActive]) {
        GGPPNotifyReplyFinished(@"completeToast");
    }
    generating = now;
}

GGPP_PATCH(GGPPCompleteToastPatch) {
    .key = @"completeToast",
    .defaultOn = NO,
    .order = 44,
    .title = @"CompleteToast",
    .detail = @"Notify when a reply finishes while Gemini is in the background.",
    .section = @"Notifications",
    .symbol = @"checkmark.bubble",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingBool, .key = @"keepUntilDismissed", .defaultBool = NO },
        { .kind = GGPPSettingNumber, .key = @"duration", .defaultNumber = 6, .min = 1, .max = 20 }
    ),
    .apply = GGPPCompleteToastApply,
};
