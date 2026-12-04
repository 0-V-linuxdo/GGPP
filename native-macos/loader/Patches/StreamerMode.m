#import "StdPatch.h"

static BOOL GGPPStreamerIsPlanLabel(NSString *text) {
    if (text.length == 0) {
        return NO;
    }
    return [text isEqualToString:@"Pro"] ||
           [text isEqualToString:@"Ultra"] ||
           [text isEqualToString:@"Plus"] ||
           [text isEqualToString:@"Google AI"] ||
           [text hasPrefix:@"Pro "] ||
           [text hasPrefix:@"Ultra "] ||
           [text hasPrefix:@"Plus "];
}

static BOOL GGPPStreamerHidesLabel(NSString *label, NSString *role, NSString *ident) {
    GGPPPatch *patch = GGPPPatchNamed(@"streamerMode");
    if (!GGPPEffectiveOn(patch)) {
        return NO;
    }
    NSString *text = label.length ? label : ident;
    BOOL avatarButton = [role isEqualToString:@"AXButton"] ||
                        [role isEqualToString:@"AXMenuButton"] ||
                        [role isEqualToString:@"AXPopUpButton"];
    if (avatarButton && [text rangeOfString:@"@"].location == NSNotFound &&
        (GGPPLabelInList(ident, @[ @"mavatar", @"sidenav-mavatar", @"sidebar_user_profile" ]) ||
         GGPPLabelInList(text, @[ @"账号和设置", @"用户个人资料", @"Account and settings", @"User Profile" ]))) {
        return NO;
    }
    if (GGPPLabelInList(ident, @[
            @"mavatar-user-name",
            @"mavatar-user-info",
            @"sidenav-mavatar",
            @"sidebar_user_profile"
        ]) ||
        GGPPLabelInList(text, @[
            @"账号和设置",
            @"用户个人资料",
            @"Account and settings",
            @"User Profile"
        ])) {
        return YES;
    }
    if ([text rangeOfString:@"@"].location != NSNotFound) {
        return YES;
    }
    if (GGPPStreamerIsPlanLabel(text)) {
        return YES;
    }
    return NO;
}

static BOOL GGPPStreamerLooksFooter(NSView *view) {
    if (!view) {
        return NO;
    }
    NSString *name = NSStringFromClass(view.class);
    if (![name containsString:@"FocusRingView"] && ![name containsString:@"KeyViewProxy"]) {
        return NO;
    }
    NSRect frame = view.frame;
    if (frame.origin.x > 4.0) {
        return NO;
    }
    if (frame.size.width < 160.0 || frame.size.width > 320.0) {
        return NO;
    }
    if (frame.size.height < 36.0 || frame.size.height > 80.0) {
        return NO;
    }
    return YES;
}

static void GGPPStreamerApply(GGPPPatch *patch) {
    if (!GGPPEffectiveOn(patch)) {
        return;
    }
    GGPPPunchSidebarFooters();
    static NSInteger logs;
    if (logs >= 4) {
        return;
    }
    NSArray<NSView *> *views = GGPPFindViews(^BOOL(NSView *view) {
        return GGPPStreamerLooksFooter(view);
    });
    for (NSView *view in views) {
        if (logs >= 4) {
            break;
        }
        GGPPLog(@"streamerMode footer frame=%@ labels=%@",
                NSStringFromRect(view.frame),
                [GGPPElementLabels(view) componentsJoinedByString:@" | "]);
        logs += 1;
    }
}

GGPP_PATCH(GGPPStreamerModePatch) {
    .key = @"streamerMode",
    .defaultOn = NO,
    .order = 25,
    .title = @"StreamerMode",
    .detail = @"Hide name, email and plan in the side panel. Avatar stays clickable. No extra privacy UI.",
    .section = @"Privacy",
    .symbol = @"eye.slash.circle",
    .hidesLabel = GGPPStreamerHidesLabel,
    .apply = GGPPStreamerApply,
};
