#import "StdPatch.h"

static BOOL GGPPCleanerHidesLabel(NSString *label, NSString *role, NSString *ident) {
    (void)role;
    GGPPPatch *patch = GGPPPatchNamed(@"cleaner");
    if (!GGPPEffectiveOn(patch)) {
        return NO;
    }
    NSString *text = label.length ? label : ident;
    if (GGPPLabelInList(text, @[ @"New chat", @"新聊天", @"Send", @"发送", @"Use microphone", @"使用麦克风" ])) {
        return NO;
    }
    if (GGPPBoolSetting(patch, @"hideUpgrade", YES) &&
        GGPPLabelInList(text, @[ @"Upgrade", @"升级", @"upsell", @"Google AI plan" ])) {
        return YES;
    }
    if (GGPPBoolSetting(patch, @"hideGetApp", YES) &&
        GGPPLabelInList(text, @[ @"Get app", @"Get the app", @"获取应用" ])) {
        return YES;
    }
    if (GGPPBoolSetting(patch, @"hidePromoGreeting", YES) &&
        GGPPLabelInList(text, @[ @"Let's go", @"new-model-promo", @"promo greeting" ])) {
        return YES;
    }
    if (GGPPBoolSetting(patch, @"hideBanners", YES) &&
        GGPPLabelInList(text, @[ @"promo", @"banner", @"remy-access-restricted" ])) {
        return YES;
    }
    if (GGPPBoolSetting(patch, @"hideLockedModels", YES) &&
        GGPPLabelInList(text, @[ @"lock", @"upgrade gated" ])) {
        return YES;
    }
    if (GGPPBoolSetting(patch, @"hideDisclaimer", YES) &&
        GGPPLabelInList(text, @[
            @"Gemini is AI and can make mistakes",
            @"Gemini 是 AI",
            @"可能会出错",
            @"Gemini 是一款 AI",
            @"未必正确无误",
            @"Gemini isn’t human",
            @"Gemini isn't human",
            @"Gemini 并非真人"
        ])) {
        return YES;
    }
    return NO;
}


static BOOL GGPPCleanerOwnDisclaimer(NSView *view) {
    if (!view) {
        return NO;
    }
    NSString *ident = view.identifier ?: @"";
    for (NSString *label in GGPPElementLabels(view)) {
        if (GGPPCleanerHidesLabel(label, @"", ident) &&
            GGPPLabelInList(label, @[
                @"Gemini is AI and can make mistakes",
                @"Gemini 是 AI",
                @"可能会出错",
                @"Gemini 是一款 AI",
                @"未必正确无误",
                @"Gemini isn’t human",
                @"Gemini isn't human",
                @"Gemini 并非真人"
            ])) {
            return YES;
        }
    }
    return GGPPCleanerHidesLabel(ident, @"", ident) &&
           GGPPLabelInList(ident, @[ @"未必正确无误", @"Gemini 是一款 AI" ]);
}

static BOOL GGPPCleanerIsMessageBody(NSView *view) {
    NSString *name = NSStringFromClass(view.class);
    return [name containsString:@"LinkAccessibleTextView"] ||
           [name containsString:@"AccessibleMarkdown"] ||
           [name containsString:@"UnifiedMessageTextView"];
}

static NSView *GGPPCleanerDisclaimerHost(NSView *start) {
    NSView *current = start;
    for (NSInteger hop = 0; hop < 8 && current; hop++, current = current.superview) {
        NSString *name = NSStringFromClass(current.class);
        CGFloat height = current.bounds.size.height;
        CGFloat width = current.bounds.size.width;
        if (GGPPViewIsComposerBranch(current) || GGPPViewContainsComposer(current)) {
            continue;
        }
        BOOL classOk = [name containsString:@"ChatFooter"];
        if (classOk && height >= 12.0 && height <= 36.0 && width >= 80.0) {
            return current;
        }
    }
    return nil;
}

static void GGPPCleanerApply(GGPPPatch *patch) {
    if (!GGPPEffectiveOn(patch) || !GGPPBoolSetting(patch, @"hideDisclaimer", YES)) {
        return;
    }
    static NSTimeInterval lastPeriodicAt;
    NSTimeInterval now = CACurrentMediaTime();
    if (GGPPIsPeriodicApply() && lastPeriodicAt > 0.0 && (now - lastPeriodicAt) < 4.0) {
        return;
    }
    lastPeriodicAt = now;
    GGPPBeginWorkBudget();
    NSArray<NSView *> *views = GGPPFindViews(^BOOL(NSView *view) {
        if (!view || [view.identifier hasPrefix:@"GGPP."] || GGPPIsWebContent(view)) {
            return NO;
        }
        NSSize size = view.bounds.size;
        if (size.height < 8.0 || size.height > 110.0 || size.width < 80.0 || size.width > 900.0) {
            return NO;
        }
        if (!GGPPCleanerOwnDisclaimer(view)) {
            return NO;
        }
        if (GGPPCleanerIsMessageBody(view) && size.height > 36.0) {
            return NO;
        }
        return YES;
    });
    static NSInteger logs;
    for (NSView *view in views) {
        NSView *target = GGPPCleanerDisclaimerHost(view) ?: view;
        if (GGPPViewIsComposerBranch(target) || GGPPViewContainsComposer(target) ||
            target.bounds.size.height > 36.0) {
            if (view.bounds.size.height <= 36.0 &&
                !GGPPViewIsComposerBranch(view) &&
                !GGPPViewContainsComposer(view)) {
                target = view;
            } else {
                continue;
            }
        }
        if (GGPPCleanerIsMessageBody(target) && !GGPPCleanerOwnDisclaimer(target)) {
            continue;
        }
        GGPPHideView(target);
        if (logs < 8) {
            logs += 1;
            GGPPLog(@"cleaner disclaimer hide %@ bounds=%@",
                    NSStringFromClass(target.class),
                    NSStringFromRect(target.bounds));
        }
    }
}

GGPP_PATCH(GGPPCleanerPatch) {
    .key = @"cleaner",
    .defaultOn = YES,
    .order = 21,
    .title = @"Cleaner",
    .detail = @"Hide upgrade prompts, Get app, promo banners and the composer disclaimer.",
    .section = @"Declutter",
    .symbol = @"paintbrush",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingBool, .key = @"hideUpgrade", .defaultBool = YES },
        { .kind = GGPPSettingBool, .key = @"hidePromoGreeting", .defaultBool = YES },
        { .kind = GGPPSettingBool, .key = @"hideGetApp", .defaultBool = YES },
        { .kind = GGPPSettingBool, .key = @"hideBanners", .defaultBool = YES },
        { .kind = GGPPSettingBool, .key = @"hideLockedModels", .defaultBool = YES },
        { .kind = GGPPSettingBool, .key = @"hideDisclaimer", .defaultBool = YES }
    ),
    .hidesLabel = GGPPCleanerHidesLabel,
    .apply = GGPPCleanerApply,
};
