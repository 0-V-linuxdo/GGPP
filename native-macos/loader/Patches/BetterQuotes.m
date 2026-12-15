#import "StdPatch.h"

@interface GGPPQuotePanel : NSPanel
@end

@implementation GGPPQuotePanel
- (BOOL)canBecomeKeyWindow {
    return NO;
}
- (BOOL)canBecomeMainWindow {
    return NO;
}
@end

@interface GGPPBetterQuotesController : NSObject
@property (nonatomic, strong) GGPPQuotePanel *panel;
@property (nonatomic, strong) NSView *pillBg;
@property (nonatomic, strong) NSButton *pillButton;
@property (nonatomic, strong) NSTrackingArea *pillTracking;
@property (nonatomic, assign) BOOL pillDark;
@property (nonatomic, assign) BOOL pillHovered;
@property (nonatomic, copy) NSString *pendingText;
@property (nonatomic, weak) NSTextView *sourceTextView;
@end

static NSString *GGPPBetterQuotesFormat(NSString *raw) {
    NSString *trimmed = [raw stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if (!trimmed.length) {
        return @"";
    }
    NSMutableArray<NSString *> *out = [NSMutableArray array];
    for (NSString *line in [trimmed componentsSeparatedByCharactersInSet:[NSCharacterSet newlineCharacterSet]]) {
        NSString *l = [line stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceCharacterSet]];
        if (l.length) {
            [out addObject:[NSString stringWithFormat:@"> %@", l]];
        }
    }
    return [out componentsJoinedByString:@"\n"];
}

static NSTextView *GGPPBetterQuotesSelectedTranscriptView(NSWindow *window) {
    NSWindow *win = window ?: GGPPFrontGeminiWindow();
    if (!win) {
        return nil;
    }
    NSResponder *fr = win.firstResponder;
    if ([fr isKindOfClass:[NSTextView class]]) {
        NSTextView *tv = (NSTextView *)fr;
        if (!tv.isEditable && !GGPPViewIsInGGPPWindow(tv) && tv.selectedRange.length > 0) {
            return tv;
        }
    }
    if (!win.contentView) {
        return nil;
    }
    NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:win.contentView];
    NSInteger visits = 0;
    while (stack.count && visits < 3000) {
        NSView *v = stack.lastObject;
        [stack removeLastObject];
        visits += 1;
        if (!v || v.hidden || [v.identifier hasPrefix:@"GGPP."] || GGPPIsWebContent(v)) {
            continue;
        }
        if ([v isKindOfClass:[NSTextView class]]) {
            NSTextView *tv = (NSTextView *)v;
            if (!tv.isEditable && tv.selectedRange.length > 0) {
                return tv;
            }
        }
        [stack addObjectsFromArray:v.subviews];
    }
    return nil;
}

@implementation GGPPBetterQuotesController

+ (instancetype)shared {
    static GGPPBetterQuotesController *shared;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        shared = [[GGPPBetterQuotesController alloc] init];
    });
    return shared;
}

- (void)hidePill {
    if ((!self.panel || !self.panel.isVisible) && !self.pendingText) {
        return;
    }
    [self.panel orderOut:nil];
    self.pendingText = nil;
}

- (void)applyQuoteText:(NSString *)raw fromView:(NSTextView *)sourceView {
    NSString *quoted = GGPPBetterQuotesFormat(raw);
    if (!quoted.length) {
        return;
    }
    NSWindow *win = sourceView.window ?: GGPPFrontGeminiWindow();
    NSTextView *composer = GGPPFindComposerTextView(win);
    if (!composer) {
        NSPasteboard *pb = [NSPasteboard generalPasteboard];
        [pb clearContents];
        [pb setString:quoted forType:NSPasteboardTypeString];
        GGPPShowFloatingToast(@"Quote copied", @"Composer not found; copied quoted text.", 2.5, NO, nil);
        return;
    }
    NSString *existing = [composer.string stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    NSString *next = existing.length
        ? [NSString stringWithFormat:@"%@\n\n%@\n\n", existing, quoted]
        : [NSString stringWithFormat:@"%@\n\n", quoted];
    GGPPSetComposerText(composer, next);
    [win makeFirstResponder:composer];
    if (sourceView) {
        [sourceView setSelectedRange:NSMakeRange(0, 0)];
    }
    [self hidePill];
}

- (void)pillClicked:(id)sender {
    (void)sender;
    [self applyQuoteText:self.pendingText fromView:self.sourceTextView];
}

- (void)updatePillAppearance {
    if (!self.pillBg || !self.pillButton) {
        return;
    }
    NSColor *bgColor = nil;
    if (self.pillDark) {
        bgColor = self.pillHovered
            ? [NSColor colorWithSRGBRed:242.0 / 255.0 green:242.0 / 255.0 blue:242.0 / 255.0 alpha:1.0]
            : [NSColor colorWithSRGBRed:227.0 / 255.0 green:227.0 / 255.0 blue:227.0 / 255.0 alpha:1.0];
    } else {
        bgColor = self.pillHovered
            ? [NSColor colorWithSRGBRed:52.0 / 255.0 green:52.0 / 255.0 blue:52.0 / 255.0 alpha:1.0]
            : [NSColor colorWithSRGBRed:31.0 / 255.0 green:31.0 / 255.0 blue:31.0 / 255.0 alpha:1.0];
    }
    NSColor *fgColor = self.pillDark
        ? [NSColor colorWithSRGBRed:19.0 / 255.0 green:19.0 / 255.0 blue:20.0 / 255.0 alpha:1.0]
        : [NSColor colorWithSRGBRed:1.0 green:1.0 blue:1.0 alpha:1.0];
    self.pillBg.layer.backgroundColor = bgColor.CGColor;
    NSMutableParagraphStyle *ps = [[NSMutableParagraphStyle alloc] init];
    ps.alignment = NSTextAlignmentCenter;
    NSAttributedString *attr = [[NSAttributedString alloc] initWithString:@"❝ Quote" attributes:@{
        NSFontAttributeName: [NSFont systemFontOfSize:13.0 weight:NSFontWeightMedium],
        NSForegroundColorAttributeName: fgColor,
        NSParagraphStyleAttributeName: ps,
    }];
    self.pillButton.attributedTitle = attr;
}

- (void)mouseEntered:(NSEvent *)event {
    (void)event;
    self.pillHovered = YES;
    [self updatePillAppearance];
}

- (void)mouseExited:(NSEvent *)event {
    (void)event;
    self.pillHovered = NO;
    [self updatePillAppearance];
}

- (void)ensurePanel {
    if (self.panel) {
        return;
    }
    GGPPQuotePanel *panel = [[GGPPQuotePanel alloc] initWithContentRect:NSMakeRect(0, 0, 88, 30)
                                                              styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel
                                                                backing:NSBackingStoreBuffered
                                                                  defer:NO];
    panel.title = @"GG++ Quote";
    panel.opaque = NO;
    panel.backgroundColor = [NSColor clearColor];
    panel.level = NSFloatingWindowLevel;
    panel.hasShadow = YES;

    NSView *bg = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, 88, 30)];
    bg.wantsLayer = YES;
    bg.layer.cornerRadius = 15.0;
    bg.layer.masksToBounds = YES;
    bg.layer.borderWidth = 0.0;

    NSButton *btn = [NSButton buttonWithTitle:@"❝ Quote" target:self action:@selector(pillClicked:)];
    btn.frame = NSMakeRect(0, 0, 88, 30);
    btn.bordered = NO;
    btn.buttonType = NSButtonTypeMomentaryChange;
    btn.bezelStyle = NSBezelStyleShadowlessSquare;
    btn.focusRingType = NSFocusRingTypeNone;
    btn.font = [NSFont systemFontOfSize:13.0 weight:NSFontWeightMedium];
    [bg addSubview:btn];

    NSTrackingArea *area = [[NSTrackingArea alloc] initWithRect:bg.bounds
                                                        options:NSTrackingMouseEnteredAndExited | NSTrackingActiveAlways | NSTrackingInVisibleRect
                                                          owner:self
                                                       userInfo:nil];
    [bg addTrackingArea:area];

    panel.contentView = bg;
    self.panel = panel;
    self.pillBg = bg;
    self.pillButton = btn;
    self.pillTracking = area;
}

- (void)updateForTextView:(NSTextView *)tv {
    GGPPPatch *patch = GGPPPatchNamed(@"betterQuotes");
    if (!GGPPEffectiveOn(patch) || !GGPPBoolSetting(patch, @"quoteButton", YES)) {
        [self hidePill];
        return;
    }
    if (!tv || tv.isEditable || GGPPViewIsInGGPPWindow(tv) || !tv.window || !tv.window.isVisible) {
        [self hidePill];
        return;
    }
    NSRange sel = tv.selectedRange;
    if (sel.length == 0 || NSMaxRange(sel) > tv.string.length) {
        [self hidePill];
        return;
    }
    NSString *selected = [[tv.string substringWithRange:sel] stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if (!selected.length) {
        [self hidePill];
        return;
    }
    NSRange actual = NSMakeRange(0, 0);
    NSRect screenRect = [tv firstRectForCharacterRange:sel actualRange:&actual];
    if (NSIsEmptyRect(screenRect)) {
        [self hidePill];
        return;
    }
    [self ensurePanel];
    self.pendingText = selected;
    self.sourceTextView = tv;
    NSAppearance *app = tv.window.effectiveAppearance ?: NSApp.effectiveAppearance;
    NSAppearanceName best = [app bestMatchFromAppearancesWithNames:@[NSAppearanceNameDarkAqua, NSAppearanceNameAqua]];
    self.pillDark = [best isEqualToString:NSAppearanceNameDarkAqua];
    self.pillHovered = NO;
    [self updatePillAppearance];
    CGFloat x = NSMidX(screenRect) - 44.0;
    CGFloat y = NSMaxY(screenRect) + 8.0;
    NSRect winFrame = tv.window.frame;
    x = MAX(NSMinX(winFrame) + 8.0, MIN(NSMaxX(winFrame) - 96.0, x));
    [self.panel setFrame:NSMakeRect(x, y, 88.0, 30.0) display:YES];
    [self.panel orderFrontRegardless];
}

@end

void GGPPQuoteCurrentSelection(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        NSTextView *tv = GGPPBetterQuotesSelectedTranscriptView(GGPPFrontGeminiWindow());
        if (!tv) {
            GGPPShowFloatingToast(@"Quote Selection", @"Select reply text first to quote it.", 2.5, NO, nil);
            return;
        }
        NSString *sel = [tv.string substringWithRange:tv.selectedRange];
        [[GGPPBetterQuotesController shared] applyQuoteText:sel fromView:tv];
    });
}

static void GGPPBetterQuotesInstall(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        [[NSNotificationCenter defaultCenter] addObserverForName:NSTextViewDidChangeSelectionNotification
                                                          object:nil
                                                           queue:[NSOperationQueue mainQueue]
                                                      usingBlock:^(NSNotification *note) {
            NSTextView *tv = note.object;
            if ([tv isKindOfClass:[NSTextView class]]) {
                [[GGPPBetterQuotesController shared] updateForTextView:tv];
            }
        }];
        [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskLeftMouseDown | NSEventMaskScrollWheel
                                              handler:^NSEvent *(NSEvent *event) {
            if (event.type == NSEventTypeScrollWheel) {
                GGPPNoteScrollActivity();
                [[GGPPBetterQuotesController shared] hidePill];
            } else if (event.window != [GGPPBetterQuotesController shared].panel) {
                dispatch_async(dispatch_get_main_queue(), ^{
                    NSTextView *tv = GGPPBetterQuotesSelectedTranscriptView(GGPPFrontGeminiWindow());
                    if (!tv) {
                        [[GGPPBetterQuotesController shared] hidePill];
                    }
                });
            }
            return event;
        }];
    });
}

static void GGPPBetterQuotesApply(GGPPPatch *patch) {
    if (!GGPPEffectiveOn(patch) || !GGPPBoolSetting(patch, @"quoteButton", YES)) {
        [[GGPPBetterQuotesController shared] hidePill];
    }
}

GGPP_PATCH(GGPPBetterQuotesPatch) {
    .key = @"betterQuotes",
    .defaultOn = YES,
    .order = 32,
    .title = @"BetterQuotes",
    .detail = @"Show a floating Quote button when reply text is selected (or press ⌘⇧Q).",
    .section = @"Messages",
    .symbol = @"quote.bubble",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingBool, .key = @"quoteButton", .defaultBool = YES }
    ),
    .install = GGPPBetterQuotesInstall,
    .apply = GGPPBetterQuotesApply,
};
