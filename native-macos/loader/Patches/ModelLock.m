#import "StdPatch.h"
#import <ApplicationServices/ApplicationServices.h>
#include <unistd.h>

static const NSTimeInterval GGPPModelLockBudget = 0.016;
static const NSInteger GGPPModelLockMaxViews = 4000;

static BOOL GGPPModelLockUserOverride;
static BOOL GGPPModelLockPressedOnce;
static BOOL GGPPModelLockSettled;
static BOOL GGPPModelLockSawThread;
static BOOL GGPPModelLockSawHome;
static BOOL GGPPModelLockSynthetic;
static BOOL GGPPModelLockApplying;
static NSTimeInterval GGPPModelLockOpenedAt;
static NSTimeInterval GGPPModelLockLastPress;
static NSTimeInterval GGPPModelLockSyntheticUntil;
static NSInteger GGPPModelLockOpenTries;
static NSInteger GGPPModelLockOptionTries;
static NSInteger GGPPModelLockHomeMisses;
static NSInteger GGPPModelLockEmptyTicks;
static BOOL GGPPModelLockSawLocked;
static BOOL GGPPModelLockUnavailable;
static NSArray<NSString *> *GGPPModelLockMenuNames;
static NSInteger GGPPModelLockNextCycles;
static NSString *GGPPModelLockStartChip;
static NSString *GGPPModelLockCycleChip;
static BOOL GGPPModelLockSawOtherChip;
static NSInteger GGPPModelLockAxTries;
static NSInteger GGPPModelLockTypeaheadTries;
static NSInteger GGPPModelLockChipClickTries;
static NSInteger GGPPModelLockPopoverRowTries;
static NSInteger GGPPModelLockShortReclicks;
static BOOL GGPPModelLockDumpedOpen;
static BOOL GGPPModelLockDismissedLoading;
static NSInteger GGPPModelLockWindowDumps;
static id GGPPModelLockMouseMonitor;
static id GGPPModelLockKeyMonitor;
static dispatch_source_t GGPPModelLockTimer;

static NSString *GGPPModelLockTarget(GGPPPatch *patch) {
    NSString *value = GGPPStringSetting(patch, @"target", @"Neon");
    return value.length ? value : @"Neon";
}

static BOOL GGPPModelLockSkipWindow(NSWindow *window) {
    if (!window) {
        return YES;
    }
    NSString *title = window.title ?: @"";
    return [title isEqualToString:@"GG++"] || [title hasPrefix:@"GG++ "];
}

static BOOL GGPPModelLockTitleLooksNewChat(NSString *title) {
    if (title.length == 0) {
        return NO;
    }
    return [title localizedCaseInsensitiveContainsString:@"New chat"] ||
           [title localizedCaseInsensitiveContainsString:@"新聊天"] ||
           [title localizedCaseInsensitiveContainsString:@"新对话"] ||
           [title containsString:@"发起新对话"];
}

static BOOL GGPPModelLockTitleLooksThread(NSString *title) {
    if (title.length == 0) {
        return NO;
    }
    if (GGPPModelLockTitleLooksNewChat(title)) {
        return NO;
    }
    if ([title isEqualToString:@"Gemini"] ||
        [title isEqualToString:@"Gemini++"] ||
        [title isEqualToString:@"Gemini —"] ||
        [title isEqualToString:@"Gemini-"] ||
        title.length < 3) {
        return NO;
    }
    return YES;
}

static BOOL GGPPModelLockIsSyntheticNow(void) {
    NSTimeInterval now = CACurrentMediaTime();
    if (GGPPModelLockSyntheticUntil > 0 && now >= GGPPModelLockSyntheticUntil) {
        GGPPModelLockSynthetic = NO;
        GGPPModelLockSyntheticUntil = 0;
    }
    return GGPPModelLockSynthetic || (GGPPModelLockSyntheticUntil > 0 && now < GGPPModelLockSyntheticUntil);
}

static NSString *GGPPModelLockIdent(NSView *view) {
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

static BOOL GGPPModelLockIsPicker(NSView *view) {
    return [GGPPModelLockIdent(view) isEqualToString:@"tab_stop_model_selector"];
}

static BOOL GGPPModelLockChromeIdent(NSString *ident) {
    if (ident.length == 0) {
        return NO;
    }
    return [ident containsString:@"chat-input-mode"] ||
           [ident containsString:@"mic_button"] ||
           [ident containsString:@"stc_button"];
}

static BOOL GGPPModelLockTextHits(NSString *text, NSString *target) {
    if (text.length == 0 || target.length == 0) {
        return NO;
    }
    NSString *folded = text.lowercaseString;
    NSString *needle = target.lowercaseString;
    if ([folded containsString:needle]) {
        return YES;
    }
    if ([needle isEqualToString:@"neon"] &&
        ([text containsString:@"更深入的分析"] ||
         [folded containsString:@"deeper analysis"] ||
         [folded containsString:@"4 neon"])) {
        return YES;
    }
    if ([needle isEqualToString:@"hydrogen"] &&
        ([text containsString:@"日常帮助"] || [folded containsString:@"everyday help"])) {
        return YES;
    }
    if ([needle isEqualToString:@"carbon"] && [text containsString:@"代码和复杂工作"]) {
        return YES;
    }
    return NO;
}

static BOOL GGPPModelLockLabelsHit(NSArray<NSString *> *labels, NSString *target) {
    for (NSString *label in labels) {
        if (GGPPModelLockTextHits(label, target)) {
            return YES;
        }
    }
    return NO;
}

static NSArray<NSString *> *GGPPModelLockKnownNames(void) {
    return @[ @"Hydrogen", @"Carbon", @"Neon", @"Argon", @"Auto", @"Gemini", @"Fast" ];
}

static NSString *GGPPModelLockKnownInText(NSString *text) {
    if (text.length == 0) {
        return @"";
    }
    NSString *found = @"";
    NSInteger hits = 0;
    for (NSString *known in GGPPModelLockKnownNames()) {
        if (!GGPPModelLockTextHits(text, known)) {
            continue;
        }
        hits += 1;
        found = known;
    }
    return hits == 1 ? found : @"";
}

static BOOL GGPPModelLockHomeText(NSString *text) {
    if (text.length == 0) {
        return NO;
    }
    /* Sidebar "发起新对话" is always present; do not treat it as home.
     * Task placeholder "描述任务" lives in the composer on home AND threads. */
    /* "问问 Gemini" is the chat composer placeholder on threads too.
     * "描述任务" is the task composer; already excluded. */
    return [text containsString:@"想聊点什么"] ||
           [text containsString:@"让我来"] ||
           [text containsString:@"需要我帮你做点什么"] ||
           [text containsString:@"有什么要我马上"] ||
           [text containsString:@"你出点子"] ||
           [text containsString:@"我来行动"] ||
           [text containsString:@"What can I help"] ||
           [text containsString:@"How can I help"] ||
           [text containsString:@"What should we get done"];
}

static NSArray<NSString *> *GGPPModelLockViewLabels(NSView *view) {
    NSMutableArray<NSString *> *labels = [NSMutableArray array];
    void (^add)(NSString *) = ^(NSString *text) {
        if (text.length && ![labels containsObject:text]) {
            [labels addObject:text];
        }
    };
    add(view.identifier);
    for (NSString *label in GGPPElementLabels(view)) {
        add(label);
    }
    @try {
        if ([view respondsToSelector:@selector(accessibilityTitle)]) {
            add([view accessibilityTitle]);
        }
        if ([view respondsToSelector:@selector(accessibilityLabel)]) {
            add([view accessibilityLabel]);
        }
        if ([view respondsToSelector:@selector(accessibilityRoleDescription)]) {
            add([view accessibilityRoleDescription]);
        }
        if ([view respondsToSelector:@selector(accessibilityValue)]) {
            id value = [view accessibilityValue];
            if ([value isKindOfClass:[NSString class]]) {
                add(value);
            }
        }
    } @catch (__unused NSException *ex) {
    }
    return labels;
}

static NSString *GGPPModelLockChipName(NSView *picker) {
    NSArray<NSString *> *labels = GGPPModelLockViewLabels(picker);
    static NSArray<NSString *> *suffixes;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        suffixes = @[ @"，选择模型", @", Choose model", @", choose model", @"，选择" ];
    });
    for (NSString *label in labels) {
        NSString *prefix = label;
        for (NSString *suffix in suffixes) {
            NSRange range = [label rangeOfString:suffix];
            if (range.location == NSNotFound) {
                continue;
            }
            prefix = [[label substringToIndex:range.location]
                      stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
            break;
        }
        NSString *known = GGPPModelLockKnownInText(prefix);
        if (known.length) {
            return known;
        }
    }
    NSString *found = @"";
    NSInteger hits = 0;
    for (NSString *known in GGPPModelLockKnownNames()) {
        if (!GGPPModelLockLabelsHit(labels, known)) {
            continue;
        }
        hits += 1;
        found = known;
    }
    return hits == 1 ? found : @"";
}

static BOOL GGPPModelLockChipIsAuto(NSString *current) {
    if (!current.length) {
        return NO;
    }
    return [current isEqualToString:@"Gemini"] ||
           [current isEqualToString:@"Auto"] ||
           [current isEqualToString:@"自动"] ||
           [current isEqualToString:@"Fast"];
}

static BOOL GGPPModelLockLooksLocked(NSArray<NSString *> *labels) {
    for (NSString *label in labels) {
        if (label.length == 0) {
            continue;
        }
        NSString *folded = label.lowercaseString;
        if ([label containsString:@"锁"] ||
            [folded containsString:@"upgrade"] ||
            [label containsString:@"升级"] ||
            [folded containsString:@"lock icon"] ||
            [folded containsString:@"locked"]) {
            return YES;
        }
    }
    return NO;
}

static NSArray<NSView *> *GGPPModelLockChildViews(NSView *view) {
    NSMutableArray<NSView *> *children = [NSMutableArray array];
    NSMutableSet<NSValue *> *seen = [NSMutableSet set];
    void (^add)(NSView *) = ^(NSView *child) {
        if (!child) {
            return;
        }
        NSValue *key = [NSValue valueWithNonretainedObject:child];
        if ([seen containsObject:key]) {
            return;
        }
        [seen addObject:key];
        [children addObject:child];
    };
    for (NSView *sub in [view.subviews copy]) {
        if (!sub.hidden) {
            add(sub);
        }
    }
    @try {
        if ([view respondsToSelector:@selector(accessibilityChildren)]) {
            NSArray *ax = [view accessibilityChildren];
            if ([ax isKindOfClass:[NSArray class]]) {
                for (id child in ax) {
                    if ([child isKindOfClass:[NSView class]] && ![(NSView *)child isHidden]) {
                        add(child);
                    }
                }
            }
        }
        if ([view respondsToSelector:@selector(accessibilityVisibleChildren)]) {
            NSArray *ax = [view accessibilityVisibleChildren];
            if ([ax isKindOfClass:[NSArray class]]) {
                for (id child in ax) {
                    if ([child isKindOfClass:[NSView class]] && ![(NSView *)child isHidden]) {
                        add(child);
                    }
                }
            }
        }
    } @catch (__unused NSException *ex) {
    }
    return children;
}

static NSArray<NSString *> *GGPPModelLockJoinedLabels(NSView *view, NSInteger depth) {
    NSMutableArray<NSString *> *labels = [NSMutableArray array];
    NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:view];
    NSMutableSet<NSValue *> *seen = [NSMutableSet set];
    NSInteger visits = 0;
    while (stack.count && visits < 64) {
        NSView *current = stack.lastObject;
        [stack removeLastObject];
        NSValue *key = [NSValue valueWithNonretainedObject:current];
        if ([seen containsObject:key]) {
            continue;
        }
        [seen addObject:key];
        visits += 1;
        for (NSString *label in GGPPModelLockViewLabels(current)) {
            if (![labels containsObject:label]) {
                [labels addObject:label];
            }
        }
        NSInteger hops = 0;
        for (NSView *walk = current; walk && walk != view; walk = walk.superview) {
            hops += 1;
        }
        if (hops >= depth) {
            continue;
        }
        NSArray<NSView *> *kids = GGPPModelLockChildViews(current);
        for (NSInteger i = (NSInteger)kids.count - 1; i >= 0; i--) {
            [stack addObject:kids[(NSUInteger)i]];
        }
    }
    return labels;
}

static BOOL GGPPModelLockLooksButton(NSView *view) {
    NSString *name = NSStringFromClass(view.class);
    if ([name containsString:@"LumiKey"] ||
        [name containsString:@"ModelPicker"] ||
        [name containsString:@"NSButton"] ||
        [name hasSuffix:@"Button"]) {
        return YES;
    }
    @try {
        if ([view respondsToSelector:@selector(accessibilityRole)]) {
            id role = [view accessibilityRole];
            if ([role isEqual:@"AXButton"] ||
                [role isEqual:@"AXMenuItem"] ||
                [role isEqual:@"AXRadioButton"] ||
                [role isEqual:@"AXCheckBox"] ||
                [role isEqual:@"AXPopUpButton"] ||
                [role isEqual:@"AXMenuButton"] ||
                [role isEqual:@"AXCell"] ||
                [role isEqual:@"AXRow"]) {
                return YES;
            }
        }
        if ([view respondsToSelector:@selector(accessibilityPerformPress)]) {
            return YES;
        }
    } @catch (__unused NSException *ex) {
    }
    return NO;
}

static BOOL GGPPModelLockLooksOptionSize(NSSize size) {
    return size.width >= 40.0 && size.width <= 640.0 &&
           size.height >= 12.0 && size.height <= 160.0;
}

static void GGPPModelLockLogPopoverOnce(NSWindow *window);
static NSRect GGPPModelLockChipScreen(void);
static BOOL GGPPModelLockPopoverLooksLoading(NSWindow *window);

static NSWindow *GGPPModelLockPrimaryWindow(void) {
    NSWindow *best = nil;
    CGFloat bestArea = 0;
    for (NSWindow *window in GGPPGeminiWindows()) {
        if (GGPPModelLockSkipWindow(window)) {
            continue;
        }
        if (window.isMainWindow && window.frame.size.width >= 600.0) {
            return window;
        }
        CGFloat area = window.frame.size.width * window.frame.size.height;
        if (!best || area > bestArea) {
            best = window;
            bestArea = area;
        }
    }
    return best;
}

static BOOL GGPPModelLockLooksSidebarHost(NSWindow *window) {
    if (!window) {
        return NO;
    }
    NSWindow *primary = GGPPModelLockPrimaryWindow();
    if (window == primary) {
        return NO;
    }
    NSRect frame = window.frame;
    NSRect mainFrame = primary ? primary.frame : NSZeroRect;
    BOOL nearLeft = frame.origin.x < 80.0 ||
                    (primary && frame.origin.x <= mainFrame.origin.x + 24.0);
    NSRect chip = GGPPModelLockChipScreen();
    BOOL farFromChip = NSIsEmptyRect(chip) ||
                       NSMaxX(frame) < NSMinX(chip) - 24.0 ||
                       fabs(NSMidX(frame) - NSMidX(chip)) > 300.0;
    BOOL sidebarSize = frame.size.width >= 180.0 && frame.size.width <= 620.0 &&
                       frame.size.height >= 180.0;
    return nearLeft && farFromChip && sidebarSize;
}

static BOOL GGPPModelLockPopoverIsTall(NSWindow *window) {
    if (!window) {
        return NO;
    }
    NSSize size = window.frame.size;
    return size.height >= 120.0 && size.width >= 200.0 && size.width <= 520.0;
}

static BOOL GGPPModelLockLooksPopoverWindow(NSWindow *window) {
    if (!window || GGPPModelLockSkipWindow(window)) {
        return NO;
    }
    NSString *name = NSStringFromClass(window.class);
    if ([name containsString:@"NSStatusBar"] ||
        [name containsString:@"NSMenuExtra"] ||
        [name containsString:@"NSMenu"]) {
        return NO;
    }
    NSRect frame = window.frame;
    /* Sidebar host / TextKit offscreen surface. Never treat as the model menu. */
    if (frame.origin.x < 80.0) {
        return NO;
    }
    if (([name containsString:@"TUINSWindow"] || [name isEqualToString:@"TUINSWindow"]) &&
        frame.origin.x <= 1.0 && frame.origin.y <= 1.0 &&
        frame.size.width >= 480.0 && frame.size.width <= 520.0 &&
        frame.size.height >= 480.0 && frame.size.height <= 520.0) {
        return NO;
    }
    if (frame.origin.x <= 1.0 && frame.origin.y <= 1.0 &&
        fabs(frame.size.width - 500.0) < 24.0 &&
        fabs(frame.size.height - 500.0) < 24.0) {
        return NO;
    }
    /* Chip-adjacent tooltip/collapsed picker is ~76px; keep min height ~40. */
    if (frame.size.width < 80.0 || frame.size.height < 40.0) {
        return NO;
    }
    NSWindow *primary = GGPPModelLockPrimaryWindow();
    if (window == primary) {
        return NO;
    }
    if (window.isMainWindow && frame.size.width >= 700.0 && frame.size.height >= 600.0) {
        return NO;
    }
    if (GGPPModelLockLooksSidebarHost(window)) {
        return NO;
    }
    NSRect chip = GGPPModelLockChipScreen();
    BOOL near = !NSIsEmptyRect(chip) &&
                NSIntersectsRect(frame, NSInsetRect(chip, -380.0, -460.0));
    BOOL named = [name containsString:@"Popover"] ||
                 [name containsString:@"_NSPopoverWindow"] ||
                 [name containsString:@"ModelPicker"];
    NSString *title = window.title ?: @"";
    if (title.length && !named && !near) {
        return NO;
    }
    if (!near && !named && (frame.size.width > 640.0 || frame.size.height > 760.0)) {
        return NO;
    }
    if (near || named) {
        GGPPModelLockLogPopoverOnce(window);
        return YES;
    }
    return NO;
}

static NSSize GGPPModelLockAXSize(id element) {
    if ([element isKindOfClass:[NSView class]]) {
        return ((NSView *)element).bounds.size;
    }
    @try {
        if ([element respondsToSelector:@selector(accessibilityFrame)]) {
            return [element accessibilityFrame].size;
        }
    } @catch (__unused NSException *ex) {
    }
    return NSZeroSize;
}

static NSString *GGPPModelLockAXIdent(id element) {
    if ([element isKindOfClass:[NSView class]]) {
        return GGPPModelLockIdent((NSView *)element);
    }
    @try {
        if ([element respondsToSelector:@selector(accessibilityIdentifier)]) {
            NSString *ident = [element accessibilityIdentifier];
            if (ident.length) {
                return ident;
            }
        }
    } @catch (__unused NSException *ex) {
    }
    return @"";
}

static NSWindow *GGPPModelLockWindowOf(id element) {
    if ([element isKindOfClass:[NSWindow class]]) {
        return (NSWindow *)element;
    }
    if ([element isKindOfClass:[NSView class]]) {
        return [(NSView *)element window];
    }
    @try {
        if ([element respondsToSelector:@selector(window)]) {
            id window = [element window];
            if ([window isKindOfClass:[NSWindow class]]) {
                return window;
            }
        }
        if ([element respondsToSelector:@selector(accessibilityWindow)]) {
            id window = [element accessibilityWindow];
            if ([window isKindOfClass:[NSWindow class]]) {
                return window;
            }
        }
    } @catch (__unused NSException *ex) {
    }
    return nil;
}

static BOOL GGPPModelLockSkipOptionWalk(id element) {
    if (!element) {
        return YES;
    }
    NSString *ident = GGPPModelLockAXIdent(element);
    if ([ident hasPrefix:@"sidebar.conversation"] ||
        [ident containsString:@"sidenav"] ||
        [ident isEqualToString:@"sidebar"] ||
        [ident containsString:@"conversation-list"]) {
        return YES;
    }
    NSWindow *window = GGPPModelLockWindowOf(element);
    /* AX nodes in the 500x500 picker often have no NSWindow. Do not
     * class-skip those or the walk dies at visited=4. */
    if (!window || GGPPModelLockLooksPopoverWindow(window)) {
        return NO;
    }
    NSString *name = NSStringFromClass([element class]);
    if ([name containsString:@"ListTable"] ||
        [name containsString:@"OutlineRow"] ||
        [name containsString:@"NavigationSplit"] ||
        [name containsString:@"Sidebar"]) {
        return YES;
    }
    return NO;
}

static NSArray<NSString *> *GGPPModelLockAXLabels(id element) {
    if ([element isKindOfClass:[NSView class]]) {
        return GGPPModelLockViewLabels((NSView *)element);
    }
    NSMutableArray<NSString *> *labels = [NSMutableArray array];
    void (^add)(NSString *) = ^(NSString *text) {
        if (text.length && ![labels containsObject:text]) {
            [labels addObject:text];
        }
    };
    /* SwiftUI.AccessibilityNode SIGSEGVs inside GGPPElementLabels. */
    @try {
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
            id value = [element accessibilityValue];
            if ([value isKindOfClass:[NSString class]]) {
                add(value);
            }
        }
    } @catch (__unused NSException *ex) {
    }
    return labels;
}

static NSArray *GGPPModelLockAXKids(id element) {
    NSMutableArray *children = [NSMutableArray array];
    NSMutableSet<NSValue *> *seen = [NSMutableSet set];
    void (^add)(id) = ^(id child) {
        if (!child) {
            return;
        }
        NSValue *key = [NSValue valueWithNonretainedObject:child];
        if ([seen containsObject:key]) {
            return;
        }
        [seen addObject:key];
        if ([child isKindOfClass:[NSView class]] && [(NSView *)child isHidden]) {
            return;
        }
        [children addObject:child];
    };
    if ([element isKindOfClass:[NSView class]]) {
        for (NSView *sub in [((NSView *)element).subviews copy]) {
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

static NSArray<NSString *> *GGPPModelLockJoinedAXLabels(id element, NSInteger depth) {
    NSMutableArray<NSString *> *labels = [NSMutableArray array];
    NSMutableArray *stack = [NSMutableArray arrayWithObject:element];
    NSMutableSet<NSValue *> *seen = [NSMutableSet set];
    NSInteger visits = 0;
    while (stack.count && visits < 64) {
        id current = stack.lastObject;
        [stack removeLastObject];
        NSValue *key = [NSValue valueWithNonretainedObject:current];
        if ([seen containsObject:key]) {
            continue;
        }
        [seen addObject:key];
        visits += 1;
        for (NSString *label in GGPPModelLockAXLabels(current)) {
            if (![labels containsObject:label]) {
                [labels addObject:label];
            }
        }
        if (depth <= 0) {
            continue;
        }
        NSInteger hops = 0;
        id walk = current;
        while (walk && walk != element && hops < 32) {
            hops += 1;
            id parent = nil;
            if ([walk isKindOfClass:[NSView class]]) {
                parent = ((NSView *)walk).superview;
            } else if ([walk respondsToSelector:@selector(accessibilityParent)]) {
                @try {
                    parent = [walk accessibilityParent];
                } @catch (__unused NSException *ex) {
                    parent = nil;
                }
            }
            if (!parent || parent == walk) {
                break;
            }
            walk = parent;
        }
        if (hops >= depth) {
            continue;
        }
        NSArray *kids = GGPPModelLockAXKids(current);
        for (NSInteger i = (NSInteger)kids.count - 1; i >= 0; i--) {
            [stack addObject:kids[(NSUInteger)i]];
        }
    }
    return labels;
}

static BOOL GGPPModelLockLooksButtonElement(id element) {
    if ([element isKindOfClass:[NSView class]] && GGPPModelLockLooksButton((NSView *)element)) {
        return YES;
    }
    @try {
        if ([element respondsToSelector:@selector(accessibilityRole)]) {
            id role = [element accessibilityRole];
            if ([role isEqual:@"AXButton"] ||
                [role isEqual:@"AXMenuItem"] ||
                [role isEqual:@"AXRadioButton"] ||
                [role isEqual:@"AXCheckBox"] ||
                [role isEqual:@"AXPopUpButton"] ||
                [role isEqual:@"AXMenuButton"] ||
                [role isEqual:@"AXCell"] ||
                [role isEqual:@"AXRow"]) {
                return YES;
            }
        }
    } @catch (__unused NSException *ex) {
    }
    return NO;
}

static id GGPPModelLockAXParent(id element) {
    if ([element isKindOfClass:[NSView class]]) {
        return ((NSView *)element).superview;
    }
    @try {
        if ([element respondsToSelector:@selector(accessibilityParent)]) {
            return [element accessibilityParent];
        }
    } @catch (__unused NSException *ex) {
    }
    return nil;
}

static BOOL GGPPModelLockLooksOptionElement(id element, NSString *target, BOOL requireSize) {
    if (!element) {
        return NO;
    }
    NSString *ident = GGPPModelLockAXIdent(element);
    if ([ident isEqualToString:@"tab_stop_model_selector"] || GGPPModelLockChromeIdent(ident)) {
        return NO;
    }
    if ([element isKindOfClass:[NSView class]] && GGPPModelLockIsPicker((NSView *)element)) {
        return NO;
    }
    NSString *cls = NSStringFromClass([element class]);
    if ([cls containsString:@"AccessibilityNode"]) {
        requireSize = NO;
    }
    if (requireSize && !GGPPModelLockLooksOptionSize(GGPPModelLockAXSize(element))) {
        return NO;
    }
    NSArray<NSString *> *joined = GGPPModelLockJoinedAXLabels(element, 4);
    if (!GGPPModelLockLabelsHit(joined, target)) {
        return NO;
    }
    if (GGPPModelLockLooksLocked(joined)) {
        GGPPModelLockSawLocked = YES;
        return NO;
    }
    return YES;
}

static BOOL GGPPModelLockLooksOption(NSView *view, NSString *target) {
    return GGPPModelLockLooksOptionElement(view, target, YES);
}

static id GGPPModelLockPressableElement(id element) {
    id fallback = element;
    for (NSInteger hop = 0; hop < 8 && element; hop++, element = GGPPModelLockAXParent(element)) {
        NSString *ident = GGPPModelLockAXIdent(element);
        if ([ident isEqualToString:@"tab_stop_model_selector"]) {
            return nil;
        }
        if ([element isKindOfClass:[NSView class]] && GGPPModelLockIsPicker((NSView *)element)) {
            return nil;
        }
        if (hop > 0 && !GGPPModelLockLooksOptionSize(GGPPModelLockAXSize(element))) {
            break;
        }
        fallback = element;
        if (GGPPModelLockLooksButtonElement(element)) {
            return element;
        }
    }
    return fallback;
}

static NSView *GGPPModelLockPressable(NSView *view) {
    id pressable = GGPPModelLockPressableElement(view);
    return [pressable isKindOfClass:[NSView class]] ? pressable : view;
}

static NSView *GGPPModelLockWindowRoot(NSWindow *window) {
    NSView *root = window.contentView;
    while (root.superview) {
        root = root.superview;
    }
    return root ?: window.contentView;
}

static NSArray<NSWindow *> *GGPPModelLockWindowsPopoverFirst(void) {
    NSArray<NSWindow *> *windows = GGPPGeminiWindows();
    return [windows sortedArrayUsingComparator:^NSComparisonResult(NSWindow *left, NSWindow *right) {
        CGFloat a = left.frame.size.width * left.frame.size.height;
        CGFloat b = right.frame.size.width * right.frame.size.height;
        if (a < b) {
            return NSOrderedAscending;
        }
        if (a > b) {
            return NSOrderedDescending;
        }
        return NSOrderedSame;
    }];
}

static void GGPPModelLockWalk(NSView *root,
                             NSTimeInterval deadline,
                             NSInteger *visited,
                             void (^visit)(NSView *view, BOOL *stop)) {
    if (!root || !visit) {
        return;
    }
    NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:root];
    NSMutableSet<NSValue *> *seen = [NSMutableSet set];
    BOOL stop = NO;
    while (stack.count && !stop && *visited < GGPPModelLockMaxViews && CACurrentMediaTime() < deadline) {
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
        NSArray<NSView *> *kids = GGPPModelLockChildViews(view);
        for (NSInteger i = (NSInteger)kids.count - 1; i >= 0; i--) {
            [stack addObject:kids[(NSUInteger)i]];
        }
    }
}

static BOOL GGPPModelLockTextLooksLoading(NSString *text) {
    if (text.length == 0) {
        return NO;
    }
    NSString *folded = text.lowercaseString;
    return [text containsString:@"正在加载模型"] ||
           [text containsString:@"正在加载"] ||
           [folded containsString:@"loading model"] ||
           [folded containsString:@"loading…"] ||
           [folded containsString:@"loading..."];
}

static BOOL GGPPModelLockPopoverLooksLoading(NSWindow *window) {
    if (!window) {
        return NO;
    }
    if (window.frame.size.height > 0.0 && window.frame.size.height < 120.0) {
        return YES;
    }
    if (GGPPModelLockTextLooksLoading(window.title)) {
        return YES;
    }
    for (NSString *label in GGPPModelLockJoinedAXLabels(window, 3)) {
        if (GGPPModelLockTextLooksLoading(label)) {
            return YES;
        }
    }
    NSView *root = GGPPModelLockWindowRoot(window);
    if (root) {
        for (NSString *label in GGPPModelLockJoinedLabels(root, 3)) {
            if (GGPPModelLockTextLooksLoading(label)) {
                return YES;
            }
        }
    }
    return NO;
}

static void GGPPModelLockLogPopoverOnce(NSWindow *window) {
    static NSMutableSet<NSNumber *> *seen;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        seen = [NSMutableSet set];
    });
    if (!window || seen.count >= 8) {
        return;
    }
    NSInteger band = window.frame.size.height < 120.0 ? 0 : 1;
    NSNumber *key = @(window.windowNumber * 10 + band);
    if ([seen containsObject:key]) {
        return;
    }
    [seen addObject:key];
    NSMutableArray<NSString *> *labels = [NSMutableArray array];
    void (^addLabel)(NSString *) = ^(NSString *text) {
        if (!text.length || [labels containsObject:text]) {
            return;
        }
        [labels addObject:text];
    };
    NSInteger visited = 0;
    NSView *root = GGPPModelLockWindowRoot(window);
    if (root) {
        GGPPModelLockWalk(root, CACurrentMediaTime() + 0.020, &visited, ^(NSView *view, BOOL *stop) {
            for (NSString *label in GGPPModelLockViewLabels(view)) {
                addLabel(label);
                if (labels.count >= 12) {
                    *stop = YES;
                    break;
                }
            }
        });
    }
    for (NSString *label in GGPPModelLockJoinedAXLabels(window, 4)) {
        addLabel(label);
        if (labels.count >= 16) {
            break;
        }
    }
    BOOL loading = !GGPPModelLockPopoverIsTall(window);
    for (NSString *label in labels) {
        if (GGPPModelLockTextLooksLoading(label)) {
            loading = YES;
            break;
        }
    }
    if (GGPPModelLockTextLooksLoading(window.title)) {
        loading = YES;
    }
    NSString *kind = loading ? @"tooltip" : @"menu";
    GGPPLog(@"modelLock popover class=%@ title=%@ size=%.0fx%.0f height=%.0f kind=%@ labels=%@",
            NSStringFromClass(window.class),
            window.title.length ? window.title : @"(untitled)",
            window.frame.size.width,
            window.frame.size.height,
            window.frame.size.height,
            kind,
            labels.count ? [labels componentsJoinedByString:@" | "] : @"-");
}

static NSView *GGPPModelLockFindPicker(NSTimeInterval deadline, NSInteger *visited) {
    NSView *cached = GGPPModelView(GGPPFrontGeminiWindow());
    if (cached && GGPPModelLockIsPicker(cached)) {
        return cached;
    }
    __block NSView *found = nil;
    for (NSWindow *window in GGPPGeminiWindows()) {
        if (found || CACurrentMediaTime() >= deadline) {
            break;
        }
        if (GGPPModelLockSkipWindow(window)) {
            continue;
        }
        GGPPModelLockWalk(GGPPModelLockWindowRoot(window), deadline, visited, ^(NSView *view, BOOL *stop) {
            if (!GGPPModelLockIsPicker(view)) {
                return;
            }
            found = view;
            *stop = YES;
        });
    }
    return found;
}

static void GGPPModelLockWalkAX(id root,
                               NSTimeInterval deadline,
                               NSInteger *visited,
                               void (^visit)(id element, BOOL *stop)) {
    if (!root || !visit) {
        return;
    }
    NSMutableArray *stack = [NSMutableArray arrayWithObject:root];
    NSMutableSet<NSValue *> *seen = [NSMutableSet set];
    BOOL stop = NO;
    while (stack.count && !stop && *visited < GGPPModelLockMaxViews && CACurrentMediaTime() < deadline) {
        id element = stack.lastObject;
        [stack removeLastObject];
        NSValue *key = [NSValue valueWithNonretainedObject:element];
        if ([seen containsObject:key]) {
            continue;
        }
        [seen addObject:key];
        *visited += 1;
        visit(element, &stop);
        if (stop) {
            break;
        }
        if (GGPPModelLockSkipOptionWalk(element)) {
            continue;
        }
        NSArray *kids = GGPPModelLockAXKids(element);
        for (NSInteger i = (NSInteger)kids.count - 1; i >= 0; i--) {
            [stack addObject:kids[(NSUInteger)i]];
        }
    }
}

static id GGPPModelLockFindOption(NSString *target, NSTimeInterval deadline, NSInteger *visited) {
    __block id found = nil;
    __block BOOL foundButton = NO;
    __block CGFloat foundArea = CGFLOAT_MAX;
    __block NSMutableArray<NSString *> *trace = [NSMutableArray array];
    void (^consider)(id, BOOL) = ^(id element, BOOL requireSize) {
        if (!GGPPModelLockLooksOptionElement(element, target, requireSize)) {
            return;
        }
        id pressable = GGPPModelLockPressableElement(element);
        if (!pressable) {
            return;
        }
        NSSize size = GGPPModelLockAXSize(pressable);
        CGFloat area = size.width * size.height;
        BOOL buttonish = GGPPModelLockLooksButtonElement(pressable);
        if (!found || (buttonish && !foundButton) || area < foundArea) {
            found = pressable;
            foundButton = buttonish;
            foundArea = area > 0 ? area : foundArea;
        }
    };
    void (^searchWindow)(NSWindow *, BOOL) = ^(NSWindow *window, BOOL requireSize) {
        if (found || !window || CACurrentMediaTime() >= deadline) {
            return;
        }
        NSView *root = GGPPModelLockWindowRoot(window);
        if (root) {
            GGPPModelLockWalk(root, deadline, visited, ^(NSView *view, BOOL *stop) {
                if (trace.count < 8) {
                    [trace addObject:NSStringFromClass(view.class)];
                }
                consider(view, requireSize);
                if (found) {
                    *stop = YES;
                }
            });
        }
        if (found || CACurrentMediaTime() >= deadline) {
            return;
        }
        GGPPModelLockWalkAX(window, deadline, visited, ^(id element, BOOL *stop) {
            if (trace.count < 8) {
                [trace addObject:NSStringFromClass([element class])];
            }
            consider(element, requireSize);
            if (found) {
                *stop = YES;
            }
        });
        if (found || !root || CACurrentMediaTime() >= deadline) {
            return;
        }
        GGPPModelLockWalkAX(root, deadline, visited, ^(id element, BOOL *stop) {
            consider(element, requireSize);
            if (found) {
                *stop = YES;
            }
        });
    };
    NSArray<NSWindow *> *windows = GGPPModelLockWindowsPopoverFirst();
    NSMutableArray<NSWindow *> *popovers = [NSMutableArray array];
    for (NSWindow *window in windows) {
        if (GGPPModelLockLooksPopoverWindow(window)) {
            [popovers addObject:window];
        }
    }
    NSArray<NSWindow *> *search = popovers.count ? popovers : windows;
    for (NSWindow *window in search) {
        if (CACurrentMediaTime() >= deadline) {
            break;
        }
        if (GGPPModelLockSkipWindow(window)) {
            continue;
        }
        searchWindow(window, YES);
        if (found) {
            return found;
        }
    }
    if (found || !popovers.count) {
        return found;
    }
    for (NSWindow *window in popovers) {
        if (CACurrentMediaTime() >= deadline) {
            break;
        }
        searchWindow(window, NO);
        if (found) {
            break;
        }
    }
    if (!found && trace.count && *visited < 16) {
        static NSInteger traceLogs;
        if (traceLogs < 4) {
            traceLogs += 1;
            GGPPLog(@"modelLock option trace visited=%ld classes=%@",
                    (long)*visited,
                    [trace componentsJoinedByString:@", "]);
        }
    }
    return found;
}

static BOOL GGPPModelLockMenuLooksOpen(NSString *target, NSTimeInterval deadline, NSInteger *visited) {
    __block BOOL open = NO;
    __block NSMutableSet<NSString *> *names = [NSMutableSet set];
    GGPPModelLockMenuNames = nil;
    for (NSWindow *window in GGPPModelLockWindowsPopoverFirst()) {
        if (CACurrentMediaTime() >= deadline) {
            break;
        }
        if (GGPPModelLockSkipWindow(window)) {
            continue;
        }
        BOOL popover = GGPPModelLockLooksPopoverWindow(window);
        if (popover) {
            open = YES;
        }
        NSView *root = GGPPModelLockWindowRoot(window);
        if (!root) {
            if (open) {
                break;
            }
            continue;
        }
        GGPPModelLockWalk(root, deadline, visited, ^(NSView *view, BOOL *stop) {
            (void)stop;
            if (GGPPModelLockIsPicker(view) ||
                [GGPPModelLockIdent(view) isEqualToString:@"tab_stop_model_selector"]) {
                return;
            }
            NSString *name = NSStringFromClass(view.class);
            if (([name containsString:@"ModelSelectorPopover"] ||
                 [name containsString:@"ModelPicker"]) &&
                view.bounds.size.height >= 80.0) {
                open = YES;
            }
            NSArray<NSString *> *labels = GGPPModelLockViewLabels(view);
            for (NSString *known in GGPPModelLockKnownNames()) {
                if (GGPPModelLockLooksOption(view, known) ||
                    (popover && GGPPModelLockLabelsHit(labels, known))) {
                    [names addObject:known];
                }
            }
            /* A real picker lists multiple models. The composer chip has one. */
            if (names.count >= 2) {
                open = YES;
            }
        });
        if (open && popover) {
            break;
        }
    }
    if (names.count) {
        GGPPModelLockMenuNames = [[names allObjects]
            sortedArrayUsingSelector:@selector(localizedCaseInsensitiveCompare:)];
    }
    static NSInteger nameLogs;
    if (nameLogs < 8 && (open || GGPPModelLockMenuNames.count)) {
        nameLogs += 1;
        GGPPLog(@"modelLock menu names=%@ open=%d target=%@",
                GGPPModelLockMenuNames.count ? [GGPPModelLockMenuNames componentsJoinedByString:@","] : @"-",
                open ? 1 : 0,
                target.length ? target : @"?");
    }
    return open;
}

static BOOL GGPPModelLockMenuLacksTarget(NSString *target) {
    if (!target.length || GGPPModelLockMenuNames.count == 0) {
        return NO;
    }
    BOOL others = NO;
    BOOL hasTarget = NO;
    for (NSString *name in GGPPModelLockMenuNames) {
        if ([name isEqualToString:@"Hydrogen"] ||
            [name isEqualToString:@"Carbon"] ||
            [name isEqualToString:@"Argon"]) {
            others = YES;
        }
        if (GGPPModelLockTextHits(name, target)) {
            hasTarget = YES;
        }
    }
    return others && !hasTarget;
}

static void GGPPModelLockStopTimer(void);
static void GGPPModelLockStartTimer(void);
static void GGPPModelLockApply(GGPPPatch *patch);

static BOOL GGPPModelLockPressView(id element) {
    if (!element) {
        return NO;
    }
    GGPPModelLockSynthetic = YES;
    GGPPModelLockSyntheticUntil = CACurrentMediaTime() + 0.5;
    GGPPModelLockLastPress = CACurrentMediaTime();
    if (GGPPPressView(element)) {
        return YES;
    }
    @try {
        if (![element respondsToSelector:@selector(accessibilityFrame)]) {
            return NO;
        }
        NSRect screen = [element accessibilityFrame];
        if (screen.size.width < 1.0 || screen.size.height < 1.0) {
            return NO;
        }
        NSPoint mid = NSMakePoint(NSMidX(screen), NSMidY(screen));
        NSWindow *window = nil;
        for (NSWindow *candidate in GGPPGeminiWindows()) {
            if (GGPPModelLockSkipWindow(candidate)) {
                continue;
            }
            if (NSPointInRect(mid, candidate.frame)) {
                window = candidate;
                break;
            }
        }
        if (!window) {
            return NO;
        }
        NSPoint winPoint = [window convertPointFromScreen:mid];
        NSTimeInterval now = CACurrentMediaTime();
        NSEvent *down = [NSEvent mouseEventWithType:NSEventTypeLeftMouseDown
                                           location:winPoint
                                      modifierFlags:0
                                          timestamp:now
                                       windowNumber:window.windowNumber
                                            context:nil
                                        eventNumber:0
                                         clickCount:1
                                           pressure:1.0];
        NSEvent *up = [NSEvent mouseEventWithType:NSEventTypeLeftMouseUp
                                         location:winPoint
                                    modifierFlags:0
                                        timestamp:now
                                     windowNumber:window.windowNumber
                                          context:nil
                                      eventNumber:0
                                       clickCount:1
                                         pressure:1.0];
        if (!down || !up) {
            return NO;
        }
        [window sendEvent:down];
        [window sendEvent:up];
        return YES;
    } @catch (__unused NSException *ex) {
        return NO;
    }
}

static NSWindow *GGPPModelLockMainWindow(void) {
    NSWindow *best = nil;
    CGFloat bestArea = 0;
    for (NSWindow *window in GGPPGeminiWindows()) {
        if (GGPPModelLockSkipWindow(window) || GGPPModelLockLooksPopoverWindow(window)) {
            continue;
        }
        CGFloat area = window.frame.size.width * window.frame.size.height;
        if (window.isMainWindow) {
            return window;
        }
        if (!best || area > bestArea) {
            best = window;
            bestArea = area;
        }
    }
    return best;
}

static void GGPPModelLockSendEscape(NSWindow *window) {
    if (!window || GGPPModelLockSkipWindow(window)) {
        return;
    }
    NSTimeInterval now = CACurrentMediaTime();
    NSEvent *escDown = [NSEvent keyEventWithType:NSEventTypeKeyDown
                                        location:NSZeroPoint
                                   modifierFlags:0
                                       timestamp:now
                                    windowNumber:window.windowNumber
                                         context:nil
                                      characters:@"\x1B"
                       charactersIgnoringModifiers:@"\x1B"
                                        isARepeat:NO
                                         keyCode:53];
    NSEvent *escUp = [NSEvent keyEventWithType:NSEventTypeKeyUp
                                      location:NSZeroPoint
                                 modifierFlags:0
                                     timestamp:now
                                  windowNumber:window.windowNumber
                                       context:nil
                                    characters:@"\x1B"
                     charactersIgnoringModifiers:@"\x1B"
                                      isARepeat:NO
                                       keyCode:53];
    if (escDown) {
        [window sendEvent:escDown];
    }
    if (escUp) {
        [window sendEvent:escUp];
    }
}

static BOOL GGPPModelLockCloseStalePicker(void) {
    BOOL closed = NO;
    for (NSWindow *window in GGPPGeminiWindows()) {
        if (!GGPPModelLockLooksPopoverWindow(window)) {
            continue;
        }
        GGPPModelLockSendEscape(window);
        [window orderOut:nil];
        closed = YES;
    }
    NSWindow *key = NSApp.keyWindow;
    if (!closed && key && GGPPModelLockLooksPopoverWindow(key)) {
        GGPPModelLockSendEscape(key);
        closed = YES;
    }
    if (!closed && GGPPModelLockOpenedAt > 0 && key && !GGPPModelLockSkipWindow(key)) {
        GGPPModelLockSendEscape(key);
        closed = YES;
    }
    GGPPModelLockOpenedAt = 0;
    return closed;
}

static BOOL GGPPModelLockSkipMenuTitle(NSString *title) {
    if (title.length == 0) {
        return NO;
    }
    if ([title isEqualToString:@"GG++"] || [title hasPrefix:@"GG++ "]) {
        return YES;
    }
    NSString *folded = title.lowercaseString;
    return [folded containsString:@"patches"] ||
           [folded isEqualToString:@"settings"] ||
           [folded isEqualToString:@"settings…"] ||
           [folded isEqualToString:@"settings..."];
}

static BOOL GGPPModelLockItemLooksNextModel(NSMenuItem *item) {
    if (!item || item.isSeparatorItem) {
        return NO;
    }
    NSString *title = [item.title stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if ([title isEqualToString:@"下一个模型"] ||
        [title isEqualToString:@"Next model"] ||
        [title isEqualToString:@"Next Model"]) {
        return YES;
    }
    NSString *key = item.keyEquivalent ?: @"";
    if (![key isEqualToString:@"]"]) {
        return NO;
    }
    NSEventModifierFlags mods = item.keyEquivalentModifierMask & NSEventModifierFlagDeviceIndependentFlagsMask;
    BOOL cmd = (mods & NSEventModifierFlagCommand) != 0;
    BOOL shift = (mods & NSEventModifierFlagShift) != 0;
    BOOL opt = (mods & NSEventModifierFlagOption) != 0;
    BOOL ctrl = (mods & NSEventModifierFlagControl) != 0;
    return cmd && shift && !opt && !ctrl;
}

static NSMenuItem *GGPPModelLockFindNextModelItem(NSMenu *menu, NSInteger depth) {
    if (!menu || depth > 4) {
        return nil;
    }
    [menu update];
    for (NSMenuItem *item in menu.itemArray) {
        if (item.isSeparatorItem) {
            continue;
        }
        if (GGPPModelLockSkipMenuTitle(item.title)) {
            continue;
        }
        if (item.submenu) {
            NSMenuItem *found = GGPPModelLockFindNextModelItem(item.submenu, depth + 1);
            if (found) {
                return found;
            }
            continue;
        }
        if (GGPPModelLockItemLooksNextModel(item)) {
            return item;
        }
    }
    return nil;
}

static BOOL GGPPModelLockSynthesizeNextModelKey(void) {
    NSWindow *window = GGPPModelLockMainWindow();
    if (!window) {
        GGPPLog(@"modelLock next-model synth window=nil");
        return NO;
    }
    GGPPModelLockSynthetic = YES;
    GGPPModelLockSyntheticUntil = CACurrentMediaTime() + 0.5;
    GGPPModelLockLastPress = CACurrentMediaTime();
    NSTimeInterval now = CACurrentMediaTime();
    NSEventModifierFlags mods = NSEventModifierFlagCommand | NSEventModifierFlagShift;
    NSEvent *down = [NSEvent keyEventWithType:NSEventTypeKeyDown
                                     location:NSZeroPoint
                                modifierFlags:mods
                                    timestamp:now
                                 windowNumber:window.windowNumber
                                      context:nil
                                   characters:@"]"
                  charactersIgnoringModifiers:@"]"
                                    isARepeat:NO
                                     keyCode:30];
    NSEvent *up = [NSEvent keyEventWithType:NSEventTypeKeyUp
                                   location:NSZeroPoint
                              modifierFlags:mods
                                  timestamp:now
                               windowNumber:window.windowNumber
                                    context:nil
                                 characters:@"]"
                charactersIgnoringModifiers:@"]"
                                  isARepeat:NO
                                   keyCode:30];
    if (down) {
        [window sendEvent:down];
    }
    if (up) {
        [window sendEvent:up];
    }
    BOOL ok = down && up;
    GGPPLog(@"modelLock next-model title=- key=] ok=%d synth=1 class=%@ size=%.0fx%.0f",
            ok ? 1 : 0,
            NSStringFromClass(window.class),
            window.frame.size.width,
            window.frame.size.height);
    return ok;
}

static void GGPPModelLockSendKeyToWindow(NSWindow *window, unsigned short keyCode, NSString *chars, NSEventModifierFlags mods) {
    if (!window) {
        return;
    }
    NSTimeInterval now = CACurrentMediaTime();
    NSEvent *down = [NSEvent keyEventWithType:NSEventTypeKeyDown
                                     location:NSZeroPoint
                                modifierFlags:mods
                                    timestamp:now
                                 windowNumber:window.windowNumber
                                      context:nil
                                   characters:chars ?: @""
                  charactersIgnoringModifiers:chars ?: @""
                                    isARepeat:NO
                                     keyCode:keyCode];
    NSEvent *up = [NSEvent keyEventWithType:NSEventTypeKeyUp
                                   location:NSZeroPoint
                              modifierFlags:mods
                                  timestamp:now
                               windowNumber:window.windowNumber
                                    context:nil
                                 characters:chars ?: @""
                charactersIgnoringModifiers:chars ?: @""
                                  isARepeat:NO
                                   keyCode:keyCode];
    if (down) {
        [NSApp sendEvent:down];
        [window sendEvent:down];
    }
    if (up) {
        [NSApp sendEvent:up];
        [window sendEvent:up];
    }
}

static BOOL GGPPModelLockClickPopoverRow(NSWindow *popover, CGFloat fromTop) {
    if (!popover) {
        return NO;
    }
    NSRect frame = popover.frame;
    NSPoint appKit = NSMakePoint(NSMidX(frame),
                                 NSMaxY(frame) - frame.size.height * fromTop);
    NSScreen *screen = popover.screen ?: [NSScreen mainScreen];
    CGFloat cgY = NSMaxY(screen.frame) - appKit.y;
    CGPoint hid = CGPointMake(appKit.x, cgY);
    CGEventRef down = CGEventCreateMouseEvent(NULL, kCGEventLeftMouseDown, hid, kCGMouseButtonLeft);
    CGEventRef up = CGEventCreateMouseEvent(NULL, kCGEventLeftMouseUp, hid, kCGMouseButtonLeft);
    BOOL ok = NO;
    if (down && up) {
        pid_t pid = getpid();
        CGEventPostToPid(pid, down);
        CGEventPostToPid(pid, up);
        ok = YES;
    }
    if (down) {
        CFRelease(down);
    }
    if (up) {
        CFRelease(up);
    }
    NSRect bounds = popover.contentView.bounds;
    if (bounds.size.width < 80.0 || bounds.size.height < 80.0) {
        bounds = NSMakeRect(0, 0, frame.size.width, frame.size.height);
    }
    NSPoint local = NSMakePoint(NSMidX(bounds), bounds.size.height * (1.0 - fromTop));
    NSTimeInterval now = CACurrentMediaTime();
    NSEvent *nsDown = [NSEvent mouseEventWithType:NSEventTypeLeftMouseDown
                                         location:local
                                    modifierFlags:0
                                        timestamp:now
                                     windowNumber:popover.windowNumber
                                          context:nil
                                      eventNumber:0
                                       clickCount:1
                                         pressure:1.0];
    NSEvent *nsUp = [NSEvent mouseEventWithType:NSEventTypeLeftMouseUp
                                       location:local
                                  modifierFlags:0
                                      timestamp:now
                                   windowNumber:popover.windowNumber
                                        context:nil
                                    eventNumber:0
                                     clickCount:1
                                       pressure:1.0];
    if (nsDown) {
        [popover sendEvent:nsDown];
    }
    if (nsUp) {
        [popover sendEvent:nsUp];
    }
    GGPPLog(@"modelLock popover hid=(%.0f,%.0f) local=(%.0f,%.0f)",
            hid.x, hid.y, local.x, local.y);
    return ok;
}

static NSWindow *GGPPModelLockBestPopover(void) {
    NSView *chip = GGPPModelView(GGPPFrontGeminiWindow());
    NSRect chipScreen = NSZeroRect;
    if (chip && chip.window) {
        chipScreen = [chip.window convertRectToScreen:[chip convertRect:chip.bounds toView:nil]];
    }
    NSWindow *best = nil;
    CGFloat bestDist = CGFLOAT_MAX;
    static NSInteger dump;
    for (NSWindow *window in GGPPGeminiWindows()) {
        if (!GGPPModelLockLooksPopoverWindow(window)) {
            continue;
        }
        if (dump < 6) {
            dump += 1;
            GGPPLog(@"modelLock popover cand class=%@ origin=(%.0f,%.0f) size=%.0fx%.0f chipX=%.0f",
                    NSStringFromClass(window.class),
                    window.frame.origin.x,
                    window.frame.origin.y,
                    window.frame.size.width,
                    window.frame.size.height,
                    chipScreen.origin.x);
        }
        CGFloat mid = NSMidX(window.frame);
        CGFloat chipMid = NSIsEmptyRect(chipScreen) ? mid : NSMidX(chipScreen);
        CGFloat dist = fabs(mid - chipMid);
        if (!best || dist < bestDist) {
            best = window;
            bestDist = dist;
        }
    }
    return best;
}

static NSRect GGPPModelLockChipScreen(void) {
    NSView *chip = GGPPModelView(GGPPFrontGeminiWindow());
    if (!chip || !chip.window) {
        return NSZeroRect;
    }
    return [chip.window convertRectToScreen:[chip convertRect:chip.bounds toView:nil]];
}

static BOOL GGPPModelLockClickChip(void) {
    NSView *chip = GGPPModelView(GGPPFrontGeminiWindow());
    if (!chip || !GGPPModelLockIsPicker(chip)) {
        NSInteger visited = 0;
        NSView *found = GGPPModelLockFindPicker(CACurrentMediaTime() + 0.020, &visited);
        if (found) {
            chip = found;
        }
    }
    NSWindow *window = chip.window;
    if (!chip || !window || GGPPModelLockSkipWindow(window)) {
        GGPPLog(@"modelLock chip click miss chip=%d", chip ? 1 : 0);
        return NO;
    }
    NSRect screenRect = [window convertRectToScreen:[chip convertRect:chip.bounds toView:nil]];
    if (screenRect.size.width < 1.0 || screenRect.size.height < 1.0) {
        GGPPLog(@"modelLock chip click miss bounds");
        return NO;
    }
    NSPoint appKit = NSMakePoint(NSMidX(screenRect), NSMidY(screenRect));
    NSScreen *screen = window.screen ?: [NSScreen mainScreen];
    CGFloat cgY = NSMaxY(screen.frame) - appKit.y;
    CGPoint hid = CGPointMake(appKit.x, cgY);
    GGPPModelLockSynthetic = YES;
    GGPPModelLockSyntheticUntil = CACurrentMediaTime() + 0.5;
    GGPPModelLockLastPress = CACurrentMediaTime();
    CGEventRef down = CGEventCreateMouseEvent(NULL, kCGEventLeftMouseDown, hid, kCGMouseButtonLeft);
    CGEventRef up = CGEventCreateMouseEvent(NULL, kCGEventLeftMouseUp, hid, kCGMouseButtonLeft);
    BOOL ok = NO;
    if (down && up) {
        pid_t pid = getpid();
        CGEventPostToPid(pid, down);
        CGEventPostToPid(pid, up);
        ok = YES;
    }
    if (down) {
        CFRelease(down);
    }
    if (up) {
        CFRelease(up);
    }
    NSPoint local = [window convertPointFromScreen:appKit];
    NSTimeInterval now = CACurrentMediaTime();
    NSEvent *nsDown = [NSEvent mouseEventWithType:NSEventTypeLeftMouseDown
                                         location:local
                                    modifierFlags:0
                                        timestamp:now
                                     windowNumber:window.windowNumber
                                          context:nil
                                      eventNumber:0
                                       clickCount:1
                                         pressure:1.0];
    NSEvent *nsUp = [NSEvent mouseEventWithType:NSEventTypeLeftMouseUp
                                       location:local
                                  modifierFlags:0
                                      timestamp:now
                                   windowNumber:window.windowNumber
                                        context:nil
                                    eventNumber:0
                                     clickCount:1
                                       pressure:1.0];
    if (nsDown) {
        [window sendEvent:nsDown];
    }
    if (nsUp) {
        [window sendEvent:nsUp];
    }
    GGPPLog(@"modelLock chip click hid=(%.0f,%.0f) size=%.0fx%.0f",
            hid.x,
            hid.y,
            screenRect.size.width,
            screenRect.size.height);
    return ok;
}

static void GGPPModelLockDumpWindows(NSString *reason) {
    static NSInteger dumps;
    if (dumps >= 12) {
        return;
    }
    dumps += 1;
    NSRect chip = GGPPModelLockChipScreen();
    GGPPLog(@"modelLock window dump reason=%@ chip=(%.0f,%.0f,%.0fx%.0f) count=%lu",
            reason.length ? reason : @"",
            chip.origin.x,
            chip.origin.y,
            chip.size.width,
            chip.size.height,
            (unsigned long)NSApp.windows.count);
    for (NSWindow *window in NSApp.windows) {
        NSRect frame = window.frame;
        GGPPLog(@"modelLock window dump class=%@ title=%@ origin=(%.0f,%.0f) size=%.0fx%.0f key=%d main=%d vis=%d",
                NSStringFromClass(window.class),
                window.title.length ? window.title : @"(untitled)",
                frame.origin.x,
                frame.origin.y,
                frame.size.width,
                frame.size.height,
                window.isKeyWindow ? 1 : 0,
                window.isMainWindow ? 1 : 0,
                window.isVisible ? 1 : 0);
    }
}

static NSString *GGPPModelLockCopyAx(AXUIElementRef el, CFStringRef attr) {
    if (!el || !attr) {
        return nil;
    }
    CFTypeRef value = NULL;
    if (AXUIElementCopyAttributeValue(el, attr, &value) != kAXErrorSuccess || !value) {
        return nil;
    }
    if (CFGetTypeID(value) == CFStringGetTypeID()) {
        return (__bridge_transfer NSString *)value;
    }
    CFRelease(value);
    return nil;
}

static BOOL GGPPModelLockAxHitsTarget(AXUIElementRef el, NSString *target) {
    NSMutableArray<NSString *> *labels = [NSMutableArray array];
    void (^add)(NSString *) = ^(NSString *text) {
        if (text.length && ![labels containsObject:text]) {
            [labels addObject:text];
        }
    };
    add(GGPPModelLockCopyAx(el, kAXTitleAttribute));
    add(GGPPModelLockCopyAx(el, kAXDescriptionAttribute));
    add(GGPPModelLockCopyAx(el, kAXHelpAttribute));
    add(GGPPModelLockCopyAx(el, kAXValueAttribute));
    add(GGPPModelLockCopyAx(el, CFSTR("AXIdentifier")));
    return GGPPModelLockLabelsHit(labels, target);
}

static AXUIElementRef GGPPModelLockFindAX(AXUIElementRef el,
                                         NSString *target,
                                         NSMutableSet<NSNumber *> *seen,
                                         NSInteger depth,
                                         NSTimeInterval deadline,
                                         NSInteger *visited) {
    if (!el || !target.length || depth > 24 || seen.count > 800 || CACurrentMediaTime() >= deadline) {
        return NULL;
    }
    CFHashCode hash = CFHash(el);
    NSNumber *key = @(hash);
    if ([seen containsObject:key]) {
        return NULL;
    }
    [seen addObject:key];
    *visited += 1;
    NSString *role = GGPPModelLockCopyAx(el, kAXRoleAttribute) ?: @"";
    NSString *ident = GGPPModelLockCopyAx(el, CFSTR("AXIdentifier")) ?: @"";
    BOOL chrome = [ident isEqualToString:@"tab_stop_model_selector"] || GGPPModelLockChromeIdent(ident);
    BOOL container = [role isEqualToString:@"AXWindow"] ||
                     [role isEqualToString:@"AXGroup"] ||
                     [role isEqualToString:@"AXScrollArea"] ||
                     [role isEqualToString:@"AXList"] ||
                     [role isEqualToString:@"AXLayoutArea"];
    if (!chrome && !container && GGPPModelLockAxHitsTarget(el, target)) {
        return (AXUIElementRef)CFRetain(el);
    }
    CFTypeRef children = NULL;
    if (AXUIElementCopyAttributeValue(el, kAXChildrenAttribute, &children) != kAXErrorSuccess || !children) {
        return NULL;
    }
    AXUIElementRef found = NULL;
    if (CFGetTypeID(children) == CFArrayGetTypeID()) {
        CFArrayRef array = (CFArrayRef)children;
        CFIndex count = CFArrayGetCount(array);
        for (CFIndex i = 0; i < count && !found; i++) {
            AXUIElementRef child = (AXUIElementRef)CFArrayGetValueAtIndex(array, i);
            found = GGPPModelLockFindAX(child, target, seen, depth + 1, deadline, visited);
        }
    }
    CFRelease(children);
    return found;
}

static BOOL GGPPModelLockPressAXTree(NSString *target) {
    AXUIElementRef app = AXUIElementCreateApplication(getpid());
    if (!app) {
        GGPPLog(@"modelLock ax hit create=0");
        return NO;
    }
    NSInteger visited = 0;
    NSMutableSet<NSNumber *> *seen = [NSMutableSet set];
    AXUIElementRef found = GGPPModelLockFindAX(app,
                                              target,
                                              seen,
                                              0,
                                              CACurrentMediaTime() + 0.22,
                                              &visited);
    BOOL ok = NO;
    if (found) {
        NSString *role = GGPPModelLockCopyAx(found, kAXRoleAttribute) ?: @"";
        NSString *text = GGPPModelLockCopyAx(found, kAXDescriptionAttribute) ?:
                         GGPPModelLockCopyAx(found, kAXTitleAttribute) ?: @"";
        AXError err = AXUIElementPerformAction(found, kAXPressAction);
        ok = (err == kAXErrorSuccess);
        if (ok) {
            GGPPModelLockSynthetic = YES;
            GGPPModelLockSyntheticUntil = CACurrentMediaTime() + 0.7;
            GGPPModelLockLastPress = CACurrentMediaTime();
            GGPPModelLockPressedOnce = YES;
        }
        GGPPLog(@"modelLock ax hit ok=%d err=%d role=%@ text=%@ visited=%ld",
                ok ? 1 : 0,
                (int)err,
                role.length ? role : @"?",
                text.length ? text : @"?",
                (long)visited);
        CFRelease(found);
    } else {
        static NSInteger miss;
        if (miss < 8) {
            miss += 1;
            GGPPLog(@"modelLock ax hit miss visited=%ld target=%@",
                    (long)visited,
                    target.length ? target : @"?");
        }
    }
    CFRelease(app);
    return ok;
}

static BOOL GGPPModelLockFirstResponderIsComposer(NSWindow *window) {
    if (!window) {
        return NO;
    }
    id responder = window.firstResponder;
    NSString *name = NSStringFromClass([responder class]);
    return [name containsString:@"RichNSTextView"] ||
           [name containsString:@"NSTextView"] ||
           [name containsString:@"NSTextField"] ||
           [name containsString:@"RichText"];
}

static BOOL GGPPModelLockTypeahead(NSString *target) {
    NSWindow *window = NSApp.keyWindow;
    NSString *name = window ? NSStringFromClass(window.class) : @"nil";
    BOOL popoverish = window &&
        ([name containsString:@"NSPopover"] ||
         [name containsString:@"_NSPopoverWindow"] ||
         [name containsString:@"Popover"] ||
         GGPPModelLockLooksPopoverWindow(window));
    if (!window ||
        !popoverish ||
        GGPPModelLockSkipWindow(window) ||
        window.frame.origin.x < 80.0 ||
        [name containsString:@"Omnichat"] ||
        [name containsString:@"TUINS"] ||
        GGPPModelLockFirstResponderIsComposer(window) ||
        !GGPPModelLockPopoverIsTall(window) ||
        GGPPModelLockPopoverLooksLoading(window)) {
        GGPPLog(@"modelLock typeahead skip class=%@", name);
        return NO;
    }
    GGPPLog(@"modelLock keywindow class=%@ title=%@ origin=(%.0f,%.0f) size=%.0fx%.0f fr=%@",
            NSStringFromClass(window.class),
            window.title.length ? window.title : @"(untitled)",
            window.frame.origin.x,
            window.frame.origin.y,
            window.frame.size.width,
            window.frame.size.height,
            NSStringFromClass([window.firstResponder class]));
    GGPPModelLockSynthetic = YES;
    GGPPModelLockSyntheticUntil = CACurrentMediaTime() + 0.8;
    GGPPModelLockLastPress = CACurrentMediaTime();
    NSString *typed = [target localizedCaseInsensitiveContainsString:@"neon"] ? @"Neon" : target;
    for (NSUInteger i = 0; i < typed.length; i++) {
        unichar ch = [typed characterAtIndex:i];
        NSString *chars = [NSString stringWithCharacters:&ch length:1];
        GGPPModelLockSendKeyToWindow(window, 0, chars, 0);
    }
    GGPPModelLockSendKeyToWindow(window, 36, @"\r", 0);
    GGPPLog(@"modelLock typeahead ok=1 text=%@", typed);
    return YES;
}

static BOOL GGPPModelLockClickNearChip(NSInteger attempt) {
    NSView *chip = GGPPModelView(GGPPFrontGeminiWindow());
    NSWindow *window = chip.window ?: GGPPModelLockMainWindow();
    if (!chip || !window || GGPPModelLockSkipWindow(window)) {
        GGPPLog(@"modelLock chip-relative miss chip=%d", chip ? 1 : 0);
        return NO;
    }
    NSRect chipScreen = [window convertRectToScreen:[chip convertRect:chip.bounds toView:nil]];
    static const CGFloat kUp[] = { 96.0, 140.0, 52.0, 184.0, 228.0 };
    NSInteger idx = attempt % (NSInteger)(sizeof(kUp) / sizeof(kUp[0]));
    NSPoint appKit = NSMakePoint(NSMidX(chipScreen), NSMaxY(chipScreen) + kUp[idx]);
    NSScreen *screen = window.screen ?: [NSScreen mainScreen];
    CGFloat cgY = NSMaxY(screen.frame) - appKit.y;
    CGPoint hid = CGPointMake(appKit.x, cgY);
    NSPoint local = [window convertPointFromScreen:appKit];
    GGPPModelLockSynthetic = YES;
    GGPPModelLockSyntheticUntil = CACurrentMediaTime() + 0.7;
    GGPPModelLockLastPress = CACurrentMediaTime();
    CGEventRef down = CGEventCreateMouseEvent(NULL, kCGEventLeftMouseDown, hid, kCGMouseButtonLeft);
    CGEventRef up = CGEventCreateMouseEvent(NULL, kCGEventLeftMouseUp, hid, kCGMouseButtonLeft);
    if (down && up) {
        pid_t pid = getpid();
        CGEventPostToPid(pid, down);
        CGEventPostToPid(pid, up);
    }
    if (down) {
        CFRelease(down);
    }
    if (up) {
        CFRelease(up);
    }
    NSTimeInterval now = CACurrentMediaTime();
    NSEvent *nsDown = [NSEvent mouseEventWithType:NSEventTypeLeftMouseDown
                                         location:local
                                    modifierFlags:0
                                        timestamp:now
                                     windowNumber:window.windowNumber
                                          context:nil
                                      eventNumber:0
                                       clickCount:1
                                         pressure:1.0];
    NSEvent *nsUp = [NSEvent mouseEventWithType:NSEventTypeLeftMouseUp
                                       location:local
                                  modifierFlags:0
                                      timestamp:now
                                   windowNumber:window.windowNumber
                                        context:nil
                                    eventNumber:0
                                     clickCount:1
                                       pressure:1.0];
    if (nsDown) {
        [window sendEvent:nsDown];
    }
    if (nsUp) {
        [window sendEvent:nsUp];
    }
    GGPPLog(@"modelLock chip-relative try=%ld hid=(%.0f,%.0f) local=(%.0f,%.0f) up=%.0f",
            (long)attempt,
            hid.x,
            hid.y,
            local.x,
            local.y,
            kUp[idx]);
    return YES;
}

static BOOL GGPPModelLockClickTallPopoverRows(NSString *target) {
    NSWindow *popover = GGPPModelLockBestPopover();
    if (!popover ||
        !GGPPModelLockPopoverIsTall(popover) ||
        GGPPModelLockPopoverLooksLoading(popover)) {
        return NO;
    }
    [popover makeKeyAndOrderFront:nil];
    static const CGFloat kNeonRows[] = {0.46, 0.40, 0.52, 0.34, 0.58, 0.28};
    static const CGFloat kGenericRows[] = {0.22, 0.34, 0.46, 0.58, 0.70};
    BOOL neon = target.length &&
                ([target localizedCaseInsensitiveContainsString:@"neon"] ||
                 GGPPModelLockTextHits(target, @"Neon"));
    const CGFloat *rows = neon ? kNeonRows : kGenericRows;
    NSInteger count = neon ? (NSInteger)(sizeof(kNeonRows) / sizeof(kNeonRows[0]))
                           : (NSInteger)(sizeof(kGenericRows) / sizeof(kGenericRows[0]));
    NSInteger idx = GGPPModelLockPopoverRowTries % count;
    BOOL ok = GGPPModelLockClickPopoverRow(popover, rows[idx]);
    GGPPModelLockSynthetic = YES;
    GGPPModelLockSyntheticUntil = CACurrentMediaTime() + 0.7;
    GGPPModelLockLastPress = CACurrentMediaTime();
    GGPPLog(@"modelLock popover click target=%@ row=%ld fromTop=%.2f ok=%d size=%.0fx%.0f",
            target.length ? target : @"?",
            (long)idx,
            rows[idx],
            ok ? 1 : 0,
            popover.frame.size.width,
            popover.frame.size.height);
    return ok;
}

static BOOL GGPPModelLockPickPopoverWithKeys(void) {
    NSWindow *popover = GGPPModelLockBestPopover();
    if (!popover ||
        !GGPPModelLockPopoverIsTall(popover) ||
        GGPPModelLockPopoverLooksLoading(popover)) {
        return NO;
    }
    [popover makeKeyAndOrderFront:nil];
    static NSInteger rowTries;
    /* Header + Auto, then Hydrogen, Neon, Carbon. Fractions from the top. */
    static const CGFloat kRows[] = {0.22, 0.34, 0.46, 0.58, 0.70};
    NSInteger idx = rowTries % (NSInteger)(sizeof(kRows) / sizeof(kRows[0]));
    rowTries += 1;
    BOOL ok = GGPPModelLockClickPopoverRow(popover, kRows[idx]);
    GGPPModelLockSynthetic = YES;
    GGPPModelLockSyntheticUntil = CACurrentMediaTime() + 0.7;
    GGPPModelLockLastPress = CACurrentMediaTime();
    GGPPLog(@"modelLock popover click row=%ld fromTop=%.2f ok=%d size=%.0fx%.0f",
            (long)idx,
            kRows[idx],
            ok ? 1 : 0,
            popover.frame.size.width,
            popover.frame.size.height);
    return ok;
}

static BOOL GGPPModelLockPerformNextModel(void) {
    NSMenu *main = NSApp.mainMenu;
    NSMenuItem *item = main ? GGPPModelLockFindNextModelItem(main, 0) : nil;
    GGPPModelLockSynthetic = YES;
    GGPPModelLockSyntheticUntil = CACurrentMediaTime() + 0.5;
    GGPPModelLockLastPress = CACurrentMediaTime();
    NSTimeInterval now = [NSProcessInfo processInfo].systemUptime;
    NSEventModifierFlags mods = NSEventModifierFlagCommand | NSEventModifierFlagShift;
    NSEvent *down = [NSEvent keyEventWithType:NSEventTypeKeyDown
                                     location:NSZeroPoint
                                modifierFlags:mods
                                    timestamp:now
                                 windowNumber:0
                                      context:nil
                                   characters:@"]"
                  charactersIgnoringModifiers:@"]"
                                    isARepeat:NO
                                     keyCode:30];
    BOOL equiv = down && [NSApp.mainMenu performKeyEquivalent:down];
    if (equiv) {
        GGPPLog(@"modelLock next-model performKeyEquivalent ok=1 title=%@",
                item.title ?: @"下一个模型");
        return YES;
    }
    if (!item) {
        return GGPPModelLockSynthesizeNextModelKey();
    }
    NSMenu *menu = item.menu;
    NSInteger index = menu ? [menu indexOfItem:item] : -1;
    if (menu) {
        [menu update];
    }
    BOOL wasEnabled = item.enabled;
    item.enabled = YES;
    BOOL ok = NO;
    if (item.action && [NSApp sendAction:item.action to:item.target from:item]) {
        ok = YES;
    } else if (menu && index >= 0) {
        [menu performActionForItemAtIndex:index];
        ok = YES;
    }
    item.enabled = wasEnabled;
    GGPPLog(@"modelLock next-model title=%@ key=%@ enabled=%d action=%@ ok=%d",
            item.title ?: @"",
            item.keyEquivalent ?: @"",
            wasEnabled ? 1 : 0,
            item.action ? NSStringFromSelector(item.action) : @"",
            ok ? 1 : 0);
    if (ok) {
        return YES;
    }
    return GGPPModelLockSynthesizeNextModelKey();
}

static BOOL GGPPModelLockCycleNextModel(NSString *current) {
    if (GGPPModelLockChipIsAuto(current)) {
        GGPPLog(@"modelLock next-model skip auto current=%@", current.length ? current : @"?");
        return NO;
    }
    if (!GGPPModelLockStartChip.length && current.length) {
        GGPPModelLockStartChip = [current copy];
    }
    BOOL arrows = GGPPModelLockPickPopoverWithKeys();
    BOOL closed = NO;
    BOOL ok = arrows;
    if (!arrows) {
        closed = GGPPModelLockCloseStalePicker();
        ok = GGPPModelLockPerformNextModel();
    }
    GGPPModelLockCycleChip = current.length ? [current copy] : @"";
    GGPPModelLockNextCycles += 1;
    GGPPLog(@"modelLock next-model cycle=%ld current=%@ start=%@ arrows=%d closed=%d ok=%d",
            (long)GGPPModelLockNextCycles,
            current.length ? current : @"?",
            GGPPModelLockStartChip.length ? GGPPModelLockStartChip : @"?",
            arrows ? 1 : 0,
            closed ? 1 : 0,
            ok ? 1 : 0);
    return ok;
}

static void GGPPModelLockStopTimer(void) {
    if (!GGPPModelLockTimer) {
        return;
    }
    dispatch_source_cancel(GGPPModelLockTimer);
    GGPPModelLockTimer = nil;
}

static void GGPPModelLockStartTimer(void) {
    if (GGPPModelLockTimer) {
        return;
    }
    dispatch_source_t timer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER,
                                                     0,
                                                     0,
                                                     dispatch_get_main_queue());
    GGPPModelLockTimer = timer;
    dispatch_source_set_timer(timer,
                              dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.08 * NSEC_PER_SEC)),
                              (int64_t)(0.12 * NSEC_PER_SEC),
                              (int64_t)(0.02 * NSEC_PER_SEC));
    dispatch_source_set_event_handler(timer, ^{
        GGPPPatch *patch = GGPPPatchNamed(@"modelLock");
        if (!patch || !GGPPEffectiveOn(patch) || GGPPModelLockUserOverride || GGPPModelLockSettled) {
            GGPPModelLockStopTimer();
            return;
        }
        GGPPModelLockApply(patch);
    });
    dispatch_resume(timer);
}

static void GGPPModelLockResetNewChat(NSString *reason) {
    GGPPModelLockUserOverride = NO;
    GGPPModelLockPressedOnce = NO;
    GGPPModelLockSettled = NO;
    GGPPModelLockOpenedAt = 0;
    GGPPModelLockOpenTries = 0;
    GGPPModelLockOptionTries = 0;
    GGPPModelLockHomeMisses = 0;
    GGPPModelLockEmptyTicks = 0;
    GGPPModelLockSawLocked = NO;
    GGPPModelLockUnavailable = NO;
    GGPPModelLockMenuNames = nil;
    GGPPModelLockNextCycles = 0;
    GGPPModelLockStartChip = nil;
    GGPPModelLockCycleChip = nil;
    GGPPModelLockSawOtherChip = NO;
    GGPPModelLockAxTries = 0;
    GGPPModelLockTypeaheadTries = 0;
    GGPPModelLockChipClickTries = 0;
    GGPPModelLockPopoverRowTries = 0;
    GGPPModelLockShortReclicks = 0;
    GGPPModelLockDumpedOpen = NO;
    GGPPModelLockSyntheticUntil = 0;
    GGPPModelLockSynthetic = NO;
    GGPPLog(@"modelLock reset (%@)", reason ?: @"");
    GGPPModelLockStartTimer();
}

static void GGPPModelLockNoteHome(NSView *view, BOOL *home) {
    NSArray<NSString *> *labels = GGPPModelLockViewLabels(view);
    for (NSString *label in labels) {
        if (GGPPModelLockHomeText(label)) {
            *home = YES;
            return;
        }
    }
}

static void GGPPModelLockNoteWindows(void) {
    NSTimeInterval deadline = CACurrentMediaTime() + 0.012;
    NSInteger visited = 0;
    __block BOOL home = NO;
    BOOL threadWindow = NO;
    for (NSWindow *window in GGPPGeminiWindows()) {
        if (CACurrentMediaTime() >= deadline) {
            break;
        }
        if (GGPPModelLockSkipWindow(window)) {
            continue;
        }
        if (GGPPWindowHasTranscript(window) || GGPPModelLockTitleLooksThread(window.title ?: @"")) {
            threadWindow = YES;
            continue;
        }
        if (home) {
            continue;
        }
        GGPPModelLockWalk(GGPPModelLockWindowRoot(window), deadline, &visited, ^(NSView *view, BOOL *stop) {
            GGPPModelLockNoteHome(view, &home);
            if (home) {
                *stop = YES;
            }
        });
    }
    if (threadWindow) {
        GGPPModelLockSawThread = YES;
        GGPPModelLockSawHome = NO;
        return;
    }
    if (home) {
        BOOL thread = NO;
        for (NSWindow *window in GGPPGeminiWindows()) {
            if (GGPPWindowHasTranscript(window)) {
                thread = YES;
                break;
            }
        }
        if (thread) {
            GGPPModelLockSawThread = YES;
            GGPPModelLockSawHome = NO;
            return;
        }
        GGPPModelLockHomeMisses = 0;
        GGPPModelLockSawHome = YES;
        if (GGPPModelLockOpenedAt > 0) {
            return;
        }
        if (GGPPModelLockSawThread) {
            GGPPModelLockSawThread = NO;
            GGPPModelLockResetNewChat(@"home greeting");
        }
        return;
    }
    if (GGPPModelLockOpenedAt > 0) {
        return;
    }
    GGPPModelLockHomeMisses += 1;
    if (GGPPModelLockHomeMisses < 4) {
        return;
    }
    if (GGPPModelLockSawHome) {
        GGPPModelLockSawThread = YES;
        GGPPModelLockSawHome = NO;
    }
}

static BOOL GGPPModelLockHitNonTargetOption(NSView *hit, NSString *target) {
    for (NSView *current = hit; current; current = current.superview) {
        if (GGPPModelLockIsPicker(current)) {
            return NO;
        }
        if (!GGPPModelLockLooksOptionSize(current.bounds.size) && current != hit) {
            continue;
        }
        NSArray<NSString *> *labels = GGPPModelLockJoinedLabels(current, 3);
        if (GGPPModelLockLabelsHit(labels, target)) {
            return NO;
        }
        for (NSString *known in GGPPModelLockKnownNames()) {
            if (GGPPModelLockLabelsHit(labels, known)) {
                return YES;
            }
        }
        if (GGPPModelLockHomeText([labels componentsJoinedByString:@"\n"]) &&
            [[labels componentsJoinedByString:@"\n"] containsString:@"发起新对话"] &&
            current.bounds.size.height <= 40.0) {
            return NO;
        }
    }
    return NO;
}

static BOOL GGPPModelLockHitNewChat(NSView *hit) {
    for (NSView *current = hit; current; current = current.superview) {
        for (NSString *label in GGPPModelLockJoinedLabels(current, 2)) {
            if ([label containsString:@"发起新对话"]) {
                return YES;
            }
        }
    }
    return NO;
}

static void GGPPModelLockInstall(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        GGPPModelLockMouseMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskLeftMouseDown
                                                                          handler:^NSEvent *(NSEvent *event) {
            if (GGPPModelLockIsSyntheticNow() || event.eventNumber == 0 || !event.window ||
                !GGPPEffectiveOn(GGPPPatchNamed(@"modelLock"))) {
                return event;
            }
            if (GGPPModelLockSkipWindow(event.window)) {
                return event;
            }
            NSView *hit = [event.window.contentView hitTest:event.locationInWindow];
            if (GGPPModelLockHitNewChat(hit)) {
                dispatch_async(dispatch_get_main_queue(), ^{
                    GGPPModelLockResetNewChat(@"new chat click");
                });
                return event;
            }
            BOOL pickerChip = NO;
            for (NSView *current = hit; current; current = current.superview) {
                if (GGPPModelLockIsPicker(current)) {
                    pickerChip = YES;
                    break;
                }
            }
            if (pickerChip && (GGPPModelLockOpenedAt > 0 || GGPPModelLockIsSyntheticNow())) {
                return event;
            }
            NSString *target = GGPPModelLockTarget(GGPPPatchNamed(@"modelLock"));
            if (GGPPModelLockHitNonTargetOption(hit, target)) {
                GGPPModelLockUserOverride = YES;
                GGPPModelLockSettled = YES;
                GGPPModelLockOpenedAt = 0;
                GGPPModelLockStopTimer();
                static NSInteger logs;
                if (logs < 8) {
                    logs += 1;
                    GGPPLog(@"modelLock user override (option click)");
                }
            }
            return event;
        }];
        GGPPModelLockKeyMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown
                                                                        handler:^NSEvent *(NSEvent *event) {
            NSEventModifierFlags mods = event.modifierFlags & NSEventModifierFlagDeviceIndependentFlagsMask;
            BOOL cmd = (mods & NSEventModifierFlagCommand) != 0;
            BOOL shift = (mods & NSEventModifierFlagShift) != 0;
            BOOL opt = (mods & NSEventModifierFlagOption) != 0;
            BOOL ctrl = (mods & NSEventModifierFlagControl) != 0;
            NSString *chars = event.charactersIgnoringModifiers.lowercaseString;
            unichar ch = chars.length ? [chars characterAtIndex:0] : 0;
            if (cmd && shift && !opt && !ctrl && (ch == 'o' || event.keyCode == 31)) {
                dispatch_async(dispatch_get_main_queue(), ^{
                    GGPPModelLockResetNewChat(@"new chat shortcut");
                });
            }
            return event;
        }];
        GGPPLog(@"modelLock monitors installed");
    });
}

static void GGPPModelLockApply(GGPPPatch *patch) {
    if (!GGPPEffectiveOn(patch)) {
        GGPPModelLockUserOverride = NO;
        GGPPModelLockPressedOnce = NO;
        GGPPModelLockSettled = NO;
        GGPPModelLockOpenedAt = 0;
        GGPPModelLockOpenTries = 0;
        GGPPModelLockOptionTries = 0;
        GGPPModelLockNextCycles = 0;
        GGPPModelLockStartChip = nil;
        GGPPModelLockCycleChip = nil;
        GGPPModelLockSawOtherChip = NO;
        GGPPModelLockStopTimer();
        return;
    }
    if (GGPPModelLockApplying) {
        return;
    }
    GGPPModelLockApplying = YES;
    GGPPModelLockInstall();
    GGPPModelLockNoteWindows();
    if (GGPPModelLockUserOverride) {
        GGPPModelLockStopTimer();
        GGPPModelLockApplying = NO;
        return;
    }
    if (GGPPPreferTaskPatchOn() && !GGPPPreferTaskIsSettled()) {
        NSWindow *loading = GGPPModelLockBestPopover();
        if (loading && GGPPModelLockPopoverLooksLoading(loading) && !GGPPModelLockDismissedLoading) {
            BOOL closed = GGPPModelLockCloseStalePicker();
            GGPPModelLockDismissedLoading = YES;
            GGPPLog(@"modelLock dismiss loading popover closed=%d h=%.0f current=wait-task",
                    closed ? 1 : 0,
                    loading.frame.size.height);
        }
        static NSInteger waitLogs;
        if (waitLogs < 8) {
            waitLogs += 1;
            GGPPLog(@"modelLock wait PreferTask settled=0 skip picker");
        }
        GGPPModelLockStopTimer();
        GGPPModelLockApplying = NO;
        return;
    }
    NSTimeInterval now = CACurrentMediaTime();
    if (GGPPModelLockIsSyntheticNow() || (GGPPModelLockLastPress > 0 && now - GGPPModelLockLastPress < 0.35)) {
        GGPPModelLockStartTimer();
        GGPPModelLockApplying = NO;
        return;
    }
    NSString *target = GGPPModelLockTarget(patch);
    NSInteger pickerVisited = 0;
    NSView *picker = GGPPModelLockFindPicker(now + GGPPModelLockBudget, &pickerVisited);
    if (!picker) {
        GGPPModelLockStartTimer();
        GGPPModelLockApplying = NO;
        return;
    }
    NSString *current = GGPPModelLockChipName(picker);
    if (!current.length) {
        GGPPModelLockEmptyTicks += 1;
        if (GGPPModelLockEmptyTicks < 8) {
            static NSInteger loadLogs;
            if (loadLogs < 4) {
                loadLogs += 1;
                GGPPLog(@"modelLock wait chip current=?");
            }
            GGPPModelLockStartTimer();
            GGPPModelLockApplying = NO;
            return;
        }
    } else {
        GGPPModelLockEmptyTicks = 0;
    }
    BOOL autoChip = GGPPModelLockChipIsAuto(current);
    BOOL autoTarget = GGPPModelLockChipIsAuto(target);
    if (current.length &&
        GGPPModelLockTextHits(current, target) &&
        !(autoChip && !autoTarget)) {
        if (!GGPPModelLockSettled) {
            GGPPLog(@"modelLock already %@ class=%@ ident=%@",
                    current,
                    NSStringFromClass(picker.class),
                    GGPPModelLockIdent(picker));
        }
        GGPPModelLockSettled = YES;
        GGPPModelLockPressedOnce = YES;
        GGPPModelLockOpenedAt = 0;
        GGPPModelLockOpenTries = 0;
        GGPPModelLockOptionTries = 0;
        GGPPModelLockNextCycles = 0;
        GGPPModelLockStartChip = nil;
        GGPPModelLockCycleChip = nil;
        GGPPModelLockSawOtherChip = NO;
        GGPPModelLockStopTimer();
        GGPPModelLockApplying = NO;
        return;
    }
    if (GGPPModelLockUnavailable) {
        GGPPModelLockStopTimer();
        GGPPModelLockApplying = NO;
        return;
    }
    if (GGPPModelLockSawLocked) {
        GGPPModelLockUnavailable = YES;
        GGPPModelLockSettled = YES;
        GGPPModelLockStopTimer();
        GGPPLog(@"modelLock no Neon entitlement (locked) current=%@", current.length ? current : @"?");
        GGPPModelLockApplying = NO;
        return;
    }
    GGPPModelLockStartTimer();
    if (current.length && GGPPModelLockStartChip.length &&
        ![current isEqualToString:GGPPModelLockStartChip]) {
        GGPPModelLockSawOtherChip = YES;
    }
    if (GGPPModelLockNextCycles > 0 &&
        GGPPModelLockSawOtherChip &&
        current.length &&
        [current isEqualToString:GGPPModelLockStartChip]) {
        GGPPModelLockUnavailable = YES;
        GGPPModelLockSettled = YES;
        GGPPModelLockStopTimer();
        GGPPLog(@"modelLock give up wrapped start=%@ current=%@ cycles=%ld",
                GGPPModelLockStartChip,
                current,
                (long)GGPPModelLockNextCycles);
        GGPPModelLockApplying = NO;
        return;
    }
    if (GGPPModelLockNextCycles > 0) {
        if (GGPPModelLockCycleChip.length &&
            current.length &&
            [current isEqualToString:GGPPModelLockCycleChip] &&
            GGPPModelLockLastPress > 0 &&
            now - GGPPModelLockLastPress < 1.2) {
            GGPPModelLockApplying = NO;
            return;
        }
        if (GGPPModelLockNextCycles >= 8) {
            GGPPModelLockUnavailable = YES;
            GGPPModelLockSettled = YES;
            GGPPModelLockStopTimer();
            GGPPLog(@"modelLock give up current=%@ nextCycles=%ld openTries=%ld optionTries=%ld autoChip=%d",
                    current.length ? current : @"?",
                    (long)GGPPModelLockNextCycles,
                    (long)GGPPModelLockOpenTries,
                    (long)GGPPModelLockOptionTries,
                    autoChip ? 1 : 0);
            GGPPModelLockApplying = NO;
            return;
        }
        GGPPModelLockCycleNextModel(current);
        GGPPModelLockApplying = NO;
        return;
    }
    NSWindow *loading = GGPPModelLockBestPopover();
    BOOL loadingPopEarly = loading && GGPPModelLockPopoverLooksLoading(loading);
    if (loadingPopEarly) {
        if (!GGPPModelLockDismissedLoading) {
            BOOL closed = GGPPModelLockCloseStalePicker();
            GGPPModelLockDismissedLoading = YES;
            GGPPModelLockOpenedAt = 0;
            GGPPModelLockOpenTries = 0;
            GGPPModelLockShortReclicks = 0;
            GGPPLog(@"modelLock dismiss loading popover closed=%d h=%.0f current=%@",
                    closed ? 1 : 0,
                    loading.frame.size.height,
                    current.length ? current : @"?");
        } else {
            static NSInteger waitLogs;
            if (waitLogs < 6) {
                waitLogs += 1;
                GGPPLog(@"modelLock wait loading dismissed current=%@",
                        current.length ? current : @"?");
            }
        }
        GGPPModelLockApplying = NO;
        return;
    }
    GGPPModelLockDismissedLoading = NO;
    if (GGPPPreferTaskPatchOn() && !GGPPPreferTaskIsSettled()) {
        static NSInteger waitLogs;
        if (waitLogs < 8) {
            waitLogs += 1;
            GGPPLog(@"modelLock wait PreferTask settled=%d current=%@",
                    GGPPPreferTaskIsSettled() ? 1 : 0,
                    current.length ? current : @"?");
        }
        GGPPModelLockOpenedAt = 0;
        GGPPModelLockOpenTries = 0;
        GGPPModelLockShortReclicks = 0;
        GGPPModelLockApplying = NO;
        return;
    }
    NSInteger optionVisited = 0;
    NSTimeInterval optionDeadline = CACurrentMediaTime() + (GGPPModelLockOpenedAt > 0 ? 0.28 : 0.040);
    id option = GGPPModelLockFindOption(target, optionDeadline, &optionVisited);
    if (option && GGPPModelLockOptionTries < 6) {
        BOOL ok = GGPPModelLockPressView(option);
        GGPPModelLockPressedOnce = YES;
        GGPPModelLockOptionTries += 1;
        GGPPLog(@"modelLock option ok=%d class=%@ ident=%@ labels=%@",
                ok,
                NSStringFromClass([option class]),
                GGPPModelLockAXIdent(option),
                [GGPPModelLockJoinedAXLabels(option, 2) componentsJoinedByString:@" | "]);
        GGPPModelLockApplying = NO;
        return;
    }
    NSWindow *popover = GGPPModelLockBestPopover();
    BOOL tallMenu = popover &&
                    GGPPModelLockPopoverIsTall(popover) &&
                    !GGPPModelLockPopoverLooksLoading(popover);
    BOOL loadingPop = popover && GGPPModelLockPopoverLooksLoading(popover);
    NSInteger openVisited = 0;
    BOOL menuOpen = tallMenu && GGPPModelLockMenuLooksOpen(target, CACurrentMediaTime() + 0.040, &openVisited);
    if (tallMenu) {
        if (GGPPModelLockOpenedAt <= 0) {
            GGPPModelLockOpenedAt = now;
        }
        NSTimeInterval openedFor = CACurrentMediaTime() - GGPPModelLockOpenedAt;
        if (menuOpen && GGPPModelLockMenuLacksTarget(target) && openedFor >= 1.2) {
            GGPPModelLockUnavailable = YES;
            GGPPModelLockSettled = YES;
            GGPPModelLockStopTimer();
            GGPPLog(@"modelLock no %@ entitlement (menu has %@) current=%@",
                    target,
                    [GGPPModelLockMenuNames componentsJoinedByString:@","],
                    current.length ? current : @"?");
            GGPPModelLockApplying = NO;
            return;
        }
        if (!GGPPModelLockDumpedOpen) {
            GGPPModelLockDumpedOpen = YES;
            GGPPModelLockDumpWindows(@"tall-menu");
        }
        if (GGPPModelLockAxTries < 8) {
            GGPPModelLockAxTries += 1;
            if (GGPPModelLockPressAXTree(target)) {
                GGPPModelLockApplying = NO;
                return;
            }
        }
        if (GGPPModelLockPopoverRowTries < 6) {
            GGPPModelLockClickTallPopoverRows(target);
            GGPPModelLockPopoverRowTries += 1;
            GGPPModelLockApplying = NO;
            return;
        }
        if (GGPPModelLockTypeaheadTries < 2) {
            [popover makeKeyAndOrderFront:nil];
            GGPPModelLockTypeaheadTries += 1;
            GGPPModelLockTypeahead(target);
            GGPPModelLockApplying = NO;
            return;
        }
        if (openedFor < 1.2) {
            static NSInteger waitLogs;
            if (waitLogs < 8) {
                waitLogs += 1;
                GGPPLog(@"modelLock menu open current=%@ optionTries=%ld visited=%ld names=%@ size=%.0fx%.0f",
                        current.length ? current : @"?",
                        (long)GGPPModelLockOptionTries,
                        (long)optionVisited,
                        GGPPModelLockMenuNames.count ? [GGPPModelLockMenuNames componentsJoinedByString:@","] : @"-",
                        popover.frame.size.width,
                        popover.frame.size.height);
            }
            GGPPModelLockApplying = NO;
            return;
        }
    }
    if (loadingPop) {
        if (!GGPPModelLockDumpedOpen) {
            GGPPModelLockDumpedOpen = YES;
            GGPPModelLockDumpWindows(@"loading-popover");
        }
        if (!GGPPModelLockDismissedLoading) {
            BOOL closed = GGPPModelLockCloseStalePicker();
            GGPPModelLockDismissedLoading = YES;
            GGPPModelLockOpenedAt = 0;
            GGPPModelLockOpenTries = 0;
            GGPPLog(@"modelLock dismiss loading popover closed=%d h=%.0f current=%@",
                    closed ? 1 : 0,
                    popover.frame.size.height,
                    current.length ? current : @"?");
        } else {
            static NSInteger waitLogs;
            if (waitLogs < 6) {
                waitLogs += 1;
                GGPPLog(@"modelLock wait loading popover h=%.0f current=%@",
                        popover.frame.size.height,
                        current.length ? current : @"?");
            }
        }
        GGPPModelLockApplying = NO;
        return;
    }
    BOOL openedOnce = GGPPModelLockOpenedAt > 0 || GGPPModelLockOpenTries >= 1;
    NSTimeInterval openedFor = GGPPModelLockOpenedAt > 0 ? (now - GGPPModelLockOpenedAt) : 0;
    if (openedOnce && GGPPModelLockOptionTries == 0) {
        if (!GGPPModelLockDumpedOpen) {
            GGPPModelLockDumpedOpen = YES;
            GGPPModelLockDumpWindows(@"after-open");
        }
        if (!popover && GGPPModelLockShortReclicks < 6) {
            if (GGPPPreferTaskPatchOn() && !GGPPPreferTaskIsSettled()) {
                GGPPModelLockApplying = NO;
                return;
            }
            BOOL ok = GGPPModelLockClickChip();
            GGPPModelLockShortReclicks += 1;
            GGPPLog(@"modelLock no popover reclick ok=%d try=%ld current=%@",
                    ok ? 1 : 0,
                    (long)GGPPModelLockShortReclicks,
                    current.length ? current : @"?");
            GGPPModelLockApplying = NO;
            return;
        }
        /* Popover path first: AX + row clicks happen only on a tall menu.
         * Do not guess above the chip until that path has been tried. */
        BOOL popoverTried = GGPPModelLockPopoverRowTries > 0 ||
                            GGPPModelLockShortReclicks > 0 ||
                            tallMenu;
        if (popoverTried && GGPPModelLockChipClickTries < 5) {
            GGPPModelLockClickNearChip(GGPPModelLockChipClickTries);
            GGPPModelLockChipClickTries += 1;
            GGPPModelLockApplying = NO;
            return;
        }
        if (openedFor < 3.2) {
            GGPPModelLockApplying = NO;
            return;
        }
        if (autoChip) {
            if (GGPPModelLockOpenTries < 3) {
                GGPPModelLockCloseStalePicker();
                BOOL ok = GGPPModelLockClickChip();
                if (!ok) {
                    ok = GGPPModelLockPressView(picker);
                }
                GGPPModelLockOpenedAt = CACurrentMediaTime();
                GGPPModelLockOpenTries += 1;
                GGPPModelLockTypeaheadTries = 0;
                GGPPModelLockChipClickTries = 0;
                GGPPModelLockPopoverRowTries = 0;
                GGPPModelLockShortReclicks = 0;
                GGPPModelLockDumpWindows(@"reopen-auto");
                GGPPLog(@"modelLock reopen picker ok=%d try=%ld current=%@ class=%@",
                        ok ? 1 : 0,
                        (long)GGPPModelLockOpenTries,
                        current.length ? current : @"?",
                        NSStringFromClass(picker.class));
                GGPPModelLockApplying = NO;
                return;
            }
            GGPPModelLockUnavailable = YES;
            GGPPModelLockSettled = YES;
            GGPPModelLockStopTimer();
            GGPPLog(@"modelLock give up current=%@ nextCycles=%ld openTries=%ld optionTries=%ld autoChip=%d ax=%ld typeahead=%ld chip=%ld",
                    current.length ? current : @"?",
                    (long)GGPPModelLockNextCycles,
                    (long)GGPPModelLockOpenTries,
                    (long)GGPPModelLockOptionTries,
                    autoChip ? 1 : 0,
                    (long)GGPPModelLockAxTries,
                    (long)GGPPModelLockTypeaheadTries,
                    (long)GGPPModelLockChipClickTries);
            GGPPModelLockApplying = NO;
            return;
        }
        if (GGPPModelLockNextCycles >= 8) {
            GGPPModelLockUnavailable = YES;
            GGPPModelLockSettled = YES;
            GGPPModelLockStopTimer();
            GGPPLog(@"modelLock give up current=%@ nextCycles=%ld openTries=%ld optionTries=%ld autoChip=%d",
                    current.length ? current : @"?",
                    (long)GGPPModelLockNextCycles,
                    (long)GGPPModelLockOpenTries,
                    (long)GGPPModelLockOptionTries,
                    autoChip ? 1 : 0);
            GGPPModelLockApplying = NO;
            return;
        }
        GGPPModelLockCycleNextModel(current);
        GGPPModelLockApplying = NO;
        return;
    }
    if (GGPPModelLockOpenedAt > 0) {
        GGPPModelLockCloseStalePicker();
        GGPPLog(@"modelLock stale menu current=%@ visited=%ld; retry open",
                current.length ? current : @"?",
                (long)optionVisited);
        GGPPModelLockApplying = NO;
        return;
    }
    if ((GGPPModelLockOpenTries >= 6 || GGPPModelLockOptionTries >= 6) && !loadingPop) {
        GGPPModelLockUnavailable = YES;
        GGPPModelLockSettled = YES;
        GGPPModelLockStopTimer();
        GGPPLog(@"modelLock give up current=%@ openTries=%ld optionTries=%ld autoChip=%d",
                current.length ? current : @"?",
                (long)GGPPModelLockOpenTries,
                (long)GGPPModelLockOptionTries,
                autoChip ? 1 : 0);
        GGPPModelLockApplying = NO;
        return;
    }
    BOOL ok = GGPPModelLockClickChip();
    if (!ok) {
        ok = GGPPModelLockPressView(picker);
    }
    GGPPModelLockOpenedAt = CACurrentMediaTime();
    GGPPModelLockOpenTries += 1;
    GGPPModelLockDumpedOpen = NO;
    GGPPLog(@"modelLock open picker ok=%d try=%ld current=%@ class=%@",
            ok,
            (long)GGPPModelLockOpenTries,
            current.length ? current : @"?",
            NSStringFromClass(picker.class));
    GGPPModelLockDumpWindows(@"open-picker");
    GGPPModelLockApplying = NO;
}

static NSString *GGPPModelLockVerify(GGPPPatch *patch) {
    NSTimeInterval deadline = CACurrentMediaTime() + GGPPModelLockBudget;
    NSInteger visited = 0;
    NSView *picker = GGPPModelLockFindPicker(deadline, &visited);
    if (!picker) {
        return @"no model picker";
    }
    NSString *current = GGPPModelLockChipName(picker);
    NSString *target = GGPPModelLockTarget(patch);
    if (GGPPModelLockUserOverride) {
        return [NSString stringWithFormat:@"override %@", current.length ? current : @"?"];
    }
    return [NSString stringWithFormat:@"%@ → %@",
            current.length ? current : @"?",
            target];
}

GGPP_PATCH(GGPPModelLockPatch) {
    .key = @"modelLock",
    .defaultOn = YES,
    .order = 13,
    .title = @"ModelLock",
    .detail = @"Select Neon on new chat. A manual model pick sticks until the next new chat.",
    .section = @"Composer",
    .symbol = @"lock.rotation",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingString, .key = @"target", .defaultString = @"Neon" }
    ),
    .install = GGPPModelLockInstall,
    .apply = GGPPModelLockApply,
    .verify = GGPPModelLockVerify,
};
