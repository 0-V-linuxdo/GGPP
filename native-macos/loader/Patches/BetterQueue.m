#import "StdPatch.h"

static NSString *GGPPBetterQueueViewIdent(NSView *view) {
    NSString *ident = view.identifier ?: @"";
    @try {
        if ([view respondsToSelector:@selector(accessibilityIdentifier)]) {
            NSString *ax = [view accessibilityIdentifier];
            if (ax.length) {
                ident = ax;
            }
        }
    } @catch (__unused NSException *ex) {
    }
    return ident;
}

static BOOL GGPPBetterQueueLooksNative(NSString *ident) {
    return [ident containsString:@"chatInput.queuedPromptsTray"] ||
           [ident containsString:@"queuedPromptsTray"] ||
           [ident containsString:@"queuedPrompt"];
}

static BOOL GGPPBetterQueueNativeTrayPresent(void) {
    NSArray<NSView *> *views = GGPPFindViews(^BOOL(NSView *view) {
        return GGPPBetterQueueLooksNative(GGPPBetterQueueViewIdent(view));
    });
    return views.count > 0;
}

static NSString *GGPPBetterQueueVerify(GGPPPatch *patch) {
    (void)patch;
    return GGPPBetterQueueNativeTrayPresent() ? @"native tray present" : @"no native tray";
}

GGPP_PATCH(GGPPBetterQueuePatch) {
    .key = @"betterQueue",
    .defaultOn = YES,
    .order = 47,
    .title = @"BetterQueue",
    .detail = @"Detect Gemini's native queued-prompt tray. Does not inject a second tray.",
    .section = @"Composer",
    .symbol = @"list.bullet.rectangle",
    .verify = GGPPBetterQueueVerify,
};
