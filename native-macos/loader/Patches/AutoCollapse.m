#import "StdPatch.h"

static const void *GGPPAutoCollapseExpandedKey = &GGPPAutoCollapseExpandedKey;
static const void *GGPPAutoCollapseOriginalHeightKey = &GGPPAutoCollapseOriginalHeightKey;
static const void *GGPPAutoCollapseButtonKey = &GGPPAutoCollapseButtonKey;
static const void *GGPPAutoCollapseStateKey = &GGPPAutoCollapseStateKey;
static NSTimeInterval GGPPAutoCollapseLastScan;

@interface GGPPAutoCollapseOwner : NSObject
@end

static NSUInteger GGPPAutoCollapseLineCount(NSString *text) {
    if (!text.length) {
        return 0;
    }
    return [text componentsSeparatedByCharactersInSet:[NSCharacterSet newlineCharacterSet]].count;
}

static BOOL GGPPAutoCollapseIsMonospace(NSTextView *tv) {
    if (!tv || tv.isEditable) {
        return NO;
    }
    NSFont *font = tv.font;
    if (!font && tv.textStorage.length) {
        font = [tv.textStorage attribute:NSFontAttributeName atIndex:0 effectiveRange:NULL];
    }
    if (!font) {
        return NO;
    }
    if (font.isFixedPitch) {
        return YES;
    }
    NSString *name = font.fontName ?: @"";
    return [name localizedCaseInsensitiveContainsString:@"Mono"] ||
           [name localizedCaseInsensitiveContainsString:@"Menlo"] ||
           [name localizedCaseInsensitiveContainsString:@"Courier"];
}

static void GGPPAutoCollapseRestoreView(NSView *block) {
    if (!block) {
        return;
    }
    NSButton *btn = objc_getAssociatedObject(block, GGPPAutoCollapseButtonKey);
    if (btn) {
        [btn removeFromSuperview];
        objc_setAssociatedObject(block, GGPPAutoCollapseButtonKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
    NSNumber *origH = objc_getAssociatedObject(block, GGPPAutoCollapseOriginalHeightKey);
    if (origH && [objc_getAssociatedObject(block, GGPPAutoCollapseStateKey) boolValue]) {
        NSRect frame = block.frame;
        frame.size.height = origH.doubleValue;
        block.frame = frame;
    }
    objc_setAssociatedObject(block, GGPPAutoCollapseStateKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    objc_setAssociatedObject(block, GGPPAutoCollapseOriginalHeightKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
}

static void GGPPAutoCollapseRestoreAll(void) {
    NSArray<NSView *> *blocks = GGPPFindViews(^BOOL(NSView *view) {
        return objc_getAssociatedObject(view, GGPPAutoCollapseButtonKey) != nil ||
               objc_getAssociatedObject(view, GGPPAutoCollapseStateKey) != nil;
    });
    for (NSView *b in blocks) {
        GGPPAutoCollapseRestoreView(b);
    }
}

static void GGPPAutoCollapseSyncBlock(NSView *block, NSUInteger lines, double previewLines) {
    BOOL expanded = [objc_getAssociatedObject(block, GGPPAutoCollapseExpandedKey) boolValue];
    NSNumber *origH = objc_getAssociatedObject(block, GGPPAutoCollapseOriginalHeightKey);
    if (!origH || block.frame.size.height > origH.doubleValue) {
        origH = @(block.frame.size.height);
        objc_setAssociatedObject(block, GGPPAutoCollapseOriginalHeightKey, origH, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
    CGFloat targetH = MAX(42.0, (CGFloat)(previewLines * 18.0 + 26.0));
    if (!expanded && origH.doubleValue > targetH + 20.0) {
        NSRect f = block.frame;
        f.size.height = targetH;
        block.frame = f;
        block.clipsToBounds = YES;
        objc_setAssociatedObject(block, GGPPAutoCollapseStateKey, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    } else if (expanded && origH) {
        NSRect f = block.frame;
        f.size.height = origH.doubleValue;
        block.frame = f;
        objc_setAssociatedObject(block, GGPPAutoCollapseStateKey, @NO, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }

    NSButton *btn = objc_getAssociatedObject(block, GGPPAutoCollapseButtonKey);
    if (!btn) {
        btn = [NSButton buttonWithTitle:@"" target:nil action:nil];
        btn.identifier = @"GGPP.AutoCollapseToggle";
        btn.bordered = NO;
        btn.buttonType = NSButtonTypeMomentaryChange;
        btn.bezelStyle = NSBezelStyleShadowlessSquare;
        btn.focusRingType = NSFocusRingTypeNone;
        btn.wantsLayer = YES;
        btn.layer.cornerRadius = 11.0;
        btn.layer.borderWidth = 1.0;
        objc_setAssociatedObject(block, GGPPAutoCollapseButtonKey, btn, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        objc_setAssociatedObject(btn, GGPPAutoCollapseButtonKey, block, OBJC_ASSOCIATION_ASSIGN);
    }
    NSAppearance *app = block.window.effectiveAppearance ?: NSApp.effectiveAppearance;
    BOOL dark = [[app bestMatchFromAppearancesWithNames:@[ NSAppearanceNameDarkAqua, NSAppearanceNameAqua ]]
                 isEqualToString:NSAppearanceNameDarkAqua];
    NSColor *bgColor = dark
        ? [NSColor colorWithSRGBRed:40.0 / 255.0 green:42.0 / 255.0 blue:44.0 / 255.0 alpha:1.0]
        : [NSColor colorWithSRGBRed:240.0 / 255.0 green:244.0 / 255.0 blue:249.0 / 255.0 alpha:1.0];
    NSColor *fgColor = dark
        ? [NSColor colorWithSRGBRed:227.0 / 255.0 green:227.0 / 255.0 blue:227.0 / 255.0 alpha:1.0]
        : [NSColor colorWithSRGBRed:31.0 / 255.0 green:31.0 / 255.0 blue:31.0 / 255.0 alpha:1.0];
    NSColor *bdColor = dark
        ? [NSColor colorWithSRGBRed:227.0 / 255.0 green:227.0 / 255.0 blue:227.0 / 255.0 alpha:0.12]
        : [NSColor colorWithSRGBRed:31.0 / 255.0 green:31.0 / 255.0 blue:31.0 / 255.0 alpha:0.12];
    btn.layer.backgroundColor = bgColor.CGColor;
    btn.layer.borderColor = bdColor.CGColor;

    NSString *title = expanded ? @"Collapse" : [NSString stringWithFormat:@"Show all %lu lines", (unsigned long)lines];
    NSMutableParagraphStyle *ps = [[NSMutableParagraphStyle alloc] init];
    ps.alignment = NSTextAlignmentCenter;
    btn.attributedTitle = [[NSAttributedString alloc] initWithString:title attributes:@{
        NSFontAttributeName: [NSFont systemFontOfSize:11.5 weight:NSFontWeightMedium],
        NSForegroundColorAttributeName: fgColor,
        NSParagraphStyleAttributeName: ps,
    }];
    [btn sizeToFit];
    NSSize bsz = btn.frame.size;
    CGFloat pillW = bsz.width + 16.0;
    CGFloat pillH = MAX(22.0, bsz.height + 4.0);
    CGFloat bx = MAX(4.0, round((block.bounds.size.width - pillW) / 2.0));
    CGFloat by = block.isFlipped ? MAX(2.0, block.bounds.size.height - pillH - 2.0) : 2.0;
    btn.frame = NSMakeRect(bx, by, pillW, pillH);
    if (btn.superview != block) {
        [block addSubview:btn positioned:NSWindowAbove relativeTo:nil];
    }
}

@implementation GGPPAutoCollapseOwner

+ (instancetype)shared {
    static GGPPAutoCollapseOwner *shared;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        shared = [[GGPPAutoCollapseOwner alloc] init];
    });
    return shared;
}

- (void)toggle:(NSButton *)sender {
    NSView *block = objc_getAssociatedObject(sender, GGPPAutoCollapseButtonKey);
    if (!block) {
        return;
    }
    BOOL expanded = [objc_getAssociatedObject(block, GGPPAutoCollapseExpandedKey) boolValue];
    objc_setAssociatedObject(block, GGPPAutoCollapseExpandedKey, @(!expanded), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    GGPPPatch *patch = GGPPPatchNamed(@"autoCollapse");
    double preview = GGPPNumberSetting(patch, @"previewLines", 4);
    GGPPAutoCollapseSyncBlock(block, (NSUInteger)sender.tag, preview);
}

@end

static void GGPPAutoCollapseApply(GGPPPatch *patch) {
    if (!GGPPEffectiveOn(patch)) {
        GGPPAutoCollapseRestoreAll();
        return;
    }
    NSTimeInterval now = CACurrentMediaTime();
    if (now - GGPPAutoCollapseLastScan < 1.2) {
        return;
    }
    GGPPAutoCollapseLastScan = now;

    if (GGPPWindowIsGenerating(GGPPFrontGeminiWindow())) {
        return;
    }
    NSUInteger minLines = (NSUInteger)MAX(1, GGPPNumberSetting(patch, @"minLines", 8));
    double previewLines = MAX(0.0, GGPPNumberSetting(patch, @"previewLines", 4));

    NSArray<NSView *> *candidates = GGPPFindViews(^BOOL(NSView *view) {
        if (![view isKindOfClass:[NSTextView class]]) {
            return NO;
        }
        NSTextView *tv = (NSTextView *)view;
        if (tv.isEditable || GGPPViewIsInGGPPWindow(tv) || GGPPIsWebContent(tv)) {
            return NO;
        }
        return GGPPAutoCollapseIsMonospace(tv);
    });
    for (NSView *v in candidates) {
        NSTextView *tv = (NSTextView *)v;
        NSUInteger lines = GGPPAutoCollapseLineCount(tv.string);
        if (lines <= minLines) {
            continue;
        }
        NSView *host = tv.enclosingScrollView ?: tv.superview;
        if (!host || host.bounds.size.height < 60.0 || GGPPViewIsComposerBranch(host)) {
            continue;
        }
        GGPPAutoCollapseSyncBlock(host, lines, previewLines);
        NSButton *btn = objc_getAssociatedObject(host, GGPPAutoCollapseButtonKey);
        if (btn) {
            btn.tag = (NSInteger)lines;
            btn.target = [GGPPAutoCollapseOwner shared];
            btn.action = @selector(toggle:);
        }
    }
}

GGPP_PATCH(GGPPAutoCollapsePatch) {
    .key = @"autoCollapse",
    .defaultOn = NO,
    .order = 57,
    .title = @"AutoCollapse",
    .detail = @"Start long code blocks collapsed with an expand toggle.",
    .section = @"Messages",
    .symbol = @"rectangle.compress.vertical",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingNumber, .key = @"minLines", .defaultNumber = 8, .min = 1, .max = 200 },
        { .kind = GGPPSettingNumber, .key = @"previewLines", .defaultNumber = 4, .min = 0, .max = 50 }
    ),
    .apply = GGPPAutoCollapseApply,
};
