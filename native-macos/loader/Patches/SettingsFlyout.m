#import "StdPatch.h"

static void GGPPSettingsFlyoutApply(GGPPPatch *patch) {
    (void)patch;
    static NSTimeInterval lastPeriodicAt;
    NSTimeInterval now = CACurrentMediaTime();
    if (GGPPIsPeriodicApply() && lastPeriodicAt > 0.0 && (now - lastPeriodicAt) < 6.0) {
        return;
    }
    lastPeriodicAt = now;
    GGPPHostSyncSidebarButton();
    GGPPHostRefreshMenus();
}

static NSString *GGPPSettingsFlyoutVerify(GGPPPatch *patch) {
    if (!GGPPEffectiveOn(patch)) {
        return @"off";
    }
    NSMenu *menu = GGPPBuildSettingsFlyoutMenu();
    NSInteger count = menu ? menu.numberOfItems : 0;
    return (count > 0)
        ? [NSString stringWithFormat:@"flyout items=%ld", (long)count]
        : @"empty menu";
}

GGPP_PATCH(GGPPSettingsFlyoutPatch) {
    .key = @"settingsFlyout",
    .defaultOn = YES,
    .order = 65,
    .title = @"SettingsFlyout",
    .detail = @"Quick flyout menu on GG++ Settings entry with tab and plugin shortcuts.",
    .section = @"Navigation",
    .symbol = @"list.bullet.indent",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingBool, .key = @"showOpenSettings", .defaultBool = YES },
        { .kind = GGPPSettingBool, .key = @"tabShortcuts", .defaultBool = YES },
        { .kind = GGPPSettingBool, .key = @"pluginShortcuts", .defaultBool = YES }
    ),
    .apply = GGPPSettingsFlyoutApply,
    .verify = GGPPSettingsFlyoutVerify,
};
