#import "StdPatch.h"

typedef struct {
    CGFloat xFrac;
    CGFloat yFrac;
    CGFloat radius;
    CGFloat phase;
    CGFloat speed;
} GGPPStarParticle;

@interface GGPPStarryView : NSView
@property (nonatomic, strong) NSColor *starColor;
@property (nonatomic, assign) double density;
@property (nonatomic, assign) BOOL darkOnly;
@end

@implementation GGPPStarryView {
    GGPPStarParticle *_stars;
    NSUInteger _count;
}

- (void)dealloc {
    free(_stars);
}

- (NSView *)hitTest:(NSPoint)point {
    (void)point;
    return nil;
}

- (BOOL)acceptsFirstResponder {
    return NO;
}

- (void)rebuildStarsForSize:(NSSize)size density:(double)density {
    NSUInteger target = (NSUInteger)MAX(8, MIN(360, round((size.width * size.height * density) / 10000.0)));
    if (_stars && _count == target) {
        return;
    }
    free(_stars);
    _count = target;
    _stars = calloc(_count, sizeof(GGPPStarParticle));
    if (!_stars) {
        _count = 0;
        return;
    }
    for (NSUInteger i = 0; i < _count; i++) {
        _stars[i].xFrac = (CGFloat)arc4random() / (CGFloat)UINT32_MAX;
        _stars[i].yFrac = (CGFloat)arc4random() / (CGFloat)UINT32_MAX;
        _stars[i].radius = 0.5f + ((CGFloat)arc4random() / (CGFloat)UINT32_MAX) * 1.1f;
        _stars[i].phase = ((CGFloat)arc4random() / (CGFloat)UINT32_MAX) * (CGFloat)(M_PI * 2.0);
        _stars[i].speed = 0.8f + ((CGFloat)arc4random() / (CGFloat)UINT32_MAX) * 1.6f;
    }
}

- (BOOL)windowIsDark {
    NSAppearance *app = self.window.effectiveAppearance ?: NSApp.effectiveAppearance;
    NSAppearanceName match = [app bestMatchFromAppearancesWithNames:@[ NSAppearanceNameDarkAqua, NSAppearanceNameAqua ]];
    return [match isEqualToString:NSAppearanceNameDarkAqua];
}

- (void)drawRect:(NSRect)dirtyRect {
    (void)dirtyRect;
    if (self.darkOnly && ![self windowIsDark]) {
        return;
    }
    NSSize sz = self.bounds.size;
    if (sz.width < 20.0 || sz.height < 20.0) {
        return;
    }
    [self rebuildStarsForSize:sz density:self.density];
    NSTimeInterval now = CACurrentMediaTime();
    NSColor *base = self.starColor ?: [NSColor whiteColor];
    for (NSUInteger i = 0; i < _count; i++) {
        GGPPStarParticle st = _stars[i];
        CGFloat alpha = 0.25f + 0.65f * (0.5f + 0.5f * (CGFloat)sin(st.phase + now * st.speed));
        [[base colorWithAlphaComponent:alpha] setFill];
        CGFloat x = st.xFrac * sz.width;
        CGFloat y = st.yFrac * sz.height;
        NSRect dot = NSMakeRect(x - st.radius, y - st.radius, st.radius * 2.0, st.radius * 2.0);
        [[NSBezierPath bezierPathWithOvalInRect:dot] fill];
    }
}

@end

static NSTimer *GGPPStarryTimer;

static NSColor *GGPPStarryParseHex(NSString *hex) {
    NSString *clean = [[hex ?: @"" stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]] lowercaseString];
    if ([clean hasPrefix:@"#"]) {
        clean = [clean substringFromIndex:1];
    }
    if (clean.length != 6) {
        return [NSColor whiteColor];
    }
    unsigned int rgb = 0;
    if (![[NSScanner scannerWithString:clean] scanHexInt:&rgb]) {
        return [NSColor whiteColor];
    }
    return [NSColor colorWithSRGBRed:((rgb >> 16) & 0xff) / 255.0
                               green:((rgb >> 8) & 0xff) / 255.0
                                blue:(rgb & 0xff) / 255.0
                               alpha:1.0];
}

static void GGPPStarryRemoveAll(void) {
    [GGPPStarryTimer invalidate];
    GGPPStarryTimer = nil;
    for (NSWindow *win in GGPPGeminiWindows()) {
        if (!win.contentView) {
            continue;
        }
        for (NSView *sub in [win.contentView.subviews copy]) {
            if ([sub.identifier isEqualToString:@"GGPP.Starry"]) {
                [sub removeFromSuperview];
            }
        }
    }
}

static void GGPPStarryApply(GGPPPatch *patch) {
    if (!GGPPEffectiveOn(patch)) {
        GGPPStarryRemoveAll();
        return;
    }
    double density = MIN(5.0, MAX(0.2, GGPPNumberSetting(patch, @"density", 1.2)));
    BOOL darkOnly = GGPPBoolSetting(patch, @"darkOnly", YES);
    NSColor *color = GGPPStarryParseHex(GGPPStringSetting(patch, @"starColor", @"#ffffff"));

    for (NSWindow *win in GGPPGeminiWindows()) {
        NSView *host = win.contentView;
        if (!host) {
            continue;
        }
        GGPPStarryView *sv = nil;
        for (NSView *sub in host.subviews) {
            if ([sub.identifier isEqualToString:@"GGPP.Starry"] && [sub isKindOfClass:[GGPPStarryView class]]) {
                sv = (GGPPStarryView *)sub;
                break;
            }
        }
        if (!sv) {
            sv = [[GGPPStarryView alloc] initWithFrame:host.bounds];
            sv.identifier = @"GGPP.Starry";
            sv.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
            [host addSubview:sv positioned:NSWindowBelow relativeTo:host.subviews.firstObject];
        }
        sv.frame = host.bounds;
        sv.density = density;
        sv.darkOnly = darkOnly;
        sv.starColor = color;
    }

    if (!GGPPStarryTimer) {
        GGPPStarryTimer = [NSTimer scheduledTimerWithTimeInterval:(1.0 / 12.0) repeats:YES block:^(__unused NSTimer *t) {
            GGPPPatch *p = GGPPPatchNamed(@"starry");
            if (!GGPPEffectiveOn(p)) {
                GGPPStarryRemoveAll();
                return;
            }
            for (NSWindow *win in GGPPGeminiWindows()) {
                if (!win.isVisible) {
                    continue;
                }
                for (NSView *sub in win.contentView.subviews) {
                    if ([sub.identifier isEqualToString:@"GGPP.Starry"]) {
                        [sub setNeedsDisplay:YES];
                    }
                }
            }
        }];
    }
}

GGPP_PATCH(GGPPStarryPatch) {
    .key = @"starry",
    .defaultOn = NO,
    .order = 64,
    .title = @"Starry",
    .detail = @"Twinkling star field overlay on Gemini windows.",
    .section = @"Appearance",
    .symbol = @"sparkles",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingNumber, .key = @"density", .defaultNumber = 1.2, .min = 0.2, .max = 5.0 },
        { .kind = GGPPSettingBool, .key = @"darkOnly", .defaultBool = YES },
        { .kind = GGPPSettingString, .key = @"starColor", .defaultString = @"#ffffff" }
    ),
    .apply = GGPPStarryApply,
};
