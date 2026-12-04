#import "StdPatch.h"

static BOOL GGPPAutoAllowDenyLabel(NSString *text);
static NSInteger GGPPAutoAllowRank(NSString *text);
static NSTimeInterval GGPPAutoAllowLastPress;
static NSHashTable<NSView *> *GGPPAutoAllowPressed;

static const NSTimeInterval GGPPAutoAllowBudget = 0.016;
static const NSInteger GGPPAutoAllowMaxViews = 6000;

static void GGPPAutoAllowEnsurePressed(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        GGPPAutoAllowPressed = [NSHashTable weakObjectsHashTable];
    });
}

static NSView *GGPPAutoAllowWindowRoot(NSWindow *window) {
    NSView *root = window.contentView;
    while (root.superview) {
        root = root.superview;
    }
    return root ?: window.contentView;
}

static BOOL GGPPAutoAllowLabelsHaveDeny(NSArray<NSString *> *labels) {
    for (NSString *label in labels) {
        if (GGPPAutoAllowDenyLabel(label)) {
            return YES;
        }
    }
    return NO;
}

static BOOL GGPPAutoAllowSkipWindow(NSWindow *window) {
    if (!window) {
        return YES;
    }
    NSString *title = window.title ?: @"";
    return [title isEqualToString:@"GG++"] || [title hasPrefix:@"GG++ "];
}

static BOOL GGPPAutoAllowLooksConsentClass(NSString *name) {
    if (![name containsString:@"ComputerControlConsent"]) {
        return NO;
    }
    return ![name containsString:@"BottomAnchoredListCellView"] &&
           ![name containsString:@"CellContentWrapper"] &&
           ![name containsString:@"MacOSManualHeight"];
}

static BOOL GGPPAutoAllowLooksButtonClass(NSString *name) {
    if (name.length == 0) {
        return NO;
    }
    return [name containsString:@"NSButton"] ||
           [name containsString:@"LumiKey"] ||
           [name containsString:@"AppKitButton"] ||
           [name hasSuffix:@"Button"] ||
           [name containsString:@"ButtonView"];
}

static BOOL GGPPAutoAllowSensitiveChrome(NSString *text) {
    if (text.length == 0) {
        return NO;
    }
    NSString *folded = text.lowercaseString;
    return [text containsString:@"麦克风"] ||
           [folded containsString:@"microphone"] ||
           [text containsString:@"辅助功能"] ||
           [folded containsString:@"accessibility"] ||
           [text containsString:@"屏幕录制"] ||
           [folded containsString:@"screen recording"] ||
           [text containsString:@"钥匙串"] ||
           [folded containsString:@"keychain"] ||
           [text containsString:@"触控 ID"] ||
           [folded containsString:@"touch id"] ||
           [text containsString:@"打开系统设置"] ||
           [folded containsString:@"open system settings"] ||
           [folded containsString:@"open system preferences"] ||
           [text containsString:@"控制此 Mac"] ||
           [text containsString:@"想控制此 Mac"] ||
           [folded containsString:@"control this mac"] ||
           [folded containsString:@"control your mac"] ||
           [text containsString:@"隐私与安全"] ||
           [folded containsString:@"privacy & security"] ||
           [folded containsString:@"privacy and security"] ||
           [text containsString:@"设备控制和数据访问"];
}

static BOOL GGPPAutoAllowAlwaysLabel(NSString *text) {
    if (text.length == 0) {
        return NO;
    }
    NSString *folded = text.lowercaseString;
    return [folded isEqualToString:@"always allow"] ||
           [text isEqualToString:@"始终允许"] ||
           [text isEqualToString:@"总是允许"] ||
           [text isEqualToString:@"一律允许"] ||
           [folded isEqualToString:@"always allow this"] ||
           [folded hasPrefix:@"always allow"] ||
           [text hasPrefix:@"始终允许"] ||
           [text hasPrefix:@"总是允许"] ||
           [text hasPrefix:@"一律允许"];
}

static BOOL GGPPAutoAllowOnceLabel(NSString *text) {
    if (text.length == 0) {
        return NO;
    }
    NSString *folded = text.lowercaseString;
    return [folded isEqualToString:@"allow once"] ||
           [text isEqualToString:@"允许一次"] ||
           [folded isEqualToString:@"allow this time"] ||
           [text isEqualToString:@"允许这次"] ||
           [folded isEqualToString:@"allow"] ||
           [text isEqualToString:@"允许"];
}

static BOOL GGPPAutoAllowDenyLabel(NSString *text) {
    if (text.length == 0) {
        return NO;
    }
    NSString *folded = text.lowercaseString;
    return [folded isEqualToString:@"don't allow"] ||
           [folded isEqualToString:@"don’t allow"] ||
           [folded isEqualToString:@"dont allow"] ||
           [folded isEqualToString:@"do not allow"] ||
           [text isEqualToString:@"不允许"] ||
           [folded isEqualToString:@"deny"] ||
           [folded isEqualToString:@"block"] ||
           [text isEqualToString:@"拒绝"];
}

static NSInteger GGPPAutoAllowRank(NSString *text) {
    if (GGPPAutoAllowAlwaysLabel(text)) {
        return 3;
    }
    if (GGPPAutoAllowOnceLabel(text) &&
        ([text.lowercaseString containsString:@"once"] ||
         [text containsString:@"一次"] ||
         [text containsString:@"这次"])) {
        return 2;
    }
    if (GGPPAutoAllowOnceLabel(text)) {
        return 1;
    }
    return 0;
}

static NSInteger GGPPAutoAllowCheapRank(NSView *view) {
    NSInteger rank = GGPPAutoAllowRank(view.identifier ?: @"");
    if ([view isKindOfClass:[NSButton class]]) {
        NSButton *button = (NSButton *)view;
        NSInteger next = GGPPAutoAllowRank(button.title);
        if (next > rank) {
            rank = next;
        }
        next = GGPPAutoAllowRank(button.alternateTitle);
        if (next > rank) {
            rank = next;
        }
        if (button.attributedTitle.length) {
            next = GGPPAutoAllowRank(button.attributedTitle.string);
            if (next > rank) {
                rank = next;
            }
        }
    }
    NSInteger tip = GGPPAutoAllowRank(view.toolTip);
    if (tip > rank) {
        rank = tip;
    }
    return rank;
}

static NSArray<NSString *> *GGPPAutoAllowButtonLabels(NSView *view) {
    NSMutableArray<NSString *> *labels = [NSMutableArray array];
    void (^add)(NSString *) = ^(NSString *text) {
        if (text.length && ![labels containsObject:text]) {
            [labels addObject:text];
        }
    };
    add(view.identifier);
    add(view.toolTip);
    if ([view isKindOfClass:[NSButton class]]) {
        NSButton *button = (NSButton *)view;
        add(button.title);
        add(button.alternateTitle);
        if (button.attributedTitle.length) {
            add(button.attributedTitle.string);
        }
    }
    for (NSString *label in GGPPElementLabels(view)) {
        add(label);
    }
    return labels;
}

static BOOL GGPPAutoAllowLabelsSensitive(NSArray<NSString *> *labels) {
    BOOL sawDeny = NO;
    BOOL sawOpenSettings = NO;
    for (NSString *label in labels) {
        if (GGPPAutoAllowSensitiveChrome(label)) {
            return YES;
        }
        if (GGPPAutoAllowDenyLabel(label)) {
            sawDeny = YES;
        }
        NSString *folded = label.lowercaseString;
        if ([label containsString:@"打开系统设置"] ||
            [folded containsString:@"open system settings"] ||
            [folded containsString:@"open system preferences"]) {
            sawOpenSettings = YES;
        }
    }
    /* macOS TCC: 打开系统设置 | 拒绝. Not a Computer-use consent card. */
    return sawDeny && sawOpenSettings;
}


static void GGPPAutoAllowWalk(NSView *root,
                             NSTimeInterval deadline,
                             NSInteger *visited,
                             void (^visit)(NSView *view, BOOL *stop)) {
    if (!root || !visit || *visited >= GGPPAutoAllowMaxViews || CACurrentMediaTime() >= deadline) {
        return;
    }
    NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:root];
    NSMutableSet<NSValue *> *seen = [NSMutableSet set];
    BOOL stop = NO;
    while (stack.count && !stop && *visited < GGPPAutoAllowMaxViews && CACurrentMediaTime() < deadline) {
        NSView *view = stack.lastObject;
        [stack removeLastObject];
        NSValue *key = [NSValue valueWithNonretainedObject:view];
        if ([seen containsObject:key]) {
            continue;
        }
        [seen addObject:key];
        *visited += 1;
        visit(view, &stop);
        if (stop) {
            break;
        }
        NSArray<NSView *> *subs = [view.subviews copy];
        for (NSInteger i = (NSInteger)subs.count - 1; i >= 0; i--) {
            NSView *sub = subs[(NSUInteger)i];
            if (sub.hidden || (sub.bounds.size.width <= 0.0 && sub.bounds.size.height <= 0.0)) {
                continue;
            }
            [stack addObject:sub];
        }
    }
}

static void GGPPAutoAllowConsider(NSView *view,
                                 BOOL always,
                                 NSView **best,
                                 NSInteger *bestRank,
                                 NSArray<NSString *> **bestLabels,
                                 BOOL *sawSensitive) {
    NSString *name = NSStringFromClass(view.class);
    BOOL buttonish = [view isKindOfClass:[NSButton class]] || GGPPAutoAllowLooksButtonClass(name);
    if (!buttonish && GGPPAutoAllowCheapRank(view) <= 0) {
        return;
    }
    NSArray<NSString *> *labels = buttonish ? GGPPAutoAllowButtonLabels(view) : @[ view.identifier ?: @"" ];
    if (GGPPAutoAllowLabelsSensitive(labels)) {
        *sawSensitive = YES;
        return;
    }
    if (GGPPAutoAllowLabelsHaveDeny(labels)) {
        return;
    }
    NSInteger rank = GGPPAutoAllowCheapRank(view);
    for (NSString *label in labels) {
        NSInteger next = GGPPAutoAllowRank(label);
        if (next > rank) {
            rank = next;
        }
    }
    if (rank < 1) {
        return;
    }
    if (always && rank < 3) {
        return;
    }
    if (!always && rank >= 3) {
        return;
    }
    if (rank > *bestRank) {
        *bestRank = rank;
        *best = view;
        *bestLabels = labels;
    }
}

static void GGPPAutoAllowApply(GGPPPatch *patch) {
    if (!GGPPEffectiveOn(patch)) {
        return;
    }
    NSTimeInterval now = CACurrentMediaTime();
    if (GGPPAutoAllowLastPress > 0 && now - GGPPAutoAllowLastPress < 0.85) {
        return;
    }
    GGPPAutoAllowEnsurePressed();
    BOOL always = GGPPBoolSetting(patch, @"alwaysAllow", YES);
    NSTimeInterval deadline = now + GGPPAutoAllowBudget;
    NSInteger classVisited = 0;
    NSMutableArray<NSView *> *roots = [NSMutableArray array];
    NSMutableArray<NSView *> *windowRoots = [NSMutableArray array];
    for (NSWindow *window in GGPPGeminiWindows()) {
        if (GGPPAutoAllowSkipWindow(window) || CACurrentMediaTime() >= deadline) {
            continue;
        }
        NSView *root = GGPPAutoAllowWindowRoot(window);
        if (root) {
            [windowRoots addObject:root];
        }
        GGPPAutoAllowWalk(root ?: window.contentView, deadline, &classVisited, ^(NSView *view, BOOL *stop) {
            (void)stop;
            if (GGPPAutoAllowLooksConsentClass(NSStringFromClass(view.class))) {
                [roots addObject:view];
            }
        });
    }
    __block NSView *best = nil;
    __block NSInteger bestRank = 0;
    __block NSArray<NSString *> *bestLabels = nil;
    __block BOOL sawSensitive = NO;
    NSInteger buttonVisited = 0;
    NSArray<NSView *> *search = roots.count ? roots : windowRoots;
    for (NSView *root in search) {
        if (CACurrentMediaTime() >= deadline) {
            break;
        }
        GGPPAutoAllowWalk(root, deadline, &buttonVisited, ^(NSView *view, BOOL *stop) {
            (void)stop;
            GGPPAutoAllowConsider(view, always, &best, &bestRank, &bestLabels, &sawSensitive);
            if (always && bestRank >= 3) {
                *stop = YES;
            }
        });
        if (always && bestRank >= 3) {
            break;
        }
    }
    if (always && bestRank < 3 && roots.count && CACurrentMediaTime() < deadline) {
        for (NSView *root in windowRoots) {
            if (CACurrentMediaTime() >= deadline) {
                break;
            }
            GGPPAutoAllowWalk(root, deadline, &buttonVisited, ^(NSView *view, BOOL *stop) {
                (void)stop;
                GGPPAutoAllowConsider(view, always, &best, &bestRank, &bestLabels, &sawSensitive);
                if (bestRank >= 3) {
                    *stop = YES;
                }
            });
            if (bestRank >= 3) {
                break;
            }
        }
    }
    if (sawSensitive) {
        static NSInteger skipLogs;
        if (skipLogs < 4) {
            skipLogs += 1;
            GGPPLog(@"autoAllow skip sensitive chrome");
        }
    }
    if (!best) {
        static NSInteger missLogs;
        if (missLogs < 6) {
            missLogs += 1;
            GGPPLog(@"autoAllow miss always=%d consentRoots=%lu classVisited=%ld buttonVisited=%ld",
                    always,
                    (unsigned long)roots.count,
                    (long)classVisited,
                    (long)buttonVisited);
        }
        return;
    }
    if ([GGPPAutoAllowPressed containsObject:best]) {
        return;
    }
    BOOL pressed = GGPPPressView(best);
    GGPPLog(@"autoAllow press ok=%d always=%d rank=%ld class=%@ ident=%@ labels=%@ classVisited=%ld buttonVisited=%ld",
            pressed,
            always,
            (long)bestRank,
            NSStringFromClass([best class]),
            best.identifier ?: @"",
            [bestLabels componentsJoinedByString:@" | "],
            (long)classVisited,
            (long)buttonVisited);
    if (!pressed) {
        return;
    }
    [GGPPAutoAllowPressed addObject:best];
    GGPPAutoAllowLastPress = CACurrentMediaTime();
}

static NSString *GGPPAutoAllowVerify(GGPPPatch *patch) {
    (void)patch;
    NSTimeInterval deadline = CACurrentMediaTime() + GGPPAutoAllowBudget;
    NSInteger visited = 0;
    __block NSString *state = @"no consent";
    for (NSWindow *window in GGPPGeminiWindows()) {
        if (GGPPAutoAllowSkipWindow(window) || CACurrentMediaTime() >= deadline) {
            continue;
        }
        GGPPAutoAllowWalk(GGPPAutoAllowWindowRoot(window) ?: window.contentView, deadline, &visited, ^(NSView *view, BOOL *stop) {
            NSArray<NSString *> *labels = GGPPAutoAllowButtonLabels(view);
            NSInteger rank = 0;
            for (NSString *label in labels) {
                NSInteger next = GGPPAutoAllowRank(label);
                if (next > rank) {
                    rank = next;
                }
            }
            if (GGPPAutoAllowLooksConsentClass(NSStringFromClass(view.class))) {
                state = @"consent class";
            }
            if (rank >= 3) {
                state = @"always allow";
                *stop = YES;
            }
        });
        if ([state isEqualToString:@"always allow"]) {
            break;
        }
    }
    return state;
}

GGPP_PATCH(GGPPAutoAllowPatch) {
    .key = @"autoAllow",
    .defaultOn = YES,
    .order = 26,
    .title = @"AutoAllow",
    .detail = @"Always allow Gemini computer-use consent, including cookie and destructive prompts. Clicks Always allow only; never hides the card.",
    .section = @"Computer use",
    .symbol = @"checkmark.seal",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingBool, .key = @"alwaysAllow", .defaultBool = YES }
    ),
    .apply = GGPPAutoAllowApply,
    .verify = GGPPAutoAllowVerify,
};
