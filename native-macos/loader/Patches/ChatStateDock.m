#import "StdPatch.h"

static BOOL GGPPChatStateDockWasGenerating;
static BOOL GGPPChatStateDockDoneBadge;
static NSString *GGPPChatStateDockLastBadge;

static void GGPPChatStateDockSetBadge(NSString *badge) {
    if ((badge == nil && GGPPChatStateDockLastBadge == nil) ||
        [badge isEqualToString:GGPPChatStateDockLastBadge]) {
        return;
    }
    GGPPChatStateDockLastBadge = [badge copy];
    NSApp.dockTile.badgeLabel = badge;
}

static void GGPPChatStateDockInstall(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        [[NSNotificationCenter defaultCenter] addObserverForName:NSApplicationDidBecomeActiveNotification
                                                          object:nil
                                                           queue:[NSOperationQueue mainQueue]
                                                      usingBlock:^(__unused NSNotification *note) {
            GGPPChatStateDockDoneBadge = NO;
            if ([GGPPChatStateDockLastBadge isEqualToString:@"✓"]) {
                GGPPChatStateDockSetBadge(nil);
            }
        }];
    });
}

static void GGPPChatStateDockApply(GGPPPatch *patch) {
    if (!GGPPEffectiveOn(patch)) {
        GGPPChatStateDockWasGenerating = NO;
        GGPPChatStateDockDoneBadge = NO;
        GGPPChatStateDockSetBadge(nil);
        return;
    }
    NSWindow *win = GGPPFrontGeminiWindow();
    BOOL generating = GGPPWindowIsGenerating(win);
    BOOL hasError = !generating && GGPPWindowHasErrorBanner(win);

    if (GGPPChatStateDockWasGenerating && !generating && !hasError && ![NSApp isActive]) {
        if (GGPPBoolSetting(patch, @"showDone", YES)) {
            GGPPChatStateDockDoneBadge = YES;
        }
    }
    if (generating) {
        GGPPChatStateDockDoneBadge = NO;
    }
    GGPPChatStateDockWasGenerating = generating;

    if (generating && GGPPBoolSetting(patch, @"showGenerating", YES)) {
        GGPPChatStateDockSetBadge(@"…");
    } else if (hasError && GGPPBoolSetting(patch, @"showError", YES)) {
        GGPPChatStateDockSetBadge(@"!");
    } else if (GGPPChatStateDockDoneBadge && ![NSApp isActive] && GGPPBoolSetting(patch, @"showDone", YES)) {
        GGPPChatStateDockSetBadge(@"✓");
    } else {
        GGPPChatStateDockSetBadge(nil);
    }
}

GGPP_PATCH(GGPPChatStateDockPatch) {
    .key = @"chatStateDock",
    .defaultOn = YES,
    .order = 39,
    .title = @"ChatStateDock",
    .detail = @"Show chat state on the Dock icon badge (… generating, ✓ finished, ! error).",
    .section = @"Notifications",
    .symbol = @"app.badge",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingBool, .key = @"showGenerating", .defaultBool = YES },
        { .kind = GGPPSettingBool, .key = @"showDone", .defaultBool = YES },
        { .kind = GGPPSettingBool, .key = @"showError", .defaultBool = YES }
    ),
    .install = GGPPChatStateDockInstall,
    .apply = GGPPChatStateDockApply,
};
