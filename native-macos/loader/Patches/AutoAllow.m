#import "StdPatch.h"

static NSTimeInterval GGPPAutoAllowLastPress;
static NSMapTable<id, NSNumber *> *GGPPAutoAllowPressTimes;

static const NSTimeInterval GGPPAutoAllowBudget = 0.020;
static const NSTimeInterval GGPPAutoAllowElementCooldown = 3.0;
static const NSInteger GGPPAutoAllowMaxViews = 6000;

static void GGPPAutoAllowEnsurePressTimes(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        GGPPAutoAllowPressTimes = [NSMapTable weakToStrongObjectsMapTable];
    });
}

static NSString *GGPPAutoAllowTrim(NSString *text) {
    if (![text isKindOfClass:[NSString class]] || text.length == 0) {
        return @"";
    }
    return [text stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
}

static BOOL GGPPAutoAllowSkipWindow(NSWindow *window) {
    if (!window || !window.isVisible) {
        return YES;
    }
    NSRect frame = window.frame;
    if (frame.size.width < 120.0 || frame.size.height < 60.0) {
        return YES;
    }
    NSString *title = window.title ?: @"";
    if ([title isEqualToString:@"GG++"] || [title hasPrefix:@"GG++ "]) {
        return YES;
    }
    if ([title isEqualToString:@"Settings"] ||
        [title isEqualToString:@"设置"] ||
        [title isEqualToString:@"Preferences"] ||
        [title containsString:@"System Settings"] ||
        [title containsString:@"系统设置"]) {
        return YES;
    }
    return NO;
}

static NSArray<NSWindow *> *GGPPAutoAllowOrderedWindows(void) {
    NSMutableArray<NSWindow *> *sheets = [NSMutableArray array];
    NSMutableArray<NSWindow *> *keyOrMain = [NSMutableArray array];
    NSMutableArray<NSWindow *> *panels = [NSMutableArray array];
    NSMutableArray<NSWindow *> *others = [NSMutableArray array];
    NSMutableSet<NSValue *> *seen = [NSMutableSet set];

    void (^classify)(NSWindow *, BOOL) = ^(NSWindow *win, BOOL isSheet) {
        if (GGPPAutoAllowSkipWindow(win)) {
            return;
        }
        NSValue *key = [NSValue valueWithNonretainedObject:win];
        if ([seen containsObject:key]) {
            return;
        }
        [seen addObject:key];
        if (isSheet) {
            [sheets addObject:win];
        } else if (win.isKeyWindow || win.isMainWindow) {
            [keyOrMain addObject:win];
        } else if ([win isKindOfClass:[NSPanel class]]) {
            [panels addObject:win];
        } else {
            [others addObject:win];
        }
    };

    for (NSWindow *window in GGPPGeminiWindows()) {
        if ([window respondsToSelector:@selector(attachedSheet)] && window.attachedSheet) {
            classify(window.attachedSheet, YES);
        }
        classify(window, NO);
    }

    NSMutableArray<NSWindow *> *ordered = [NSMutableArray arrayWithCapacity:seen.count];
    [ordered addObjectsFromArray:sheets];
    [ordered addObjectsFromArray:keyOrMain];
    [ordered addObjectsFromArray:panels];
    [ordered addObjectsFromArray:others];
    return ordered;
}

BOOL GGPPAutoAllowLooksConsentClass(NSString *name) {
    if (name.length == 0) {
        return NO;
    }
    if ([name containsString:@"BottomAnchoredListCellView"] ||
        [name containsString:@"CellContentWrapper"] ||
        [name containsString:@"MacOSManualHeight"]) {
        return NO;
    }
    return [name containsString:@"ComputerControlConsent"] ||
           [name containsString:@"InlineConfirmation"] ||
           [name containsString:@"AgentBrowserCard"] ||
           [name containsString:@"ToolConsent"] ||
           [name containsString:@"McpConsent"];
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

static BOOL GGPPAutoAllowStrongSensitiveChrome(NSString *text) {
    NSString *trimmed = GGPPAutoAllowTrim(text);
    if (trimmed.length == 0) {
        return NO;
    }
    NSString *folded = trimmed.lowercaseString;
    return [trimmed containsString:@"钥匙串"] ||
           [folded containsString:@"keychain"] ||
           [trimmed containsString:@"触控 ID"] ||
           [folded containsString:@"touch id"] ||
           [trimmed containsString:@"打开系统设置"] ||
           [folded containsString:@"open system settings"] ||
           [folded containsString:@"open system preferences"] ||
           [trimmed containsString:@"控制此 Mac"] ||
           [trimmed containsString:@"想控制此 Mac"] ||
           [folded containsString:@"control this mac"] ||
           [folded containsString:@"control your mac"] ||
           [trimmed containsString:@"隐私与安全"] ||
           [folded containsString:@"privacy & security"] ||
           [folded containsString:@"privacy and security"] ||
           [trimmed containsString:@"设备控制和数据访问"];
}

BOOL GGPPAutoAllowSensitiveChrome(NSString *text) {
    NSString *trimmed = GGPPAutoAllowTrim(text);
    if (trimmed.length == 0) {
        return NO;
    }
    if (GGPPAutoAllowStrongSensitiveChrome(trimmed)) {
        return YES;
    }
    NSString *folded = trimmed.lowercaseString;
    return [trimmed containsString:@"麦克风"] ||
           [folded containsString:@"microphone"] ||
           [trimmed containsString:@"辅助功能"] ||
           [folded containsString:@"accessibility"] ||
           [trimmed containsString:@"屏幕录制"] ||
           [folded containsString:@"screen recording"];
}

static BOOL GGPPAutoAllowIsOpenSettingsLabel(NSString *text) {
    NSString *trimmed = GGPPAutoAllowTrim(text);
    if (trimmed.length == 0) {
        return NO;
    }
    NSString *folded = trimmed.lowercaseString;
    return [trimmed containsString:@"打开系统设置"] ||
           [folded containsString:@"open system settings"] ||
           [folded containsString:@"open system preferences"];
}

static BOOL GGPPAutoAllowAlwaysLabel(NSString *text) {
    NSString *trimmed = GGPPAutoAllowTrim(text);
    if (trimmed.length == 0 || trimmed.length > 48 ||
        [trimmed hasSuffix:@"?"] || [trimmed hasSuffix:@"？"]) {
        return NO;
    }
    NSString *folded = trimmed.lowercaseString;
    return [folded isEqualToString:@"always allow"] ||
           [trimmed isEqualToString:@"始终允许"] ||
           [trimmed isEqualToString:@"总是允许"] ||
           [trimmed isEqualToString:@"一律允许"] ||
           [folded isEqualToString:@"always allow this"] ||
           [folded hasPrefix:@"always allow"] ||
           [trimmed hasPrefix:@"始终允许"] ||
           [trimmed hasPrefix:@"总是允许"] ||
           [trimmed hasPrefix:@"一律允许"];
}

static BOOL GGPPAutoAllowOnceLabel(NSString *text) {
    NSString *trimmed = GGPPAutoAllowTrim(text);
    if (trimmed.length == 0 || trimmed.length > 48) {
        return NO;
    }
    NSString *folded = trimmed.lowercaseString;
    return [folded isEqualToString:@"allow once"] ||
           [trimmed isEqualToString:@"允许一次"] ||
           [folded isEqualToString:@"allow this time"] ||
           [trimmed isEqualToString:@"允许这次"] ||
           [folded isEqualToString:@"allow"] ||
           [trimmed isEqualToString:@"允许"];
}

static BOOL GGPPAutoAllowDenyLabel(NSString *text) {
    NSString *trimmed = GGPPAutoAllowTrim(text);
    if (trimmed.length == 0) {
        return NO;
    }
    NSString *folded = trimmed.lowercaseString;
    return [folded isEqualToString:@"don't allow"] ||
           [folded isEqualToString:@"don’t allow"] ||
           [folded isEqualToString:@"dont allow"] ||
           [folded isEqualToString:@"do not allow"] ||
           [trimmed isEqualToString:@"不允许"] ||
           [folded isEqualToString:@"deny"] ||
           [folded isEqualToString:@"block"] ||
           [trimmed isEqualToString:@"拒绝"];
}

static BOOL GGPPAutoAllowCancelOrDenyLabel(NSString *text) {
    NSString *trimmed = GGPPAutoAllowTrim(text);
    if (trimmed.length == 0) {
        return NO;
    }
    if (GGPPAutoAllowDenyLabel(trimmed)) {
        return YES;
    }
    NSString *folded = trimmed.lowercaseString;
    return [folded isEqualToString:@"cancel"] ||
           [trimmed isEqualToString:@"取消"] ||
           [folded isEqualToString:@"not now"] ||
           [trimmed isEqualToString:@"以后再说"] ||
           [folded isEqualToString:@"no thanks"] ||
           [trimmed isEqualToString:@"不用了"] ||
           [folded isEqualToString:@"reject"] ||
           [folded isEqualToString:@"decline"];
}

NSInteger GGPPAutoAllowRank(NSString *text) {
    NSString *trimmed = GGPPAutoAllowTrim(text);
    if (trimmed.length == 0) {
        return 0;
    }
    if (GGPPAutoAllowAlwaysLabel(trimmed)) {
        return 3;
    }
    if (GGPPAutoAllowOnceLabel(trimmed) &&
        ([trimmed.lowercaseString containsString:@"once"] ||
         [trimmed.lowercaseString containsString:@"this time"] ||
         [trimmed containsString:@"一次"] ||
         [trimmed containsString:@"这次"])) {
        return 2;
    }
    if (GGPPAutoAllowOnceLabel(trimmed)) {
        return 1;
    }
    return 0;
}

static BOOL GGPPAutoAllowLabelsHaveCancelOrDeny(NSArray<NSString *> *labels) {
    for (NSString *label in labels) {
        if (GGPPAutoAllowCancelOrDenyLabel(label)) {
            return YES;
        }
    }
    return NO;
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
        if (GGPPAutoAllowIsOpenSettingsLabel(label)) {
            sawOpenSettings = YES;
        }
    }
    /* macOS TCC: 打开系统设置 | 拒绝. Not a Computer-use consent card. */
    return sawDeny && sawOpenSettings;
}

NSInteger GGPPAutoAllowSelectBestIndex(NSArray<NSDictionary *> *candidates,
                                       BOOL always,
                                       BOOL inConsentContainer,
                                       BOOL hasDenyOrCancelSibling,
                                       BOOL hasSensitiveChrome) {
    if (hasSensitiveChrome || candidates.count == 0) {
        return NSNotFound;
    }
    NSInteger bestIdx = NSNotFound;
    NSInteger bestRank = 0;
    for (NSUInteger i = 0; i < candidates.count; i++) {
        NSDictionary *cand = candidates[i];
        NSArray<NSString *> *labels = cand[@"labels"];
        if (GGPPAutoAllowLabelsSensitive(labels) || GGPPAutoAllowLabelsHaveCancelOrDeny(labels)) {
            continue;
        }
        NSInteger rank = [cand[@"rank"] integerValue];
        if (rank < 1 && labels.count > 0) {
            for (NSString *label in labels) {
                NSInteger next = GGPPAutoAllowRank(label);
                if (next > rank) {
                    rank = next;
                }
            }
        }
        if (rank < 1) {
            continue;
        }
        if (!always && rank >= 3) {
            continue;
        }
        BOOL candInConsent = inConsentContainer || [cand[@"inConsent"] boolValue];
        if (rank == 1 && !(candInConsent || hasDenyOrCancelSibling)) {
            continue;
        }
        if (rank > bestRank) {
            bestRank = rank;
            bestIdx = (NSInteger)i;
        }
    }
    return bestIdx;
}

static NSArray<NSString *> *GGPPAutoAllowElementLabels(id element) {
    NSMutableArray<NSString *> *labels = [NSMutableArray array];
    void (^add)(id) = ^(id raw) {
        if (![raw isKindOfClass:[NSString class]]) {
            return;
        }
        NSString *text = GGPPAutoAllowTrim((NSString *)raw);
        if (text.length > 0 && ![labels containsObject:text]) {
            [labels addObject:text];
        }
    };

    if ([element isKindOfClass:[NSView class]]) {
        NSView *view = (NSView *)element;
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

    /* SwiftUI.AccessibilityNode SIGSEGVs inside GGPPElementLabels — query AX properties directly. */
    @try {
        if ([element respondsToSelector:@selector(accessibilityIdentifier)]) {
            add([element accessibilityIdentifier]);
        }
        if ([element respondsToSelector:@selector(accessibilityTitle)]) {
            add([element accessibilityTitle]);
        }
        if ([element respondsToSelector:@selector(accessibilityLabel)]) {
            add([element accessibilityLabel]);
        }
        if ([element respondsToSelector:@selector(accessibilityRoleDescription)]) {
            add([element accessibilityRoleDescription]);
        }
        if ([element respondsToSelector:@selector(accessibilityValue)]) {
            add([element accessibilityValue]);
        }
    } @catch (__unused NSException *ex) {
    }
    return labels;
}

static BOOL GGPPAutoAllowIsEnabledElement(id element) {
    if ([element isKindOfClass:[NSView class]]) {
        NSView *view = (NSView *)element;
        if (view.hiddenOrHasHiddenAncestor || view.alphaValue <= 0.05) {
            return NO;
        }
        NSRect vis = view.visibleRect;
        if (NSIsEmptyRect(vis) || vis.size.width <= 1.0 || vis.size.height <= 1.0) {
            return NO;
        }
        if ([view isKindOfClass:[NSControl class]]) {
            return [(NSControl *)view isEnabled];
        }
        return YES;
    }
    @try {
        if ([element respondsToSelector:@selector(isAccessibilityEnabled)] &&
            ![element isAccessibilityEnabled]) {
            return NO;
        }
        if ([element respondsToSelector:@selector(accessibilityFrame)]) {
            NSRect f = [element accessibilityFrame];
            if (f.size.width <= 0.5 || f.size.height <= 0.5) {
                return NO;
            }
        }
    } @catch (__unused NSException *ex) {
    }
    return YES;
}

static BOOL GGPPAutoAllowIsButtonElement(id element) {
    if (!element) {
        return NO;
    }
    if ([element isKindOfClass:[NSButton class]]) {
        return YES;
    }
    NSString *name = NSStringFromClass([element class]);
    if (GGPPAutoAllowLooksButtonClass(name)) {
        return YES;
    }
    @try {
        if ([element respondsToSelector:@selector(accessibilityRole)]) {
            id role = [element accessibilityRole];
            if ([role isEqual:@"AXButton"]) {
                return YES;
            }
        }
    } @catch (__unused NSException *ex) {
    }
    return NO;
}

static BOOL GGPPAutoAllowIsTranscriptScroller(id element) {
    if (![element isKindOfClass:[NSScrollView class]]) {
        return NO;
    }
    NSScrollView *sv = (NSScrollView *)element;
    NSView *doc = sv.documentView;
    NSString *docCls = doc ? NSStringFromClass(doc.class) : @"";
    if ([docCls containsString:@"BottomAnchored"] || [docCls containsString:@"Transcript"]) {
        return YES;
    }
    return sv.bounds.size.width >= 360.0 && sv.bounds.size.height >= 260.0;
}

static NSArray *GGPPAutoAllowChildrenOf(id element) {
    NSMutableArray *children = [NSMutableArray array];
    NSMutableSet<NSValue *> *seen = [NSMutableSet set];
    void (^add)(id) = ^(id child) {
        if (!child) {
            return;
        }
        if ([child isKindOfClass:[NSView class]]) {
            NSView *v = (NSView *)child;
            if (v.hidden || (v.bounds.size.width <= 0.0 && v.bounds.size.height <= 0.0)) {
                return;
            }
        }
        NSValue *key = [NSValue valueWithNonretainedObject:child];
        if ([seen containsObject:key]) {
            return;
        }
        [seen addObject:key];
        [children addObject:child];
    };

    if ([element isKindOfClass:[NSView class]]) {
        NSArray<NSView *> *subs = [((NSView *)element).subviews copy];
        for (NSView *sub in subs) {
            add(sub);
        }
    }
    @try {
        if ([element respondsToSelector:@selector(accessibilityChildren)]) {
            NSArray *ax = [element accessibilityChildren];
            if ([ax isKindOfClass:[NSArray class]]) {
                for (id child in ax) {
                    add(child);
                }
            }
        }
        if ([element respondsToSelector:@selector(accessibilityVisibleChildren)]) {
            NSArray *ax = [element accessibilityVisibleChildren];
            if ([ax isKindOfClass:[NSArray class]]) {
                for (id child in ax) {
                    add(child);
                }
            }
        }
    } @catch (__unused NSException *ex) {
    }
    return children;
}

typedef struct {
    BOOL inConsent;
    BOOL inTranscript;
} GGPPAutoAllowWalkFlags;

static void GGPPAutoAllowWalkElement(id root,
                                     BOOL startInConsent,
                                     BOOL startInTranscript,
                                     NSTimeInterval deadline,
                                     NSInteger *visited,
                                     void (^visit)(id element, BOOL inConsent, BOOL inTranscript, BOOL *stop)) {
    if (!root || !visit || *visited >= GGPPAutoAllowMaxViews || CACurrentMediaTime() >= deadline) {
        return;
    }
    NSMutableArray *stack = [NSMutableArray arrayWithObject:root];
    NSMutableArray<NSValue *> *flagStack = [NSMutableArray array];
    GGPPAutoAllowWalkFlags initialFlags = { startInConsent, startInTranscript };
    [flagStack addObject:[NSValue valueWithBytes:&initialFlags objCType:@encode(GGPPAutoAllowWalkFlags)]];
    NSMutableSet<NSValue *> *seen = [NSMutableSet set];
    BOOL stop = NO;

    while (stack.count && !stop && *visited < GGPPAutoAllowMaxViews && CACurrentMediaTime() < deadline) {
        id element = stack.lastObject;
        [stack removeLastObject];
        GGPPAutoAllowWalkFlags flags = { NO, NO };
        [flagStack.lastObject getValue:&flags];
        [flagStack removeLastObject];

        NSValue *key = [NSValue valueWithNonretainedObject:element];
        if ([seen containsObject:key]) {
            continue;
        }
        [seen addObject:key];
        *visited += 1;

        NSString *clsName = NSStringFromClass([element class]);
        BOOL nextInConsent = flags.inConsent || GGPPAutoAllowLooksConsentClass(clsName);
        BOOL nextInTranscript = flags.inTranscript || GGPPAutoAllowIsTranscriptScroller(element);

        visit(element, nextInConsent, nextInTranscript, &stop);
        if (stop) {
            break;
        }
        NSArray *children = GGPPAutoAllowChildrenOf(element);
        GGPPAutoAllowWalkFlags childFlags = { nextInConsent, nextInTranscript };
        NSValue *childFlagVal = [NSValue valueWithBytes:&childFlags objCType:@encode(GGPPAutoAllowWalkFlags)];
        for (NSInteger i = (NSInteger)children.count - 1; i >= 0; i--) {
            [stack addObject:children[(NSUInteger)i]];
            [flagStack addObject:childFlagVal];
        }
    }
}

static BOOL GGPPAutoAllowIsComposerElement(id element) {
    if ([element isKindOfClass:[NSView class]]) {
        NSView *v = (NSView *)element;
        if (GGPPViewIsComposerBranch(v)) {
            return YES;
        }
        NSString *vid = v.identifier ?: @"";
        if ([vid containsString:@"mic_button"] || [vid containsString:@"tab_stop_input_chip_"]) {
            return YES;
        }
    }
    @try {
        if ([element respondsToSelector:@selector(accessibilityIdentifier)]) {
            NSString *aid = [element accessibilityIdentifier] ?: @"";
            if ([aid containsString:@"mic_button"] || [aid containsString:@"tab_stop_input_chip_"]) {
                return YES;
            }
        }
    } @catch (__unused NSException *ex) {
    }
    return NO;
}

static void GGPPAutoAllowScanRoot(id root,
                                  BOOL assumeInConsent,
                                  BOOL assumeInTranscript,
                                  BOOL isSheetOrPanel,
                                  BOOL always,
                                  NSTimeInterval deadline,
                                  NSInteger *visited,
                                  NSMutableArray *candidateElements,
                                  NSMutableArray<NSDictionary *> *candidateInfos,
                                  BOOL *sawSensitiveOut,
                                  NSString * __autoreleasing *sensitiveReasonOut,
                                  BOOL *sawDenyOrCancelOut,
                                  NSMutableArray *discoveredConsentRoots) {
    __block BOOL sawSensitive = NO;
    __block NSString *sensitiveReason = nil;
    __block BOOL sawDeny = NO;
    __block BOOL sawOpenSettings = NO;
    __block NSString *openSettingsReason = nil;
    __block BOOL sawDenyOrCancel = NO;

    GGPPAutoAllowWalkElement(root, assumeInConsent, assumeInTranscript, deadline, visited,
                             ^(id element, BOOL inConsent, BOOL inTranscript, BOOL *stop) {
        (void)stop;
        NSString *clsName = NSStringFromClass([element class]);
        if (!assumeInConsent && discoveredConsentRoots && GGPPAutoAllowLooksConsentClass(clsName)) {
            [discoveredConsentRoots addObject:element];
        }

        BOOL isBtn = GGPPAutoAllowIsButtonElement(element);
        BOOL isComposer = !inConsent && GGPPAutoAllowIsComposerElement(element);
        NSArray<NSString *> *labels = GGPPAutoAllowElementLabels(element);
        if (labels.count > 0) {
            BOOL checkWeakSensitive = inConsent || isSheetOrPanel;
            BOOL checkStrongSensitive = checkWeakSensitive || (!inTranscript && !isComposer) || (isBtn && !isComposer);
            for (NSString *label in labels) {
                BOOL hitSensitive = checkWeakSensitive
                    ? GGPPAutoAllowSensitiveChrome(label)
                    : (checkStrongSensitive && GGPPAutoAllowStrongSensitiveChrome(label));
                if (hitSensitive) {
                    sawSensitive = YES;
                    if (!sensitiveReason) {
                        sensitiveReason = [NSString stringWithFormat:@"%@:%@", clsName, label];
                    }
                }
                if ((checkWeakSensitive || checkStrongSensitive) && GGPPAutoAllowIsOpenSettingsLabel(label)) {
                    sawOpenSettings = YES;
                    if (!openSettingsReason) {
                        openSettingsReason = [NSString stringWithFormat:@"%@:%@", clsName, label];
                    }
                }
                if (GGPPAutoAllowDenyLabel(label)) {
                    sawDeny = YES;
                }
                if (GGPPAutoAllowCancelOrDenyLabel(label)) {
                    sawDenyOrCancel = YES;
                }
            }
        }

        if (!isBtn || !GGPPAutoAllowIsEnabledElement(element)) {
            return;
        }
        NSInteger maxRank = 0;
        for (NSString *label in labels) {
            NSInteger r = GGPPAutoAllowRank(label);
            if (r > maxRank) {
                maxRank = r;
            }
        }
        if (maxRank < 1) {
            return;
        }
        if (!always && maxRank >= 3) {
            return;
        }
        [candidateElements addObject:element];
        [candidateInfos addObject:@{
            @"labels": labels ?: @[],
            @"rank": @(maxRank),
            @"inConsent": @(inConsent)
        }];
    });

    if (sawDeny && sawOpenSettings) {
        sawSensitive = YES;
        if (!sensitiveReason) {
            sensitiveReason = openSettingsReason ?: @"tcc:deny+openSettings";
        }
    }
    if (sawSensitiveOut) {
        *sawSensitiveOut = sawSensitive;
    }
    if (sensitiveReasonOut) {
        *sensitiveReasonOut = sensitiveReason;
    }
    if (sawDenyOrCancelOut) {
        *sawDenyOrCancelOut = sawDenyOrCancel;
    }
}

static BOOL GGPPAutoAllowRecentlyPressed(id element, NSTimeInterval now) {
    NSNumber *ts = [GGPPAutoAllowPressTimes objectForKey:element];
    return ts && (now - ts.doubleValue) < GGPPAutoAllowElementCooldown;
}

static void GGPPAutoAllowApply(GGPPPatch *patch) {
    if (!GGPPEffectiveOn(patch)) {
        return;
    }
    NSTimeInterval now = CACurrentMediaTime();
    if (GGPPAutoAllowLastPress > 0 && now - GGPPAutoAllowLastPress < 0.85) {
        return;
    }
    GGPPAutoAllowEnsurePressTimes();
    BOOL always = GGPPBoolSetting(patch, @"alwaysAllow", YES);
    NSTimeInterval deadline = now + GGPPAutoAllowBudget;
    NSInteger totalVisited = 0;
    NSInteger consentRootCount = 0;
    BOOL anySensitive = NO;
    NSString *firstSensitiveReason = nil;

    id bestElement = nil;
    NSArray<NSString *> *bestLabels = nil;
    NSInteger bestRank = 0;

    for (NSWindow *window in GGPPAutoAllowOrderedWindows()) {
        if (CACurrentMediaTime() >= deadline) {
            break;
        }
        NSView *contentRoot = window.contentView;
        if (!contentRoot) {
            continue;
        }

        BOOL isSheetOrPanel = (window.sheetParent != nil) || [window isKindOfClass:[NSPanel class]];
        NSMutableArray *windowCandidates = [NSMutableArray array];
        NSMutableArray<NSDictionary *> *windowInfos = [NSMutableArray array];
        NSMutableArray *consentRoots = [NSMutableArray array];
        BOOL winSensitive = NO;
        NSString *winSensitiveReason = nil;
        BOOL winDenyOrCancel = NO;

        GGPPAutoAllowScanRoot(contentRoot, NO, NO, isSheetOrPanel, always, deadline, &totalVisited,
                              windowCandidates, windowInfos,
                              &winSensitive, &winSensitiveReason, &winDenyOrCancel, consentRoots);
        consentRootCount += (NSInteger)consentRoots.count;

        /* Evaluate each discovered consent container on its own cSensitive so unrelated
         * chrome outside the consent card never masks a valid consent prompt. */
        if (consentRoots.count > 0) {
            for (id cRoot in consentRoots) {
                if (CACurrentMediaTime() >= deadline) {
                    break;
                }
                NSMutableArray *cElems = [NSMutableArray array];
                NSMutableArray<NSDictionary *> *cInfos = [NSMutableArray array];
                BOOL cSensitive = NO;
                NSString *cSensitiveReason = nil;
                BOOL cDenyOrCancel = NO;
                GGPPAutoAllowScanRoot(cRoot, YES, NO, isSheetOrPanel, always, deadline, &totalVisited,
                                      cElems, cInfos, &cSensitive, &cSensitiveReason, &cDenyOrCancel, nil);
                if (cSensitive) {
                    anySensitive = YES;
                    if (!firstSensitiveReason && cSensitiveReason) {
                        firstSensitiveReason = cSensitiveReason;
                    }
                    continue;
                }
                NSInteger idx = GGPPAutoAllowSelectBestIndex(cInfos, always, YES,
                                                             cDenyOrCancel || winDenyOrCancel, NO);
                if (idx != NSNotFound) {
                    id el = cElems[(NSUInteger)idx];
                    if (!GGPPAutoAllowRecentlyPressed(el, now)) {
                        NSDictionary *info = cInfos[(NSUInteger)idx];
                        NSInteger rank = [info[@"rank"] integerValue];
                        if (rank > bestRank) {
                            bestRank = rank;
                            bestElement = el;
                            bestLabels = info[@"labels"];
                        }
                    }
                }
                if (always && bestRank >= 3) {
                    break;
                }
            }
        }

        if (!bestElement && !winSensitive) {
            NSInteger idx = GGPPAutoAllowSelectBestIndex(windowInfos, always, NO, winDenyOrCancel, NO);
            if (idx != NSNotFound) {
                id el = windowCandidates[(NSUInteger)idx];
                if (!GGPPAutoAllowRecentlyPressed(el, now)) {
                    NSDictionary *info = windowInfos[(NSUInteger)idx];
                    NSInteger rank = [info[@"rank"] integerValue];
                    if (rank > bestRank) {
                        bestRank = rank;
                        bestElement = el;
                        bestLabels = info[@"labels"];
                    }
                }
            }
        } else if (winSensitive) {
            anySensitive = YES;
            if (!firstSensitiveReason && winSensitiveReason) {
                firstSensitiveReason = winSensitiveReason;
            }
        }

        if (bestElement && (!always || bestRank >= 3)) {
            break;
        }
    }

    if (anySensitive) {
        static NSInteger skipLogs;
        if (skipLogs < 4) {
            skipLogs += 1;
            GGPPLog(@"autoAllow skip sensitive chrome reason=%@", firstSensitiveReason ?: @"unknown");
        }
    }
    if (!bestElement) {
        static NSInteger missLogs;
        if (missLogs < 6) {
            missLogs += 1;
            GGPPLog(@"autoAllow miss always=%d consentRoots=%ld visited=%ld",
                    always,
                    (long)consentRootCount,
                    (long)totalVisited);
        }
        return;
    }

    BOOL pressed = GGPPPressView(bestElement);
    NSString *ident = @"";
    @try {
        if ([bestElement isKindOfClass:[NSView class]]) {
            ident = ((NSView *)bestElement).identifier ?: @"";
        } else if ([bestElement respondsToSelector:@selector(accessibilityIdentifier)]) {
            ident = [bestElement accessibilityIdentifier] ?: @"";
        }
    } @catch (__unused NSException *ex) {
    }
    GGPPLog(@"autoAllow press ok=%d always=%d rank=%ld class=%@ ident=%@ labels=%@ visited=%ld",
            pressed,
            always,
            (long)bestRank,
            NSStringFromClass([bestElement class]),
            ident,
            [bestLabels componentsJoinedByString:@" | "],
            (long)totalVisited);
    if (!pressed) {
        return;
    }
    NSTimeInterval finish = CACurrentMediaTime();
    [GGPPAutoAllowPressTimes setObject:@(finish) forKey:bestElement];
    GGPPAutoAllowLastPress = finish;
}

static NSString *GGPPAutoAllowVerify(GGPPPatch *patch) {
    (void)patch;
    NSTimeInterval deadline = CACurrentMediaTime() + GGPPAutoAllowBudget;
    NSInteger visited = 0;
    __block NSInteger maxRank = 0;
    __block BOOL sawConsentClass = NO;

    for (NSWindow *window in GGPPAutoAllowOrderedWindows()) {
        if (CACurrentMediaTime() >= deadline) {
            break;
        }
        NSView *root = window.contentView;
        if (!root) {
            continue;
        }
        GGPPAutoAllowWalkElement(root, NO, NO, deadline, &visited,
                                 ^(id element, BOOL inConsent, BOOL inTranscript, BOOL *stop) {
            (void)inTranscript;
            if (inConsent || GGPPAutoAllowLooksConsentClass(NSStringFromClass([element class]))) {
                sawConsentClass = YES;
            }
            if (!GGPPAutoAllowIsButtonElement(element)) {
                return;
            }
            NSArray<NSString *> *labels = GGPPAutoAllowElementLabels(element);
            if (GGPPAutoAllowLabelsSensitive(labels) || GGPPAutoAllowLabelsHaveCancelOrDeny(labels)) {
                return;
            }
            for (NSString *label in labels) {
                NSInteger next = GGPPAutoAllowRank(label);
                if (next > maxRank) {
                    maxRank = next;
                }
            }
            if (maxRank >= 3) {
                *stop = YES;
            }
        });
        if (maxRank >= 3) {
            break;
        }
    }

    if (maxRank >= 3) {
        return @"always allow";
    }
    if (maxRank == 2) {
        return @"allow once";
    }
    if (maxRank == 1 && sawConsentClass) {
        return @"allow";
    }
    if (sawConsentClass) {
        return @"consent class";
    }
    return @"no consent";
}

GGPP_PATCH(GGPPAutoAllowPatch) {
    .key = @"autoAllow",
    .defaultOn = YES,
    .order = 26,
    .title = @"AutoAllow",
    .detail = @"Auto-confirm Gemini consent prompts: prefers Always allow and falls back to Allow once or Allow on consent cards.",
    .section = @"Computer use",
    .symbol = @"checkmark.seal",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingBool, .key = @"alwaysAllow", .defaultBool = YES }
    ),
    .apply = GGPPAutoAllowApply,
    .verify = GGPPAutoAllowVerify,
};
