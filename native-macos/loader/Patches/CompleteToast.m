#import "StdPatch.h"

static void GGPPCompleteToastApply(GGPPPatch *patch) {
    static BOOL generating;
    static BOOL initialized;
    if (!GGPPEffectiveOn(patch)) {
        generating = NO;
        initialized = NO;
        return;
    }
    NSWindow *window = GGPPFrontGeminiWindow();
    BOOL now = GGPPWindowIsGenerating(window);
    BOOL ended = initialized && generating && !now;
    generating = now;
    initialized = YES;
    if (!ended) {
        return;
    }
    if (GGPPWindowHasErrorBanner(window)) {
        return;
    }
    BOOL whenHidden = GGPPBoolSetting(patch, @"whenHidden", YES);
    if (whenHidden && [NSApp isActive] && window && window.isKeyWindow) {
        return;
    }
    NSString *title = (window.title.length && ![window.title isEqualToString:@"Gemini"]) ? window.title : @"Gemini";
    NSString *body = @"Response ready";
    if (GGPPBoolSetting(patch, @"showPreview", YES)) {
        NSArray<NSDictionary *> *msgs = GGPPTranscriptMessages(window);
        for (NSDictionary *m in [msgs reverseObjectEnumerator]) {
            if (![m[@"isUser"] boolValue]) {
                NSString *snip = [m[@"snippet"] description] ?: @"";
                if (snip.length) {
                    body = snip;
                }
                break;
            }
        }
    }
    BOOL sticky = GGPPBoolSetting(patch, @"keepUntilDismissed", NO);
    double duration = GGPPNumberSetting(patch, @"duration", 6.0);
    GGPPShowFloatingToast(title, body, duration, sticky, ^{
        GGPPActivateGemini();
    });
    GGPPLog(@"completeToast shown inactive=%d", ![NSApp isActive]);
}

GGPP_PATCH(GGPPCompleteToastPatch) {
    .key = @"completeToast",
    .defaultOn = YES,
    .order = 44,
    .title = @"CompleteToast",
    .detail = @"Show a floating toast when a reply finishes in the background.",
    .section = @"Notifications",
    .symbol = @"checkmark.bubble",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingBool, .key = @"keepUntilDismissed", .defaultBool = NO },
        { .kind = GGPPSettingNumber, .key = @"duration", .defaultNumber = 6, .min = 1, .max = 20 },
        { .kind = GGPPSettingBool, .key = @"showPreview", .defaultBool = YES },
        { .kind = GGPPSettingBool, .key = @"whenHidden", .defaultBool = YES }
    ),
    .apply = GGPPCompleteToastApply,
};
