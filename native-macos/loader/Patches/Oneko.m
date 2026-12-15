#import "StdPatch.h"

@interface GGPPOnekoPanel : NSPanel
@end

@implementation GGPPOnekoPanel
- (BOOL)canBecomeKeyWindow {
    return NO;
}
- (BOOL)canBecomeMainWindow {
    return NO;
}
@end

@interface GGPPOnekoController : NSObject
@property (nonatomic, strong) GGPPOnekoPanel *panel;
@property (nonatomic, strong) NSTextField *catLabel;
@property (nonatomic, strong) NSTextField *zzzLabel;
@property (nonatomic, strong) NSTimer *timer;
@property (nonatomic, assign) CGFloat x;
@property (nonatomic, assign) CGFloat y;
@property (nonatomic, assign) NSInteger idleTicks;
@property (nonatomic, assign) BOOL hop;
@end

@implementation GGPPOnekoController

+ (instancetype)shared {
    static GGPPOnekoController *shared;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        shared = [[GGPPOnekoController alloc] init];
    });
    return shared;
}

- (void)ensurePanel {
    if (self.panel) {
        return;
    }
    NSRect frame = NSMakeRect(120, 120, 42, 42);
    GGPPOnekoPanel *panel = [[GGPPOnekoPanel alloc] initWithContentRect:frame
                                                              styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel
                                                                backing:NSBackingStoreBuffered
                                                                  defer:NO];
    panel.title = @"GG++ Oneko";
    panel.accessibilityIdentifier = @"ggpp_oneko_panel";
    panel.opaque = NO;
    panel.backgroundColor = [NSColor clearColor];
    panel.hasShadow = NO;
    panel.ignoresMouseEvents = YES;
    panel.level = NSFloatingWindowLevel;
    panel.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorTransient;

    NSView *view = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, 42, 42)];
    view.wantsLayer = YES;
    NSTextField *cat = [NSTextField labelWithString:@"🐈"];
    cat.font = [NSFont systemFontOfSize:24];
    cat.frame = NSMakeRect(4, 2, 32, 30);
    [view addSubview:cat];

    NSTextField *zzz = [NSTextField labelWithString:@"💤"];
    zzz.font = [NSFont systemFontOfSize:11];
    zzz.frame = NSMakeRect(24, 24, 18, 16);
    zzz.hidden = YES;
    [view addSubview:zzz];

    panel.contentView = view;
    self.panel = panel;
    self.catLabel = cat;
    self.zzzLabel = zzz;
    self.x = 120.0;
    self.y = 120.0;
}

- (void)start {
    [self ensurePanel];
    if (!self.timer) {
        __weak typeof(self) weakSelf = self;
        self.timer = [NSTimer scheduledTimerWithTimeInterval:0.1 repeats:YES block:^(__unused NSTimer *t) {
            [weakSelf tick];
        }];
    }
    [self.panel orderFrontRegardless];
}

- (void)stop {
    [self.timer invalidate];
    self.timer = nil;
    [self.panel orderOut:nil];
}

- (void)tick {
    GGPPPatch *patch = GGPPPatchNamed(@"oneko");
    if (!GGPPEffectiveOn(patch)) {
        [self stop];
        return;
    }
    if (![NSApp isActive]) {
        [self.panel orderOut:nil];
        return;
    }
    if (!self.panel.isVisible) {
        [self.panel orderFrontRegardless];
    }
    NSPoint mouse = [NSEvent mouseLocation];
    CGFloat dx = mouse.x - (self.x + 21.0);
    CGFloat dy = mouse.y - (self.y + 21.0);
    CGFloat dist = hypot(dx, dy);
    CGFloat speed = (CGFloat)MIN(24.0, MAX(4.0, GGPPNumberSetting(patch, @"speed", 10)));
    if (dist < 44.0) {
        self.idleTicks += 1;
        self.zzzLabel.hidden = (self.idleTicks <= 40);
        self.catLabel.frame = NSMakeRect(4, 2, 32, 30);
    } else {
        self.idleTicks = 0;
        self.zzzLabel.hidden = YES;
        self.x += (dx / dist) * speed;
        self.y += (dy / dist) * speed;
        self.hop = !self.hop;
        self.catLabel.frame = NSMakeRect(4, self.hop ? 5 : 2, 32, 30);
    }
    [self.panel setFrameOrigin:NSMakePoint(self.x, self.y)];
}

@end

static void GGPPOnekoApply(GGPPPatch *patch) {
    if (GGPPEffectiveOn(patch)) {
        [[GGPPOnekoController shared] start];
    } else {
        [[GGPPOnekoController shared] stop];
    }
}

static NSString *GGPPOnekoVerify(GGPPPatch *patch) {
    if (!GGPPEffectiveOn(patch)) {
        return @"off";
    }
    GGPPOnekoController *ctl = [GGPPOnekoController shared];
    if (ctl.panel.isVisible) {
        return @"cat visible";
    }
    return [NSApp isActive] ? @"starting" : @"paused (inactive)";
}

GGPP_PATCH(GGPPOnekoPatch) {
    .key = @"oneko",
    .defaultOn = NO,
    .order = 63,
    .title = @"Oneko",
    .detail = @"A small cat follows your cursor while Gemini is active and naps when still.",
    .section = @"Appearance",
    .symbol = @"pawprint",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingNumber, .key = @"speed", .defaultNumber = 10, .min = 4, .max = 24 }
    ),
    .apply = GGPPOnekoApply,
    .verify = GGPPOnekoVerify,
};
