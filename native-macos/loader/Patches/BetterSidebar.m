#import "StdPatch.h"

static const void *GGPPBetterSidebarCollapsedOnceKey = &GGPPBetterSidebarCollapsedOnceKey;
static const void *GGPPBetterSidebarOrigScrollerStyleKey = &GGPPBetterSidebarOrigScrollerStyleKey;
static const void *GGPPBetterSidebarSlimTaggedKey = &GGPPBetterSidebarSlimTaggedKey;
static IMP GGPPBetterSidebarOrigSetScrollerStyle = NULL;

static void GGPPBetterSidebarHookedSetScrollerStyle(NSScrollView *self, SEL _cmd, NSScrollerStyle style) {
    if (style != NSScrollerStyleOverlay &&
        [objc_getAssociatedObject(self, GGPPBetterSidebarSlimTaggedKey) boolValue]) {
        style = NSScrollerStyleOverlay;
    }
    if (GGPPBetterSidebarOrigSetScrollerStyle) {
        ((void (*)(id, SEL, NSScrollerStyle))GGPPBetterSidebarOrigSetScrollerStyle)(self, _cmd, style);
    }
}

@interface GGPPSlimSidebarScroller : NSScroller
@property (nonatomic, assign) BOOL ggppHovered;
@property (nonatomic, strong) NSTrackingArea *ggppHoverArea;
@end

@implementation GGPPSlimSidebarScroller

+ (BOOL)isCompatibleWithOverlayScrollers {
    return YES;
}

+ (CGFloat)scrollerWidthForControlSize:(NSControlSize)controlSize scrollerStyle:(NSScrollerStyle)scrollerStyle {
    (void)controlSize;
    (void)scrollerStyle;
    return 8.0;
}

- (BOOL)isOpaque {
    return NO;
}

- (void)drawKnobSlotInRect:(NSRect)slotRect highlight:(BOOL)flag {
    (void)slotRect;
    (void)flag;
}

- (void)drawKnob {
    NSRect knob = [self rectForPart:NSScrollerKnob];
    if (NSIsEmptyRect(knob) || knob.size.height < 10.0) {
        return;
    }
    NSAppearance *app = self.effectiveAppearance ?: NSApp.effectiveAppearance;
    NSAppearanceName best = [app bestMatchFromAppearancesWithNames:@[NSAppearanceNameDarkAqua, NSAppearanceNameAqua]];
    BOOL dark = [best isEqualToString:NSAppearanceNameDarkAqua];
    CGFloat targetW = self.ggppHovered ? 5.0 : 3.5;
    CGFloat x = NSMaxX(self.bounds) - targetW - 2.0;
    CGFloat y = knob.origin.y + 1.0;
    CGFloat h = MAX(18.0, knob.size.height - 2.0);
    NSRect pill = NSMakeRect(x, y, targetW, h);
    NSColor *fill = dark
        ? [NSColor colorWithWhite:1.0 alpha:(self.ggppHovered ? 0.42 : 0.24)]
        : [NSColor colorWithWhite:0.0 alpha:(self.ggppHovered ? 0.38 : 0.22)];
    [fill setFill];
    [[NSBezierPath bezierPathWithRoundedRect:pill xRadius:(targetW / 2.0) yRadius:(targetW / 2.0)] fill];
}

- (void)updateTrackingAreas {
    [super updateTrackingAreas];
    if (self.ggppHoverArea) {
        [self removeTrackingArea:self.ggppHoverArea];
    }
    self.ggppHoverArea = [[NSTrackingArea alloc] initWithRect:self.bounds
                                                      options:NSTrackingMouseEnteredAndExited | NSTrackingActiveInActiveApp | NSTrackingInVisibleRect
                                                        owner:self
                                                     userInfo:nil];
    [self addTrackingArea:self.ggppHoverArea];
}

- (void)mouseEntered:(NSEvent *)event {
    [super mouseEntered:event];
    self.ggppHovered = YES;
    [self setNeedsDisplay:YES];
}

- (void)mouseExited:(NSEvent *)event {
    [super mouseExited:event];
    self.ggppHovered = NO;
    [self setNeedsDisplay:YES];
}

@end

static void GGPPBetterSidebarApplySlimScrollbars(NSWindow *win, BOOL enable) {
    if (!win || !win.contentView) {
        return;
    }
    NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:win.contentView];
    NSInteger visits = 0;
    while (stack.count && visits < 1200) {
        NSView *v = stack.lastObject;
        [stack removeLastObject];
        visits += 1;
        if (!v || v.hidden || [v.identifier hasPrefix:@"GGPP."] || GGPPIsWebContent(v)) {
            continue;
        }
        NSRect r = [v convertRect:v.bounds toView:nil];
        if (v != win.contentView && NSMinX(r) > 420.0) {
            continue;
        }
        if ([v isKindOfClass:[NSScrollView class]]) {
            NSScrollView *sv = (NSScrollView *)v;
            if (sv.hasVerticalScroller &&
                ![sv.documentView isKindOfClass:[NSTextView class]] &&
                NSMinX(r) <= 48.0 &&
                sv.bounds.size.width >= 120.0 &&
                sv.bounds.size.width <= 420.0 &&
                sv.bounds.size.width < win.frame.size.width * 0.45 &&
                sv.bounds.size.height >= 200.0) {
                if (enable) {
                    objc_setAssociatedObject(sv, GGPPBetterSidebarSlimTaggedKey, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
                    if (![sv.verticalScroller isKindOfClass:[GGPPSlimSidebarScroller class]]) {
                        objc_setAssociatedObject(sv, GGPPBetterSidebarOrigScrollerStyleKey, @(sv.scrollerStyle), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
                        GGPPSlimSidebarScroller *slim = [[GGPPSlimSidebarScroller alloc] initWithFrame:NSZeroRect];
                        slim.controlSize = NSControlSizeSmall;
                        slim.scrollerStyle = NSScrollerStyleOverlay;
                        sv.scrollerStyle = NSScrollerStyleOverlay;
                        sv.verticalScroller = slim;
                        [sv tile];
                    } else if (sv.scrollerStyle != NSScrollerStyleOverlay ||
                               fabs(sv.bounds.size.width - sv.contentView.frame.size.width) >= 1.0) {
                        sv.scrollerStyle = NSScrollerStyleOverlay;
                        [sv tile];
                    }
                } else {
                    objc_setAssociatedObject(sv, GGPPBetterSidebarSlimTaggedKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
                    if ([sv.verticalScroller isKindOfClass:[GGPPSlimSidebarScroller class]]) {
                        sv.verticalScroller = [[NSScrollView alloc] initWithFrame:NSZeroRect].verticalScroller ?: [[NSScroller alloc] initWithFrame:NSZeroRect];
                        NSNumber *origStyle = objc_getAssociatedObject(sv, GGPPBetterSidebarOrigScrollerStyleKey);
                        if (origStyle) {
                            sv.scrollerStyle = (NSScrollerStyle)origStyle.integerValue;
                        }
                        [sv tile];
                    }
                }
            }
        }
        [stack addObjectsFromArray:v.subviews];
    }
}

static BOOL GGPPBetterSidebarTriggerMenuItem(void) {
    NSMenu *main = NSApp.mainMenu;
    for (NSMenuItem *top in main.itemArray) {
        NSMenu *sub = top.submenu;
        if (!sub) {
            continue;
        }
        for (NSInteger i = 0; i < sub.numberOfItems; i++) {
            NSMenuItem *item = sub.itemArray[(NSUInteger)i];
            NSString *t = item.title ?: @"";
            if ([t localizedCaseInsensitiveContainsString:@"Sidebar"] ||
                [t containsString:@"边栏"]) {
                if (item.enabled && item.action) {
                    [sub performActionForItemAtIndex:i];
                    return YES;
                }
            }
        }
    }
    return NO;
}

static NSView *GGPPBetterSidebarFindToggleButton(NSWindow *win) {
    if (!win || !win.contentView) {
        return nil;
    }
    NSView *root = win.contentView;
    while (root.superview) {
        root = root.superview;
    }
    NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:root];
    NSInteger visits = 0;
    while (stack.count && visits < 2500) {
        NSView *v = stack.lastObject;
        [stack removeLastObject];
        visits += 1;
        if (!v || v.hidden || [v.identifier hasPrefix:@"GGPP."] || GGPPIsWebContent(v)) {
            continue;
        }
        NSString *ident = v.identifier ?: @"";
        if ([ident localizedCaseInsensitiveContainsString:@"sidebar"] &&
            ([v isKindOfClass:[NSButton class]] || [NSStringFromClass(v.class) containsString:@"Button"])) {
            return v;
        }
        for (NSString *lbl in GGPPElementLabels(v)) {
            if ([lbl localizedCaseInsensitiveContainsString:@"Toggle sidebar"] ||
                [lbl localizedCaseInsensitiveContainsString:@"Hide sidebar"] ||
                [lbl localizedCaseInsensitiveContainsString:@"Show sidebar"] ||
                [lbl containsString:@"切换边栏"] ||
                [lbl containsString:@"显示边栏"] ||
                [lbl containsString:@"隐藏边栏"]) {
                return v;
            }
        }
        [stack addObjectsFromArray:v.subviews];
    }
    return nil;
}

void GGPPToggleSidebar(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (GGPPBetterSidebarTriggerMenuItem()) {
            return;
        }
        NSView *btn = GGPPBetterSidebarFindToggleButton(GGPPFrontGeminiWindow());
        if (btn) {
            GGPPPressView(btn);
        }
    });
}

static BOOL GGPPBetterSidebarVisibleInWindow(NSWindow *win) {
    if (!win || !win.contentView) {
        return NO;
    }
    NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:win.contentView];
    NSInteger visits = 0;
    while (stack.count && visits < 1500) {
        NSView *v = stack.lastObject;
        [stack removeLastObject];
        visits += 1;
        if (!v || v.hidden) {
            continue;
        }
        NSSize sz = v.bounds.size;
        if (sz.width >= 160.0 && sz.width <= 320.0 && sz.height >= 400.0) {
            NSRect r = [v convertRect:v.bounds toView:nil];
            if (r.origin.x <= 40.0) {
                return YES;
            }
        }
        [stack addObjectsFromArray:v.subviews];
    }
    return NO;
}

static void GGPPBetterSidebarInstall(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        Method m = class_getInstanceMethod([NSScrollView class], @selector(setScrollerStyle:));
        if (m) {
            GGPPBetterSidebarOrigSetScrollerStyle = method_setImplementation(m, (IMP)GGPPBetterSidebarHookedSetScrollerStyle);
        }
        [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown handler:^NSEvent *(NSEvent *event) {
            GGPPPatch *patch = GGPPPatchNamed(@"betterSidebar");
            if (!GGPPEffectiveOn(patch) || !GGPPBoolSetting(patch, @"shortcutToggle", YES)) {
                return event;
            }
            NSEventModifierFlags mods = event.modifierFlags & NSEventModifierFlagDeviceIndependentFlagsMask;
            BOOL ctrlOnly = (mods & (NSEventModifierFlagControl | NSEventModifierFlagCommand | NSEventModifierFlagOption)) == NSEventModifierFlagControl;
            NSString *chars = event.charactersIgnoringModifiers ?: @"";
            if (ctrlOnly && [chars.lowercaseString isEqualToString:@"s"]) {
                NSResponder *fr = event.window.firstResponder;
                if (!([fr isKindOfClass:[NSTextView class]] && ((NSTextView *)fr).isEditable)) {
                    GGPPToggleSidebar();
                    return nil;
                }
            }
            return event;
        }];
    });
}

static void GGPPBetterSidebarApply(GGPPPatch *patch) {
    BOOL slimOn = GGPPEffectiveOn(patch) && GGPPBoolSetting(patch, @"slimScrollbar", YES);
    for (NSWindow *win in GGPPGeminiWindows()) {
        GGPPBetterSidebarApplySlimScrollbars(win, slimOn);
    }
    if (!GGPPEffectiveOn(patch) || !GGPPBoolSetting(patch, @"startCollapsed", NO)) {
        return;
    }
    for (NSWindow *win in GGPPGeminiWindows()) {
        if ([objc_getAssociatedObject(win, GGPPBetterSidebarCollapsedOnceKey) boolValue]) {
            continue;
        }
        if (GGPPBetterSidebarVisibleInWindow(win)) {
            objc_setAssociatedObject(win, GGPPBetterSidebarCollapsedOnceKey, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
            GGPPToggleSidebar();
        }
    }
}

GGPP_PATCH(GGPPBetterSidebarPatch) {
    .key = @"betterSidebar",
    .defaultOn = YES,
    .order = 62,
    .title = @"BetterSidebar",
    .detail = @"Narrow sidebar overlay scrollbar, toggle with Ctrl+S (or GG++ menu), optionally start collapsed.",
    .section = @"Appearance",
    .symbol = @"sidebar.left",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingBool, .key = @"startCollapsed", .defaultBool = NO },
        { .kind = GGPPSettingBool, .key = @"shortcutToggle", .defaultBool = YES },
        { .kind = GGPPSettingBool, .key = @"slimScrollbar", .defaultBool = YES }
    ),
    .install = GGPPBetterSidebarInstall,
    .apply = GGPPBetterSidebarApply,
};
