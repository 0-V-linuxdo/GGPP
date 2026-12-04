#import "StdPatch.h"

static BOOL GGPPNoSidebarIdentityHidesLabel(NSString *label, NSString *role, NSString *ident) {
    GGPPPatch *patch = GGPPPatchNamed(@"noSidebarIdentity");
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
    if (GGPPBoolSetting(patch, @"hideName", YES) &&
        (GGPPLabelInList(ident, @[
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
         ]))) {
        return YES;
    }
    if (GGPPBoolSetting(patch, @"hideEmail", YES) && [text rangeOfString:@"@"].location != NSNotFound) {
        return YES;
    }
    if (GGPPBoolSetting(patch, @"hidePlan", NO) &&
        GGPPLabelInList(text, @[ @"Pro", @"Ultra", @"Google AI" ])) {
        return YES;
    }
    return NO;
}

GGPP_PATCH(GGPPNoSidebarIdentityPatch) {
    .key = @"noSidebarIdentity",
    .defaultOn = YES,
    .order = 23,
    .title = @"NoSidebarIdentity",
    .detail = @"Hide name and email in the side panel; the avatar stays clickable.",
    .section = @"Privacy",
    .symbol = @"person.crop.circle.badge.xmark",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingBool, .key = @"hideName", .defaultBool = YES },
        { .kind = GGPPSettingBool, .key = @"hideEmail", .defaultBool = YES },
        { .kind = GGPPSettingBool, .key = @"hidePlan", .defaultBool = NO }
    ),
    .hidesLabel = GGPPNoSidebarIdentityHidesLabel,
};
