#import "StdPatch.h"

static BOOL GGPPResponseNotificationSawStop;
static BOOL GGPPResponseNotificationReady;
static NSTimeInterval GGPPResponseNotificationLastFire;

static void GGPPResponseNotificationPlaySound(GGPPPatch *patch) {
    NSString *name = [GGPPStringSetting(patch, @"soundName", @"Glass") stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if (name.length) {
        NSSound *sound = [NSSound soundNamed:name];
        if (sound) {
            [sound play];
            return;
        }
    }
    NSBeep();
}

static void GGPPResponseNotificationNotify(GGPPPatch *patch) {
    if (GGPPBoolSetting(patch, @"sound", YES)) {
        GGPPResponseNotificationPlaySound(patch);
    }
    if (GGPPBoolSetting(patch, @"systemNotification", YES)) {
        NSWindow *window = GGPPFrontGeminiWindow();
        GGPPNotifyGemini(window.title.length ? window.title : @"Gemini", @"Response complete");
    }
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
    NSWindow *window = GGPPFrontGeminiWindow();
    BOOL stop = GGPPWindowIsGenerating(window);
    BOOL ended = GGPPResponseNotificationReady && GGPPResponseNotificationSawStop && !stop;
    GGPPResponseNotificationSawStop = stop;
    GGPPResponseNotificationReady = YES;
    if (!ended) {
        return;
    }
    if (GGPPBoolSetting(patch, @"onlyWhenHidden", NO) && [NSApp isActive]) {
        return;
    }
    NSTimeInterval now = CACurrentMediaTime();
    if (GGPPResponseNotificationLastFire > 0 && now - GGPPResponseNotificationLastFire < 2.0) {
        return;
    }
    GGPPResponseNotificationLastFire = now;
    GGPPResponseNotificationNotify(patch);
}

GGPP_PATCH(GGPPResponseNotificationPatch) {
    .key = @"responseNotification",
    .defaultOn = NO,
    .order = 45,
    .title = @"ResponseNotification",
    .detail = @"Play a sound and notify when Gemini finishes generating.",
    .section = @"Notifications",
    .symbol = @"bell",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingBool, .key = @"sound", .defaultBool = YES },
        { .kind = GGPPSettingString, .key = @"soundName", .defaultString = @"Glass" },
        { .kind = GGPPSettingBool, .key = @"systemNotification", .defaultBool = YES },
        { .kind = GGPPSettingBool, .key = @"onlyWhenHidden", .defaultBool = NO }
    ),
    .apply = GGPPResponseNotificationApply,
};
