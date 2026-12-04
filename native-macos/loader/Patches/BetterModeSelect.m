#import "StdPatch.h"

static id GGPPModeKeyMonitor;

static NSString *GGPPModeIdent(NSView *view) {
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

static BOOL GGPPModeLooksButton(NSView *view) {
    @try {
        if ([view respondsToSelector:@selector(accessibilityRole)]) {
            id role = [view accessibilityRole];
            if ([role isEqual:@"AXButton"] ||
                [role isEqual:@"AXPopUpButton"] ||
                [role isEqual:@"AXMenuButton"]) {
                return YES;
            }
        }
    } @catch (__unused NSException *ex) {
    }
    return NO;
}

static NSView *GGPPModePicker(void) {
    NSView *cached = GGPPModelView(GGPPFrontGeminiWindow());
    if (cached) {
        return cached;
    }
    NSArray<NSView *> *views = GGPPFindViews(^BOOL(NSView *view) {
        if ([view.identifier isEqualToString:@"tab_stop_model_selector"]) {
            return YES;
        }
        @try {
            if ([view respondsToSelector:@selector(accessibilityIdentifier)] &&
                [[view accessibilityIdentifier] isEqualToString:@"tab_stop_model_selector"]) {
                return YES;
            }
        } @catch (__unused NSException *ex) {
        }
        return NO;
    });
    return views.firstObject;
}

static BOOL GGPPModePressPicker(NSView *picker) {
    BOOL ok = GGPPPressView(picker);
    GGPPLog(@"betterModeSelect open picker ok=%d class=%@ ident=%@ frame=%@",
            ok,
            NSStringFromClass([picker class]),
            GGPPModeIdent(picker),
            NSStringFromRect(picker.frame));
    if (ok) {
        return YES;
    }
    for (NSView *sub in picker.subviews) {
        if (!GGPPModeLooksButton(sub)) {
            continue;
        }
        ok = GGPPPressView(sub);
        GGPPLog(@"betterModeSelect open picker ok=%d class=%@ ident=%@ frame=%@",
                ok,
                NSStringFromClass([sub class]),
                GGPPModeIdent(sub),
                NSStringFromRect(sub.frame));
        if (ok) {
            return YES;
        }
    }
    return NO;
}

static void GGPPBetterModeSelectInstall(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        GGPPModeKeyMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown
                                                                   handler:^NSEvent *(NSEvent *event) {
            if (!GGPPEffectiveOn(GGPPPatchNamed(@"betterModeSelect")) || event.isARepeat) {
                return event;
            }
            NSWindow *key = [NSApp keyWindow];
            NSString *title = key.title ?: @"";
            if ([title isEqualToString:@"GG++"] || [title hasPrefix:@"GG++ "]) {
                return event;
            }
            NSEventModifierFlags mods = event.modifierFlags & NSEventModifierFlagDeviceIndependentFlagsMask;
            BOOL control = (mods & NSEventModifierFlagControl) != 0;
            BOOL command = (mods & NSEventModifierFlagCommand) != 0;
            BOOL option = (mods & NSEventModifierFlagOption) != 0;
            NSString *chars = event.charactersIgnoringModifiers.lowercaseString ?: @"";
            BOOL isM = event.keyCode == 46 || [chars isEqualToString:@"m"];
            if (!control || command || option || !isM) {
                return event;
            }
            NSView *picker = GGPPModePicker();
            if (!picker) {
                GGPPLog(@"betterModeSelect no picker");
                return nil;
            }
            GGPPModePressPicker(picker);
            return nil;
        }];
    });
}

static NSString *GGPPBetterModeSelectVerify(GGPPPatch *patch) {
    (void)patch;
    NSView *picker = GGPPModePicker();
    return picker ? [NSString stringWithFormat:@"picker %@", NSStringFromClass([picker class])]
                  : @"no model picker";
}

GGPP_PATCH(GGPPBetterModeSelectPatch) {
    .key = @"betterModeSelect",
    .defaultOn = YES,
    .order = 12,
    .title = @"BetterModeSelect",
    .detail = @"Control+M opens Gemini's own model picker. Does not draw chips.",
    .section = @"Composer",
    .symbol = @"switch.2",
    .install = GGPPBetterModeSelectInstall,
    .verify = GGPPBetterModeSelectVerify,
};
