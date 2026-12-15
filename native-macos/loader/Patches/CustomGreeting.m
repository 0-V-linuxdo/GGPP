#import "StdPatch.h"

static const void *GGPPGreetingHiddenTargetKey = &GGPPGreetingHiddenTargetKey;

NSArray<NSString *> *GGPPCustomGreetingParsePhrases(NSString *raw) {
    if (!raw.length) {
        return @[];
    }
    NSCharacterSet *sep = [NSCharacterSet characterSetWithCharactersInString:@"|\n"];
    NSMutableArray<NSString *> *out = [NSMutableArray array];
    for (NSString *part in [raw componentsSeparatedByCharactersInSet:sep]) {
        NSString *trimmed = [part stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
        if (trimmed.length) {
            [out addObject:trimmed];
        }
    }
    return out;
}

NSInteger GGPPCustomGreetingNextIndex(NSInteger current, NSInteger count, BOOL randomOrder) {
    if (count <= 1) {
        return 0;
    }
    if (randomOrder) {
        NSInteger next = current;
        for (NSInteger i = 0; i < 6 && next == current; i++) {
            next = (NSInteger)arc4random_uniform((uint32_t)count);
        }
        if (next == current) {
            next = (current + 1) % count;
        }
        return next;
    }
    return (current < 0) ? 0 : ((current + 1) % count);
}

@interface GGPPCustomGreetingView : NSTextField
@property (nonatomic, copy) dispatch_block_t onClick;
@end

@implementation GGPPCustomGreetingView
- (void)mouseDown:(NSEvent *)event {
    (void)event;
    if (self.onClick) {
        self.onClick();
    }
}
@end

static NSInteger GGPPGreetingIndex = -1;
static BOOL GGPPGreetingWasHome;
static NSTimeInterval GGPPGreetingLastTick;

static void GGPPCustomGreetingCleanup(void) {
    for (NSWindow *win in GGPPGeminiWindows()) {
        if (!win.contentView) {
            continue;
        }
        for (NSView *sub in [win.contentView.subviews copy]) {
            if ([sub.identifier isEqualToString:@"GGPP.CustomGreeting"]) {
                NSView *orig = objc_getAssociatedObject(sub, GGPPGreetingHiddenTargetKey);
                if (orig.layer) {
                    orig.layer.opacity = 1.0f;
                }
                [sub removeFromSuperview];
            }
        }
    }
}

static NSView *GGPPFindHomeGreetingView(NSWindow *window) {
    if (!window || !window.contentView) {
        return nil;
    }
    __block NSView *best = nil;
    NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:window.contentView];
    NSInteger visits = 0;
    while (stack.count && visits < 3000) {
        NSView *v = stack.lastObject;
        [stack removeLastObject];
        visits += 1;
        if (!v || v.hidden || [v.identifier hasPrefix:@"GGPP."] || GGPPIsWebContent(v)) {
            continue;
        }
        if (GGPPViewIsComposerBranch(v) || GGPPViewContainsComposer(v)) {
            continue;
        }
        NSRect winRect = [v convertRect:v.bounds toView:nil];
        if (winRect.origin.x < 160.0 && winRect.size.width < 320.0) {
            continue;
        }
        NSSize sz = v.bounds.size;
        if (sz.height >= 20.0 && sz.height <= 120.0 && sz.width >= 80.0 && sz.width <= 900.0) {
            NSString *ident = v.identifier ?: @"";
            NSString *joined = [GGPPElementLabels(v) componentsJoinedByString:@" "];
            BOOL match = [ident localizedCaseInsensitiveContainsString:@"greeting"] ||
                         [joined localizedCaseInsensitiveContainsString:@"Hello"] ||
                         [joined localizedCaseInsensitiveContainsString:@"Hi,"] ||
                         [joined localizedCaseInsensitiveContainsString:@"Where should we start"] ||
                         [joined containsString:@"你好"] ||
                         [joined containsString:@"从哪里开始"];
            if (match) {
                best = v;
                break;
            }
        }
        [stack addObjectsFromArray:v.subviews];
    }
    return best;
}

static void GGPPCustomGreetingApply(GGPPPatch *patch) {
    if (!GGPPEffectiveOn(patch)) {
        GGPPGreetingWasHome = NO;
        GGPPCustomGreetingCleanup();
        return;
    }
    NSString *raw = GGPPStringSetting(patch, @"phrases", @"Stay hungry, stay foolish. | The best way to predict the future is to invent it. | Simplicity is the ultimate sophistication.");
    NSArray<NSString *> *phrases = GGPPCustomGreetingParsePhrases(raw);
    if (!phrases.count) {
        GGPPCustomGreetingCleanup();
        return;
    }

    NSWindow *win = GGPPFrontGeminiWindow();
    if (!win || GGPPWindowHasTranscript(win)) {
        GGPPGreetingWasHome = NO;
        GGPPCustomGreetingCleanup();
        return;
    }

    NSString *mode = GGPPStringSetting(patch, @"mode", @"refresh");
    BOOL randomOrder = [GGPPStringSetting(patch, @"order", @"sequential") isEqualToString:@"random"];
    NSTimeInterval now = CACurrentMediaTime();

    if (GGPPGreetingIndex < 0) {
        GGPPGreetingIndex = GGPPCustomGreetingNextIndex(-1, (NSInteger)phrases.count, randomOrder);
        GGPPGreetingLastTick = now;
    } else if (!GGPPGreetingWasHome && [mode isEqualToString:@"refresh"]) {
        GGPPGreetingIndex = GGPPCustomGreetingNextIndex(GGPPGreetingIndex, (NSInteger)phrases.count, randomOrder);
    } else if ([mode isEqualToString:@"interval"]) {
        double interval = MAX(1.0, GGPPNumberSetting(patch, @"intervalSec", 10));
        if (now - GGPPGreetingLastTick >= interval) {
            GGPPGreetingIndex = GGPPCustomGreetingNextIndex(GGPPGreetingIndex, (NSInteger)phrases.count, randomOrder);
            GGPPGreetingLastTick = now;
        }
    }
    GGPPGreetingWasHome = YES;

    NSView *orig = GGPPFindHomeGreetingView(win);
    if (!orig) {
        return;
    }
    orig.wantsLayer = YES;
    orig.layer.opacity = 0.0f;

    NSView *host = win.contentView;
    GGPPCustomGreetingView *overlay = nil;
    for (NSView *sub in host.subviews) {
        if ([sub.identifier isEqualToString:@"GGPP.CustomGreeting"] && [sub isKindOfClass:[GGPPCustomGreetingView class]]) {
            overlay = (GGPPCustomGreetingView *)sub;
            break;
        }
    }
    NSString *text = phrases[(NSUInteger)(GGPPGreetingIndex % (NSInteger)phrases.count)];
    if (!overlay) {
        overlay = [[GGPPCustomGreetingView alloc] initWithFrame:NSZeroRect];
        overlay.identifier = @"GGPP.CustomGreeting";
        overlay.editable = NO;
        overlay.selectable = NO;
        overlay.bordered = NO;
        overlay.drawsBackground = NO;
        overlay.alignment = NSTextAlignmentCenter;
        overlay.font = [NSFont systemFontOfSize:24 weight:NSFontWeightMedium];
        overlay.textColor = [NSColor labelColor];
        overlay.lineBreakMode = NSLineBreakByWordWrapping;
        overlay.maximumNumberOfLines = 3;
        [host addSubview:overlay positioned:NSWindowAbove relativeTo:nil];
    }
    objc_setAssociatedObject(overlay, GGPPGreetingHiddenTargetKey, orig, OBJC_ASSOCIATION_ASSIGN);
    overlay.stringValue = text;
    overlay.onClick = [mode isEqualToString:@"manual"] ? ^{
        GGPPGreetingIndex = GGPPCustomGreetingNextIndex(GGPPGreetingIndex, (NSInteger)phrases.count, randomOrder);
        GGPPCustomGreetingApply(patch);
    } : nil;
    NSRect targetFrame = [orig convertRect:orig.bounds toView:host];
    overlay.frame = NSInsetRect(targetFrame, -40.0, 0.0);
}

GGPP_PATCH(GGPPCustomGreetingPatch) {
    .key = @"customGreeting",
    .defaultOn = NO,
    .order = 60,
    .title = @"CustomGreeting",
    .detail = @"Replace the home screen greeting with rotating phrases (| separated).",
    .section = @"Appearance",
    .symbol = @"text.bubble",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingString, .key = @"phrases", .defaultString = @"Stay hungry, stay foolish. | The best way to predict the future is to invent it. | Simplicity is the ultimate sophistication." },
        { .kind = GGPPSettingString, .key = @"mode", .defaultString = @"refresh" },
        { .kind = GGPPSettingString, .key = @"order", .defaultString = @"sequential" },
        { .kind = GGPPSettingNumber, .key = @"intervalSec", .defaultNumber = 10, .min = 1, .max = 3600 }
    ),
    .apply = GGPPCustomGreetingApply,
};
