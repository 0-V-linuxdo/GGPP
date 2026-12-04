#import "StdPatch.h"

static BOOL GGPPResponseNotificationSawStop;
static BOOL GGPPResponseNotificationReady;
static NSTimeInterval GGPPResponseNotificationLastFire;

static BOOL GGPPResponseNotificationLooksLikeStop(NSString *text) {
    if (text.length == 0) {
        return NO;
    }
    if ([text isEqualToString:@"Stop"] || [text isEqualToString:@"停止"]) {
        return YES;
    }
    return [text localizedCaseInsensitiveContainsString:@"Stop generating"] ||
           [text containsString:@"停止生成"];
}

static BOOL GGPPResponseNotificationStopVisible(void) {
    NSArray<NSView *> *views = GGPPFindViews(^BOOL(NSView *view) {
        if (GGPPResponseNotificationLooksLikeStop(view.identifier)) {
            return YES;
        }
        @try {
            if ([view respondsToSelector:@selector(accessibilityIdentifier)] &&
                GGPPResponseNotificationLooksLikeStop([view accessibilityIdentifier])) {
                return YES;
            }
        } @catch (__unused NSException *ex) {
        }
        for (NSString *label in GGPPElementLabels(view)) {
            if (GGPPResponseNotificationLooksLikeStop(label)) {
                return YES;
            }
        }
        return NO;
    });
    return views.count > 0;
}

static void GGPPResponseNotificationNotify(void) {
    NSBeep();
    NSWindow *window = GGPPFrontGeminiWindow();
    GGPPNotifyGemini(window.title.length ? window.title : @"Gemini", @"Response complete");
}

static void GGPPResponseNotificationApply(GGPPPatch *patch) {
    if (![NSThread isMainThread]) {
        dispatch_async(dispatch_get_main_queue(), ^{
            GGPPResponseNotificationApply(patch);
        });
        return;
    }
    if (!GGPPEffectiveOn(patch)) {
        GGPPResponseNotificationSawStop = NO;
        GGPPResponseNotificationReady = NO;
        return;
    }
    BOOL stop = GGPPResponseNotificationStopVisible();
    BOOL ended = GGPPResponseNotificationReady && GGPPResponseNotificationSawStop && !stop;
    GGPPResponseNotificationSawStop = stop;
    GGPPResponseNotificationReady = YES;
    if (!ended) {
        return;
    }
    NSTimeInterval now = CACurrentMediaTime();
    if (GGPPResponseNotificationLastFire > 0 && now - GGPPResponseNotificationLastFire < 2.0) {
        return;
    }
    GGPPResponseNotificationLastFire = now;
    GGPPResponseNotificationNotify();
}

GGPP_PATCH(GGPPResponseNotificationPatch) {
    .key = @"responseNotification",
    .defaultOn = NO,
    .order = 45,
    .title = @"ResponseNotification",
    .detail = @"Beep and notify when Gemini finishes generating.",
    .section = @"Notifications",
    .symbol = @"bell",
    .apply = GGPPResponseNotificationApply,
};
