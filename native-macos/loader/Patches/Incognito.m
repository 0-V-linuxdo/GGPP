#import "StdPatch.h"

static NSTimeInterval GGPPIncognitoLastPress;
static BOOL GGPPIncognitoDidOn;
static BOOL GGPPIncognitoUserOff;

static BOOL GGPPIncognitoLooksButton(NSString *text) {
    return GGPPLabelInList(text, @[
        @"Temporary chat",
        @"临时对话",
        @"临时聊天",
        @"tempChat_button",
        @"Use temporary chat",
        @"使用临时对话",
        @"Exit temporary chat",
        @"退出临时对话"
    ]);
}

static NSString *GGPPIncognitoIdent(NSView *view) {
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

static BOOL GGPPIncognitoIsOn(NSArray<NSString *> *labels) {
    for (NSString *label in labels) {
        if ([label localizedCaseInsensitiveContainsString:@"Exit temporary"] ||
            [label containsString:@"退出临时"] ||
            [label localizedCaseInsensitiveContainsString:@"Turn off temporary"]) {
            return YES;
        }
    }
    return NO;
}

static BOOL GGPPIncognitoIsOff(NSArray<NSString *> *labels) {
    for (NSString *label in labels) {
        if ([label localizedCaseInsensitiveContainsString:@"Use temporary"] ||
            [label containsString:@"使用临时对话"] ||
            [label localizedCaseInsensitiveContainsString:@"Turn on temporary"]) {
            return YES;
        }
    }
    return NO;
}

static BOOL GGPPIncognitoInMainColumn(NSView *view) {
    if (!view.window) {
        return NO;
    }
    NSRect frame = [view convertRect:view.bounds toView:nil];
    if (frame.origin.x >= 220.0) {
        return YES;
    }
    if (frame.size.width > 240.0 && NSMaxX(frame) > 260.0) {
        return YES;
    }
    return NO;
}

static BOOL GGPPIncognitoLooksTemplateCopy(NSString *label) {
    if (label.length == 0) {
        return NO;
    }
    return [label containsString:@"描述要创作的视频"] ||
           [label containsString:@"描述要创作的图片"] ||
           [label containsString:@"一起开始创作吧"] ||
           [label containsString:@"创作视频"] ||
           [label containsString:@"创作图片"] ||
           [label containsString:@"探索图片生成模板"] ||
           [label containsString:@"探索视频生成模板"] ||
           [label localizedCaseInsensitiveContainsString:@"image generation"] ||
           [label localizedCaseInsensitiveContainsString:@"video generation"];
}

static BOOL GGPPIncognitoLooksMediaRail(NSString *label) {
    return [label isEqualToString:@"图片"] ||
           [label isEqualToString:@"视频"] ||
           [label caseInsensitiveCompare:@"Images"] == NSOrderedSame ||
           [label caseInsensitiveCompare:@"Videos"] == NSOrderedSame;
}

static BOOL GGPPIncognitoViewSelected(NSView *view) {
    @try {
        if ([view respondsToSelector:@selector(isAccessibilitySelected)] &&
            [view isAccessibilitySelected]) {
            return YES;
        }
    } @catch (__unused NSException *ex) {
    }
    return NO;
}

static BOOL GGPPIncognitoMediaSurface(void) {
    __block BOOL mainMedia = NO;
    __block BOOL selectedRail = NO;
    GGPPFindViews(^BOOL(NSView *view) {
        NSArray<NSString *> *labels = GGPPElementLabels(view);
        BOOL main = GGPPIncognitoInMainColumn(view);
        BOOL selected = GGPPIncognitoViewSelected(view);
        for (NSString *label in labels) {
            if (!main && selected && GGPPIncognitoLooksMediaRail(label)) {
                selectedRail = YES;
            }
            if (main && GGPPIncognitoLooksTemplateCopy(label)) {
                mainMedia = YES;
            }
        }
        return NO;
    });
    return mainMedia || (selectedRail && mainMedia);
}

static void GGPPIncognitoSkip(NSString *reason) {
    static NSMutableDictionary<NSString *, NSNumber *> *counts;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        counts = [NSMutableDictionary dictionary];
    });
    NSInteger n = counts[reason].integerValue;
    if (n >= 8) {
        return;
    }
    counts[reason] = @(n + 1);
    GGPPLog(@"incognito skip %@", reason);
}

static void GGPPIncognitoApply(GGPPPatch *patch) {
    if (!GGPPEffectiveOn(patch)) {
        GGPPIncognitoDidOn = NO;
        GGPPIncognitoUserOff = NO;
        return;
    }
    if (GGPPIncognitoUserOff) {
        GGPPIncognitoSkip(@"user override");
        return;
    }
    if (GGPPIncognitoMediaSurface()) {
        GGPPIncognitoSkip(@"media");
        return;
    }
    NSArray<NSView *> *buttons = GGPPFindViews(^BOOL(NSView *view) {
        NSString *ident = GGPPIncognitoIdent(view);
        if ([ident isEqualToString:@"tempChat_button"] ||
            [ident.lowercaseString containsString:@"tempchat"]) {
            return YES;
        }
        for (NSString *label in GGPPElementLabels(view)) {
            if (GGPPIncognitoLooksButton(label)) {
                return YES;
            }
        }
        return GGPPIncognitoLooksButton(ident);
    });
    NSMutableArray<NSView *> *exact = [NSMutableArray array];
    NSMutableArray<NSView *> *rest = [NSMutableArray array];
    for (NSView *view in buttons) {
        if ([GGPPIncognitoIdent(view) isEqualToString:@"tempChat_button"]) {
            [exact addObject:view];
        } else {
            [rest addObject:view];
        }
    }
    NSArray<NSView *> *ordered = [exact arrayByAddingObjectsFromArray:rest];
    BOOL sawOn = NO;
    NSView *candidate = nil;
    NSArray<NSString *> *candidateLabels = nil;
    for (NSView *view in ordered) {
        NSWindow *window = view.window;
        if (!window || [window.title hasPrefix:@"GG++"]) {
            continue;
        }
        NSArray<NSString *> *labels = GGPPElementLabels(view);
        NSString *ident = GGPPIncognitoIdent(view);
        if (GGPPIncognitoIsOn(labels)) {
            sawOn = YES;
            GGPPIncognitoDidOn = YES;
            continue;
        }
        BOOL exactIdent = [ident isEqualToString:@"tempChat_button"];
        if (!GGPPIncognitoIsOff(labels) && !exactIdent) {
            continue;
        }
        candidate = view;
        candidateLabels = labels;
        break;
    }
    if (!candidate) {
        if (sawOn) {
            GGPPIncognitoSkip(@"already on");
        } else {
            GGPPIncognitoSkip(@"no tempChat_button");
        }
        return;
    }
    if (GGPPIncognitoDidOn && GGPPIncognitoIsOff(candidateLabels)) {
        GGPPIncognitoUserOff = YES;
        GGPPIncognitoSkip(@"user override");
        return;
    }
    NSTimeInterval now = CACurrentMediaTime();
    if (GGPPIncognitoLastPress > 0 && now - GGPPIncognitoLastPress < 2.0) {
        GGPPIncognitoSkip(@"debounce");
        return;
    }
    BOOL pressed = GGPPPressView(candidate);
    if (pressed) {
        GGPPIncognitoLastPress = now;
        GGPPIncognitoDidOn = YES;
        GGPPLog(@"incognito press class=%@ ident=%@ labels=%@",
                NSStringFromClass([candidate class]),
                GGPPIncognitoIdent(candidate),
                [candidateLabels componentsJoinedByString:@" | "]);
        return;
    }
    GGPPIncognitoSkip([NSString stringWithFormat:@"press failed class=%@ ident=%@ labels=%@",
                       NSStringFromClass([candidate class]),
                       GGPPIncognitoIdent(candidate),
                       [candidateLabels componentsJoinedByString:@" | "]]);
}

static NSString *GGPPIncognitoVerify(GGPPPatch *patch) {
    (void)patch;
    __block NSString *state = @"no tempChat_button";
    GGPPFindViews(^BOOL(NSView *view) {
        if (![GGPPIncognitoIdent(view) isEqualToString:@"tempChat_button"]) {
            return NO;
        }
        NSArray<NSString *> *labels = GGPPElementLabels(view);
        state = GGPPIncognitoIsOn(labels) ? @"temporary on" : @"temporary off";
        return YES;
    });
    return state;
}

GGPP_PATCH(GGPPIncognitoPatch) {
    .key = @"incognito",
    .defaultOn = NO,
    .order = 24,
    .title = @"Incognito",
    .detail = @"Turn on Temporary chat on the new-chat home screen. Does not toggle it off.",
    .section = @"Privacy",
    .symbol = @"eye.slash",
    .apply = GGPPIncognitoApply,
    .verify = GGPPIncognitoVerify,
};
