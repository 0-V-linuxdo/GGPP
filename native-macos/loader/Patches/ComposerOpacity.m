#import "StdPatch.h"

static const void *GGPPComposerOpacityMarkedKey = &GGPPComposerOpacityMarkedKey;
static NSHashTable<NSView *> *GGPPComposerOpacityMarkedViews;

static NSView *GGPPFindComposerContainer(NSWindow *window) {
    NSTextView *tv = GGPPFindComposerTextView(window);
    if (!tv) {
        return nil;
    }
    NSView *best = tv.enclosingScrollView ?: tv.superview;
    for (NSView *cur = best; cur && cur != window.contentView; cur = cur.superview) {
        NSSize sz = cur.bounds.size;
        if (sz.height > 320.0 || sz.height >= window.frame.size.height * 0.55) {
            break;
        }
        if (sz.width >= 260.0 && sz.height >= 44.0) {
            best = cur;
        }
    }
    return best;
}

static void GGPPComposerOpacityRestoreAll(void) {
    if (!GGPPComposerOpacityMarkedViews || GGPPComposerOpacityMarkedViews.count == 0) {
        return;
    }
    for (NSView *v in GGPPComposerOpacityMarkedViews.allObjects) {
        v.alphaValue = 1.0;
        objc_setAssociatedObject(v, GGPPComposerOpacityMarkedKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
    [GGPPComposerOpacityMarkedViews removeAllObjects];
}

static void GGPPComposerOpacityApply(GGPPPatch *patch) {
    if (!GGPPEffectiveOn(patch)) {
        GGPPComposerOpacityRestoreAll();
        return;
    }
    double pct = MIN(100.0, MAX(0.0, GGPPNumberSetting(patch, @"opacity", 100)));
    if (pct >= 99.5) {
        GGPPComposerOpacityRestoreAll();
        return;
    }
    if (!GGPPComposerOpacityMarkedViews) {
        GGPPComposerOpacityMarkedViews = [NSHashTable weakObjectsHashTable];
    }
    CGFloat alpha = (CGFloat)(MAX(15.0, pct) / 100.0);
    for (NSWindow *win in GGPPGeminiWindows()) {
        NSView *box = GGPPFindComposerContainer(win);
        if (!box) {
            continue;
        }
        objc_setAssociatedObject(box, GGPPComposerOpacityMarkedKey, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        [GGPPComposerOpacityMarkedViews addObject:box];
        if (fabs(box.alphaValue - alpha) > 0.01) {
            box.alphaValue = alpha;
        }
    }
}

GGPP_PATCH(GGPPComposerOpacityPatch) {
    .key = @"composerOpacity",
    .defaultOn = YES,
    .order = 61,
    .title = @"ComposerOpacity",
    .detail = @"Make the composer message box slightly translucent (0–100%).",
    .section = @"Appearance",
    .symbol = @"circle.lefthalf.filled",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingNumber, .key = @"opacity", .defaultNumber = 100, .min = 0, .max = 100 }
    ),
    .apply = GGPPComposerOpacityApply,
};
