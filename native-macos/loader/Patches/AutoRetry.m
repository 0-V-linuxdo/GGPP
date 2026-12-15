#import "StdPatch.h"

static NSMutableDictionary<NSNumber *, NSNumber *> *GGPPAutoRetryCounts(void) {
    static NSMutableDictionary<NSNumber *, NSNumber *> *dict;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        dict = [NSMutableDictionary dictionary];
    });
    return dict;
}

static NSMutableSet<NSNumber *> *GGPPAutoRetryArmedSet(void) {
    static NSMutableSet<NSNumber *> *set;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        set = [NSMutableSet set];
    });
    return set;
}

static NSMutableSet<NSNumber *> *GGPPAutoRetryExhaustedSet(void) {
    static NSMutableSet<NSNumber *> *set;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        set = [NSMutableSet set];
    });
    return set;
}

static NSView *GGPPAutoRetryFindButton(NSWindow *window) {
    if (!window || !window.contentView) {
        return nil;
    }
    __block NSView *bannerRetry = nil;
    __block NSView *fallbackRetry = nil;
    NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:window.contentView];
    NSInteger visits = 0;
    while (stack.count && visits < 4000) {
        NSView *v = stack.lastObject;
        [stack removeLastObject];
        visits += 1;
        if (!v || v.hidden || v.alphaValue < 0.05 || [v.identifier hasPrefix:@"GGPP."] || GGPPIsWebContent(v)) {
            continue;
        }
        NSString *ident = v.identifier ?: @"";
        @try {
            if ([v respondsToSelector:@selector(accessibilityIdentifier)]) {
                NSString *ax = [v accessibilityIdentifier];
                if (ax.length) {
                    ident = ax;
                }
            }
        } @catch (__unused NSException *ex) {
        }
        BOOL isControl = [v isKindOfClass:[NSButton class]] ||
                         [NSStringFromClass(v.class) containsString:@"Button"] ||
                         [NSStringFromClass(v.class) containsString:@"LumiKey"];
        if (isControl && v.bounds.size.width >= 16.0 && v.bounds.size.height >= 16.0) {
            BOOL matchesLabel = [ident containsString:@"tab_stop_Regenerate"] ||
                                [ident localizedCaseInsensitiveContainsString:@"retry"];
            if (!matchesLabel) {
                for (NSString *lbl in GGPPElementLabels(v)) {
                    if ([lbl localizedCaseInsensitiveContainsString:@"Try again"] ||
                        [lbl localizedCaseInsensitiveContainsString:@"Retry"] ||
                        [lbl isEqualToString:@"Redo"] ||
                        [lbl isEqualToString:@"Regenerate"] ||
                        [lbl containsString:@"重试"] ||
                        [lbl containsString:@"重新生成"]) {
                        matchesLabel = YES;
                        break;
                    }
                }
            }
            if (matchesLabel) {
                BOOL inBanner = NO;
                for (NSView *cur = v; cur; cur = cur.superview) {
                    NSString *c = NSStringFromClass(cur.class);
                    if ([c containsString:@"ChatFailedTurn"] || [c containsString:@"FailedTurn"]) {
                        inBanner = YES;
                        break;
                    }
                }
                if (inBanner) {
                    bannerRetry = v;
                    break;
                }
                fallbackRetry = v;
            }
        }
        [stack addObjectsFromArray:v.subviews];
    }
    return bannerRetry ?: fallbackRetry;
}

static void GGPPAutoRetryApply(GGPPPatch *patch) {
    if (!GGPPEffectiveOn(patch)) {
        [GGPPAutoRetryCounts() removeAllObjects];
        [GGPPAutoRetryArmedSet() removeAllObjects];
        [GGPPAutoRetryExhaustedSet() removeAllObjects];
        return;
    }
    NSWindow *win = GGPPFrontGeminiWindow();
    if (!win) {
        return;
    }
    NSNumber *key = @(win.windowNumber);
    if (GGPPWindowIsGenerating(win)) {
        [GGPPAutoRetryCounts() removeObjectForKey:key];
        [GGPPAutoRetryArmedSet() removeObject:key];
        [GGPPAutoRetryExhaustedSet() removeObject:key];
        return;
    }
    if (!GGPPWindowHasErrorBanner(win)) {
        [GGPPAutoRetryArmedSet() removeObject:key];
        return;
    }
    if ([GGPPAutoRetryArmedSet() containsObject:key] || [GGPPAutoRetryExhaustedSet() containsObject:key]) {
        return;
    }

    NSInteger maxRetries = MAX(1, (NSInteger)GGPPNumberSetting(patch, @"maxRetries", 3));
    double delay = MAX(0.0, GGPPNumberSetting(patch, @"delay", 2));
    NSInteger count = [GGPPAutoRetryCounts()[key] integerValue] + 1;
    if (count > maxRetries) {
        [GGPPAutoRetryExhaustedSet() addObject:key];
        GGPPShowFloatingToast(@"AutoRetry", @"Max retries reached.", 3.5, NO, nil);
        return;
    }
    GGPPAutoRetryCounts()[key] = @(count);
    [GGPPAutoRetryArmedSet() addObject:key];
    GGPPShowFloatingToast(@"AutoRetry",
                          [NSString stringWithFormat:@"Retrying… (%ld/%ld)", (long)count, (long)maxRetries],
                          delay + 1.5,
                          NO,
                          nil);

    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(delay * NSEC_PER_SEC)),
                   dispatch_get_main_queue(), ^{
        if (!GGPPEffectiveOn(patch)) {
            return;
        }
        if (GGPPWindowIsGenerating(win) || !GGPPWindowHasErrorBanner(win)) {
            return;
        }
        NSView *btn = GGPPAutoRetryFindButton(win);
        if (!btn) {
            GGPPShowFloatingToast(@"AutoRetry", @"Couldn't find Gemini's retry button.", 3.0, NO, nil);
            return;
        }
        GGPPPressView(btn);
        GGPPLog(@"autoRetry pressed button attempt=%ld", (long)count);
    });
}

GGPP_PATCH(GGPPAutoRetryPatch) {
    .key = @"autoRetry",
    .defaultOn = NO,
    .order = 31,
    .title = @"AutoRetry",
    .detail = @"Automatically click Retry when a reply fails with an error banner.",
    .section = @"Messages",
    .symbol = @"arrow.clockwise",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingNumber, .key = @"maxRetries", .defaultNumber = 3, .min = 1, .max = 10 },
        { .kind = GGPPSettingNumber, .key = @"delay", .defaultNumber = 2, .min = 0, .max = 30 }
    ),
    .apply = GGPPAutoRetryApply,
};
