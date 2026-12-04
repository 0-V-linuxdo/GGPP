#import "StdPatch.h"

static BOOL GGPPNoShareLinkSkipHeaderIdent(NSString *ident);
static NSString *GGPPNoShareLinkIdent(NSView *view) {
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
    return ident ?: @"";
}

static NSArray<NSString *> *GGPPNoShareLinkTexts(NSView *view) {
    NSArray<NSString *> *labels = GGPPElementLabels(view);
    NSMutableArray<NSString *> *texts = labels.count ? [labels mutableCopy] : [NSMutableArray array];
    NSString *ident = GGPPNoShareLinkIdent(view);
    if (ident.length && ![texts containsObject:ident]) {
        [texts addObject:ident];
    }
    if (view.toolTip.length && ![texts containsObject:view.toolTip]) {
        [texts addObject:view.toolTip];
    }
    @try {
        if ([view respondsToSelector:@selector(accessibilityTitle)]) {
            NSString *title = [view accessibilityTitle];
            if (title.length && ![texts containsObject:title]) {
                [texts addObject:title];
            }
        }
        if ([view respondsToSelector:@selector(accessibilityHelp)]) {
            NSString *help = [view accessibilityHelp];
            if (help.length && ![texts containsObject:help]) {
                [texts addObject:help];
            }
        }
    } @catch (__unused NSException *ex) {
    }
    return texts;
}

static BOOL GGPPNoShareLinkIsScreenShare(NSString *text) {
    return GGPPLabelInList(text, @[
        @"共享屏幕",
        @"Share screen",
        @"Share Screen",
        @"stc_button",
        @"tab_stop_stc_button"
    ]);
}

static BOOL GGPPNoShareLinkIsShareText(NSString *text) {
    if (!text.length || GGPPNoShareLinkIsScreenShare(text)) {
        return NO;
    }
    if (GGPPLabelInList(text, @[
        @"Share conversation",
        @"分享对话",
        @"Share chat",
        @"Share link",
        @"分享链接",
        @"share_button",
        @"tab_stop_share_button"
    ])) {
        return YES;
    }
    NSString *lower = text.lowercaseString;
    if ([lower containsString:@"stc"] ||
        [lower containsString:@"screen"] ||
        [lower containsString:@"input_chip"] ||
        [text containsString:@"共享屏幕"]) {
        return NO;
    }
    return [lower containsString:@"share_button"] ||
           [lower containsString:@"tab_stop_share"] ||
           [lower containsString:@"shareconversation"] ||
           [lower containsString:@"share-chat"] ||
           [lower containsString:@"share_chat"] ||
           [lower isEqualToString:@"share"] ||
           [lower hasSuffix:@"_share"] ||
           [lower hasPrefix:@"share_"];
}

static BOOL GGPPNoShareLinkHides(NSView *view) {
    GGPPPatch *patch = GGPPPatchNamed(@"noShareLink");
    if (!view || !GGPPEffectiveOn(patch) || !GGPPBoolSetting(patch, @"hideChatShare", YES)) {
        return NO;
    }
    for (NSString *text in GGPPNoShareLinkTexts(view)) {
        if (GGPPNoShareLinkIsScreenShare(text)) {
            return NO;
        }
    }
    if (GGPPNoShareLinkSkipHeaderIdent(GGPPNoShareLinkIdent(view))) {
        return NO;
    }
    if (GGPPViewKeepHidden(view)) {
        return YES;
    }
    for (NSString *text in GGPPNoShareLinkTexts(view)) {
        if (GGPPNoShareLinkIsShareText(text)) {
            return YES;
        }
    }
    return NO;
}

static BOOL GGPPNoShareLinkHidesLabel(NSString *label, NSString *role, NSString *ident) {
    (void)role;
    GGPPPatch *patch = GGPPPatchNamed(@"noShareLink");
    if (!GGPPEffectiveOn(patch)) {
        return NO;
    }
    if (GGPPNoShareLinkIsScreenShare(label) || GGPPNoShareLinkIsScreenShare(ident)) {
        return NO;
    }
    if (GGPPBoolSetting(patch, @"hideChatShare", YES) &&
        (GGPPNoShareLinkIsShareText(label) || GGPPNoShareLinkIsShareText(ident))) {
        return YES;
    }
    if (GGPPBoolSetting(patch, @"hidePublicLinks", NO) &&
        GGPPLabelInList(label.length ? label : ident, @[ @"Your public links", @"公开链接" ])) {
        return YES;
    }
    return NO;
}

static BOOL GGPPNoShareLinkIsHeaderIcon(NSView *view, NSWindow *window, NSRect win) {
    if (!view || !window) {
        return NO;
    }
    NSSize size = view.bounds.size;
    if (size.width < 16.0 || size.height < 16.0 || size.width > 48.0 || size.height > 48.0) {
        return NO;
    }
    CGFloat windowH = window.frame.size.height;
    CGFloat windowW = window.frame.size.width;
    if (NSMaxY(win) < windowH - 140.0) {
        return NO;
    }
    if (win.origin.x < MAX(200.0, windowW - 280.0)) {
        return NO;
    }
    NSString *name = NSStringFromClass(view.class);
    return [name containsString:@"LumiKeyNSView"] ||
           [name containsString:@"PlatformViewHost"] ||
           [name containsString:@"StaticTooltip"] ||
           [name containsString:@"NSHostingView"];
}

static NSRect GGPPNoShareLinkWindowRect(NSView *view) {
    if (!view) {
        return NSZeroRect;
    }
    NSWindow *window = view.window;
    NSString *name = NSStringFromClass(view.class);
    BOOL remote = [name containsString:@"RemoteView"];
    if (view.superview) {
        NSRect fromSuper = [view.superview convertRect:view.frame toView:nil];
        if ((remote || fromSuper.origin.x > 1.0 || fromSuper.origin.y > 1.0) &&
            fromSuper.size.width > 1.0 && fromSuper.size.height > 1.0 &&
            !(fromSuper.origin.x <= 1.0 && fromSuper.origin.y <= 1.0 && remote)) {
            if (fromSuper.origin.x > 1.0 || fromSuper.origin.y > 1.0) {
                return fromSuper;
            }
        }
    }
    NSRect converted = [view convertRect:view.bounds toView:nil];
    BOOL localZero = converted.origin.x <= 1.0 && converted.origin.y <= 1.0 &&
                     window && window.frame.size.height > 200.0;
    if (!remote && !localZero) {
        return converted;
    }
    @try {
        if ([view respondsToSelector:@selector(accessibilityFrame)]) {
            NSRect screen = view.accessibilityFrame;
            if (window && screen.size.width > 8.0 && screen.size.height > 8.0) {
                NSRect fromScreen = [window convertRectFromScreen:screen];
                if (fromScreen.origin.x > 1.0 || fromScreen.origin.y > 1.0) {
                    return fromScreen;
                }
            }
        }
    } @catch (__unused NSException *ex) {
    }
    NSRect acc = view.frame;
    for (NSView *parent = view.superview; parent; parent = parent.superview) {
        acc.origin.x += parent.frame.origin.x - parent.bounds.origin.x;
        acc.origin.y += parent.frame.origin.y - parent.bounds.origin.y;
        NSRect parentWin = [parent convertRect:parent.bounds toView:nil];
        if (parentWin.origin.x > 1.0 || parentWin.origin.y > 1.0) {
            NSRect slot = view.frame;
            NSView *cur = view.superview;
            while (cur && cur != parent) {
                slot.origin.x += cur.frame.origin.x - cur.bounds.origin.x;
                slot.origin.y += cur.frame.origin.y - cur.bounds.origin.y;
                cur = cur.superview;
            }
            slot.origin.x += parentWin.origin.x - parent.bounds.origin.x;
            slot.origin.y += parentWin.origin.y - parent.bounds.origin.y;
            if (slot.origin.x > 1.0 || slot.origin.y > 1.0) {
                return slot;
            }
        }
    }
    if (acc.origin.x > 1.0 || acc.origin.y > 1.0) {
        return acc;
    }
    return converted;
}

static BOOL GGPPNoShareLinkSkipHeaderIdent(NSString *ident) {
    if (!ident.length) {
        return NO;
    }
    NSString *lower = ident.lowercaseString;
    return [lower containsString:@"sidebar"] ||
           [lower containsString:@"search"] ||
           [lower containsString:@"collapse"] ||
           [lower containsString:@"stc"] ||
           [lower containsString:@"mic"] ||
           [lower containsString:@"model"] ||
           [lower containsString:@"expand"] ||
           [lower containsString:@"usermessage"] ||
           [lower containsString:@"ellipsis"] ||
           [lower containsString:@"overflow"] ||
           [lower containsString:@"branch"];
}

static BOOL GGPPNoShareLinkSkipBranch(NSView *view) {
    if (!view) {
        return YES;
    }
    NSString *name = NSStringFromClass(view.class);
    /* Swift generic wrappers mention CellContentWrapper in the type
     * name even when they are the full-column NSHostingView. Tunnel
     * those; only skip real rows / text. */
    if ([name containsString:@"NSHostingView"] ||
        [name containsString:@"ScrollView"] ||
        [name containsString:@"ClipView"] ||
        [name containsString:@"PlatformViewHost"] ||
        [name containsString:@"LumiKeyNSView"] ||
        [name containsString:@"StaticTooltip"] ||
        [name containsString:@"FocusRingView"] ||
        [name containsString:@"RemoteView"]) {
        return NO;
    }
    CGFloat height = view.bounds.size.height;
    if (height > 80.0 &&
        ([name containsString:@"BottomAnchoredListCell"] ||
         [name containsString:@"CellContentWrapper"] ||
         [name containsString:@"ChatUserBubble"] ||
         [name containsString:@"ChatFooter"])) {
        return YES;
    }
    return [name containsString:@"AccessibleMarkdown"] ||
           [name containsString:@"AttachmentTextView"] ||
           [name containsString:@"UnifiedMessageTextView"] ||
           [name containsString:@"AppKitTextInteractionView"] ||
           [name containsString:@"_NSText"];
}

static BOOL GGPPNoShareLinkIsHeaderClusterIcon(NSView *view, NSWindow *window, NSRect win) {
    if (!view || !window) {
        return NO;
    }
    if (win.origin.x <= 1.0 && win.origin.y <= 1.0) {
        return NO;
    }
    NSSize size = view.bounds.size;
    if (size.width < 16.0 || size.height < 16.0 || size.width > 56.0 || size.height > 56.0) {
        return NO;
    }
    CGFloat windowH = window.frame.size.height;
    CGFloat windowW = window.frame.size.width;
    if (NSMinY(win) < windowH - 70.0 || win.origin.x < windowW - 280.0) {
        return NO;
    }
    NSString *name = NSStringFromClass(view.class);
    if (![name containsString:@"LumiKeyNSView"] &&
        ![name containsString:@"PlatformViewHost"] &&
        ![name containsString:@"StaticTooltip"] &&
        ![name containsString:@"NSHostingView"] &&
        ![name containsString:@"RemoteView"] &&
        ![name containsString:@"FocusRingView"]) {
        return NO;
    }
    if (GGPPNoShareLinkSkipHeaderIdent(GGPPNoShareLinkIdent(view))) {
        return NO;
    }
    for (NSString *item in GGPPNoShareLinkTexts(view)) {
        if (GGPPNoShareLinkIsScreenShare(item)) {
            return NO;
        }
    }
    return YES;
}

static NSArray<NSView *> *GGPPNoShareLinkHeaderShareSlots(NSArray<NSView *> *icons) {
    NSArray<NSView *> *sorted = [icons sortedArrayUsingComparator:^NSComparisonResult(NSView *left, NSView *right) {
        NSRect leftWin = GGPPNoShareLinkWindowRect(left);
        NSRect rightWin = GGPPNoShareLinkWindowRect(right);
        if (leftWin.origin.x < rightWin.origin.x) {
            return NSOrderedAscending;
        }
        if (leftWin.origin.x > rightWin.origin.x) {
            return NSOrderedDescending;
        }
        return NSOrderedSame;
    }];
    NSMutableArray<NSView *> *slots = [NSMutableArray array];
    for (NSView *view in sorted) {
        BOOL container = NO;
        for (NSView *other in icons) {
            if (other != view && [other isDescendantOf:view]) {
                container = YES;
                break;
            }
        }
        if (container) {
            continue;
        }
        NSRect win = GGPPNoShareLinkWindowRect(view);
        BOOL nearby = NO;
        for (NSView *slot in slots) {
            NSRect slotWin = GGPPNoShareLinkWindowRect(slot);
            CGFloat midDelta = fabs(NSMidX(slotWin) - NSMidX(win));
            CGFloat overlap = NSWidth(NSIntersectionRect(slotWin, win));
            CGFloat minW = MIN(NSWidth(slotWin), NSWidth(win));
            if (midDelta < 8.0 || (minW > 0.0 && overlap > minW * 0.6)) {
                nearby = YES;
                break;
            }
        }
        if (!nearby) {
            [slots addObject:view];
        }
    }
    return slots;
}

static void GGPPNoShareLinkCollect(NSView *view,
                                  NSWindow *window,
                                  NSRect headerBand,
                                  NSMutableSet<NSValue *> *seen,
                                  NSMutableArray<NSView *> *headerIcons,
                                  NSInteger *visits,
                                  NSInteger *leafLogs,
                                  NSTimeInterval deadline) {
    if (!view || *visits >= 800 || CACurrentMediaTime() >= deadline) {
        return;
    }
    NSValue *key = [NSValue valueWithNonretainedObject:view];
    if ([seen containsObject:key]) {
        return;
    }
    [seen addObject:key];
    *visits += 1;
    NSRect conv = [view convertRect:view.bounds toView:nil];
    NSRect win = GGPPNoShareLinkWindowRect(view);
    NSString *name = NSStringFromClass(view.class);
    NSString *ident = GGPPNoShareLinkIdent(view);
    NSArray<NSString *> *texts = GGPPNoShareLinkTexts(view);
    BOOL remote = [name containsString:@"RemoteView"];
    BOOL localZero = win.origin.x <= 1.0 && win.origin.y <= 1.0;
    BOOL shareIdent = [ident.lowercaseString containsString:@"share_button"] ||
                      [ident.lowercaseString containsString:@"tab_stop_share"];
    if (!shareIdent) {
        for (NSString *item in texts) {
            NSString *lower = item.lowercaseString;
            if ([lower containsString:@"share_button"] || [lower containsString:@"tab_stop_share"]) {
                shareIdent = YES;
                break;
            }
        }
    }
    if (*visits > 1 && !remote && !localZero && !shareIdent && !NSIntersectsRect(win, headerBand)) {
        return;
    }
    BOOL screen = GGPPNoShareLinkIsScreenShare(ident);
    if (!screen) {
        for (NSString *item in texts) {
            if (GGPPNoShareLinkIsScreenShare(item)) {
                screen = YES;
                break;
            }
        }
    }
    BOOL match = !screen && GGPPNoShareLinkHides(view);
    if (!match && !screen) {
        for (NSString *item in texts) {
            if (GGPPNoShareLinkIsShareText(item)) {
                match = YES;
                break;
            }
        }
    }
    if (match) {
        GGPPHideView(view);
        static NSInteger hideLogs;
        if (hideLogs < 8) {
            hideLogs += 1;
            GGPPLog(@"noShare hide class=%@ ident=%@ labels=%@ frame=%@",
                    name,
                    ident,
                    [texts componentsJoinedByString:@"|"],
                    NSStringFromRect(win));
        }
    }
    if (!screen && GGPPNoShareLinkIsHeaderClusterIcon(view, window, win)) {
        [headerIcons addObject:view];
    }
    NSSize size = view.bounds.size;
    NSRect superWin = view.superview ? [view.superview convertRect:view.frame toView:nil] : win;
    if (remote && *leafLogs < 24) {
        *leafLogs += 1;
        GGPPLog(@"noShare remote class=%@ ident=%@ conv=%@ walked=%@ super=%@ frame=%@ labels=%@",
                name,
                ident,
                NSStringFromRect(conv),
                NSStringFromRect(win),
                NSStringFromRect(superWin),
                NSStringFromRect(view.frame),
                [texts componentsJoinedByString:@"|"]);
    }
    if (!match && remote && !screen &&
        !GGPPNoShareLinkSkipHeaderIdent(ident) &&
        size.width >= 36.0 && size.width <= 80.0 &&
        size.height >= 36.0 && size.height <= 80.0) {
        NSRect slot = (superWin.origin.x > 1.0 || superWin.origin.y > 1.0) ? superWin : win;
        CGFloat windowW = window.frame.size.width;
        CGFloat windowH = window.frame.size.height;
        if (slot.origin.x > 8.0 && slot.origin.y > 8.0 &&
            slot.origin.x >= windowW - 180.0 &&
            slot.origin.x <= windowW - 40.0 &&
            NSMinY(slot) >= windowH - 80.0) {
            GGPPHideView(view);
            static NSInteger remoteHideLogs;
            if (remoteHideLogs < 8) {
                remoteHideLogs += 1;
                GGPPLog(@"noShare remoteHide class=%@ ident=%@ frame=%@",
                        name,
                        ident,
                        NSStringFromRect(slot));
            }
        }
    }
    if (*leafLogs < 12 &&
        size.height >= 16.0 && size.height <= 56.0 &&
        size.width >= 16.0 && size.width <= 120.0 &&
        NSIntersectsRect(win, headerBand) &&
        win.origin.x >= window.frame.size.width - 280.0) {
        *leafLogs += 1;
        GGPPLog(@"noShare leaf class=%@ ident=%@ labels=%@ frame=%@",
                name,
                ident,
                [texts componentsJoinedByString:@"|"],
                NSStringFromRect(win));
    }
    if (*visits > 1 && !remote && !shareIdent &&
        !NSIntersectsRect(win, headerBand) &&
        GGPPNoShareLinkSkipBranch(view)) {
        return;
    }
    if ([name containsString:@"_NSText"] ||
        [name containsString:@"AccessibleMarkdown"] ||
        [name containsString:@"AttachmentTextView"] ||
        [name containsString:@"AppKitTextInteractionView"]) {
        return;
    }
    BOOL tall = view.bounds.size.height > 90.0;
    for (NSView *sub in view.subviews) {
        if (tall) {
            NSRect subWin = GGPPNoShareLinkWindowRect(sub);
            NSString *subName = NSStringFromClass(sub.class);
            BOOL subRemote = [subName containsString:@"RemoteView"];
            BOOL subZero = subWin.origin.x <= 1.0 && subWin.origin.y <= 1.0;
            if (!subRemote && !subZero && !NSIntersectsRect(subWin, headerBand)) {
                continue;
            }
        }
        GGPPNoShareLinkCollect(sub, window, headerBand, seen, headerIcons, visits, leafLogs, deadline);
    }
}

static NSRect GGPPNoShareLinkShareHoleInHost(NSView *host) {
    NSRect bounds = host.bounds;
    NSRect topRight = host.isFlipped
        ? NSMakeRect(NSMaxX(bounds) - 180.0, NSMinY(bounds), 180.0, 56.0)
        : NSMakeRect(NSMaxX(bounds) - 180.0, NSMaxY(bounds) - 56.0, 180.0, 56.0);
    NSView *found = nil;
    NSView *leftmost = nil;
    CGFloat leftX = CGFLOAT_MAX;
    NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:host];
    NSInteger visits = 0;
    while (stack.count && visits < 120) {
        NSView *view = stack.lastObject;
        [stack removeLastObject];
        visits += 1;
        if (view != host) {
            NSString *ident = GGPPNoShareLinkIdent(view);
            NSArray<NSString *> *texts = GGPPNoShareLinkTexts(view);
            BOOL screen = GGPPNoShareLinkIsScreenShare(ident);
            for (NSString *item in texts) {
                if (GGPPNoShareLinkIsScreenShare(item)) {
                    screen = YES;
                    break;
                }
            }
            if (!screen && !GGPPNoShareLinkSkipHeaderIdent(ident)) {
                BOOL share = [ident.lowercaseString containsString:@"share_button"] ||
                             [ident.lowercaseString containsString:@"tab_stop_share"];
                if (!share) {
                    for (NSString *item in texts) {
                        if (GGPPNoShareLinkIsShareText(item)) {
                            share = YES;
                            break;
                        }
                    }
                }
                NSRect local = [host convertRect:view.bounds fromView:view];
                if (NSIntersectsRect(local, topRight)) {
                    if (share) {
                        found = view;
                        break;
                    }
                    NSSize size = view.bounds.size;
                    if (size.width >= 24.0 && size.width <= 48.0 &&
                        size.height >= 24.0 && size.height <= 48.0 &&
                        NSMinX(local) < leftX) {
                        leftX = NSMinX(local);
                        leftmost = view;
                    }
                }
            }
        }
        for (NSView *sub in view.subviews.reverseObjectEnumerator) {
            [stack addObject:sub];
        }
    }
    NSView *target = found ?: leftmost;
    if (target) {
        return NSInsetRect([host convertRect:target.bounds fromView:target], -4.0, -4.0);
    }
    NSRect hostWin = [host convertRect:host.bounds toView:nil];
    NSRect holeWin = NSMakeRect(NSMaxX(hostWin) - 130.0, NSMaxY(hostWin) - 52.0, 40.0, 44.0);
    return [host convertRect:holeWin fromView:nil];
}

static void GGPPNoShareLinkPunchHost(NSView *host, NSRect hole, NSString *reason) {
    if (!host) {
        return;
    }
    NSRect holeWin = [host convertRect:hole toView:nil];
    if (NSMinX(holeWin) < 200.0) {
        return;
    }
    GGPPPunchHolesInHost(host, @[[NSValue valueWithRect:hole]]);
    static NSInteger punchLogs;
    if (punchLogs < 8) {
        punchLogs += 1;
        GGPPLog(@"noShare punch host=%@ hole=%@ reason=%@",
                NSStringFromClass(host.class),
                NSStringFromRect(hole),
                reason ?: @"");
    }
}

static void GGPPNoShareLinkPunchLeaf(NSView *leaf) {
    if (!leaf) {
        return;
    }
    NSView *host = GGPPFindCellGraphicsHost(leaf);
    if (!host) {
        return;
    }
    NSRect hole = NSInsetRect([host convertRect:leaf.bounds fromView:leaf], -4.0, -4.0);
    GGPPNoShareLinkPunchHost(host, hole, @"leaf");
}

static void GGPPNoShareLinkWalkGraphics(NSView *view,
                                       NSWindow *window,
                                       NSMutableSet<NSValue *> *seen,
                                       NSInteger *visits,
                                       NSTimeInterval deadline) {
    if (!view || *visits >= 400 || CACurrentMediaTime() >= deadline) {
        return;
    }
    NSValue *key = [NSValue valueWithNonretainedObject:view];
    if ([seen containsObject:key]) {
        return;
    }
    [seen addObject:key];
    *visits += 1;
    NSString *name = NSStringFromClass(view.class);
    NSSize size = view.bounds.size;
    BOOL banned = [name containsString:@"BottomAnchoredListCell"] ||
                  [name containsString:@"NSTableRowView"] ||
                  [name containsString:@"ScrollView"] ||
                  [name containsString:@"ClipView"] ||
                  [name containsString:@"CellContentWrapper"] ||
                  [name containsString:@"ChatUserBubble"] ||
                  [name containsString:@"ChatBubble"] ||
                  [name containsString:@"ChatFooter"];
    if (!banned &&
        size.height >= 80.0 && size.height <= 280.0 &&
        size.width >= 500.0 && size.width <= 900.0 &&
        ([name containsString:@"_NSGraphicsView"] || [name containsString:@"NSHostingView"])) {
        NSRect win = GGPPNoShareLinkWindowRect(view);
        if (NSMaxY(win) >= window.frame.size.height - 160.0 && NSMinX(win) >= 200.0) {
            NSView *host = [name containsString:@"_NSGraphicsView"] ? view : (GGPPFindCellGraphicsHost(view) ?: view);
            GGPPNoShareLinkPunchHost(host, GGPPNoShareLinkShareHoleInHost(host), @"graphics");
        }
    }
    if ([name containsString:@"_NSText"] ||
        [name containsString:@"AccessibleMarkdown"] ||
        [name containsString:@"AttachmentTextView"] ||
        [name containsString:@"AppKitTextInteractionView"]) {
        return;
    }
    NSRect headerBand = NSMakeRect(MAX(0.0, window.frame.size.width - 280.0),
                                   MAX(0.0, window.frame.size.height - 200.0),
                                   280.0,
                                   200.0);
    BOOL tall = size.height > 90.0;
    for (NSView *sub in view.subviews) {
        if (tall) {
            NSRect subWin = GGPPNoShareLinkWindowRect(sub);
            BOOL subRemote = [NSStringFromClass(sub.class) containsString:@"RemoteView"];
            BOOL subZero = subWin.origin.x <= 1.0 && subWin.origin.y <= 1.0;
            if (!subRemote && !subZero &&
                !NSIntersectsRect(subWin, headerBand) &&
                NSMaxY(subWin) < window.frame.size.height - 200.0) {
                continue;
            }
        }
        GGPPNoShareLinkWalkGraphics(sub, window, seen, visits, deadline);
    }
}

static void GGPPNoShareLinkProbeHeader(NSView *view,
                                      NSWindow *window,
                                      NSMutableSet<NSValue *> *seen,
                                      NSInteger *visits,
                                      NSInteger *logs,
                                      NSTimeInterval deadline) {
    if (!view || *visits >= 500 || CACurrentMediaTime() >= deadline) {
        return;
    }
    NSValue *key = [NSValue valueWithNonretainedObject:view];
    if ([seen containsObject:key]) {
        return;
    }
    [seen addObject:key];
    *visits += 1;
    NSRect win = GGPPNoShareLinkWindowRect(view);
    NSSize size = view.bounds.size;
    CGFloat windowH = window.frame.size.height;
    CGFloat windowW = window.frame.size.width;
    if (NSMaxX(win) <= 232.0 && win.origin.x < 200.0) {
        /* sidebar — keep walking but do not log/punch */
    }
    BOOL header = NSMaxY(win) >= windowH - 90.0;
    BOOL right = win.origin.x >= windowW - 280.0;
    if (header && right && NSMinX(win) >= 200.0 &&
        size.height >= 12.0 && size.height <= 72.0 &&
        size.width >= 12.0 && size.width <= 280.0 &&
        *logs < 24) {
        *logs += 1;
        GGPPLog(@"noShare headerProbe class=%@ ident=%@ frame=%@ size=%@",
                NSStringFromClass(view.class),
                GGPPNoShareLinkIdent(view),
                NSStringFromRect(win),
                NSStringFromSize(size));
        NSString *ident = GGPPNoShareLinkIdent(view);
        if ([ident.lowercaseString containsString:@"share_button"]) {
            GGPPHideView(view);
            GGPPNoShareLinkPunchLeaf(view);
        }
    }
    NSString *name = NSStringFromClass(view.class);
    if ([name containsString:@"_NSText"] ||
        [name containsString:@"AccessibleMarkdown"] ||
        [name containsString:@"AttachmentTextView"]) {
        return;
    }
    for (NSView *sub in view.subviews) {
        GGPPNoShareLinkProbeHeader(sub, window, seen, visits, logs, deadline);
    }
}

static void GGPPNoShareLinkPunchShareOnHost(NSView *host, NSString *reason) {
    if (!host) {
        return;
    }
    NSRect hostWin = [host convertRect:host.bounds toView:nil];
    if (hostWin.size.width < 900.0 || hostWin.size.width > 1200.0 ||
        hostWin.size.height < 500.0 || hostWin.size.height > 1200.0) {
        return;
    }
    NSRect shareWin = NSMakeRect(NSMaxX(hostWin) - 130.0,
                                 NSMaxY(hostWin) - 52.0,
                                 40.0,
                                 44.0);
    static NSInteger shareHostLogs;
    if (shareHostLogs < 8) {
        shareHostLogs += 1;
        GGPPLog(@"noShare punchShareOnHost class=%@ win=%@ holeWin=%@ reason=%@",
                NSStringFromClass(host.class),
                NSStringFromRect(hostWin),
                NSStringFromRect(shareWin),
                reason ?: @"");
    }
    GGPPNoShareLinkPunchHost(host, [host convertRect:shareWin fromView:nil], reason);
}

static BOOL GGPPNoShareLinkIsToolbarPaintHost(NSView *view) {
    if (!view) {
        return NO;
    }
    NSString *name = NSStringFromClass(view.class);
    if ([name containsString:@"_NSGraphicsView"] ||
        [name containsString:@"FocusRingView"] ||
        [name containsString:@"LumiKeyNSView"] ||
        [name containsString:@"StaticTooltip"] ||
        [name containsString:@"ToolbarPillFirstMouse"]) {
        return NO;
    }
    NSSize size = view.bounds.size;
    if (size.width < 96.0 || size.width > 140.0 ||
        size.height < 36.0 || size.height > 60.0) {
        return NO;
    }
    return [name containsString:@"NSToolbarItemViewer"] ||
           [name containsString:@"ToolbarItemHostingView"] ||
           [name containsString:@"ToolbarOverflow"];
}

static BOOL GGPPNoShareLinkIsPillGraphics(NSView *view) {
    if (!view) {
        return NO;
    }
    NSString *name = NSStringFromClass(view.class);
    if (![name containsString:@"_NSGraphicsView"]) {
        return NO;
    }
    NSSize size = view.bounds.size;
    return size.width >= 96.0 && size.width <= 120.0 &&
           size.height >= 36.0 && size.height <= 48.0;
}

static BOOL GGPPNoShareLinkIsPillParent(NSView *view) {
    if (!view) {
        return NO;
    }
    NSString *name = NSStringFromClass(view.class);
    if ([name containsString:@"_NSGraphicsView"]) {
        return NO;
    }
    NSSize size = view.bounds.size;
    if (size.width < 96.0 || size.width > 140.0 ||
        size.height < 36.0 || size.height > 52.0) {
        return NO;
    }
    return [name containsString:@"ToolbarOverflowInstaller"] ||
           [name containsString:@"ToolbarPillFirstMouse"];
}

static NSView *GGPPNoShareLinkDirectChild(NSView *host, NSView *descendant) {
    if (!host || !descendant || descendant == host) {
        return nil;
    }
    NSView *current = descendant;
    while (current && current.superview != host) {
        current = current.superview;
    }
    return current;
}

static NSView *GGPPNoShareLinkFindSized(NSView *root, NSString *needle, CGFloat minW, CGFloat maxW, CGFloat minH, CGFloat maxH) {
    if (!root || needle.length == 0) {
        return nil;
    }
    NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:root];
    NSInteger visits = 0;
    while (stack.count && visits < 48) {
        NSView *view = stack.lastObject;
        [stack removeLastObject];
        visits += 1;
        NSString *name = NSStringFromClass(view.class);
        NSSize size = view.bounds.size;
        if ([name containsString:needle] &&
            size.width >= minW && size.width <= maxW &&
            size.height >= minH && size.height <= maxH) {
            return view;
        }
        for (NSView *sub in view.subviews.reverseObjectEnumerator) {
            [stack addObject:sub];
        }
    }
    return nil;
}

static NSView *GGPPNoShareLinkShareCoverHost(NSView *shareLeaf,
                                            NSView *pillGraphics,
                                            NSView *pillParent,
                                            NSView **outAbove) {
    if (outAbove) {
        *outAbove = nil;
    }
    NSView *installer = nil;
    NSView *current = pillGraphics.superview ?: pillParent ?: shareLeaf;
    for (NSInteger hop = 0; hop < 8 && current; hop++, current = current.superview) {
        NSString *name = NSStringFromClass(current.class);
        if ([name containsString:@"NSThemeFrame"] ||
            [name containsString:@"NSNextStepFrame"]) {
            break;
        }
        if ([name containsString:@"ToolbarOverflowInstaller"] && !installer) {
            installer = current;
        }
    }
    NSView *search = installer.superview ?: installer ?: pillParent ?: shareLeaf;
    if (!search) {
        return nil;
    }
    NSView *graphics = GGPPNoShareLinkFindSized(search, @"_NSGraphicsView", 96.0, 120.0, 36.0, 48.0)
        ?: (GGPPNoShareLinkIsPillGraphics(pillGraphics) ? pillGraphics : nil);
    if (!graphics && search.superview) {
        graphics = GGPPNoShareLinkFindSized(search.superview, @"_NSGraphicsView", 96.0, 120.0, 36.0, 48.0);
    }
    NSView *host = graphics;
    if (!host) {
        host = GGPPNoShareLinkFindSized(search, @"ToolbarPillFirstMouseNSView", 96.0, 140.0, 36.0, 52.0);
    }
    if (!host) {
        host = installer ?: pillParent;
    }
    if (!host) {
        return nil;
    }
    NSString *hostName = NSStringFromClass(host.class);
    if ([hostName containsString:@"NSThemeFrame"] ||
        [hostName containsString:@"NSNextStepFrame"] ||
        [hostName containsString:@"NSToolbarItemViewer"]) {
        return nil;
    }
    return host;
}

static void GGPPNoShareLinkPunchColumn(NSWindow *window) {
    NSView *root = window.contentView.superview ?: window.contentView;
    if (!root) {
        return;
    }
    NSRect headerBand = NSMakeRect(MAX(0.0, window.frame.size.width - 280.0),
                                   MAX(0.0, window.frame.size.height - 90.0),
                                   280.0,
                                   90.0);
    NSView *shareLeaf = nil;
    NSView *pillGraphics = nil;
    NSView *pillParent = nil;
    NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:root];
    NSInteger visits = 0;
    static NSInteger walkLogs;
    while (stack.count && visits < 80) {
        NSView *view = stack.lastObject;
        [stack removeLastObject];
        visits += 1;
        NSString *name = NSStringFromClass(view.class);
        NSRect win = [view convertRect:view.bounds toView:nil];
        NSSize size = view.bounds.size;
        if (walkLogs < 12 &&
            NSIntersectsRect(win, headerBand) &&
            size.width >= 12.0 && size.width <= 280.0 &&
            size.height >= 12.0 && size.height <= 72.0) {
            walkLogs += 1;
            GGPPLog(@"noShare columnWalk class=%@ ident=%@ size=%@ win=%@",
                    name,
                    GGPPNoShareLinkIdent(view),
                    NSStringFromSize(size),
                    NSStringFromRect(win));
        }
        NSString *ident = GGPPNoShareLinkIdent(view);
        if ([ident.lowercaseString containsString:@"share_button"] ||
            [ident.lowercaseString containsString:@"tab_stop_share"]) {
            shareLeaf = view;
        } else if (!shareLeaf &&
                   NSIntersectsRect(win, headerBand) && NSMinX(win) >= 200.0 &&
                   size.width >= 24.0 && size.width <= 48.0 &&
                   size.height >= 24.0 && size.height <= 48.0 &&
                   ![name containsString:@"FocusRingView"]) {
            shareLeaf = view;
        } else if (shareLeaf &&
                   NSIntersectsRect(win, headerBand) &&
                   size.width >= 24.0 && size.width <= 48.0 &&
                   size.height >= 24.0 && size.height <= 48.0 &&
                   ![name containsString:@"FocusRingView"] &&
                   NSMinX(win) + 1.0 < NSMinX([shareLeaf convertRect:shareLeaf.bounds toView:nil]) &&
                   !([GGPPNoShareLinkIdent(shareLeaf).lowercaseString containsString:@"share_button"] ||
                     [GGPPNoShareLinkIdent(shareLeaf).lowercaseString containsString:@"tab_stop_share"])) {
            shareLeaf = view;
        }
        if (NSIntersectsRect(win, headerBand) && NSMinX(win) >= 200.0) {
            if (!pillGraphics && GGPPNoShareLinkIsPillGraphics(view)) {
                pillGraphics = view;
            }
            if (GGPPNoShareLinkIsPillParent(view) &&
                (!pillParent || view.bounds.size.width > pillParent.bounds.size.width)) {
                pillParent = view;
            }
        }
        if ([name containsString:@"_NSText"] ||
            [name containsString:@"AccessibleMarkdown"] ||
            [name containsString:@"AttachmentTextView"] ||
            [name containsString:@"BottomAnchored"] ||
            [name containsString:@"CellContentWrapper"] ||
            [name containsString:@"NSSplitView"] ||
            [name containsString:@"OmnichatView"]) {
            continue;
        }
        if (view != root && size.height > 120.0 && size.width > 400.0 &&
            ![name containsString:@"Titlebar"] &&
            ![name containsString:@"Toolbar"]) {
            continue;
        }
        for (NSView *sub in view.subviews.reverseObjectEnumerator) {
            [stack addObject:sub];
        }
    }
    if (!shareLeaf) {
        return;
    }
    NSView *above = nil;
    NSView *host = GGPPNoShareLinkShareCoverHost(shareLeaf, pillGraphics, pillParent, &above);
    GGPPHideView(shareLeaf);
    if (!host) {
        return;
    }
    NSRect slot = [host convertRect:shareLeaf.bounds fromView:shareLeaf];
    GGPPCoverChromeSlotAbove(host, above, slot, @"share");
    static NSInteger coverHostLogs;
    if (coverHostLogs < 8) {
        coverHostLogs += 1;
        GGPPLog(@"noShare coverHost class=%@ above=%@ slot=%@ graphics=%@ last=%@",
                NSStringFromClass(host.class),
                above ? NSStringFromClass(above.class) : @"-",
                NSStringFromRect(slot),
                pillGraphics ? NSStringFromClass(pillGraphics.class) : @"-",
                host.subviews.lastObject ? NSStringFromClass(host.subviews.lastObject.class) : @"-");
    }
}

static void GGPPNoShareLinkApply(GGPPPatch *patch) {
    if (!GGPPEffectiveOn(patch) || !GGPPBoolSetting(patch, @"hideChatShare", YES)) {
        return;
    }
    GGPPBeginWorkBudget();
    NSTimeInterval deadline = CACurrentMediaTime() + 0.024;
    static NSInteger applyLogs;
    static NSInteger headerShareLogs;
    static NSInteger leafLogs;
    for (NSWindow *window in GGPPGeminiWindows()) {
        if (CACurrentMediaTime() >= deadline) {
            break;
        }
        NSView *root = window.contentView;
        if (!root) {
            continue;
        }
        if (root.superview) {
            root = root.superview;
        }
        CGFloat windowH = window.frame.size.height;
        CGFloat windowW = window.frame.size.width;
        NSRect headerBand = NSMakeRect(MAX(0.0, windowW - 280.0), MAX(0.0, windowH - 90.0), 280.0, 90.0);
        NSMutableArray<NSView *> *headerIcons = [NSMutableArray array];
        NSMutableSet<NSValue *> *seen = [NSMutableSet set];
        NSInteger visits = 0;
        if (applyLogs < 4) {
            applyLogs += 1;
            GGPPLog(@"noShare apply window=%@ size=%@",
                    window.title ?: @"",
                    NSStringFromSize(window.frame.size));
        }
        GGPPNoShareLinkCollect(root, window, headerBand, seen, headerIcons, &visits, &leafLogs, deadline);
        NSMutableArray<NSView *> *topRow = [NSMutableArray array];
        CGFloat topY = -1.0;
        for (NSView *icon in headerIcons) {
            CGFloat y = NSMinY(GGPPNoShareLinkWindowRect(icon));
            if (y > topY) {
                topY = y;
            }
        }
        for (NSView *icon in headerIcons) {
            if (fabs(NSMinY(GGPPNoShareLinkWindowRect(icon)) - topY) <= 12.0) {
                [topRow addObject:icon];
            }
        }
        NSArray<NSView *> *shareSlots = GGPPNoShareLinkHeaderShareSlots(topRow);
        static NSMutableSet<NSString *> *clusterSigs;
        if (!clusterSigs) {
            clusterSigs = [NSMutableSet set];
        }
        NSMutableArray<NSString *> *iconFrames = [NSMutableArray array];
        for (NSView *icon in topRow) {
            [iconFrames addObject:[NSString stringWithFormat:@"%@%@",
                                   GGPPNoShareLinkIdent(icon),
                                   NSStringFromRect(GGPPNoShareLinkWindowRect(icon))]];
        }
        NSMutableArray<NSString *> *slotFrames = [NSMutableArray array];
        for (NSView *icon in shareSlots) {
            [slotFrames addObject:NSStringFromRect(GGPPNoShareLinkWindowRect(icon))];
        }
        NSString *sig = [NSString stringWithFormat:@"%@|%ld|%ld",
                         window.title ?: @"",
                         (long)headerIcons.count,
                         (long)shareSlots.count];
        BOOL hasTranscript = GGPPWindowHasTranscript(window);
        static NSInteger transcriptClusterLogs;
        BOOL shouldLog = NO;
        if (hasTranscript && transcriptClusterLogs < 8) {
            transcriptClusterLogs += 1;
            shouldLog = YES;
        } else if (![clusterSigs containsObject:sig] && clusterSigs.count < 24) {
            [clusterSigs addObject:sig];
            shouldLog = YES;
        }
        if (shouldLog) {
            GGPPLog(@"noShare headerCluster title=%@ count=%ld slots=%ld visits=%ld icons=%@ frames=%@",
                    window.title ?: @"",
                    (long)headerIcons.count,
                    (long)shareSlots.count,
                    (long)visits,
                    [iconFrames componentsJoinedByString:@"|"],
                    [slotFrames componentsJoinedByString:@"|"]);
        }
        NSView *share = nil;
        for (NSView *slot in shareSlots) {
            BOOL screen = GGPPNoShareLinkIsScreenShare(GGPPNoShareLinkIdent(slot));
            BOOL shareText = NO;
            for (NSString *item in GGPPNoShareLinkTexts(slot)) {
                if (GGPPNoShareLinkIsScreenShare(item)) {
                    screen = YES;
                    break;
                }
                if (GGPPNoShareLinkIsShareText(item)) {
                    shareText = YES;
                }
            }
            if (screen || GGPPNoShareLinkSkipHeaderIdent(GGPPNoShareLinkIdent(slot))) {
                continue;
            }
            if (shareText) {
                share = slot;
                break;
            }
        }
        if (!share && shareSlots.count >= 3) {
            NSView *leftmost = shareSlots.firstObject;
            BOOL screen = GGPPNoShareLinkIsScreenShare(GGPPNoShareLinkIdent(leftmost));
            for (NSString *item in GGPPNoShareLinkTexts(leftmost)) {
                if (GGPPNoShareLinkIsScreenShare(item)) {
                    screen = YES;
                    break;
                }
            }
            if (!screen && !GGPPNoShareLinkSkipHeaderIdent(GGPPNoShareLinkIdent(leftmost))) {
                share = leftmost;
            }
        }
        if (share) {
            GGPPHideView(share);
            if (headerShareLogs < 8) {
                headerShareLogs += 1;
                NSRect shareWin = GGPPNoShareLinkWindowRect(share);
                GGPPLog(@"noShare headerShare class=%@ ident=%@ labels=%@ frame=%@",
                        NSStringFromClass(share.class),
                        GGPPNoShareLinkIdent(share),
                        [GGPPNoShareLinkTexts(share) componentsJoinedByString:@"|"],
                        NSStringFromRect(shareWin));
            }
        }
        if (hasTranscript) {
            /* Clip the titlebar share slot only. Do not even-odd-punch
             * 500–900×80–280 cells (gray transcript/canvas blocks). */
            GGPPNoShareLinkPunchColumn(window);
        }
    }
}

GGPP_PATCH(GGPPNoShareLinkPatch) {
    .key = @"noShareLink",
    .defaultOn = YES,
    .order = 51,
    .title = @"NoShareLink",
    .detail = @"Hide buttons that create public share links.",
    .section = @"Privacy",
    .symbol = @"square.and.arrow.up",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingBool, .key = @"hideChatShare", .defaultBool = YES },
        { .kind = GGPPSettingBool, .key = @"hidePublicLinks", .defaultBool = NO }
    ),
    .hides = GGPPNoShareLinkHides,
    .hidesLabel = GGPPNoShareLinkHidesLabel,
    .apply = GGPPNoShareLinkApply,
};
