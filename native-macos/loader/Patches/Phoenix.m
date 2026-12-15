#import "StdPatch.h"
#import "phoenix_transcript_js.h"
static void GGPPScrollToTranscriptCell(NSView *cell, BOOL flash);
#import <WebKit/WebKit.h>
#import <objc/runtime.h>

static const void *GGPPPhoenixUCCKey = &GGPPPhoenixUCCKey;
static const void *GGPPPhoenixViewKey = &GGPPPhoenixViewKey;
static const void *GGPPPhoenixAppKitKey = &GGPPPhoenixAppKitKey;
static const void *GGPPPhoenixRailKey = &GGPPPhoenixRailKey;
static const void *GGPPPhoenixStarKey = &GGPPPhoenixStarKey;
static const void *GGPPPhoenixStarsHostKey = &GGPPPhoenixStarsHostKey;
static const void *GGPPPhoenixTickCellKey = &GGPPPhoenixTickCellKey;
static const void *GGPPPhoenixRailCellsKey = &GGPPPhoenixRailCellsKey;
static const void *GGPPPhoenixScrollObsKey = &GGPPPhoenixScrollObsKey;
static const void *GGPPPhoenixStarButtonsKey = &GGPPPhoenixStarButtonsKey;
static const void *GGPPPhoenixScrollRescanKey = &GGPPPhoenixScrollRescanKey;
static const void *GGPPPhoenixScrollFastAttachKey = &GGPPPhoenixScrollFastAttachKey;
static const void *GGPPPhoenixScrollSettleSeqKey = &GGPPPhoenixScrollSettleSeqKey;
static const void *GGPPPhoenixLastDisclaimerScanKey = &GGPPPhoenixLastDisclaimerScanKey;
static const void *GGPPPhoenixCellSnippetCacheKey = &GGPPPhoenixCellSnippetCacheKey;
static const void *GGPPPhoenixCellIsUserCacheKey = &GGPPPhoenixCellIsUserCacheKey;
static const void *GGPPPhoenixCellAXIdCacheKey = &GGPPPhoenixCellAXIdCacheKey;
static const void *GGPPPhoenixCellCacheSizeKey = &GGPPPhoenixCellCacheSizeKey;
static const void *GGPPPhoenixRailItemsKey = &GGPPPhoenixRailItemsKey;
static const void *GGPPPhoenixTickItemKey = &GGPPPhoenixTickItemKey;
static const void *GGPPPhoenixTableRowCacheKey = &GGPPPhoenixTableRowCacheKey;
static const void *GGPPPhoenixTableRowCountKey = &GGPPPhoenixTableRowCountKey;
static const void *GGPPPhoenixDocHistoryKey = &GGPPPhoenixDocHistoryKey;
static const void *GGPPPhoenixDocMetaKey = &GGPPPhoenixDocMetaKey;
static const void *GGPPPhoenixLastActiveIdxKey = &GGPPPhoenixLastActiveIdxKey;
static NSInteger GGPPPhoenixNavSourceLogs;
static NSInteger GGPPPhoenixAttachedCount;
static NSInteger GGPPPhoenixAppKitAttachedCount;
static NSInteger GGPPPhoenixAppKitScanLogs;
static NSTimeInterval GGPPPhoenixAppKitLastScan;
static NSTimeInterval GGPPPhoenixAppKitLastScanLog;

@interface GGPPPhoenixNavItem : NSObject
@property (nonatomic, assign) NSInteger row;
@property (nonatomic, weak) NSTableView *tableView;
@property (nonatomic, weak) NSView *scroller;
@property (nonatomic, weak) NSView *cell;
@property (nonatomic, assign) BOOL isUser;
@property (nonatomic, assign) BOOL isStarred;
@property (nonatomic, copy) NSString *snippet;
@property (nonatomic, copy) NSString *starId;
@property (nonatomic, assign) NSRect rowRect;
@end

@implementation GGPPPhoenixNavItem
@end

@interface GGPPPhoenixBridge : NSObject <WKScriptMessageHandler>
- (void)appkitTick:(id)sender;
- (void)appkitStar:(id)sender;
@end

@interface GGPPPhoenixRailView : NSView
@end

@interface GGPPPhoenixStarsView : NSView
@end

@interface GGPPPhoenixStarButton : NSButton
@property (copy) NSString *starId;
@property (copy) NSString *chatId;
@property (copy) NSString *snippet;
@property (assign) BOOL isUser;
@property (assign) BOOL starred;
@property (assign) BOOL hovered;
@property (weak) NSView *transcriptCell;
@property (assign) NSRect cachedLocalRect;
@property (assign) NSSize cachedCellSize;
@property (nonatomic, strong) NSTrackingArea *hoverArea;
- (void)syncStyle;
@end

@interface GGPPPhoenixOutlinePanel : NSPanel
@end

@implementation GGPPPhoenixOutlinePanel
- (BOOL)canBecomeKeyWindow {
    return NO;
}
- (BOOL)canBecomeMainWindow {
    return NO;
}
@end

@interface GGPPPhoenixFlippedView : NSView
@end

@implementation GGPPPhoenixFlippedView
- (BOOL)isFlipped {
    return YES;
}
@end

@class GGPPPhoenixOutlineController;

@interface GGPPPhoenixOutlineRowView : NSView
@property (nonatomic, assign) NSInteger rowIndex;
@property (nonatomic, assign) BOOL isCurrent;
@property (nonatomic, assign) BOOL isAimed;
@property (nonatomic, assign) BOOL isHovered;
@property (nonatomic, weak) GGPPPhoenixOutlineController *owner;
@property (nonatomic, strong) NSTextField *iconField;
@property (nonatomic, strong) NSTextField *titleField;
@property (nonatomic, strong) NSTrackingArea *hoverArea;
- (void)updateAppearanceWithSurfaceHover:(NSColor *)hoverColor accent:(NSColor *)accentColor;
@end

@interface GGPPPhoenixOutlineController : NSObject
@property (nonatomic, strong) GGPPPhoenixOutlinePanel *panel;
@property (nonatomic, strong) NSView *cardView;
@property (nonatomic, strong) NSScrollView *scrollView;
@property (nonatomic, strong) GGPPPhoenixFlippedView *listDoc;
@property (nonatomic, strong) NSTextField *headField;
@property (nonatomic, strong) NSTimer *closeTimer;
@property (nonatomic, strong) NSTrackingArea *panelTracking;
@property (nonatomic, assign) BOOL insideRail;
@property (nonatomic, assign) BOOL insidePanel;
@property (nonatomic, assign) BOOL isDark;
@property (nonatomic, assign) NSInteger currentIndex;
@property (nonatomic, assign) NSInteger aimedIndex;
@property (nonatomic, copy) NSArray<GGPPPhoenixNavItem *> *items;
@property (nonatomic, strong) NSMutableArray<GGPPPhoenixOutlineRowView *> *rowViews;
@property (nonatomic, assign) BOOL flashOnJump;
- (void)pickRowAtIndex:(NSInteger)idx;
- (void)aimIndex:(NSInteger)idx;
- (void)hideNow;
@end

static NSString *GGPPPhoenixCellSnippet(NSView *cell);
static BOOL GGPPPhoenixCellIsUser(NSView *cell);
static NSString *GGPPPhoenixCellId(NSView *cell, NSWindow *window, NSInteger index, NSString *snippet);
static NSString *GGPPPhoenixAppKitChatId(NSWindow *window);
static BOOL GGPPPhoenixStarred(NSString *ident);
static void GGPPScrollToNavItem(GGPPPhoenixNavItem *item, BOOL flash);
static void GGPPPhoenixScheduleScrollRescan(NSView *scroller, BOOL immediate);
static BOOL GGPPPhoenixIsFullWindowScroller(NSView *view);
static NSInteger GGPPPhoenixComputeActiveNavIndex(NSView *scroller, NSArray<GGPPPhoenixNavItem *> *items);

@implementation GGPPPhoenixRailView {
    NSTrackingArea *_trackingArea;
}
- (BOOL)isFlipped {
    return YES;
}
- (BOOL)acceptsFirstResponder {
    return NO;
}
- (NSView *)hitTest:(NSPoint)point {
    NSView *hit = [super hitTest:point];
    return hit == self ? nil : hit;
}
- (void)updateTrackingAreas {
    [super updateTrackingAreas];
    if (_trackingArea) {
        [self removeTrackingArea:_trackingArea];
    }
    _trackingArea = [[NSTrackingArea alloc] initWithRect:self.bounds
                                                 options:NSTrackingMouseEnteredAndExited | NSTrackingMouseMoved | NSTrackingActiveInActiveApp | NSTrackingInVisibleRect
                                                   owner:self
                                                userInfo:nil];
    [self addTrackingArea:_trackingArea];
}
@end

@implementation GGPPPhoenixStarsView
- (BOOL)isFlipped {
    return self.superview ? self.superview.isFlipped : YES;
}
- (BOOL)acceptsFirstResponder {
    return NO;
}
- (NSView *)hitTest:(NSPoint)point {
    NSView *hit = [super hitTest:point];
    return hit == self ? nil : hit;
}
@end

static NSColor *GGPPPhoenixStarColor(void) {
    return [NSColor colorWithSRGBRed:1.0 green:(CGFloat)0x7a / 255.0 blue:(CGFloat)0x17 / 255.0 alpha:1.0];
}

@implementation GGPPPhoenixStarButton
- (BOOL)acceptsFirstResponder {
    return NO;
}
- (BOOL)canBecomeKeyView {
    return NO;
}
- (void)updateTrackingAreas {
    [super updateTrackingAreas];
    if (self.hoverArea) {
        [self removeTrackingArea:self.hoverArea];
    }
    NSTrackingAreaOptions opts = NSTrackingMouseEnteredAndExited | NSTrackingActiveInKeyWindow | NSTrackingInVisibleRect;
    self.hoverArea = [[NSTrackingArea alloc] initWithRect:self.bounds options:opts owner:self userInfo:nil];
    [self addTrackingArea:self.hoverArea];
}
- (void)viewDidChangeEffectiveAppearance {
    [super viewDidChangeEffectiveAppearance];
    [self syncStyle];
}
- (void)syncStyle {
    self.wantsLayer = YES;
    self.layer.cornerRadius = 14.0;
    NSAppearance *app = self.effectiveAppearance ?: self.window.effectiveAppearance ?: NSApp.effectiveAppearance;
    NSAppearanceName best = [app bestMatchFromAppearancesWithNames:@[NSAppearanceNameDarkAqua, NSAppearanceNameAqua]];
    BOOL dark = [best isEqualToString:NSAppearanceNameDarkAqua];
    NSColor *idleTint = dark
        ? [NSColor colorWithSRGBRed:227.0 / 255.0 green:227.0 / 255.0 blue:227.0 / 255.0 alpha:0.90]
        : [NSColor colorWithSRGBRed:68.0 / 255.0 green:71.0 / 255.0 blue:70.0 / 255.0 alpha:0.90];
    NSColor *fg = self.starred ? GGPPPhoenixStarColor() : idleTint;

    NSString *sym = self.starred ? @"star.fill" : @"star";
    NSImage *img = [NSImage imageWithSystemSymbolName:sym accessibilityDescription:self.starred ? @"Unstar" : @"Star"];
    if (@available(macOS 12.0, *)) {
        NSImageSymbolConfiguration *cfg = [NSImageSymbolConfiguration configurationWithPointSize:15.0
                                                                                          weight:NSFontWeightMedium];
        img = [img imageWithSymbolConfiguration:cfg] ?: img;
    }
    if (img) {
        self.image = img;
        self.imagePosition = NSImageOnly;
        self.title = @"";
        self.contentTintColor = fg;
    } else {
        NSString *glyph = self.starred ? @"★" : @"☆";
        NSMutableAttributedString *attr = [[NSMutableAttributedString alloc] initWithString:glyph];
        [attr addAttribute:NSForegroundColorAttributeName
                     value:fg
                     range:NSMakeRange(0, attr.length)];
        self.attributedTitle = attr;
    }
    if (self.starred) {
        self.layer.backgroundColor = [GGPPPhoenixStarColor() colorWithAlphaComponent:0.14].CGColor;
    } else if (self.hovered) {
        NSColor *hoverBg = dark
            ? [NSColor colorWithSRGBRed:227.0 / 255.0 green:227.0 / 255.0 blue:227.0 / 255.0 alpha:0.10]
            : [NSColor colorWithSRGBRed:68.0 / 255.0 green:71.0 / 255.0 blue:70.0 / 255.0 alpha:0.08];
        self.layer.backgroundColor = hoverBg.CGColor;
    } else {
        self.layer.backgroundColor = [NSColor clearColor].CGColor;
    }
    self.toolTip = self.starred ? @"Unstar" : @"Star";
}
- (void)mouseEntered:(NSEvent *)event {
    (void)event;
    self.hovered = YES;
    [self syncStyle];
}
- (void)mouseExited:(NSEvent *)event {
    (void)event;
    self.hovered = NO;
    [self syncStyle];
}
@end

static void GGPPPhoenixSetStarMeta(NSString *chatId, NSString *ident, BOOL on, NSString *role, NSString *snippet) {
    NSString *key = chatId.length ? chatId : @"_";
    NSMutableDictionary *metaRoot = [[GGPPDefaults() dictionaryForKey:@"phoenix.starMeta"] mutableCopy] ?: [NSMutableDictionary dictionary];
    NSMutableDictionary *chatMeta = [metaRoot[key] mutableCopy] ?: [NSMutableDictionary dictionary];
    if (on && ident.length) {
        chatMeta[ident] = @{
            @"role": role ?: @"model",
            @"snippet": snippet ?: @"",
            @"at": @([[NSDate date] timeIntervalSince1970])
        };
    } else if (!on && ident.length) {
        [chatMeta removeObjectForKey:ident];
    }
    metaRoot[key] = chatMeta;
    [GGPPDefaults() setObject:metaRoot forKey:@"phoenix.starMeta"];
}

static void GGPPPhoenixSetStar(NSString *chatId, NSString *ident, BOOL on) {
    NSMutableDictionary *root = [[GGPPDefaults() dictionaryForKey:@"phoenix.stars"] mutableCopy] ?: [NSMutableDictionary dictionary];
    NSString *key = chatId.length ? chatId : @"_";
    NSMutableArray *ids = [root[key] mutableCopy] ?: [NSMutableArray array];
    if (on && ident.length && ![ids containsObject:ident]) {
        [ids addObject:ident];
    } else if (!on) {
        [ids removeObject:ident];
    }
    root[key] = ids;
    [GGPPDefaults() setObject:root forKey:@"phoenix.stars"];
    [GGPPDefaults() synchronize];
    GGPPLog(@"phoenix star chatId=%@ id=%@ on=%d", key, ident, on);
}

static BOOL GGPPPhoenixStarred(NSString *ident) {
    if (!ident.length) {
        return NO;
    }
    NSDictionary *root = [GGPPDefaults() dictionaryForKey:@"phoenix.stars"] ?: @{};
    for (id value in root.allValues) {
        if ([value isKindOfClass:[NSArray class]] && [value containsObject:ident]) {
            return YES;
        }
    }
    return NO;
}

@implementation GGPPPhoenixBridge

+ (instancetype)shared {
    static GGPPPhoenixBridge *bridge;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        bridge = [[GGPPPhoenixBridge alloc] init];
    });
    return bridge;
}

- (void)userContentController:(WKUserContentController *)controller
      didReceiveScriptMessage:(WKScriptMessage *)message {
    (void)controller;
    id body = message.body;
    if (![body isKindOfClass:[NSDictionary class]]) {
        GGPPLog(@"phoenix msg class=%@", NSStringFromClass([body class]));
        return;
    }
    NSDictionary *payload = body;
    NSString *type = [payload[@"type"] description];
    if ([type isEqualToString:@"ready"]) {
        GGPPLog(@"phoenix ready href=%@", payload[@"href"]);
        return;
    }
    if ([type isEqualToString:@"state"]) {
        GGPPLog(@"phoenix state chatId=%@ messages=%@", payload[@"chatId"], payload[@"messages"]);
        return;
    }
    if ([type isEqualToString:@"star"]) {
        NSString *chatId = [payload[@"chatId"] description] ?: @"";
        NSString *ident = [payload[@"id"] description] ?: @"";
        BOOL on = [payload[@"on"] boolValue];
        NSString *snippet = [payload[@"snippet"] description] ?: @"";
        NSString *role = [payload[@"role"] description] ?: @"model";
        GGPPPhoenixSetStar(chatId, ident, on);
        GGPPPhoenixSetStarMeta(chatId, ident, on, role, snippet);
        return;
    }
    if ([type isEqualToString:@"quote"]) {
        NSString *raw = [payload[@"text"] description] ?: @"";
        NSString *trimmed = [raw stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
        if (!trimmed.length) {
            return;
        }
        NSMutableArray<NSString *> *quotedLines = [NSMutableArray array];
        for (NSString *line in [trimmed componentsSeparatedByCharactersInSet:[NSCharacterSet newlineCharacterSet]]) {
            NSString *l = [line stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceCharacterSet]];
            if (l.length) {
                [quotedLines addObject:[NSString stringWithFormat:@"> %@", l]];
            }
        }
        if (!quotedLines.count) {
            return;
        }
        NSString *quoted = [quotedLines componentsJoinedByString:@"\n"];
        NSWindow *win = GGPPFrontGeminiWindow();
        NSTextView *tv = GGPPFindComposerTextView(win);
        if (tv) {
            NSString *existing = [tv.string stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
            NSString *next = existing.length ? [NSString stringWithFormat:@"%@\n\n%@\n\n", existing, quoted]
                                             : [NSString stringWithFormat:@"%@\n\n", quoted];
            GGPPSetComposerText(tv, next);
            [win makeFirstResponder:tv];
        }
    }
}

- (void)appkitTick:(id)sender {
    GGPPPhoenixNavItem *item = objc_getAssociatedObject(sender, GGPPPhoenixTickItemKey);
    BOOL flash = GGPPBoolSetting(GGPPPatchNamed(@"betterNavigator"), @"jumpEffect", YES);
    if ([item isKindOfClass:[GGPPPhoenixNavItem class]]) {
        GGPPScrollToNavItem(item, flash);
        return;
    }
    NSView *cell = objc_getAssociatedObject(sender, GGPPPhoenixTickCellKey);
    if (![cell isKindOfClass:[NSView class]] || !cell.superview) {
        return;
    }
    GGPPScrollToTranscriptCell(cell, flash);
}

- (void)appkitStar:(GGPPPhoenixStarButton *)sender {
    if (![sender isKindOfClass:[GGPPPhoenixStarButton class]]) {
        return;
    }
    NSString *ident = sender.starId ?: @"";
    BOOL next = !GGPPPhoenixStarred(ident);
    GGPPPhoenixSetStar(sender.chatId, ident, next);
    GGPPPhoenixSetStarMeta(sender.chatId, ident, next, sender.isUser ? @"user" : @"model", sender.snippet ?: @"");
    sender.starred = next;
    [sender syncStyle];
}

@end

static NSString *GGPPPhoenixJSONEscape(NSString *raw) {
    NSString *s = raw ?: @"";
    s = [s stringByReplacingOccurrencesOfString:@"\\" withString:@"\\\\"];
    s = [s stringByReplacingOccurrencesOfString:@"\"" withString:@"\\\""];
    s = [s stringByReplacingOccurrencesOfString:@"\n" withString:@"\\n"];
    s = [s stringByReplacingOccurrencesOfString:@"\r" withString:@"\\r"];
    return s;
}

static BOOL GGPPPhoenixWindowIsDark(NSWindow *window) {
    NSAppearance *app = window.effectiveAppearance ?: NSApp.effectiveAppearance;
    NSAppearanceName best = [app bestMatchFromAppearancesWithNames:@[
        NSAppearanceNameDarkAqua,
        NSAppearanceNameAqua,
    ]];
    return [best isEqualToString:NSAppearanceNameDarkAqua];
}

static NSColor *GGPPPhoenixThemeSurface(BOOL dark) {
    return dark ? [NSColor colorWithSRGBRed:40.0 / 255.0 green:42.0 / 255.0 blue:44.0 / 255.0 alpha:1.0]
                : [NSColor colorWithSRGBRed:240.0 / 255.0 green:244.0 / 255.0 blue:249.0 / 255.0 alpha:1.0];
}

static NSColor *GGPPPhoenixThemeFg(BOOL dark) {
    return dark ? [NSColor colorWithSRGBRed:227.0 / 255.0 green:227.0 / 255.0 blue:227.0 / 255.0 alpha:1.0]
                : [NSColor colorWithSRGBRed:31.0 / 255.0 green:31.0 / 255.0 blue:31.0 / 255.0 alpha:1.0];
}

static NSColor *GGPPPhoenixThemeFg3(BOOL dark) {
    return dark ? [NSColor colorWithSRGBRed:142.0 / 255.0 green:145.0 / 255.0 blue:143.0 / 255.0 alpha:1.0]
                : [NSColor colorWithSRGBRed:116.0 / 255.0 green:119.0 / 255.0 blue:117.0 / 255.0 alpha:1.0];
}

static NSColor *GGPPPhoenixThemeHover(BOOL dark) {
    return dark ? [NSColor colorWithSRGBRed:227.0 / 255.0 green:227.0 / 255.0 blue:227.0 / 255.0 alpha:0.08]
                : [NSColor colorWithSRGBRed:68.0 / 255.0 green:71.0 / 255.0 blue:70.0 / 255.0 alpha:0.08];
}

static NSColor *GGPPPhoenixThemeAccent(BOOL dark) {
    return dark ? [NSColor colorWithSRGBRed:168.0 / 255.0 green:199.0 / 255.0 blue:250.0 / 255.0 alpha:1.0]
                : [NSColor colorWithSRGBRed:11.0 / 255.0 green:87.0 / 255.0 blue:208.0 / 255.0 alpha:1.0];
}

@implementation GGPPPhoenixOutlineRowView

- (instancetype)initWithFrame:(NSRect)frame {
    self = [super initWithFrame:frame];
    if (self) {
        self.wantsLayer = YES;
        self.layer.cornerRadius = 8.0;
        self.layer.borderWidth = 1.0;
        self.layer.borderColor = NSColor.clearColor.CGColor;
        self.layer.backgroundColor = NSColor.clearColor.CGColor;

        NSTextField *icon = [NSTextField labelWithString:@""];
        icon.font = [NSFont systemFontOfSize:13.0 weight:NSFontWeightRegular];
        icon.alignment = NSTextAlignmentCenter;
        icon.frame = NSMakeRect(8.0, 6.0, 18.0, 18.0);
        icon.autoresizingMask = NSViewMaxXMargin | NSViewMaxYMargin;
        [self addSubview:icon];
        _iconField = icon;

        NSTextField *title = [NSTextField labelWithString:@""];
        title.font = [NSFont systemFontOfSize:13.0 weight:NSFontWeightRegular];
        title.lineBreakMode = NSLineBreakByTruncatingTail;
        title.maximumNumberOfLines = 1;
        title.cell.wraps = NO;
        title.cell.scrollable = YES;
        title.frame = NSMakeRect(34.0, 6.0, MAX(40.0, frame.size.width - 42.0), 18.0);
        title.autoresizingMask = NSViewWidthSizable | NSViewMaxYMargin;
        [self addSubview:title];
        _titleField = title;
    }
    return self;
}

- (BOOL)isFlipped {
    return YES;
}

- (void)updateTrackingAreas {
    [super updateTrackingAreas];
    if (self.hoverArea) {
        [self removeTrackingArea:self.hoverArea];
    }
    self.hoverArea = [[NSTrackingArea alloc] initWithRect:self.bounds
                                                  options:NSTrackingMouseEnteredAndExited | NSTrackingActiveAlways | NSTrackingInVisibleRect
                                                    owner:self
                                                 userInfo:nil];
    [self addTrackingArea:self.hoverArea];
}

- (void)updateAppearanceWithSurfaceHover:(NSColor *)hoverColor accent:(NSColor *)accentColor {
    self.layer.borderColor = self.isCurrent ? accentColor.CGColor : NSColor.clearColor.CGColor;
    self.layer.backgroundColor = (self.isHovered || self.isAimed) ? hoverColor.CGColor : NSColor.clearColor.CGColor;
}

- (void)mouseEntered:(NSEvent *)event {
    (void)event;
    self.isHovered = YES;
    GGPPPhoenixOutlineController *ctrl = self.owner;
    if (ctrl) {
        [self updateAppearanceWithSurfaceHover:GGPPPhoenixThemeHover(ctrl.isDark)
                                        accent:GGPPPhoenixThemeAccent(ctrl.isDark)];
    }
}

- (void)mouseExited:(NSEvent *)event {
    (void)event;
    self.isHovered = NO;
    GGPPPhoenixOutlineController *ctrl = self.owner;
    if (ctrl) {
        [self updateAppearanceWithSurfaceHover:GGPPPhoenixThemeHover(ctrl.isDark)
                                        accent:GGPPPhoenixThemeAccent(ctrl.isDark)];
    }
}

- (void)mouseDown:(NSEvent *)event {
    (void)event;
}

- (void)mouseUp:(NSEvent *)event {
    NSPoint pt = [self convertPoint:event.locationInWindow fromView:nil];
    if (NSPointInRect(pt, self.bounds)) {
        [self.owner pickRowAtIndex:self.rowIndex];
    }
}

@end

@implementation GGPPPhoenixOutlineController

+ (instancetype)shared {
    static GGPPPhoenixOutlineController *shared;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        shared = [[GGPPPhoenixOutlineController alloc] init];
    });
    return shared;
}

- (instancetype)init {
    self = [super init];
    if (self) {
        _currentIndex = -1;
        _aimedIndex = -1;
        _rowViews = [NSMutableArray array];
    }
    return self;
}

- (void)ensurePanel {
    if (self.panel) {
        return;
    }
    NSRect frame = NSMakeRect(0, 0, 288, 260);
    GGPPPhoenixOutlinePanel *panel = [[GGPPPhoenixOutlinePanel alloc] initWithContentRect:frame
                                                                                styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel
                                                                                  backing:NSBackingStoreBuffered
                                                                                    defer:NO];
    panel.title = @"GG++ Outline";
    panel.opaque = NO;
    panel.backgroundColor = [NSColor clearColor];
    panel.level = NSFloatingWindowLevel;
    panel.hasShadow = YES;

    GGPPPhoenixFlippedView *card = [[GGPPPhoenixFlippedView alloc] initWithFrame:frame];
    card.wantsLayer = YES;
    card.layer.cornerRadius = 12.0;
    card.layer.masksToBounds = YES;
    card.layer.borderWidth = 1.0;
    card.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;

    NSTextField *head = [NSTextField labelWithString:@"0 / 0"];
    head.font = [NSFont monospacedDigitSystemFontOfSize:13.0 weight:NSFontWeightRegular];
    head.frame = NSMakeRect(16, 10, 256, 18);
    head.autoresizingMask = NSViewWidthSizable | NSViewMaxYMargin;
    [card addSubview:head];

    NSScrollView *scroll = [[NSScrollView alloc] initWithFrame:NSMakeRect(8, 34, 272, 218)];
    scroll.hasVerticalScroller = YES;
    scroll.scrollerStyle = NSScrollerStyleOverlay;
    scroll.autohidesScrollers = YES;
    scroll.drawsBackground = NO;
    scroll.borderType = NSNoBorder;
    scroll.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;

    GGPPPhoenixFlippedView *doc = [[GGPPPhoenixFlippedView alloc] initWithFrame:NSMakeRect(0, 0, 272, 30)];
    scroll.documentView = doc;
    [card addSubview:scroll];

    NSTrackingArea *area = [[NSTrackingArea alloc] initWithRect:card.bounds
                                                        options:NSTrackingMouseEnteredAndExited | NSTrackingActiveAlways | NSTrackingInVisibleRect
                                                          owner:self
                                                       userInfo:nil];
    [card addTrackingArea:area];

    panel.contentView = card;
    self.panel = panel;
    self.cardView = card;
    self.scrollView = scroll;
    self.listDoc = doc;
    self.headField = head;
    self.panelTracking = area;
}

- (void)scheduleClose {
    [self.closeTimer invalidate];
    __weak typeof(self) weakSelf = self;
    self.closeTimer = [NSTimer scheduledTimerWithTimeInterval:0.25 repeats:NO block:^(__unused NSTimer *t) {
        if (!weakSelf.insideRail && !weakSelf.insidePanel) {
            [weakSelf.panel orderOut:nil];
        }
    }];
}

- (void)hideNow {
    [self.closeTimer invalidate];
    self.closeTimer = nil;
    self.insideRail = NO;
    self.insidePanel = NO;
    [self.panel orderOut:nil];
}

- (void)mouseEntered:(NSEvent *)event {
    (void)event;
    self.insidePanel = YES;
    [self.closeTimer invalidate];
    self.closeTimer = nil;
}

- (void)mouseExited:(NSEvent *)event {
    (void)event;
    self.insidePanel = NO;
    [self scheduleClose];
}

- (void)pickRowAtIndex:(NSInteger)idx {
    if (idx >= 0 && (NSUInteger)idx < self.items.count) {
        GGPPScrollToNavItem(self.items[(NSUInteger)idx], self.flashOnJump);
    }
    [self hideNow];
}

- (void)scrollRowToVisible:(NSInteger)idx centered:(BOOL)centered {
    if (idx < 0 || idx >= (NSInteger)self.rowViews.count) {
        return;
    }
    NSRect rowRect = self.rowViews[(NSUInteger)idx].frame;
    if (!centered) {
        [self.listDoc scrollRectToVisible:rowRect];
        return;
    }
    NSClipView *clip = self.scrollView.contentView;
    CGFloat visH = clip.bounds.size.height;
    CGFloat docH = self.listDoc.frame.size.height;
    CGFloat targetY = NSMidY(rowRect) - visH / 2.0;
    targetY = MAX(0.0, MIN(MAX(0.0, docH - visH), targetY));
    [clip scrollToPoint:NSMakePoint(0.0, targetY)];
    [self.scrollView reflectScrolledClipView:clip];
}

- (void)aimIndex:(NSInteger)idx {
    if (!self.panel.isVisible || idx < 0 || idx >= (NSInteger)self.rowViews.count) {
        return;
    }
    if (self.aimedIndex == idx) {
        return;
    }
    NSColor *hoverColor = GGPPPhoenixThemeHover(self.isDark);
    NSColor *accentColor = GGPPPhoenixThemeAccent(self.isDark);
    if (self.aimedIndex >= 0 && self.aimedIndex < (NSInteger)self.rowViews.count) {
        GGPPPhoenixOutlineRowView *prev = self.rowViews[(NSUInteger)self.aimedIndex];
        prev.isAimed = NO;
        [prev updateAppearanceWithSurfaceHover:hoverColor accent:accentColor];
    }
    self.aimedIndex = idx;
    GGPPPhoenixOutlineRowView *row = self.rowViews[(NSUInteger)idx];
    row.isAimed = YES;
    [row updateAppearanceWithSurfaceHover:hoverColor accent:accentColor];
    [self scrollRowToVisible:idx centered:NO];
}

- (void)showForRail:(GGPPPhoenixRailView *)rail {
    if (!rail.window || !rail.window.isVisible) {
        return;
    }
    NSArray<GGPPPhoenixNavItem *> *items = objc_getAssociatedObject(rail, GGPPPhoenixRailItemsKey) ?: nil;
    if (!items.count) {
        return;
    }
    [self ensurePanel];
    [self.closeTimer invalidate];
    self.closeTimer = nil;
    self.insideRail = YES;
    self.items = items;
    self.flashOnJump = GGPPBoolSetting(GGPPPatchNamed(@"betterNavigator"), @"jumpEffect", YES);
    self.isDark = GGPPPhoenixWindowIsDark(rail.window);

    NSNumber *curNum = objc_getAssociatedObject(rail, GGPPPhoenixLastActiveIdxKey);
    NSInteger curIdx = curNum ? MAX(0, MIN((NSInteger)items.count - 1, curNum.integerValue)) : 0;
    self.currentIndex = curIdx;
    self.aimedIndex = -1;

    NSColor *surface = GGPPPhoenixThemeSurface(self.isDark);
    NSColor *fg = GGPPPhoenixThemeFg(self.isDark);
    NSColor *fg3 = GGPPPhoenixThemeFg3(self.isDark);
    NSColor *hoverColor = GGPPPhoenixThemeHover(self.isDark);
    NSColor *accentColor = GGPPPhoenixThemeAccent(self.isDark);
    NSColor *borderColor = self.isDark
        ? [NSColor colorWithSRGBRed:227.0 / 255.0 green:227.0 / 255.0 blue:227.0 / 255.0 alpha:0.08]
        : [NSColor colorWithSRGBRed:31.0 / 255.0 green:31.0 / 255.0 blue:31.0 / 255.0 alpha:0.08];

    self.cardView.layer.backgroundColor = surface.CGColor;
    self.cardView.layer.borderColor = borderColor.CGColor;
    self.headField.textColor = fg3;
    self.headField.stringValue = [NSString stringWithFormat:@"%ld / %lu", (long)(curIdx + 1), (unsigned long)items.count];

    NSWindow *win = rail.window;
    NSRect vis = win.screen ? win.screen.visibleFrame : [NSScreen mainScreen].visibleFrame;
    CGFloat w = MIN(288.0, floor(vis.size.width * 0.70));
    CGFloat maxH = MIN(vis.size.height - 16.0, MAX(180.0, floor(win.frame.size.height * 0.70)));
    CGFloat h = MIN(maxH, MAX(72.0, (CGFloat)items.count * 30.0 + 42.0));
    CGFloat listW = w - 16.0;

    for (NSView *sub in [self.listDoc.subviews copy]) {
        [sub removeFromSuperview];
    }
    [self.rowViews removeAllObjects];

    self.listDoc.frame = NSMakeRect(0.0, 0.0, listW, MAX(30.0, (CGFloat)items.count * 30.0));
    [items enumerateObjectsUsingBlock:^(GGPPPhoenixNavItem *item, NSUInteger idx, __unused BOOL *stop) {
        NSString *raw = item.snippet ?: @"";
        NSArray<NSString *> *parts = [raw componentsSeparatedByCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
        NSMutableArray<NSString *> *nonEmpty = [NSMutableArray arrayWithCapacity:parts.count];
        for (NSString *p in parts) {
            if (p.length) {
                [nonEmpty addObject:p];
            }
        }
        NSString *snip = [nonEmpty componentsJoinedByString:@" "];
        if (!snip.length) {
            snip = [NSString stringWithFormat:@"Message %lu", (unsigned long)(idx + 1)];
        } else if (snip.length > 61) {
            snip = [[snip substringToIndex:60] stringByAppendingString:@"…"];
        }
        GGPPPhoenixOutlineRowView *row = [[GGPPPhoenixOutlineRowView alloc] initWithFrame:NSMakeRect(0.0, (CGFloat)idx * 30.0, listW, 30.0)];
        row.rowIndex = (NSInteger)idx;
        row.owner = self;
        row.isCurrent = ((NSInteger)idx == curIdx);
        row.iconField.stringValue = item.isUser ? @"❓" : @"🤖";
        row.titleField.stringValue = snip;
        row.titleField.textColor = fg;
        [row updateAppearanceWithSurfaceHover:hoverColor accent:accentColor];
        [self.listDoc addSubview:row];
        [self.rowViews addObject:row];
    }];

    NSRect railWin = [rail convertRect:rail.bounds toView:nil];
    NSRect railScreen = [win convertRectToScreen:railWin];
    CGFloat x = NSMinX(railScreen) - w - 8.0;
    CGFloat y = NSMidY(railScreen) - h / 2.0;
    y = MAX(NSMinY(vis) + 8.0, MIN(NSMaxY(vis) - h - 8.0, y));
    x = MAX(NSMinX(vis) + 8.0, x);
    [self.panel setFrame:NSMakeRect(x, y, w, h) display:YES];
    self.headField.frame = NSMakeRect(16.0, 10.0, w - 32.0, 18.0);
    self.scrollView.frame = NSMakeRect(8.0, 34.0, listW, h - 42.0);
    [self scrollRowToVisible:curIdx centered:YES];
    [self.panel orderFrontRegardless];
}

@end

static NSInteger GGPPPhoenixRailTickIndexForEvent(GGPPPhoenixRailView *rail, NSEvent *event) {
    if (!event) {
        return -1;
    }
    NSPoint pt = [rail convertPoint:event.locationInWindow fromView:nil];
    NSInteger best = -1;
    CGFloat bestDist = CGFLOAT_MAX;
    for (NSInteger i = 0; i < (NSInteger)rail.subviews.count; i++) {
        NSView *sub = rail.subviews[(NSUInteger)i];
        if (![sub.identifier isEqualToString:@"GGPP.Phoenix.Tick"] || sub.hidden) {
            continue;
        }
        CGFloat dist = fabs(NSMidY(sub.frame) - pt.y);
        if (dist < bestDist) {
            bestDist = dist;
            best = i;
        }
    }
    return best;
}

void GGPPPhoenixQAPreviewOutline(NSView *rail, BOOL show) {
    GGPPPhoenixOutlineController *ctrl = [GGPPPhoenixOutlineController shared];
    if (show && [rail isKindOfClass:[GGPPPhoenixRailView class]]) {
        [ctrl showForRail:(GGPPPhoenixRailView *)rail];
        NSInteger cur = ctrl.currentIndex;
        if (cur >= 0) {
            [ctrl aimIndex:cur];
        }
    } else {
        [ctrl hideNow];
    }
}

@implementation GGPPPhoenixRailView (TrackingHandlers)
- (void)mouseEntered:(NSEvent *)event {
    GGPPPhoenixOutlineController *ctrl = [GGPPPhoenixOutlineController shared];
    [ctrl showForRail:self];
    NSInteger idx = GGPPPhoenixRailTickIndexForEvent(self, event);
    if (idx >= 0) {
        [ctrl aimIndex:idx];
    }
}
- (void)mouseMoved:(NSEvent *)event {
    NSInteger idx = GGPPPhoenixRailTickIndexForEvent(self, event);
    if (idx >= 0) {
        [[GGPPPhoenixOutlineController shared] aimIndex:idx];
    }
}
- (void)mouseExited:(NSEvent *)event {
    (void)event;
    GGPPPhoenixOutlineController *ctrl = [GGPPPhoenixOutlineController shared];
    ctrl.insideRail = NO;
    [ctrl scheduleClose];
}
@end

static BOOL GGPPPhoenixSkipClass(NSString *name) {
    return [name containsString:@"Canvas"] ||
           [name containsString:@"AgentBrowser"] ||
           [name containsString:@"Map"] ||
           [name containsString:@"geoxp"] ||
           [name containsString:@"PDF"];
}

static BOOL GGPPPhoenixIsTranscriptClass(NSString *name) {
    if (GGPPPhoenixSkipClass(name)) {
        return NO;
    }
    return [name containsString:@"ReactTranscript"] ||
           [name containsString:@"MessageTranscript"];
}

static BOOL GGPPPhoenixViewLooksTranscript(NSView *view) {
    NSString *name = NSStringFromClass(view.class);
    if (GGPPPhoenixIsTranscriptClass(name)) {
        return YES;
    }
    if (GGPPPhoenixSkipClass(name)) {
        return NO;
    }
    NSInteger hops = 0;
    NSView *current = view;
    while (current && hops < 8) {
        NSString *parent = NSStringFromClass(current.class);
        if (GGPPPhoenixSkipClass(parent)) {
            return NO;
        }
        if (GGPPPhoenixIsTranscriptClass(parent)) {
            return YES;
        }
        current = current.superview;
        hops += 1;
    }
    return NO;
}

static NSString *GGPPPhoenixSource(void) {
    return [NSString stringWithUTF8String:GGPPPhoenixJS];
}

static void GGPPPhoenixAttachConfig(WKWebViewConfiguration *config) {
    if (!config) {
        return;
    }
    WKUserContentController *controller = config.userContentController;
    if (!controller) {
        controller = [[WKUserContentController alloc] init];
        config.userContentController = controller;
    }
    if ([objc_getAssociatedObject(controller, GGPPPhoenixUCCKey) boolValue]) {
        return;
    }
    objc_setAssociatedObject(controller, GGPPPhoenixUCCKey, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    [controller addScriptMessageHandler:[GGPPPhoenixBridge shared] name:@"ggpp"];
    WKUserScript *script = [[WKUserScript alloc] initWithSource:GGPPPhoenixSource()
                                                  injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                                               forMainFrameOnly:YES];
    [controller addUserScript:script];
    GGPPPhoenixAttachedCount += 1;
    GGPPLog(@"phoenix attach scripts=%lu", (unsigned long)controller.userScripts.count);
}

static NSString *GGPPPhoenixConfigJS(void) {
    BOOL navigator = GGPPEffectiveOn(GGPPPatchNamed(@"betterNavigator"));
    BOOL stars = GGPPEffectiveOn(GGPPPatchNamed(@"messageStars"));
    GGPPPatch *bl = GGPPPatchNamed(@"betterLinks");
    BOOL betterLinks = GGPPEffectiveOn(bl);
    BOOL linkify = betterLinks ? GGPPBoolSetting(bl, @"linkifyDomains", YES) : NO;
    NSString *linkColor = betterLinks ? GGPPStringSetting(bl, @"linkColor", @"#4a9eff") : @"#4a9eff";
    GGPPPatch *uq = GGPPPatchNamed(@"userQuotes");
    BOOL userQuotes = GGPPEffectiveOn(uq);
    BOOL uqItalic = userQuotes ? GGPPBoolSetting(uq, @"italic", YES) : YES;
    GGPPPatch *ac = GGPPPatchNamed(@"autoCollapse");
    BOOL autoCollapse = GGPPEffectiveOn(ac);
    NSInteger acMin = ac ? (NSInteger)GGPPNumberSetting(ac, @"minLines", 8) : 8;
    NSInteger acPrev = ac ? (NSInteger)GGPPNumberSetting(ac, @"previewLines", 4) : 4;
    GGPPPatch *bq = GGPPPatchNamed(@"betterQuotes");
    BOOL betterQuotes = GGPPEffectiveOn(bq) && GGPPBoolSetting(bq, @"quoteButton", YES);
    return [NSString stringWithFormat:
            @"(function(){if(window.GGPPPhoenix&&window.GGPPPhoenix.setConfig){window.GGPPPhoenix.setConfig({"
             "navigator:%@,stars:%@,betterLinks:%@,linkifyDomains:%@,linkColor:\"%@\","
             "userQuotes:%@,userQuotesItalic:%@,autoCollapse:%@,collapseMinLines:%ld,collapsePreviewLines:%ld,"
             "betterQuotes:%@"
             "});}})();",
            navigator ? @"true" : @"false",
            stars ? @"true" : @"false",
            betterLinks ? @"true" : @"false",
            linkify ? @"true" : @"false",
            GGPPPhoenixJSONEscape(linkColor),
            userQuotes ? @"true" : @"false",
            uqItalic ? @"true" : @"false",
            autoCollapse ? @"true" : @"false",
            (long)acMin,
            (long)acPrev,
            betterQuotes ? @"true" : @"false"];
}

static void GGPPPhoenixPushConfig(WKWebView *webView) {
    if (![webView isKindOfClass:[WKWebView class]]) {
        return;
    }
    NSString *js = GGPPPhoenixConfigJS();
    [webView evaluateJavaScript:js completionHandler:^(id result, NSError *error) {
        (void)result;
        if (error) {
            GGPPLog(@"phoenix config err=%@", error.localizedDescription);
        }
    }];
    NSString *href = webView.URL.absoluteString ?: @"";
    (void)href;
    NSDictionary *root = [GGPPDefaults() dictionaryForKey:@"phoenix.stars"] ?: @{};
    NSMutableArray *all = [NSMutableArray array];
    for (id value in root.allValues) {
        if ([value isKindOfClass:[NSArray class]]) {
            [all addObjectsFromArray:value];
        }
    }
    if (all.count) {
        NSMutableArray *quoted = [NSMutableArray array];
        for (id ident in all) {
            NSString *text = [[ident description] stringByReplacingOccurrencesOfString:@"\\" withString:@"\\\\"];
            text = [text stringByReplacingOccurrencesOfString:@"\"" withString:@"\\\""];
            [quoted addObject:[NSString stringWithFormat:@"\"%@\"", text]];
        }
        NSString *starsJS = [NSString stringWithFormat:
                             @"(function(){if(window.GGPPPhoenix&&window.GGPPPhoenix.setStars){window.GGPPPhoenix.setStars([%@]);}})();",
                             [quoted componentsJoinedByString:@","]];
        [webView evaluateJavaScript:starsJS completionHandler:nil];
    }
}

static void GGPPPhoenixEnsureView(WKWebView *webView) {
    if (![webView isKindOfClass:[WKWebView class]]) {
        return;
    }
    if ([objc_getAssociatedObject(webView, GGPPPhoenixViewKey) boolValue]) {
        GGPPPhoenixPushConfig(webView);
        return;
    }
    if (!GGPPPhoenixViewLooksTranscript(webView)) {
        return;
    }
    objc_setAssociatedObject(webView, GGPPPhoenixViewKey, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    GGPPPhoenixAttachConfig(webView.configuration);
    NSString *source = GGPPPhoenixSource();
    [webView evaluateJavaScript:source completionHandler:^(id result, NSError *error) {
        (void)result;
        if (error) {
            GGPPLog(@"phoenix eval err=%@", error.localizedDescription);
            return;
        }
        GGPPPhoenixPushConfig(webView);
        GGPPLog(@"phoenix eval ok class=%@ url=%@", NSStringFromClass(webView.class), webView.URL.absoluteString ?: @"");
    }];
}

static id GGPPPhoenixInitFrameConfig(id self, SEL _cmd, CGRect frame, WKWebViewConfiguration *config) {
    static _Thread_local int guard;
    IMP original = GGPPOriginalIMP(self, _cmd, (IMP)GGPPPhoenixInitFrameConfig);
    if (!original || original == (IMP)GGPPPhoenixInitFrameConfig) {
        return nil;
    }
    if (guard) {
        return ((id (*)(id, SEL, CGRect, WKWebViewConfiguration *))original)(self, _cmd, frame, config);
    }
    guard += 1;
    NSString *name = NSStringFromClass([self class]);
    if (GGPPPhoenixIsTranscriptClass(name) && config) {
        GGPPPhoenixAttachConfig(config);
        GGPPLog(@"phoenix init class=%@", name);
    }
    id webView = ((id (*)(id, SEL, CGRect, WKWebViewConfiguration *))original)(self, _cmd, frame, config);
    if ([webView isKindOfClass:[WKWebView class]] && GGPPPhoenixIsTranscriptClass(NSStringFromClass([webView class]))) {
        objc_setAssociatedObject(webView, GGPPPhoenixViewKey, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
    guard -= 1;
    return webView;
}

static BOOL GGPPPhoenixHandleNavKey(NSEvent *event) {
    GGPPPatch *nav = GGPPPatchNamed(@"betterNavigator");
    if (!GGPPEffectiveOn(nav) || !GGPPBoolSetting(nav, @"keyboard", YES)) {
        return NO;
    }
    NSWindow *win = event.window ?: GGPPFrontGeminiWindow();
    if (!win) {
        return NO;
    }
    NSString *title = win.title ?: @"";
    if ([title isEqualToString:@"GG++"] || [title hasPrefix:@"GG++ "] || !GGPPWindowHasTranscript(win)) {
        return NO;
    }
    NSResponder *fr = win.firstResponder;
    if ([fr isKindOfClass:[NSTextView class]] && ((NSTextView *)fr).isEditable) {
        return NO;
    }
    if ([fr isKindOfClass:[NSTextField class]] && ((NSTextField *)fr).isEditable) {
        return NO;
    }
    NSString *chars = event.charactersIgnoringModifiers ?: @"";
    unichar key = chars.length ? [chars characterAtIndex:0] : 0;
    NSEventModifierFlags mods = event.modifierFlags & NSEventModifierFlagDeviceIndependentFlagsMask;
    BOOL hasCmd = (mods & NSEventModifierFlagCommand) != 0;
    BOOL hasOtherMods = (mods & (NSEventModifierFlagControl | NSEventModifierFlagOption | NSEventModifierFlagShift)) != 0;
    if (hasOtherMods) {
        return NO;
    }
    BOOL isUp = (key == NSUpArrowFunctionKey);
    BOOL isDown = (key == NSDownArrowFunctionKey);
    BOOL isHome = (key == NSHomeFunctionKey) || (hasCmd && isUp);
    BOOL isEnd = (key == NSEndFunctionKey) || (hasCmd && isDown);
    if (!isUp && !isDown && !isHome && !isEnd) {
        return NO;
    }
    if (hasCmd && !isHome && !isEnd) {
        return NO;
    }
    NSArray<NSView *> *scrollers = GGPPFindBottomAnchoredScrollers(win);
    NSView *scroller = nil;
    for (NSView *cand in scrollers) {
        if (!GGPPPhoenixIsFullWindowScroller(cand)) {
            scroller = cand;
            break;
        }
    }
    if (!scroller) {
        scroller = scrollers.firstObject;
    }
    if (!scroller) {
        return NO;
    }
    BOOL flash = GGPPBoolSetting(nav, @"jumpEffect", YES);
    GGPPPhoenixRailView *rail = objc_getAssociatedObject(scroller, GGPPPhoenixRailKey);
    NSArray<GGPPPhoenixNavItem *> *railItems = rail ? objc_getAssociatedObject(rail, GGPPPhoenixRailItemsKey) : nil;
    if (railItems.count >= 2) {
        NSInteger curIdx = MAX(0, GGPPPhoenixComputeActiveNavIndex(scroller, railItems));
        NSInteger nextIdx = curIdx;
        if (isHome) {
            nextIdx = 0;
        } else if (isEnd) {
            nextIdx = (NSInteger)railItems.count - 1;
        } else if (isUp) {
            nextIdx = MAX(0, curIdx - 1);
        } else if (isDown) {
            nextIdx = MIN((NSInteger)railItems.count - 1, curIdx + 1);
        }
        GGPPScrollToNavItem(railItems[(NSUInteger)nextIdx], flash);
        return YES;
    }
    NSArray<NSDictionary *> *msgs = GGPPTranscriptMessages(win);
    BOOL showAsst = GGPPBoolSetting(nav, @"showAssistant", YES);
    NSMutableArray<NSView *> *cells = [NSMutableArray array];
    for (NSDictionary *m in msgs) {
        if (!showAsst && ![m[@"isUser"] boolValue]) {
            continue;
        }
        NSView *cell = m[@"view"];
        if (cell) {
            [cells addObject:cell];
        }
    }
    if (cells.count < 2) {
        return NO;
    }
    NSInteger curIdx = 0;
    CGFloat readY = NSMaxY(scroller.bounds) - scroller.bounds.size.height * 0.28;
    if (scroller.isFlipped) {
        readY = NSMinY(scroller.bounds) + scroller.bounds.size.height * 0.28;
    }
    CGFloat bestDist = CGFLOAT_MAX;
    for (NSInteger i = 0; i < (NSInteger)cells.count; i++) {
        NSRect r = [cells[(NSUInteger)i] convertRect:cells[(NSUInteger)i].bounds toView:scroller];
        CGFloat d = fabs(NSMidY(r) - readY);
        if (d < bestDist) {
            bestDist = d;
            curIdx = i;
        }
    }
    NSInteger nextIdx = curIdx;
    if (isHome) {
        nextIdx = 0;
    } else if (isEnd) {
        nextIdx = (NSInteger)cells.count - 1;
    } else if (isUp) {
        nextIdx = MAX(0, curIdx - 1);
    } else if (isDown) {
        nextIdx = MIN((NSInteger)cells.count - 1, curIdx + 1);
    }
    GGPPScrollToTranscriptCell(cells[(NSUInteger)nextIdx], flash);
    return YES;
}

static void GGPPPhoenixInstall(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        GGPPHook("WKWebView", @selector(initWithFrame:configuration:), (IMP)GGPPPhoenixInitFrameConfig);
        [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown handler:^NSEvent *(NSEvent *event) {
            return GGPPPhoenixHandleNavKey(event) ? nil : event;
        }];
        Class transcript = objc_getClass("_TtC102googlemac_Janus_MacApplication_Components_Chat_ReactRenderEngine_MessageTranscript_MessageTranscriptUI24ReactTranscriptWKWebView");
        GGPPLog(@"phoenix install wkHook=1 transcriptClass=%d (not hooked; shared IMP would recurse)", transcript != Nil);
    });
}

static BOOL GGPPPhoenixIsDisclaimerText(NSString *text) {
    if (!text.length) {
        return NO;
    }
    return [text containsString:@"Gemini 是一款 AI 工具"] ||
           [text containsString:@"Gemini 是一款 AI"] ||
           [text containsString:@"Gemini 是 AI"] ||
           [text containsString:@"未必正确无误"] ||
           [text containsString:@"可能会出错"] ||
           [text localizedCaseInsensitiveContainsString:@"Gemini may display inaccurate"] ||
           [text localizedCaseInsensitiveContainsString:@"Gemini is AI and can make mistakes"];
}

static BOOL GGPPPhoenixSkipBranch(NSView *view) {
    if (!view) {
        return YES;
    }
    NSString *name = NSStringFromClass(view.class);
    NSString *ident = view.identifier ?: @"";
    if ([name containsString:@"RichInput"]) {
        return YES;
    }
    if ([ident hasPrefix:@"GGPP."]) {
        return YES;
    }
    if ([name containsString:@"ListCoreScrollView"] ||
        [name containsString:@"ListCoreClipView"]) {
        NSRect win = [view convertRect:view.bounds toView:nil];
        return view.bounds.size.width <= 360.0 || win.origin.x <= 180.0;
    }
    return NO;
}

static BOOL GGPPPhoenixIsFullWindowScroller(NSView *view) {
    NSWindow *window = view.window;
    if (!view || !window) {
        return NO;
    }
    NSRect win = [view convertRect:view.bounds toView:nil];
    NSSize windowSize = window.contentView ? window.contentView.bounds.size : window.frame.size;
    if (windowSize.width < 1.0 || windowSize.height < 1.0) {
        windowSize = window.frame.size;
    }
    return win.origin.x <= 8.0 &&
           win.size.width >= windowSize.width - 16.0 &&
           win.size.height >= windowSize.height - 80.0;
}

static void GGPPPhoenixWalk(NSView *view, NSInteger depth, NSInteger maxDepth, void (^visit)(NSView *view, NSString *name)) {
    if (!view || depth > maxDepth) {
        return;
    }
    NSString *name = NSStringFromClass(view.class);
    if (depth > 0 && GGPPPhoenixSkipBranch(view)) {
        return;
    }
    visit(view, name);
    for (NSView *sub in [view.subviews copy]) {
        GGPPPhoenixWalk(sub, depth + 1, maxDepth, visit);
    }
}

static NSString *GGPPPhoenixJoinedLabels(NSView *view) {
    NSArray<NSString *> *labels = GGPPElementLabels(view);
    if (!labels.count) {
        return @"";
    }
    return [[labels componentsJoinedByString:@" "] stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
}

static BOOL GGPPPhoenixClassLooksGenericRow(NSString *name) {
    return [name containsString:@"BottomAnchoredListCellView"] ||
           [name containsString:@"CellContentWrapper"];
}

static BOOL GGPPPhoenixClassLooksRow(NSString *name) {
    return [name containsString:@"BottomAnchoredListCellView"] ||
           [name containsString:@"ListCellView"] ||
           [name containsString:@"CellContentWrapper"] ||
           [name containsString:@"MessageCell"] ||
           [name containsString:@"ChatUserBubbleRowView"] ||
           [name containsString:@"ChatTurn"] ||
           [name containsString:@"TurnView"];
}

static BOOL GGPPPhoenixCellIsMessage(NSView *cell) {
    if (!cell || cell.hidden || cell.bounds.size.height < 20.0) {
        return NO;
    }
    __block BOOL body = NO;
    __block BOOL disclaimer = NO;
    __block BOOL skipKind = NO;
    GGPPPhoenixWalk(cell, 0, 14, ^(NSView *view, NSString *name) {
        if (skipKind || view.hidden) {
            return;
        }
        NSString *ident = view.identifier ?: @"";
        if ([ident containsString:@"BottomAnchoredListSpacer"] ||
            [GGPPPhoenixJoinedLabels(view) isEqualToString:@"BottomAnchoredListSpacer"]) {
            skipKind = YES;
            return;
        }
        NSString *joinedLbl = GGPPPhoenixJoinedLabels(view);
        if ([joinedLbl containsString:@"Let Gemini save a backup"] ||
            [joinedLbl containsString:@"on-demand file backups"]) {
            skipKind = YES;
            return;
        }
        if (!GGPPPhoenixClassLooksGenericRow(name)) {
            if ([name containsString:@"ChatFooterView"] ||
                [name containsString:@"ChatLoadingMoreView"] ||
                [name containsString:@"ChatFailedTurnBannerView"] ||
                [name containsString:@"ComputerControlConsent"] ||
                [name containsString:@"DailyBriefChatContextCardView"] ||
                [name containsString:@"NotificationPrePrompt"] ||
                [name containsString:@"Backup"] ||
                [name containsString:@"Banner"] ||
                [name containsString:@"Callout"] ||
                [name containsString:@"Notice"] ||
                [name containsString:@"FeedbackPrompt"]) {
                skipKind = YES;
                return;
            }
        }
        BOOL chatBubble = [name containsString:@"ChatBubble"] && ![name containsString:@"ChatFooter"];
        BOOL plainTextView = [view isKindOfClass:[NSTextView class]] && ![name containsString:@"Rich"];
        BOOL textBody = [name containsString:@"AttachmentTextView"] ||
                        [name containsString:@"UnifiedMessageTextView"] ||
                        [name containsString:@"AccessibleMarkdown"] ||
                        [name containsString:@"LinkAccessibleTextView"] ||
                        [name containsString:@"AppKitTextInteractionView"] ||
                        chatBubble ||
                        plainTextView;
        if ([ident containsString:@"userMessage.expandButton"]) {
            body = YES;
        }
        if (!textBody) {
            return;
        }
        NSString *label = GGPPPhoenixJoinedLabels(view);
        if (GGPPPhoenixIsDisclaimerText(label)) {
            disclaimer = YES;
            return;
        }
        if (label.length || textBody) {
            body = YES;
        }
    });
    if (skipKind) {
        return NO;
    }
    return body;
}

static BOOL GGPPPhoenixLooksAssistantAction(NSString *ident, NSString *label) {
    NSString *idText = ident ?: @"";
    NSString *text = label ?: @"";
    return [idText containsString:@"tab_stop_Regenerate"] ||
           [idText isEqualToString:@"copy-button"] ||
           [idText containsString:@"copy-button"] ||
           [idText containsString:@"copy_button"] ||
           [idText containsString:@"thumb-up"] ||
           [idText containsString:@"thumb-down"] ||
           [idText containsString:@"thumb_up"] ||
           [idText containsString:@"thumb_down"] ||
           [idText containsString:@"GoodResponse"] ||
           [idText containsString:@"BadResponse"] ||
           [idText containsString:@"More actions"] ||
           [text containsString:@"Copy response"] ||
           [text containsString:@"复制回答"] ||
           [text containsString:@"Good response"] ||
           [text containsString:@"Bad response"] ||
           [text containsString:@"More actions"] ||
           [text isEqualToString:@"Regenerate"] ||
           [text isEqualToString:@"重新生成"];
}

static BOOL GGPPPhoenixCellIsUser(NSView *cell) {
    __block BOOL expand = NO;
    __block BOOL bubble = NO;
    __block BOOL assistant = NO;
    GGPPPhoenixWalk(cell, 0, 14, ^(NSView *view, NSString *name) {
        NSString *ident = view.identifier ?: @"";
        NSString *label = GGPPPhoenixJoinedLabels(view);
        if ([ident containsString:@"userMessage.expandButton"]) {
            expand = YES;
        }
        if ([name containsString:@"AppKitTextInteractionView"] &&
            !GGPPPhoenixIsDisclaimerText(label)) {
            bubble = YES;
        }
        if (GGPPPhoenixLooksAssistantAction(ident, label)) {
            assistant = YES;
        }
    });
    if (assistant) {
        return NO;
    }
    return expand || bubble;
}

static NSString *GGPPPhoenixCellFullText(NSView *cell) {
    NSMutableArray<NSString *> *parts = [NSMutableArray array];
    GGPPPhoenixWalk(cell, 0, 14, ^(NSView *view, NSString *name) {
        BOOL chatBubble = [name containsString:@"ChatBubble"] && ![name containsString:@"ChatFooter"];
        BOOL plainTextView = [view isKindOfClass:[NSTextView class]] && ![name containsString:@"Rich"];
        BOOL textBody = [name containsString:@"AttachmentTextView"] ||
                        [name containsString:@"UnifiedMessageTextView"] ||
                        [name containsString:@"AccessibleMarkdown"] ||
                        [name containsString:@"LinkAccessibleTextView"] ||
                        [name containsString:@"AppKitTextInteractionView"] ||
                        chatBubble ||
                        plainTextView;
        if (!textBody) {
            return;
        }
        NSString *piece = nil;
        if ([view isKindOfClass:[NSTextView class]]) {
            piece = [((NSTextView *)view).string copy];
        }
        if (!piece.length) {
            piece = GGPPPhoenixJoinedLabels(view);
        }
        piece = [piece stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
        if (!piece.length || GGPPPhoenixIsDisclaimerText(piece)) {
            return;
        }
        BOOL dup = NO;
        for (NSString *existing in parts) {
            if ([existing isEqualToString:piece] || [existing containsString:piece]) {
                dup = YES;
                break;
            }
        }
        if (!dup) {
            [parts addObject:piece];
        }
    });
    return [parts componentsJoinedByString:@"\n\n"];
}

static NSString *GGPPPhoenixCellSnippet(NSView *cell) {
    NSMutableArray<NSString *> *parts = [NSMutableArray array];
    GGPPPhoenixWalk(cell, 0, 14, ^(NSView *view, NSString *name) {
        BOOL chatBubble = [name containsString:@"ChatBubble"] && ![name containsString:@"ChatFooter"];
        BOOL plainTextView = [view isKindOfClass:[NSTextView class]] && ![name containsString:@"Rich"];
        BOOL textBody = [name containsString:@"AttachmentTextView"] ||
                        [name containsString:@"UnifiedMessageTextView"] ||
                        [name containsString:@"AccessibleMarkdown"] ||
                        [name containsString:@"LinkAccessibleTextView"] ||
                        [name containsString:@"AppKitTextInteractionView"] ||
                        chatBubble ||
                        plainTextView;
        if (!textBody) {
            return;
        }
        NSString *label = GGPPPhoenixJoinedLabels(view);
        if (!label.length || GGPPPhoenixIsDisclaimerText(label)) {
            return;
        }
        if (![parts containsObject:label]) {
            [parts addObject:label];
        }
    });
    NSString *text = [[parts componentsJoinedByString:@" "] stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    while ([text containsString:@"  "]) {
        text = [text stringByReplacingOccurrencesOfString:@"  " withString:@" "];
    }
    if (text.length > 88) {
        return [[text substringToIndex:88] stringByAppendingString:@"…"];
    }
    return text;
}

static NSString *GGPPPhoenixCachedCellSnippet(NSView *cell) {
    if (!cell) {
        return @"";
    }
    NSValue *szVal = objc_getAssociatedObject(cell, GGPPPhoenixCellCacheSizeKey);
    NSString *cached = objc_getAssociatedObject(cell, GGPPPhoenixCellSnippetCacheKey);
    if (szVal && cached.length && NSEqualSizes(szVal.sizeValue, cell.bounds.size)) {
        return cached;
    }
    NSString *snippet = GGPPPhoenixCellSnippet(cell) ?: @"";
    if (!szVal || !NSEqualSizes(szVal.sizeValue, cell.bounds.size)) {
        objc_setAssociatedObject(cell, GGPPPhoenixCellIsUserCacheKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        objc_setAssociatedObject(cell, GGPPPhoenixCellAXIdCacheKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        objc_setAssociatedObject(cell, GGPPPhoenixCellCacheSizeKey, [NSValue valueWithSize:cell.bounds.size], OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
    objc_setAssociatedObject(cell, GGPPPhoenixCellSnippetCacheKey, snippet, OBJC_ASSOCIATION_COPY_NONATOMIC);
    return snippet;
}

static BOOL GGPPPhoenixCachedCellIsUser(NSView *cell) {
    if (!cell) {
        return NO;
    }
    NSValue *szVal = objc_getAssociatedObject(cell, GGPPPhoenixCellCacheSizeKey);
    NSNumber *cached = objc_getAssociatedObject(cell, GGPPPhoenixCellIsUserCacheKey);
    if (szVal && cached && NSEqualSizes(szVal.sizeValue, cell.bounds.size)) {
        return cached.boolValue;
    }
    BOOL isUser = GGPPPhoenixCellIsUser(cell);
    if (!szVal || !NSEqualSizes(szVal.sizeValue, cell.bounds.size)) {
        objc_setAssociatedObject(cell, GGPPPhoenixCellSnippetCacheKey, nil, OBJC_ASSOCIATION_COPY_NONATOMIC);
        objc_setAssociatedObject(cell, GGPPPhoenixCellAXIdCacheKey, nil, OBJC_ASSOCIATION_COPY_NONATOMIC);
        objc_setAssociatedObject(cell, GGPPPhoenixCellCacheSizeKey, [NSValue valueWithSize:cell.bounds.size], OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
    objc_setAssociatedObject(cell, GGPPPhoenixCellIsUserCacheKey, @(isUser), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    return isUser;
}

static NSString *GGPPPhoenixCellAXId(NSView *cell) {
    if (!cell) {
        return nil;
    }
    NSValue *szVal = objc_getAssociatedObject(cell, GGPPPhoenixCellCacheSizeKey);
    id cached = objc_getAssociatedObject(cell, GGPPPhoenixCellAXIdCacheKey);
    if (szVal && cached && NSEqualSizes(szVal.sizeValue, cell.bounds.size)) {
        NSString *s = (NSString *)cached;
        return [s isEqualToString:@"__GGPP_EMPTY__"] ? nil : s;
    }
    __block NSString *ident = nil;
    GGPPPhoenixWalk(cell, 0, 10, ^(NSView *view, NSString *name) {
        (void)name;
        if (ident.length) {
            return;
        }
        NSString *value = view.identifier ?: @"";
        if ([value hasPrefix:@"GGPP."] || !value.length) {
            return;
        }
        if ([value isEqualToString:@"NSTableViewRowViewKey"] ||
            [value hasPrefix:@"tab_stop_"] ||
            [value containsString:@"thumb-"] ||
            [value containsString:@"copy-button"]) {
            return;
        }
        ident = value;
    });
    if ([cell respondsToSelector:@selector(accessibilityIdentifier)]) {
        NSString *ax = nil;
        @try {
            ax = cell.accessibilityIdentifier;
        } @catch (__unused NSException *ex) {
        }
        if (ax.length && ![ax isEqualToString:@"NSTableViewRowViewKey"] && ![ax hasPrefix:@"tab_stop_"]) {
            ident = ax;
        }
    }
    if (!szVal || !NSEqualSizes(szVal.sizeValue, cell.bounds.size)) {
        objc_setAssociatedObject(cell, GGPPPhoenixCellCacheSizeKey, [NSValue valueWithSize:cell.bounds.size], OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
    objc_setAssociatedObject(cell, GGPPPhoenixCellAXIdCacheKey, ident.length ? ident : @"__GGPP_EMPTY__", OBJC_ASSOCIATION_COPY_NONATOMIC);
    return ident;
}

static NSString *GGPPPhoenixAppKitChatId(NSWindow *window) {
    return [NSString stringWithFormat:@"appkit-%ld", (long)window.windowNumber];
}

static NSString *GGPPPhoenixCellId(NSView *cell, NSWindow *window, NSInteger index, NSString *snippet) {
    NSString *ax = GGPPPhoenixCellAXId(cell);
    if (ax.length) {
        return ax;
    }
    NSString *prefix = snippet ?: @"";
    if (prefix.length > 96) {
        prefix = [prefix substringToIndex:96];
    }
    NSString *seed = [NSString stringWithFormat:@"%ld|%ld|%@", (long)window.windowNumber, (long)index, prefix];
    return [NSString stringWithFormat:@"appkit-%08lx", (unsigned long)seed.hash];
}

static NSArray<NSView *> *GGPPPhoenixMessageCells(NSView *scroller) {
    NSMutableArray<NSView *> *cells = [NSMutableArray array];
    static NSInteger classDump;
    NSMutableArray<NSString *> *names = (classDump < 4) ? [NSMutableArray array] : nil;
    GGPPPhoenixWalk(scroller, 0, 28, ^(NSView *view, NSString *name) {
        if (names && names.count < 24 &&
            ([name containsString:@"Cell"] ||
             [name containsString:@"Message"] ||
             [name containsString:@"Markdown"] ||
             [name containsString:@"Turn"] ||
             [name containsString:@"Text"] ||
             [name containsString:@"List"] ||
             [name containsString:@"ChatUserBubble"] ||
             [name containsString:@"CellContentWrapper"] ||
             [name containsString:@"ChatBubble"])) {
            if (![names containsObject:name]) {
                [names addObject:name];
            }
        }
        if (!GGPPPhoenixClassLooksRow(name)) {
            return;
        }
        if ([cells containsObject:view]) {
            return;
        }
        NSSize size = view.bounds.size;
        BOOL isTableCell = [name containsString:@"BottomAnchoredListCell"] ||
                           [name containsString:@"CellContentWrapper"] ||
                           [name containsString:@"NSTableRowView"];
        if (!isTableCell &&
            size.width >= scroller.bounds.size.width - 8.0 &&
            size.height >= scroller.bounds.size.height * 0.55) {
            return;
        }
        NSWindow *window = view.window ?: scroller.window;
        if (window && !isTableCell) {
            NSRect win = [view convertRect:view.bounds toView:nil];
            /* Short thread: the user bubble sits in the header band. Only
             * skip toolbar-sized chrome, not tall message cells. */
            if (NSMaxY(win) >= window.frame.size.height - 120.0 && size.height <= 64.0) {
                return;
            }
            if (NSMaxY(win) <= 96.0 && size.height <= 64.0) {
                return;
            }
        }
        if (size.height <= 48.0 &&
            GGPPPhoenixLooksAssistantAction(view.identifier, GGPPPhoenixJoinedLabels(view))) {
            return;
        }
        if (GGPPPhoenixCellIsMessage(view)) {
            [cells addObject:view];
        }
    });
    if (names.count && classDump < 4) {
        classDump += 1;
        GGPPLog(@"phoenix cell classes=%@", [names componentsJoinedByString:@", "]);
    }
    NSMutableArray<NSView *> *innermost = [NSMutableArray array];
    for (NSView *cell in cells) {
        BOOL outer = NO;
        for (NSView *other in cells) {
            if (other == cell) {
                continue;
            }
            if ([other isDescendantOf:cell]) {
                outer = YES;
                break;
            }
        }
        if (!outer) {
            [innermost addObject:cell];
        }
    }
    cells = innermost;
    [cells sortUsingComparator:^NSComparisonResult(NSView *a, NSView *b) {
        NSView *host = scroller;
        if ([scroller isKindOfClass:[NSScrollView class]]) {
            NSView *doc = [(NSScrollView *)scroller documentView];
            if (doc) {
                host = doc;
            }
        }
        NSRect ra = [a convertRect:a.bounds toView:host];
        NSRect rb = [b convertRect:b.bounds toView:host];
        if (ra.origin.y < rb.origin.y) {
            return NSOrderedAscending;
        }
        if (ra.origin.y > rb.origin.y) {
            return NSOrderedDescending;
        }
        return NSOrderedSame;
    }];
    return cells;
}

static BOOL GGPPPhoenixLargeImmersiveOpen(NSView *scroller) {
    __block BOOL open = NO;
    NSView *root = scroller.superview ?: scroller;
    GGPPPhoenixWalk(root, 0, 20, ^(NSView *view, NSString *name) {
        if (open || view.hidden) {
            return;
        }
        NSString *ident = view.identifier ?: @"";
        BOOL match = [name containsString:@"Immersive"] ||
                     [name containsString:@"immersive"] ||
                     [name containsString:@"Fullscreen"] ||
                     [ident localizedCaseInsensitiveContainsString:@"immersive"] ||
                     [ident localizedCaseInsensitiveContainsString:@"canvas"];
        if ([name localizedCaseInsensitiveContainsString:@"canvas"] &&
            ![name containsString:@"CellContentWrapper"] &&
            ![name containsString:@"BottomAnchored"]) {
            match = YES;
        }
        NSSize size = view.bounds.size;
        if (match && size.width >= 360.0 && size.height >= 280.0) {
            open = YES;
        }
    });
    return open;
}

static NSRect GGPPPhoenixRailFrame(NSView *scroller) {
    NSRect bounds = scroller.bounds;
    CGFloat width = 18.0;
    CGFloat top = 72.0;
    CGFloat bottom = 80.0;
    CGFloat height = MAX(8.0, bounds.size.height - top - bottom);
    CGFloat x = MAX(0.0, bounds.size.width - width - 2.0);
    CGFloat y = scroller.isFlipped ? top : bottom;
    return NSMakeRect(x, y, width, height);
}

static NSView *GGPPPhoenixFindDescendant(NSView *cell, BOOL (^match)(NSView *view, NSString *name)) {
    __block NSView *found = nil;
    GGPPPhoenixWalk(cell, 0, 14, ^(NSView *view, NSString *name) {
        if (found || view == cell) {
            return;
        }
        if (match(view, name)) {
            found = view;
        }
    });
    return found;
}

static NSRect GGPPPhoenixAlignStar(NSRect target, NSRect bounds, BOOL before) {
    CGFloat sz = 28.0;
    CGFloat gap = (target.size.width >= 26.0) ? 2.0 : 4.0;
    CGFloat y = NSMinY(target) + (target.size.height - sz) / 2.0;
    CGFloat x = before ? (NSMinX(target) - sz - gap) : (NSMaxX(target) + gap);
    x = MIN(MAX(4.0, x), MAX(4.0, NSMaxX(bounds) - sz - 4.0));
    y = MIN(MAX(2.0, y), MAX(2.0, NSMaxY(bounds) - sz - 2.0));
    return NSMakeRect(round(x), round(y), sz, sz);
}

static NSString *GGPPPhoenixViewAXIdent(NSView *view) {
    NSString *ident = view.identifier ?: @"";
    if (!ident.length && [view respondsToSelector:@selector(accessibilityIdentifier)]) {
        @try {
            ident = [view accessibilityIdentifier] ?: @"";
        } @catch (__unused NSException *ex) {
            ident = @"";
        }
    }
    return ident;
}

static NSString *GGPPPhoenixViewAXLabel(NSView *view) {
    NSString *lbl = @"";
    if ([view respondsToSelector:@selector(accessibilityLabel)]) {
        @try {
            lbl = [view accessibilityLabel] ?: @"";
        } @catch (__unused NSException *ex) {
            lbl = @"";
        }
    }
    return lbl;
}

static NSRect GGPPPhoenixStarFrame(NSView *cell) {
    NSRect bounds = cell.bounds;
    BOOL flipped = cell.isFlipped;
    NSMutableArray<NSValue *> *actionRects = [NSMutableArray array];
    GGPPPhoenixWalk(cell, 0, 18, ^(NSView *view, NSString *name) {
        if (view == cell || view.hidden || view.alphaValue < 0.05) {
            return;
        }
        NSSize s = view.bounds.size;
        if (s.width < 16.0 || s.width > 48.0 || s.height < 16.0 || s.height > 48.0) {
            return;
        }
        NSString *rawIdent = GGPPPhoenixViewAXIdent(view);
        NSString *rawLbl = GGPPPhoenixViewAXLabel(view);
        NSString *ident = rawIdent.lowercaseString;
        NSString *lbl = rawLbl.lowercaseString;
        NSString *comb = [NSString stringWithFormat:@"%@ %@ %@", ident, lbl, name.lowercaseString];
        BOOL match = GGPPPhoenixLooksAssistantAction(rawIdent, rawLbl) ||
                     GGPPPhoenixLooksAssistantAction(rawIdent, GGPPPhoenixJoinedLabels(view)) ||
                     [comb containsString:@"thumb"] ||
                     [comb containsString:@"good response"] ||
                     [comb containsString:@"bad response"] ||
                     [comb containsString:@"copy"] ||
                     [comb containsString:@"more options"] ||
                     [comb containsString:@"tab_stop_more"] ||
                     [comb containsString:@"tab_stop_copy"] ||
                     [comb containsString:@"regenerate"] ||
                     [comb containsString:@"redo"] ||
                     [comb containsString:@"listen"] ||
                     [comb containsString:@"thumbs_up"] ||
                     [comb containsString:@"thumbs_down"] ||
                     [comb containsString:@"赞"] ||
                     [comb containsString:@"踩"] ||
                     [comb containsString:@"复制"] ||
                     [comb containsString:@"更多"] ||
                     [comb containsString:@"重新生成"] ||
                     ([name containsString:@"LumiKeyNSView"] &&
                      [ident hasPrefix:@"tab_stop_"] &&
                      ![ident containsString:@"expand"] &&
                      ![ident containsString:@"mic"] &&
                      ![ident containsString:@"model"]);
        if (match) {
            NSRect r = [view convertRect:view.bounds toView:cell];
            if (r.size.width >= 16.0 && r.size.width <= 48.0) {
                [actionRects addObject:[NSValue valueWithRect:r]];
            }
        }
    });
    if (actionRects.count) {
        // Find the bottommost action bar row, then pick its rightmost button so ☆ sits inline after 👍 👎 📋 ···
        NSRect anchor = actionRects.firstObject.rectValue;
        for (NSValue *v in actionRects) {
            NSRect r = v.rectValue;
            if (flipped ? (NSMidY(r) > NSMidY(anchor)) : (NSMidY(r) < NSMidY(anchor))) {
                anchor = r;
            }
        }
        NSRect rightmost = anchor;
        for (NSValue *v in actionRects) {
            NSRect r = v.rectValue;
            if (fabs(NSMidY(r) - NSMidY(anchor)) <= 14.0 && NSMaxX(r) > NSMaxX(rightmost)) {
                rightmost = r;
            }
        }
        return GGPPPhoenixAlignStar(rightmost, bounds, NO);
    }
    NSView *expand = GGPPPhoenixFindDescendant(cell, ^BOOL(NSView *view, NSString *name) {
        (void)name;
        return [GGPPPhoenixViewAXIdent(view) containsString:@"userMessage.expandButton"];
    });
    if (expand) {
        NSRect er = [expand convertRect:expand.bounds toView:cell];
        return GGPPPhoenixAlignStar(er, bounds, NSMinX(er) > 40.0);
    }
    NSView *bubble = GGPPPhoenixFindDescendant(cell, ^BOOL(NSView *view, NSString *name) {
        return ([name containsString:@"AppKitTextInteractionView"] ||
                [name containsString:@"AttachmentTextView"] ||
                [name containsString:@"UnifiedMessageTextView"] ||
                [name containsString:@"LinkAccessibleTextView"]) &&
               !GGPPPhoenixIsDisclaimerText(GGPPPhoenixJoinedLabels(view));
    });
    if (bubble) {
        NSRect rawBubbleRect = [bubble convertRect:bubble.bounds toView:cell];
        NSRect textRect = rawBubbleRect;
        if (GGPPPhoenixCellIsUser(cell)) {
            NSView *tvView = [bubble isKindOfClass:[NSTextView class]]
                ? bubble
                : GGPPPhoenixFindDescendant(bubble, ^BOOL(NSView *v, NSString *n) {
                    (void)n;
                    return [v isKindOfClass:[NSTextView class]];
                });
            if ([tvView isKindOfClass:[NSTextView class]]) {
                NSTextView *tv = (NSTextView *)tvView;
                if (tv.layoutManager && tv.textContainer) {
                    [tv.layoutManager ensureLayoutForTextContainer:tv.textContainer];
                    NSRect used = [tv.layoutManager usedRectForTextContainer:tv.textContainer];
                    if (!NSIsEmptyRect(used) && used.size.width > 4.0) {
                        used.origin.x += tv.textContainerOrigin.x;
                        used.origin.y += tv.textContainerOrigin.y;
                        textRect = [tv convertRect:used toView:cell];
                    }
                }
            }
            CGFloat pillMinX = (rawBubbleRect.size.width < bounds.size.width * 0.85) ? NSMinX(rawBubbleRect) : NSMinX(textRect);
            NSView *anc = bubble.superview;
            for (NSInteger depth = 0; depth < 4 && anc && anc != cell; depth++) {
                NSRect ar = [anc convertRect:anc.bounds toView:cell];
                if (ar.size.width >= textRect.size.width && ar.size.width < bounds.size.width * 0.85) {
                    pillMinX = MIN(pillMinX, NSMinX(ar));
                }
                anc = anc.superview;
            }
            CGFloat pillLeft = MIN(pillMinX, NSMinX(textRect) - 22.0);
            CGFloat x = MAX(4.0, pillLeft - 34.0);
            CGFloat y = (textRect.size.height <= 44.0)
                ? (NSMidY(textRect) - 14.0)
                : (flipped ? NSMinY(textRect) : MAX(2.0, NSMaxY(textRect) - 28.0));
            return NSMakeRect(round(x), round(MIN(MAX(2.0, y), MAX(2.0, NSMaxY(bounds) - 30.0))), 28.0, 28.0);
        }
        NSRect br = textRect;
        // Align to top of bubble rather than vertical center of tall message body so we never collide with text
        CGFloat topY = flipped ? NSMinY(br) : MAX(2.0, NSMaxY(br) - 28.0);
        CGFloat x = (NSMaxX(br) + 34.0 <= NSMaxX(bounds))
            ? (NSMaxX(br) + 4.0)
            : MAX(4.0, NSMinX(br) - 32.0);
        if (x + 28.0 > NSMinX(br) - 2.0 && x < NSMaxX(br)) {
            x = MAX(4.0, NSMaxX(bounds) - 34.0);
        }
        return NSMakeRect(round(x), round(MIN(MAX(2.0, topY), MAX(2.0, NSMaxY(bounds) - 30.0))), 28.0, 28.0);
    }
    return NSMakeRect(round(MAX(4.0, NSMaxX(bounds) - 34.0)), 8.0, 28.0, 28.0);
}

static void GGPPPhoenixPaintStar(GGPPPhoenixStarButton *star, BOOL on) {
    if (star.starred == on && star.image != nil) {
        return;
    }
    star.starred = on;
    [star syncStyle];
}

static GGPPPhoenixStarsView * __attribute__((unused)) GGPPPhoenixEnsureStarsHost(NSView *scroller) {
    GGPPPhoenixStarsView *host = objc_getAssociatedObject(scroller, GGPPPhoenixStarsHostKey);
    if (![host isKindOfClass:[GGPPPhoenixStarsView class]]) {
        host = [[GGPPPhoenixStarsView alloc] initWithFrame:NSMakeRect(0, 0, 1, 1)];
        host.identifier = @"GGPP.Phoenix.Stars";
        host.wantsLayer = YES;
        host.layer.backgroundColor = NSColor.clearColor.CGColor;
        objc_setAssociatedObject(scroller, GGPPPhoenixStarsHostKey, host, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
    /* Do not cover the whole SwiftUI scroller. A full-size sibling made
     * Gemini paint a ghost 👍 row in the header. Keep a 1×1 host at the
     * origin; stars convert cell→host so they paint in scroller coords. */
    host.frame = NSMakeRect(0, 0, 1, 1);
    host.clipsToBounds = NO;
    host.layer.masksToBounds = NO;
    if (host.superview != scroller) {
        [scroller addSubview:host positioned:NSWindowAbove relativeTo:nil];
    }
    host.hidden = NO;
    return host;
}

static GGPPPhoenixStarButton *GGPPPhoenixEnsureStar(NSView *host, NSView *cell, NSString *starId, NSString *chatId) {
    GGPPPhoenixStarButton *star = objc_getAssociatedObject(cell, GGPPPhoenixStarKey);
    if (![star isKindOfClass:[GGPPPhoenixStarButton class]]) {
        star = [[GGPPPhoenixStarButton alloc] initWithFrame:NSMakeRect(0, 0, 28, 28)];
        star.identifier = @"GGPP.Phoenix.Star";
        star.bordered = NO;
        star.bezelStyle = NSBezelStyleShadowlessSquare;
        star.focusRingType = NSFocusRingTypeNone;
        star.imagePosition = NSImageOnly;
        star.wantsLayer = YES;
        star.layer.zPosition = 200.0;
        star.target = [GGPPPhoenixBridge shared];
        star.action = @selector(appkitStar:);
        objc_setAssociatedObject(cell, GGPPPhoenixStarKey, star, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
    star.transcriptCell = cell;
    star.starId = starId;
    star.chatId = chatId;
    star.snippet = GGPPPhoenixCachedCellSnippet(cell);
    star.isUser = GGPPPhoenixCachedCellIsUser(cell);
    GGPPPhoenixPaintStar(star, GGPPPhoenixStarred(starId));
    NSRect localRect = star.cachedLocalRect;
    if (NSIsEmptyRect(localRect) || !NSEqualSizes(cell.bounds.size, star.cachedCellSize)) {
        localRect = GGPPPhoenixStarFrame(cell);
        star.cachedLocalRect = localRect;
        star.cachedCellSize = cell.bounds.size;
    }
    star.frame = [cell convertRect:localRect toView:host];
    if (star.superview && star.superview != host) {
        [star removeFromSuperview];
    }
    if (star.superview != host) {
        [host addSubview:star positioned:NSWindowAbove relativeTo:nil];
    }
    star.hidden = NO;
    star.alphaValue = 1.0;
    return star;
}

static NSHashTable<NSView *> *GGPPHiddenForeignTimelines;
static NSHashTable<CALayer *> *GGPPHiddenForeignTimelineLayers;

static void GGPPPhoenixRestoreForeignTimelines(void) {
    if (GGPPHiddenForeignTimelines) {
        for (NSView *v in GGPPHiddenForeignTimelines.allObjects) {
            if (v.window) {
                v.hidden = NO;
                v.alphaValue = 1.0;
            }
        }
        [GGPPHiddenForeignTimelines removeAllObjects];
    }
    if (GGPPHiddenForeignTimelineLayers) {
        [CATransaction begin];
        [CATransaction setDisableActions:YES];
        for (CALayer *layer in GGPPHiddenForeignTimelineLayers.allObjects) {
            if (layer.superlayer) {
                layer.hidden = NO;
                layer.opacity = 1.0f;
            }
        }
        [CATransaction commit];
        [GGPPHiddenForeignTimelineLayers removeAllObjects];
    }
}

static BOOL GGPPPhoenixViewIsNativeNavigator(NSView *v, NSString *vCls) {
    NSString *ident = v.identifier ?: @"";
    if ([ident containsString:@"turnNavigationScrubber"]) {
        return YES;
    }
    if ([vCls containsString:@"ChatTurnNavigation"] ||
        [vCls containsString:@"TurnNavigation"] ||
        [vCls containsString:@"ScrubberTrack"]) {
        return YES;
    }
    if (v.bounds.size.width <= 80.0 && [v respondsToSelector:@selector(accessibilityIdentifier)]) {
        @try {
            NSString *axId = [v accessibilityIdentifier] ?: @"";
            if ([axId containsString:@"turnNavigationScrubber"]) {
                return YES;
            }
        } @catch (__unused NSException *ex) {
        }
    }
    return NO;
}

static void GGPPPhoenixSyncForeignTimelines(NSWindow *window, NSView *scroller, BOOL hideForeign) {
    static NSInteger lastWinNum;
    static NSSize lastWinSize;
    static __weak NSView *lastScroller;
    static BOOL lastHideForeign;
    static NSTimeInterval lastScanAt;
    if (!hideForeign || !window || !window.contentView) {
        if (GGPPHiddenForeignTimelines.count || GGPPHiddenForeignTimelineLayers.count) {
            GGPPPhoenixRestoreForeignTimelines();
        }
        lastHideForeign = NO;
        lastScanAt = 0.0;
        lastScroller = nil;
        return;
    }
    NSTimeInterval now = CACurrentMediaTime();
    NSSize curSize = window.contentView.bounds.size;
    if (GGPPIsPeriodicApply() &&
        lastHideForeign &&
        lastWinNum == window.windowNumber &&
        lastScroller == scroller &&
        NSEqualSizes(lastWinSize, curSize) &&
        lastScanAt > 0.0 &&
        (now - lastScanAt) < 3.5) {
        return;
    }
    lastWinNum = window.windowNumber;
    lastWinSize = curSize;
    lastScroller = scroller;
    lastHideForeign = YES;
    lastScanAt = now;
    if (!GGPPHiddenForeignTimelines) {
        GGPPHiddenForeignTimelines = [NSHashTable weakObjectsHashTable];
    }
    if (!GGPPHiddenForeignTimelineLayers) {
        GGPPHiddenForeignTimelineLayers = [NSHashTable weakObjectsHashTable];
    }
    GGPPPhoenixRailView *rail = scroller ? objc_getAssociatedObject(scroller, GGPPPhoenixRailKey) : nil;
    CGFloat winW = window.contentView.bounds.size.width;
    CGFloat winH = window.contentView.bounds.size.height;
    CGFloat maxTimelineH = MAX(580.0, winH - 96.0);
    NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:window.contentView];
    NSMutableArray<NSNumber *> *depths = [NSMutableArray arrayWithObject:@0];
    NSMutableSet<NSView *> *keepLive = [NSMutableSet set];
    while (stack.count) {
        NSView *v = stack.lastObject;
        NSInteger depth = depths.lastObject.integerValue;
        [stack removeLastObject];
        [depths removeLastObject];
        if (!v || [v.identifier hasPrefix:@"GGPP."] || GGPPIsWebContent(v) ||
            (rail && (v == rail || [v isDescendantOf:rail]))) {
            continue;
        }
        NSString *vCls = NSStringFromClass(v.class);
        if ([vCls containsString:@"BottomAnchoredListCell"] ||
            [vCls containsString:@"NSTableRowView"] ||
            [vCls containsString:@"CollapsedInteractionsView"] ||
            [v isKindOfClass:[GGPPPhoenixStarButton class]]) {
            continue;
        }
        BOOL isScrollerAncestor = (v == scroller) || [scroller isDescendantOf:v];
        if (!isScrollerAncestor && ![v isKindOfClass:[NSScroller class]] && ![v isKindOfClass:[NSScrollView class]]) {
            NSRect wr = [v convertRect:v.bounds toView:window.contentView];
            CGFloat w = wr.size.width;
            CGFloat h = wr.size.height;
            BOOL exactNav = GGPPPhoenixViewIsNativeNavigator(v, vCls);
            BOOL rightEdgeChrome = (w >= 10.0 && w <= 56.0 && h >= 44.0 && h <= maxTimelineH &&
                                    NSMinX(wr) >= winW - 96.0 && NSMaxX(wr) <= winW + 2.0);
            BOOL smallEdgeControl = ((NSMaxY(wr) > winH - 56.0 && h < 64.0) ||
                                     (NSMinY(wr) < 120.0 && h < 64.0));
            if ((exactNav && NSMinX(wr) >= winW - 140.0) || (rightEdgeChrome && !smallEdgeControl)) {
                if (!v.hidden || v.alphaValue > 0.0) {
                    v.hidden = YES;
                    v.alphaValue = 0.0;
                }
                [GGPPHiddenForeignTimelines addObject:v];
                [keepLive addObject:v];
                if (exactNav) {
                    NSView *wrap = v.superview;
                    for (NSInteger hop = 0; hop < 3 && wrap; hop++, wrap = wrap.superview) {
                        if (wrap == scroller || [scroller isDescendantOf:wrap] ||
                            wrap == window.contentView || wrap.bounds.size.width > 64.0) {
                            break;
                        }
                        NSString *wCls = NSStringFromClass(wrap.class);
                        if ([wCls containsString:@"PlatformViewHost"] ||
                            [wCls containsString:@"NSHostingView"] ||
                            [wCls containsString:@"_NSGraphicsView"]) {
                            if (!wrap.hidden || wrap.alphaValue > 0.0) {
                                wrap.hidden = YES;
                                wrap.alphaValue = 0.0;
                            }
                            [GGPPHiddenForeignTimelines addObject:wrap];
                            [keepLive addObject:wrap];
                        }
                    }
                }
                continue;
            }
        }
        if (depth >= 28) {
            continue;
        }
        for (NSView *sub in v.subviews) {
            [stack addObject:sub];
            [depths addObject:@(depth + 1)];
        }
    }
    for (NSView *prev in GGPPHiddenForeignTimelines.allObjects) {
        if (![keepLive containsObject:prev]) {
            if (prev.window) {
                prev.hidden = NO;
                prev.alphaValue = 1.0;
            }
            [GGPPHiddenForeignTimelines removeObject:prev];
        }
    }

    CALayer *rootLayer = window.contentView.layer;
    NSMutableSet<CALayer *> *keepLiveLayers = [NSMutableSet set];
    if (rootLayer) {
        NSMutableArray<CALayer *> *lStack = [NSMutableArray arrayWithObject:rootLayer];
        NSMutableArray<NSNumber *> *lDepths = [NSMutableArray arrayWithObject:@0];
        NSMutableArray<CALayer *> *layersToHide = [NSMutableArray array];
        while (lStack.count) {
            CALayer *cur = lStack.lastObject;
            NSInteger lDepth = lDepths.lastObject.integerValue;
            [lStack removeLastObject];
            [lDepths removeLastObject];
            if (!cur || [cur.name hasPrefix:@"GGPP."] || (rail && cur == rail.layer)) {
                continue;
            }
            BOOL isViewLayer = [cur.delegate isKindOfClass:[NSView class]];
            if (isViewLayer) {
                NSView *dv = (NSView *)cur.delegate;
                NSString *dCls = NSStringFromClass(dv.class);
                if (dv == rail ||
                    (rail && [dv isDescendantOf:rail]) ||
                    [dv isKindOfClass:[NSScroller class]] ||
                    [dv.identifier hasPrefix:@"GGPP."] ||
                    [dCls containsString:@"CollapsedInteractionsView"] ||
                    [dCls containsString:@"BottomAnchoredListCell"] ||
                    [dCls containsString:@"NSTableRowView"] ||
                    [dv isKindOfClass:[GGPPPhoenixStarButton class]] ||
                    GGPPIsWebContent(dv)) {
                    continue;
                }
            }
            if (cur != rootLayer && !isViewLayer) {
                CGRect rr = [cur convertRect:cur.bounds toLayer:rootLayer];
                CGFloat lw = CGRectGetWidth(rr);
                CGFloat lh = CGRectGetHeight(rr);
                BOOL smallEdgeLayer = ((CGRectGetMaxY(rr) > winH - 56.0 && lh < 64.0) ||
                                       (CGRectGetMinY(rr) < 120.0 && lh < 64.0));
                if (!smallEdgeLayer &&
                    lw >= 10.0 && lw <= 56.0 && lh >= 44.0 && lh <= maxTimelineH &&
                    CGRectGetMinX(rr) >= winW - 96.0 && CGRectGetMaxX(rr) <= winW + 2.0) {
                    [layersToHide addObject:cur];
                    [keepLiveLayers addObject:cur];
                    continue;
                }
            }
            if (lDepth >= 28) {
                continue;
            }
            for (CALayer *sub in cur.sublayers) {
                [lStack addObject:sub];
                [lDepths addObject:@(lDepth + 1)];
            }
        }
        [CATransaction begin];
        [CATransaction setDisableActions:YES];
        for (CALayer *hit in layersToHide) {
            if (!hit.hidden || hit.opacity > 0.0f) {
                hit.hidden = YES;
                hit.opacity = 0.0f;
            }
            [GGPPHiddenForeignTimelineLayers addObject:hit];
        }
        for (CALayer *prev in GGPPHiddenForeignTimelineLayers.allObjects) {
            if (![keepLiveLayers containsObject:prev]) {
                if (prev.superlayer) {
                    prev.hidden = NO;
                    prev.opacity = 1.0f;
                }
                [GGPPHiddenForeignTimelineLayers removeObject:prev];
            }
        }
        [CATransaction commit];
    }
}

static NSTableView *GGPPPhoenixFindTableView(NSView *scroller) {
    if (![scroller isKindOfClass:[NSScrollView class]]) {
        return nil;
    }
    NSView *doc = [(NSScrollView *)scroller documentView];
    if (!doc) {
        return nil;
    }
    if ([doc isKindOfClass:[NSTableView class]]) {
        return (NSTableView *)doc;
    }
    NSMutableArray<NSView *> *queue = [NSMutableArray arrayWithObject:doc];
    NSMutableArray<NSNumber *> *depths = [NSMutableArray arrayWithObject:@0];
    while (queue.count) {
        NSView *v = queue.firstObject;
        NSInteger d = depths.firstObject.integerValue;
        [queue removeObjectAtIndex:0];
        [depths removeObjectAtIndex:0];
        if ([v isKindOfClass:[NSTableView class]]) {
            return (NSTableView *)v;
        }
        if (d < 4) {
            for (NSView *sub in v.subviews) {
                [queue addObject:sub];
                [depths addObject:@(d + 1)];
            }
        }
    }
    return nil;
}

static NSView *GGPPPhoenixTableRowCell(NSTableView *tableView, NSInteger row) {
    NSView *v = nil;
    @try {
        v = [tableView viewAtColumn:0 row:row makeIfNecessary:NO];
    } @catch (__unused NSException *ex) {
        v = nil;
    }
    if (v) {
        return v;
    }
    @try {
        return [tableView rowViewAtRow:row makeIfNecessary:NO];
    } @catch (__unused NSException *ex) {
        return nil;
    }
}

static NSArray<GGPPPhoenixNavItem *> *GGPPPhoenixBuildNavItems(NSView *scroller,
                                                               NSArray<NSView *> *materializedCells,
                                                               BOOL showAsst) {
    NSScrollView *sv = [scroller isKindOfClass:[NSScrollView class]] ? (NSScrollView *)scroller : nil;
    NSView *doc = sv ? sv.documentView : nil;
    NSTableView *tableView = GGPPPhoenixFindTableView(scroller);
    NSInteger tableRows = tableView ? tableView.numberOfRows : 0;
    if (GGPPPhoenixNavSourceLogs < 6) {
        GGPPPhoenixNavSourceLogs += 1;
        GGPPLog(@"phoenix navSource docClass=%@ isTable=%d rows=%ld materialized=%lu",
                doc ? NSStringFromClass(doc.class) : @"(nil)",
                tableView != nil ? 1 : 0,
                (long)tableRows,
                (unsigned long)materializedCells.count);
    }

    if (tableView && tableRows > 0) {
        NSMutableDictionary<NSNumber *, NSDictionary *> *cache = objc_getAssociatedObject(tableView, GGPPPhoenixTableRowCacheKey);
        if (![cache isKindOfClass:[NSMutableDictionary class]]) {
            cache = [NSMutableDictionary dictionary];
            objc_setAssociatedObject(tableView, GGPPPhoenixTableRowCacheKey, cache, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        }
        NSNumber *prevRowsNum = objc_getAssociatedObject(tableView, GGPPPhoenixTableRowCountKey);
        NSInteger prevRows = prevRowsNum ? prevRowsNum.integerValue : 0;
        BOOL invalidate = (tableRows < prevRows);
        if (!invalidate) {
            for (NSInteger r = 0; r < tableRows; r++) {
                NSView *live = GGPPPhoenixTableRowCell(tableView, r);
                if (!live) {
                    continue;
                }
                NSDictionary *cached = cache[@(r)];
                if (cached && [cached[@"isMsg"] boolValue]) {
                    NSString *oldSnip = cached[@"snippet"] ?: @"";
                    NSString *newSnip = GGPPPhoenixCachedCellSnippet(live) ?: @"";
                    if (oldSnip.length && newSnip.length &&
                        ![oldSnip isEqualToString:newSnip] &&
                        ![newSnip hasPrefix:oldSnip] &&
                        ![oldSnip hasPrefix:newSnip]) {
                        invalidate = YES;
                        break;
                    }
                }
            }
        }
        if (invalidate) {
            [cache removeAllObjects];
        }
        objc_setAssociatedObject(tableView, GGPPPhoenixTableRowCountKey, @(tableRows), OBJC_ASSOCIATION_RETAIN_NONATOMIC);

        NSInteger refRow = -1;
        BOOL refIsUser = YES;
        for (NSInteger r = 0; r < tableRows; r++) {
            NSView *live = GGPPPhoenixTableRowCell(tableView, r);
            if (!live) {
                NSDictionary *cached = cache[@(r)];
                if (refRow < 0 && cached && [cached[@"isMsg"] boolValue]) {
                    refRow = r;
                    refIsUser = [cached[@"isUser"] boolValue];
                }
                continue;
            }
            BOOL isMsg = GGPPPhoenixCellIsMessage(live);
            if (isMsg) {
                NSString *snippet = GGPPPhoenixCachedCellSnippet(live) ?: @"";
                BOOL isUser = GGPPPhoenixCachedCellIsUser(live);
                NSString *starId = GGPPPhoenixCellId(live, tableView.window, r, snippet) ?: @"";
                cache[@(r)] = @{
                    @"isMsg": @YES,
                    @"isUser": @(isUser),
                    @"snippet": snippet,
                    @"starId": starId
                };
                if (refRow < 0) {
                    refRow = r;
                    refIsUser = isUser;
                }
            } else {
                cache[@(r)] = @{ @"isMsg": @NO };
            }
        }
        if (refRow < 0) {
            refRow = 0;
            refIsUser = YES;
        }

        NSMutableArray<GGPPPhoenixNavItem *> *items = [NSMutableArray arrayWithCapacity:(NSUInteger)tableRows];
        for (NSInteger r = 0; r < tableRows; r++) {
            NSDictionary *cached = cache[@(r)];
            if (cached && ![cached[@"isMsg"] boolValue]) {
                continue;
            }
            BOOL isUser = cached ? [cached[@"isUser"] boolValue]
                                 : ((((r - refRow) & 1) == 0) ? refIsUser : !refIsUser);
            if (!showAsst && !isUser) {
                continue;
            }
            NSString *snippet = cached ? (cached[@"snippet"] ?: @"") : @"";
            NSString *starId = cached ? (cached[@"starId"] ?: @"") : @"";
            GGPPPhoenixNavItem *item = [[GGPPPhoenixNavItem alloc] init];
            item.row = r;
            item.tableView = tableView;
            item.scroller = scroller;
            item.cell = GGPPPhoenixTableRowCell(tableView, r);
            item.rowRect = [tableView rectOfRow:r];
            item.isUser = isUser;
            item.snippet = snippet;
            item.starId = starId;
            item.isStarred = (starId.length && GGPPPhoenixStarred(starId));
            [items addObject:item];
        }
        return items;
    }

    /* Tier 2 fallback: custom non-NSTableView documentView — keep cumulative
     * seen-cell history in the current chat alongside currently visible cells. */
    NSView *coordHost = doc ?: scroller;
    NSMutableDictionary<NSString *, NSDictionary *> *history = objc_getAssociatedObject(scroller, GGPPPhoenixDocHistoryKey);
    if (![history isKindOfClass:[NSMutableDictionary class]]) {
        history = [NSMutableDictionary dictionary];
        objc_setAssociatedObject(scroller, GGPPPhoenixDocHistoryKey, history, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
    NSDictionary *prevMeta = objc_getAssociatedObject(scroller, GGPPPhoenixDocMetaKey);
    CGFloat docH = coordHost.bounds.size.height;
    CGFloat prevDocH = prevMeta ? [prevMeta[@"docH"] doubleValue] : 0.0;
    NSString *firstLiveKey = nil;
    if (materializedCells.count) {
        NSView *c0 = materializedCells.firstObject;
        NSString *s0 = GGPPPhoenixCachedCellSnippet(c0);
        firstLiveKey = GGPPPhoenixCellId(c0, scroller.window, 0, s0);
    }
    if (prevDocH > 0.0 && docH + 180.0 < prevDocH) {
        [history removeAllObjects];
    } else if (materializedCells.count == 1 && firstLiveKey.length && history.count > 4 && !history[firstLiveKey]) {
        /* Likely switched to a fresh short conversation. */
        BOOL anyKnown = NO;
        for (NSInteger idx = 0; idx < (NSInteger)materializedCells.count; idx++) {
            NSView *mc = materializedCells[(NSUInteger)idx];
            NSString *k = GGPPPhoenixCellId(mc, scroller.window, idx, GGPPPhoenixCachedCellSnippet(mc));
            if (k.length && history[k]) {
                anyKnown = YES;
                break;
            }
        }
        if (!anyKnown && docH < prevDocH * 0.65) {
            [history removeAllObjects];
        }
    }
    objc_setAssociatedObject(scroller, GGPPPhoenixDocMetaKey, @{ @"docH": @(docH) }, OBJC_ASSOCIATION_RETAIN_NONATOMIC);

    NSMutableDictionary<NSString *, NSView *> *liveByKey = [NSMutableDictionary dictionary];
    NSInteger idx = 0;
    for (NSView *cell in materializedCells) {
        NSRect dr = [cell convertRect:cell.bounds toView:coordHost];
        NSString *snippet = GGPPPhoenixCachedCellSnippet(cell) ?: @"";
        BOOL isUser = GGPPPhoenixCachedCellIsUser(cell);
        NSString *starId = GGPPPhoenixCellId(cell, scroller.window, idx, snippet) ?: @"";
        NSString *key = starId.length
            ? starId
            : [NSString stringWithFormat:@"y:%.0f", round(NSMinY(dr) / 16.0) * 16.0];
        liveByKey[key] = cell;
        history[key] = @{
            @"key": key,
            @"starId": starId,
            @"snippet": snippet,
            @"isUser": @(isUser),
            @"docRect": [NSValue valueWithRect:dr],
            @"y": @(NSMinY(dr))
        };
        idx += 1;
    }
    NSArray<NSDictionary *> *sortedEntries = [history.allValues sortedArrayUsingComparator:^NSComparisonResult(NSDictionary *a, NSDictionary *b) {
        double ya = [a[@"y"] doubleValue];
        double yb = [b[@"y"] doubleValue];
        if (ya < yb) return NSOrderedAscending;
        if (ya > yb) return NSOrderedDescending;
        return NSOrderedSame;
    }];
    NSMutableArray<GGPPPhoenixNavItem *> *items = [NSMutableArray arrayWithCapacity:sortedEntries.count];
    for (NSDictionary *entry in sortedEntries) {
        BOOL isUser = [entry[@"isUser"] boolValue];
        if (!showAsst && !isUser) {
            continue;
        }
        NSString *key = entry[@"key"];
        NSString *starId = entry[@"starId"] ?: @"";
        GGPPPhoenixNavItem *item = [[GGPPPhoenixNavItem alloc] init];
        item.row = -1;
        item.tableView = nil;
        item.scroller = scroller;
        item.cell = liveByKey[key];
        item.rowRect = [entry[@"docRect"] rectValue];
        item.isUser = isUser;
        item.snippet = entry[@"snippet"] ?: @"";
        item.starId = starId;
        item.isStarred = (starId.length && GGPPPhoenixStarred(starId));
        [items addObject:item];
    }
    return items;
}

static void GGPPScrollToNavItem(GGPPPhoenixNavItem *item, BOOL flash) {
    if (!item) {
        return;
    }
    if (item.cell && item.cell.superview) {
        GGPPScrollToTranscriptCell(item.cell, flash);
        return;
    }
    NSView *scroller = item.scroller;
    NSTableView *tableView = item.tableView;
    if (tableView && item.row >= 0 && item.row < tableView.numberOfRows) {
        NSRect rr = [tableView rectOfRow:item.row];
        if ([scroller isKindOfClass:[NSScrollView class]] && !NSIsEmptyRect(rr)) {
            NSScrollView *sv = (NSScrollView *)scroller;
            NSClipView *clip = sv.contentView;
            NSView *doc = sv.documentView;
            if (clip && doc) {
                CGFloat maxY = MAX(0.0, doc.bounds.size.height - clip.bounds.size.height);
                CGFloat targetY = MIN(maxY, MAX(0.0, NSMinY(rr) - 24.0));
                [clip scrollToPoint:NSMakePoint(clip.bounds.origin.x, targetY)];
                [sv reflectScrolledClipView:clip];
            } else {
                [tableView scrollRowToVisible:item.row];
            }
        } else {
            [tableView scrollRowToVisible:item.row];
        }
        __weak NSTableView *weakTV = tableView;
        __weak NSView *weakScroller = scroller;
        NSInteger targetRow = item.row;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.16 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            NSTableView *tv = weakTV;
            NSView *s = weakScroller;
            if (tv && targetRow >= 0 && targetRow < tv.numberOfRows) {
                NSView *cell = GGPPPhoenixTableRowCell(tv, targetRow);
                if (cell) {
                    GGPPScrollToTranscriptCell(cell, flash);
                }
            }
            if (s) {
                GGPPPhoenixScheduleScrollRescan(s, YES);
            }
        });
        return;
    }
    if ([scroller isKindOfClass:[NSScrollView class]] && !NSIsEmptyRect(item.rowRect)) {
        NSScrollView *sv = (NSScrollView *)scroller;
        NSClipView *clip = sv.contentView;
        NSView *doc = sv.documentView;
        if (clip && doc) {
            CGFloat maxY = MAX(0.0, doc.bounds.size.height - clip.bounds.size.height);
            CGFloat targetY = MIN(maxY, MAX(0.0, NSMinY(item.rowRect) - 24.0));
            [clip scrollToPoint:NSMakePoint(clip.bounds.origin.x, targetY)];
            [sv reflectScrolledClipView:clip];
            GGPPPhoenixScheduleScrollRescan(scroller, YES);
        }
    }
}

static NSInteger GGPPPhoenixComputeActiveNavIndex(NSView *scroller, NSArray<GGPPPhoenixNavItem *> *items) {
    NSInteger needed = (NSInteger)items.count;
    if (needed <= 0) {
        return -1;
    }
    NSTableView *tv = items.firstObject.tableView;
    if (tv) {
        NSRect visRect = tv.visibleRect;
        CGFloat readY = tv.isFlipped
            ? (visRect.origin.y + visRect.size.height * 0.30)
            : (visRect.origin.y + visRect.size.height * 0.70);
        NSInteger currentIdx = -1;
        CGFloat bestDist = CGFLOAT_MAX;
        for (NSInteger i = 0; i < needed; i++) {
            NSRect rr = items[(NSUInteger)i].rowRect;
            if (readY >= NSMinY(rr) && readY <= NSMaxY(rr)) {
                return i;
            }
            CGFloat d = fabs(NSMidY(rr) - readY);
            if (d < bestDist) {
                bestDist = d;
                currentIdx = i;
            }
        }
        return currentIdx;
    }
    NSScrollView *sv = [scroller isKindOfClass:[NSScrollView class]] ? (NSScrollView *)scroller : nil;
    NSRect clipBounds = sv ? sv.contentView.bounds : scroller.bounds;
    BOOL docFlipped = sv && sv.documentView ? sv.documentView.isFlipped : scroller.isFlipped;
    CGFloat docReadY = docFlipped
        ? (clipBounds.origin.y + clipBounds.size.height * 0.30)
        : (clipBounds.origin.y + clipBounds.size.height * 0.70);
    CGFloat scrollerReadY = scroller.isFlipped
        ? (scroller.bounds.size.height * 0.30)
        : (scroller.bounds.size.height * 0.70);
    NSInteger currentIdx = -1;
    CGFloat bestDist = CGFLOAT_MAX;
    for (NSInteger i = 0; i < needed; i++) {
        GGPPPhoenixNavItem *item = items[(NSUInteger)i];
        NSView *cell = item.cell;
        if (cell && cell.superview) {
            NSRect sr = [cell convertRect:cell.bounds toView:scroller];
            if (scrollerReadY >= NSMinY(sr) && scrollerReadY <= NSMaxY(sr)) {
                return i;
            }
            CGFloat d = fabs(NSMidY(sr) - scrollerReadY);
            if (d < bestDist) {
                bestDist = d;
                currentIdx = i;
            }
        } else if (!NSIsEmptyRect(item.rowRect)) {
            NSRect rr = item.rowRect;
            if (docReadY >= NSMinY(rr) && docReadY <= NSMaxY(rr)) {
                return i;
            }
            CGFloat d = fabs(NSMidY(rr) - docReadY);
            if (d < bestDist) {
                bestDist = d;
                currentIdx = i;
            }
        }
    }
    return currentIdx;
}

static NSColor *GGPPPhoenixTickTint(GGPPPhoenixNavItem *item, BOOL current) {
    if (item.isStarred) {
        return [NSColor colorWithSRGBRed:0.96 green:0.62 blue:0.04 alpha:1.0];
    }
    if (current) {
        return [NSColor colorWithSRGBRed:0.54 green:0.71 blue:0.97 alpha:1.0];
    }
    return [[NSColor labelColor] colorWithAlphaComponent:(item.isUser ? 0.48 : 0.35)];
}

static void GGPPPhoenixSyncActiveTickOnScroller(NSView *scroller) {
    GGPPPhoenixRailView *rail = objc_getAssociatedObject(scroller, GGPPPhoenixRailKey);
    if (![rail isKindOfClass:[GGPPPhoenixRailView class]] || rail.hidden) {
        return;
    }
    NSArray<GGPPPhoenixNavItem *> *items = objc_getAssociatedObject(rail, GGPPPhoenixRailItemsKey);
    if (items.count < 2 || rail.subviews.count != items.count) {
        return;
    }
    NSInteger currentIdx = GGPPPhoenixComputeActiveNavIndex(scroller, items);
    NSNumber *prevNum = objc_getAssociatedObject(rail, GGPPPhoenixLastActiveIdxKey);
    NSInteger prevIdx = prevNum ? prevNum.integerValue : -1;
    if (currentIdx == prevIdx) {
        return;
    }
    objc_setAssociatedObject(rail, GGPPPhoenixLastActiveIdxKey, @(currentIdx), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    NSRect bounds = rail.bounds;
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    NSInteger indices[2] = { prevIdx, currentIdx };
    for (NSInteger k = 0; k < 2; k++) {
        NSInteger idx = indices[k];
        if (idx < 0 || idx >= (NSInteger)items.count) {
            continue;
        }
        NSView *tick = rail.subviews[(NSUInteger)idx];
        GGPPPhoenixNavItem *item = items[(NSUInteger)idx];
        BOOL cur = (idx == currentIdx);
        tick.layer.backgroundColor = GGPPPhoenixTickTint(item, cur).CGColor;
        CGFloat tickW = item.isStarred ? 13.0 : (cur ? 15.0 : (item.isUser ? 7.0 : 11.0));
        NSRect f = tick.frame;
        f.size.width = tickW;
        f.origin.x = MAX(0.0, bounds.size.width - tickW);
        tick.frame = f;
    }
    [CATransaction commit];
}

static void GGPPPhoenixLayoutTicks(GGPPPhoenixRailView *rail, NSView *scroller, NSArray<GGPPPhoenixNavItem *> *items) {
    NSArray<NSView *> *existing = [rail.subviews copy];
    NSInteger needed = (NSInteger)items.count;
    NSInteger currentIdx = GGPPPhoenixComputeActiveNavIndex(scroller, items);
    objc_setAssociatedObject(rail, GGPPPhoenixLastActiveIdxKey, @(currentIdx), OBJC_ASSOCIATION_RETAIN_NONATOMIC);

    for (NSInteger i = 0; i < needed; i++) {
        NSButton *tick = nil;
        if (i < (NSInteger)existing.count && [existing[i] isKindOfClass:[NSButton class]]) {
            tick = (NSButton *)existing[i];
        } else {
            tick = [[NSButton alloc] initWithFrame:NSZeroRect];
            tick.identifier = @"GGPP.Phoenix.Tick";
            tick.bordered = NO;
            tick.buttonType = NSButtonTypeMomentaryChange;
            tick.bezelStyle = NSBezelStyleShadowlessSquare;
            tick.focusRingType = NSFocusRingTypeNone;
            tick.title = @"";
            tick.wantsLayer = YES;
            tick.layer.cornerRadius = 1.25;
            tick.target = [GGPPPhoenixBridge shared];
            tick.action = @selector(appkitTick:);
            [rail addSubview:tick];
        }
        GGPPPhoenixNavItem *item = items[(NSUInteger)i];
        objc_setAssociatedObject(tick, GGPPPhoenixTickItemKey, item, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        objc_setAssociatedObject(tick, GGPPPhoenixTickCellKey, item.cell, OBJC_ASSOCIATION_ASSIGN);
        tick.toolTip = item.snippet.length
            ? item.snippet
            : [NSString stringWithFormat:@"%@ #%ld", item.isUser ? @"You" : @"Gemini", (long)(i + 1)];
        BOOL current = (i == currentIdx);
        tick.layer.backgroundColor = GGPPPhoenixTickTint(item, current).CGColor;
        tick.layer.borderWidth = 0.0;
        tick.layer.borderColor = nil;
        tick.hidden = NO;
    }
    NSInteger extra = (NSInteger)rail.subviews.count;
    for (NSInteger i = extra - 1; i >= needed; i--) {
        [rail.subviews[i] removeFromSuperview];
    }
    NSRect bounds = rail.bounds;
    NSInteger n = needed;
    if (n <= 0 || bounds.size.height < 4.0) {
        return;
    }
    CGFloat availH = MAX(16.0, bounds.size.height - 16.0);
    CGFloat step = (n > 1) ? MIN(10.0, availH / (CGFloat)(n - 1)) : 10.0;
    CGFloat totalH = (CGFloat)MAX(0, n - 1) * step;
    CGFloat startY = round((bounds.size.height - totalH) / 2.0);
    for (NSInteger i = 0; i < n; i++) {
        NSView *tick = rail.subviews[(NSUInteger)i];
        GGPPPhoenixNavItem *item = items[(NSUInteger)i];
        BOOL starred = item.isStarred;
        BOOL current = (i == currentIdx);
        CGFloat tickW = starred ? 13.0 : (current ? 15.0 : (item.isUser ? 7.0 : 11.0));
        CGFloat tickH = (step < 4.0) ? 1.5 : ((starred || current) ? 2.5 : 2.0);
        CGFloat y = startY + (CGFloat)i * step;
        CGFloat x = MAX(0.0, bounds.size.width - tickW);
        tick.frame = NSMakeRect(x, round(y), tickW, tickH);
    }
}

static GGPPPhoenixRailView *GGPPPhoenixEnsureRail(NSView *scroller) {
    GGPPPhoenixRailView *rail = objc_getAssociatedObject(scroller, GGPPPhoenixRailKey);
    if (![rail isKindOfClass:[GGPPPhoenixRailView class]]) {
        rail = [[GGPPPhoenixRailView alloc] initWithFrame:GGPPPhoenixRailFrame(scroller)];
        rail.identifier = @"GGPP.Phoenix.Rail";
        rail.wantsLayer = YES;
        rail.layer.backgroundColor = NSColor.clearColor.CGColor;
        objc_setAssociatedObject(scroller, GGPPPhoenixRailKey, rail, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
    rail.frame = GGPPPhoenixRailFrame(scroller);
    if (rail.superview != scroller) {
        [scroller addSubview:rail positioned:NSWindowAbove relativeTo:nil];
    } else {
        [scroller addSubview:rail positioned:NSWindowAbove relativeTo:nil];
    }
    return rail;
}

static void GGPPPhoenixRemoveOverlaysOnScroller(NSView *scroller) {
    NSArray *scrollObs = objc_getAssociatedObject(scroller, GGPPPhoenixScrollObsKey);
    if ([scrollObs isKindOfClass:[NSArray class]]) {
        for (id tok in scrollObs) {
            [[NSNotificationCenter defaultCenter] removeObserver:tok];
        }
    }
    objc_setAssociatedObject(scroller, GGPPPhoenixScrollObsKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    objc_setAssociatedObject(scroller, GGPPPhoenixStarButtonsKey, nil, OBJC_ASSOCIATION_COPY_NONATOMIC);
    objc_setAssociatedObject(scroller, GGPPPhoenixScrollRescanKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    objc_setAssociatedObject(scroller, GGPPPhoenixDocHistoryKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    objc_setAssociatedObject(scroller, GGPPPhoenixDocMetaKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    GGPPPhoenixRailView *rail = objc_getAssociatedObject(scroller, GGPPPhoenixRailKey);
    [rail removeFromSuperview];
    objc_setAssociatedObject(scroller, GGPPPhoenixRailKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    GGPPPhoenixStarsView *host = objc_getAssociatedObject(scroller, GGPPPhoenixStarsHostKey);
    [host removeFromSuperview];
    objc_setAssociatedObject(scroller, GGPPPhoenixStarsHostKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    GGPPPhoenixWalk(scroller, 0, 24, ^(NSView *view, NSString *name) {
        if (!GGPPPhoenixClassLooksRow(name)) {
            return;
        }
        NSView *star = objc_getAssociatedObject(view, GGPPPhoenixStarKey);
        [star removeFromSuperview];
        objc_setAssociatedObject(view, GGPPPhoenixStarKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    });
    for (NSView *container in @[ scroller, scroller.superview ?: scroller ]) {
        for (NSView *sub in [container.subviews copy]) {
            if ([sub.identifier hasPrefix:@"GGPP.Phoenix"]) {
                [sub removeFromSuperview];
            }
        }
    }
}

static void GGPPPhoenixRemoveAllOverlays(void) {
    NSArray<NSView *> *views = GGPPFindViews(^BOOL(NSView *view) {
        NSString *name = NSStringFromClass(view.class);
        return [name containsString:@"BottomAnchoredScrollView"] ||
               [name containsString:@"HostingScrollView"] ||
               [view.identifier hasPrefix:@"GGPP.Phoenix"];
    });
    for (NSView *view in views) {
        NSString *name = NSStringFromClass(view.class);
        if ([name containsString:@"BottomAnchoredScrollView"] ||
            [name containsString:@"HostingScrollView"]) {
            GGPPPhoenixRemoveOverlaysOnScroller(view);
        } else if ([view.identifier hasPrefix:@"GGPP.Phoenix"]) {
            [view removeFromSuperview];
        }
    }
}

static BOOL GGPPPhoenixSkipSidebarBranch(NSView *view) {
    if (!view) {
        return YES;
    }
    NSSize size = view.bounds.size;
    if (size.width >= 160.0 && size.width <= 320.0 && size.height >= 400.0) {
        NSRect win = [view convertRect:view.bounds toView:nil];
        if (win.origin.x <= 40.0) {
            return YES;
        }
    }
    NSString *ident = view.identifier ?: @"";
    return [ident hasPrefix:@"sidebar.conversation"];
}

static NSView * __attribute__((unused)) GGPPPhoenixEnclosingScroller(NSView *view) {
    for (NSView *current = view; current; current = current.superview) {
        NSString *name = NSStringFromClass(current.class);
        if ([name containsString:@"RichInput"] ||
            [name containsString:@"RichTextScrollView"]) {
            return nil;
        }
        BOOL scroll = [current isKindOfClass:[NSScrollView class]] ||
                      [name containsString:@"BottomAnchoredScrollView"] ||
                      [name containsString:@"HostingScrollView"];
        if (!scroll) {
            continue;
        }
        if ([name containsString:@"PlatformContainer"] ||
            [name containsString:@"PlatformGroupContainer"]) {
            continue;
        }
        NSRect win = [current convertRect:current.bounds toView:nil];
        if (win.origin.x <= 180.0 && current.bounds.size.width <= 360.0) {
            continue;
        }
        if (current.bounds.size.width < 300.0 || current.bounds.size.height < 80.0) {
            continue;
        }
        if (GGPPPhoenixIsFullWindowScroller(current)) {
            continue;
        }
        return current;
    }
    return nil;
}

static NSArray<NSView *> *GGPPPhoenixFindTranscriptScrollers(void) {
    NSMutableArray<NSView *> *found = [NSMutableArray array];
    NSMutableSet<NSValue *> *seen = [NSMutableSet set];
    for (NSWindow *window in GGPPGeminiWindows()) {
        for (NSView *scroller in GGPPFindBottomAnchoredScrollers(window)) {
            NSValue *key = [NSValue valueWithNonretainedObject:scroller];
            if ([seen containsObject:key]) {
                continue;
            }
            [seen addObject:key];
            [found addObject:scroller];
        }
    }
    return found;
}

static NSView *GGPPPhoenixStarOverlayHost(NSView *scroller) {
    return scroller.superview ?: scroller;
}

static void GGPPPhoenixApplyAppKit(BOOL navigator, BOOL stars);

static NSRect GGPPPhoenixStarClipRect(NSView *scroller, NSView *starHost) {
    NSRect clipRect = [scroller convertRect:scroller.bounds toView:starHost];
    if (clipRect.size.height > 180.0) {
        CGFloat topMargin = 56.0;
        CGFloat botMargin = 110.0;
        if (starHost.isFlipped) {
            clipRect.origin.y += topMargin;
        } else {
            clipRect.origin.y += botMargin;
        }
        clipRect.size.height = MAX(0.0, clipRect.size.height - topMargin - botMargin);
    }
    return clipRect;
}

static void GGPPPhoenixSyncStarFramesOnScroller(NSView *scroller) {
    if (!scroller || !scroller.window || GGPPPhoenixIsFullWindowScroller(scroller)) {
        return;
    }
    GGPPPhoenixSyncActiveTickOnScroller(scroller);
    NSArray<GGPPPhoenixStarButton *> *tracked = objc_getAssociatedObject(scroller, GGPPPhoenixStarButtonsKey);
    if (!tracked.count) {
        return;
    }
    BOOL starsOn = GGPPEffectiveOn(GGPPPatchNamed(@"messageStars"));
    NSView *starHost = GGPPPhoenixStarOverlayHost(scroller);
    NSRect clipRect = GGPPPhoenixStarClipRect(scroller, starHost);
    NSMutableArray<NSValue *> *placedStarRects = [NSMutableArray array];
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    for (GGPPPhoenixStarButton *star in tracked) {
        if (![star isKindOfClass:[GGPPPhoenixStarButton class]]) {
            continue;
        }
        NSView *cell = star.transcriptCell;
        if (!starsOn || !cell || !cell.superview || !cell.window || cell.hidden || cell.alphaValue < 0.05) {
            star.hidden = YES;
            star.alphaValue = 0.0;
            continue;
        }
        NSRect localRect = star.cachedLocalRect;
        if (NSIsEmptyRect(localRect) || !NSEqualSizes(cell.bounds.size, star.cachedCellSize)) {
            localRect = GGPPPhoenixStarFrame(cell);
            star.cachedLocalRect = localRect;
            star.cachedCellSize = cell.bounds.size;
        }
        NSRect sf = [cell convertRect:localRect toView:starHost];
        BOOL dupY = NO;
        for (NSValue *prevVal in placedStarRects) {
            if (fabs(NSMidY(sf) - NSMidY(prevVal.rectValue)) < 16.0) {
                dupY = YES;
                break;
            }
        }
        BOOL inView = !NSIsEmptyRect(sf) && NSIntersectsRect(sf, clipRect) && !dupY;
        if (inView) {
            [placedStarRects addObject:[NSValue valueWithRect:sf]];
        }
        if (star.superview != starHost) {
            [star removeFromSuperview];
            [starHost addSubview:star positioned:NSWindowAbove relativeTo:nil];
        }
        star.frame = sf;
        star.hidden = !inView;
        star.alphaValue = inView ? 1.0 : 0.0;
    }
    [CATransaction commit];
}

static void GGPPPhoenixScheduleScrollRescan(NSView *scroller, BOOL immediate) {
    if (!scroller || !scroller.window) {
        return;
    }
    __weak NSView *weakScroller = scroller;
    if (immediate) {
        dispatch_async(dispatch_get_main_queue(), ^{
            NSView *s = weakScroller;
            if (!s || !s.window) {
                return;
            }
            BOOL nav = GGPPEffectiveOn(GGPPPatchNamed(@"betterNavigator"));
            BOOL starsOn = GGPPEffectiveOn(GGPPPatchNamed(@"messageStars"));
            if (!nav && !starsOn) {
                return;
            }
            GGPPBeginWorkBudget();
            GGPPPhoenixApplyAppKit(nav, starsOn);
        });
        return;
    }
    if ([objc_getAssociatedObject(scroller, GGPPPhoenixScrollRescanKey) boolValue]) {
        return;
    }
    objc_setAssociatedObject(scroller, GGPPPhoenixScrollRescanKey, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.10 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        NSView *s = weakScroller;
        if (!s) {
            return;
        }
        objc_setAssociatedObject(s, GGPPPhoenixScrollRescanKey, @NO, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        if (!s.window) {
            return;
        }
        BOOL nav = GGPPEffectiveOn(GGPPPatchNamed(@"betterNavigator"));
        BOOL starsOn = GGPPEffectiveOn(GGPPPatchNamed(@"messageStars"));
        if (!nav && !starsOn) {
            return;
        }
        GGPPBeginWorkBudget();
        GGPPPhoenixApplyAppKit(nav, starsOn);
    });
}

static void GGPPPhoenixScheduleFastScrollAttach(NSView *scroller) {
    if (!scroller || !scroller.window || GGPPPhoenixIsFullWindowScroller(scroller)) {
        return;
    }
    if ([objc_getAssociatedObject(scroller, GGPPPhoenixScrollFastAttachKey) boolValue]) {
        return;
    }
    objc_setAssociatedObject(scroller, GGPPPhoenixScrollFastAttachKey, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    __weak NSView *weakScroller = scroller;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.18 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        NSView *s = weakScroller;
        if (!s) {
            return;
        }
        objc_setAssociatedObject(s, GGPPPhoenixScrollFastAttachKey, @NO, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        if (!s.window || GGPPPhoenixIsFullWindowScroller(s)) {
            return;
        }
        if (!GGPPEffectiveOn(GGPPPatchNamed(@"messageStars"))) {
            return;
        }
        NSArray<NSView *> *cells = GGPPPhoenixMessageCells(s);
        BOOL hasMissing = NO;
        for (NSView *cell in cells) {
            if (![objc_getAssociatedObject(cell, GGPPPhoenixStarKey) isKindOfClass:[GGPPPhoenixStarButton class]]) {
                hasMissing = YES;
                break;
            }
        }
        if (!hasMissing) {
            return;
        }
        NSView *starHost = GGPPPhoenixStarOverlayHost(s);
        starHost.clipsToBounds = NO;
        if (starHost.layer) {
            starHost.layer.masksToBounds = NO;
        }
        NSString *chatId = GGPPPhoenixAppKitChatId(s.window);
        NSMutableArray<GGPPPhoenixStarButton *> *tracked = [NSMutableArray arrayWithCapacity:cells.count];
        NSInteger index = 0;
        for (NSView *cell in cells) {
            GGPPPhoenixStarButton *star = objc_getAssociatedObject(cell, GGPPPhoenixStarKey);
            if (![star isKindOfClass:[GGPPPhoenixStarButton class]]) {
                NSString *snippet = GGPPPhoenixCachedCellSnippet(cell);
                NSString *ident = GGPPPhoenixCellId(cell, s.window, index, snippet);
                star = GGPPPhoenixEnsureStar(starHost, cell, ident, chatId);
            }
            if ([star isKindOfClass:[GGPPPhoenixStarButton class]]) {
                [tracked addObject:star];
            }
            index += 1;
        }
        objc_setAssociatedObject(s, GGPPPhoenixStarButtonsKey, tracked, OBJC_ASSOCIATION_COPY_NONATOMIC);
        GGPPPhoenixSyncStarFramesOnScroller(s);
    });
}

static void GGPPPhoenixScheduleScrollSettle(NSView *scroller) {
    if (!scroller || !scroller.window) {
        return;
    }
    NSUInteger nextSeq = [objc_getAssociatedObject(scroller, GGPPPhoenixScrollSettleSeqKey) unsignedIntegerValue] + 1;
    objc_setAssociatedObject(scroller, GGPPPhoenixScrollSettleSeqKey, @(nextSeq), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    __weak NSView *weakScroller = scroller;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.28 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        NSView *s = weakScroller;
        if (!s || !s.window) {
            return;
        }
        NSUInteger curSeq = [objc_getAssociatedObject(s, GGPPPhoenixScrollSettleSeqKey) unsignedIntegerValue];
        if (curSeq != nextSeq) {
            return;
        }
        GGPPPhoenixScheduleScrollRescan(s, YES);
    });
}

static void GGPPPhoenixEnsureScrollObservers(NSView *scroller) {
    if (!scroller || objc_getAssociatedObject(scroller, GGPPPhoenixScrollObsKey)) {
        return;
    }
    NSMutableArray *tokens = [NSMutableArray array];
    NSNotificationCenter *nc = [NSNotificationCenter defaultCenter];
    __weak NSView *weakScroller = scroller;

    scroller.postsFrameChangedNotifications = YES;
    [tokens addObject:[nc addObserverForName:NSViewFrameDidChangeNotification
                                      object:scroller
                                       queue:nil
                                  usingBlock:^(__unused NSNotification *note) {
        NSView *s = weakScroller;
        if (s) {
            GGPPPhoenixSyncStarFramesOnScroller(s);
        }
    }]];

    if ([scroller isKindOfClass:[NSScrollView class]]) {
        NSScrollView *sv = (NSScrollView *)scroller;
        NSClipView *clip = sv.contentView;
        if ([clip isKindOfClass:[NSClipView class]]) {
            clip.postsBoundsChangedNotifications = YES;
            [tokens addObject:[nc addObserverForName:NSViewBoundsDidChangeNotification
                                              object:clip
                                               queue:nil
                                          usingBlock:^(__unused NSNotification *note) {
                NSView *s = weakScroller;
                if (s) {
                    GGPPNoteScrollActivity();
                    GGPPPhoenixSyncStarFramesOnScroller(s);
                    GGPPPhoenixScheduleFastScrollAttach(s);
                    GGPPPhoenixScheduleScrollSettle(s);
                }
            }]];
        }
        [tokens addObject:[nc addObserverForName:NSScrollViewWillStartLiveScrollNotification
                                          object:sv
                                           queue:nil
                                      usingBlock:^(__unused NSNotification *note) {
            GGPPNoteScrollActivity();
        }]];
        [tokens addObject:[nc addObserverForName:NSScrollViewDidLiveScrollNotification
                                          object:sv
                                           queue:nil
                                      usingBlock:^(__unused NSNotification *note) {
            NSView *s = weakScroller;
            if (s) {
                GGPPNoteScrollActivity();
                GGPPPhoenixSyncStarFramesOnScroller(s);
                GGPPPhoenixScheduleFastScrollAttach(s);
                GGPPPhoenixScheduleScrollSettle(s);
            }
        }]];
        [tokens addObject:[nc addObserverForName:NSScrollViewDidEndLiveScrollNotification
                                          object:sv
                                           queue:nil
                                      usingBlock:^(__unused NSNotification *note) {
            NSView *s = weakScroller;
            if (s) {
                GGPPPhoenixSyncStarFramesOnScroller(s);
                GGPPPhoenixScheduleScrollRescan(s, YES);
            }
        }]];
    }
    objc_setAssociatedObject(scroller, GGPPPhoenixScrollObsKey, tokens, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
}

static BOOL GGPPPhoenixSkipGhostBranch(NSView *view) {
    if (!view) {
        return YES;
    }
    NSString *name = NSStringFromClass(view.class);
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
           [name containsString:@"_NSText"] ||
           [name containsString:@"Titlebar"];
}

static NSRect GGPPPhoenixWindowRect(NSView *view) {
    if (!view) {
        return NSZeroRect;
    }
    NSRect converted = [view convertRect:view.bounds toView:nil];
    NSWindow *window = view.window;
    NSString *name = NSStringFromClass(view.class);
    BOOL remote = [name containsString:@"RemoteView"];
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
    for (NSView *parent = view.superview; parent; parent = parent.superview) {
        NSRect ancestor = [parent convertRect:parent.bounds toView:nil];
        if (ancestor.origin.x > 1.0 || ancestor.origin.y > 1.0) {
            NSRect inParent = [view convertRect:view.bounds toView:parent];
            NSRect walked = [parent convertRect:inParent toView:nil];
            if (walked.origin.x > 1.0 || walked.origin.y > 1.0) {
                return walked;
            }
        }
    }
    NSRect acc = view.frame;
    for (NSView *parent = view.superview; parent; parent = parent.superview) {
        acc.origin.x += parent.frame.origin.x - parent.bounds.origin.x;
        acc.origin.y += parent.frame.origin.y - parent.bounds.origin.y;
    }
    if (acc.origin.x > 1.0 || acc.origin.y > 1.0) {
        return acc;
    }
    return converted;
}

static void GGPPPhoenixLogGhostAncestors(NSView *view) {
    static NSInteger logs;
    if (logs >= 6 || !view) {
        return;
    }
    logs += 1;
    NSMutableArray<NSString *> *parts = [NSMutableArray array];
    NSView *current = view;
    for (NSInteger hop = 0; hop < 8 && current; hop++, current = current.superview) {
        [parts addObject:[NSString stringWithFormat:@"%@%@",
                          NSStringFromClass(current.class),
                          NSStringFromSize(current.bounds.size)]];
    }
    GGPPLog(@"phoenix ghostAnc ident=%@ chain=%@",
            view.identifier ?: @"",
            [parts componentsJoinedByString:@" -> "]);
}

static BOOL GGPPPhoenixLooksComposerChrome(NSView *view) {
    if (!view || [view.identifier hasPrefix:@"GGPP."]) {
        return NO;
    }
    NSString *name = NSStringFromClass(view.class);
    if ([name containsString:@"RichNSTextView"] ||
        [name containsString:@"RichInput"] ||
        [name containsString:@"RichTextScrollView"] ||
        [name containsString:@"ChatInput"]) {
        return YES;
    }
    NSWindow *window = view.window;
    if (!window) {
        return NO;
    }
    NSSize size = view.bounds.size;
    NSRect win = GGPPPhoenixWindowRect(view);
    if (NSMinX(win) < 232.0 ||
        NSMinY(win) >= window.frame.size.height - 90.0) {
        return NO;
    }
    if (size.width < 280.0 || size.width > 1400.0 ||
        size.height < 16.0 || size.height > 360.0) {
        return NO;
    }
    return [name containsString:@"NSGlassEffectView"] ||
           [name containsString:@"NSHostingView"] ||
           [name containsString:@"NSCoreHostingView"];
}

static BOOL GGPPPhoenixLooksComposerControl(NSString *ident, NSString *label) {
    NSString *idText = ident ?: @"";
    NSString *text = label ?: @"";
    if ([idText containsString:@"mic_button"] ||
        [idText containsString:@"stc_button"] ||
        [idText containsString:@"send-button"] ||
        [idText containsString:@"send_button"] ||
        [idText containsString:@"folder"]) {
        return YES;
    }
    return GGPPLabelInList(text, @[
        @"Share screen",
        @"Share Screen",
        @"共享屏幕",
        @"Folders",
        @"文件夹",
        @"Send",
        @"发送",
        @"Use microphone",
        @"使用麦克风"
    ]);
}

static BOOL GGPPPhoenixRejectGhostPunchHost(NSView *view, NSWindow *window) {
    if (!view) {
        return YES;
    }
    NSString *name = NSStringFromClass(view.class);
    if (GGPPViewIsComposerBranch(view) ||
        GGPPViewContainsComposer(view) ||
        GGPPPhoenixLooksComposerChrome(view)) {
        return YES;
    }
    if ([name containsString:@"NSHostingView"] ||
        [name containsString:@"NSCoreHostingView"] ||
        [name containsString:@"NSGlassEffectView"]) {
        return YES;
    }
    if ([name containsString:@"NSToolbarItemViewer"] ||
        [name containsString:@"NSTitlebar"] ||
        [name containsString:@"NSToolbar"] ||
        [name containsString:@"NSThemeFrame"] ||
        [name containsString:@"NSNextStepFrame"]) {
        return YES;
    }
    NSSize size = view.bounds.size;
    NSRect hostWin = GGPPPhoenixWindowRect(view);
    CGFloat windowH = window.frame.size.height;
    /* 96–120×36–48 titlebar _NSGraphicsView is the share pill. */
    if (window &&
        NSMaxY(hostWin) >= windowH - 90.0 &&
        size.height >= 24.0 && size.height <= 48.0 &&
        size.width >= 96.0 && size.width <= 120.0 &&
        [name containsString:@"_NSGraphicsView"]) {
        return YES;
    }
    /* Window titlebar 24–48pt / windowH-90 band: punching greys share. */
    if (window &&
        NSMaxY(hostWin) >= windowH - 90.0 &&
        NSMinY(hostWin) >= windowH - 90.0 &&
        size.height >= 24.0 && size.height <= 48.0 &&
        size.width >= 96.0) {
        return YES;
    }
    /* Do not even-odd-mask 1028×900 immersive canvases, wide hosts, or
     * composer glass 280–1400 × 40–360 in the bottom content column. */
    if (size.width > 900.0 ||
        (size.height > 280.0 && ![name containsString:@"_NSGraphicsView"])) {
        return YES;
    }
    if (window &&
        NSMinX(hostWin) >= 232.0 &&
        NSMinY(hostWin) < windowH - 90.0 &&
        NSMaxY(hostWin) <= 360.0 &&
        size.width >= 280.0 && size.width <= 1400.0 &&
        size.height >= 40.0 && size.height <= 360.0) {
        return YES;
    }
    return NO;
}

static NSView *GGPPPhoenixFindGhostPunchHost(NSView *leaf, NSRect leafWin) {
    if (!leaf ||
        GGPPViewIsComposerBranch(leaf) ||
        GGPPViewContainsComposer(leaf) ||
        GGPPPhoenixLooksComposerChrome(leaf)) {
        return nil;
    }
    NSWindow *window = leaf.window;
    NSView *best = nil;
    NSView *current = leaf;
    (void)leafWin;
    for (NSInteger hop = 0; hop < 8 && current; hop++, current = current.superview) {
        NSString *name = NSStringFromClass(current.class);
        if (GGPPViewIsComposerBranch(current) ||
            GGPPViewContainsComposer(current) ||
            GGPPPhoenixLooksComposerChrome(current)) {
            return nil;
        }
        if ([name containsString:@"BottomAnchoredListCell"] ||
            [name containsString:@"NSTableRowView"] ||
            [name containsString:@"ScrollView"] ||
            [name containsString:@"ClipView"]) {
            continue;
        }
        NSSize size = current.bounds.size;
        if (size.height < 8.0 || size.width < 8.0) {
            continue;
        }
        if (size.width > 900.0) {
            continue;
        }
        /* Tall transcript/canvas cells still paint 28pt thumbs. Allow
         * _NSGraphicsView of any height so small even-odd holes can
         * erase those glyphs. Never punch width>900 or composer glass. */
        if (size.height > 280.0 && ![name containsString:@"_NSGraphicsView"]) {
            continue;
        }
        if (![name containsString:@"_NSGraphicsView"]) {
            continue;
        }
        if (GGPPPhoenixRejectGhostPunchHost(current, window)) {
            continue;
        }
        best = current;
        if (current != leaf && size.height <= 80.0) {
            return current;
        }
        if (current != leaf && [name containsString:@"_NSGraphicsView"]) {
            return current;
        }
    }
    return best;
}

static void GGPPPhoenixPunchGhostHost(NSView *view, NSRect win) {
    if (!view ||
        GGPPViewIsComposerBranch(view) ||
        GGPPViewContainsComposer(view) ||
        GGPPPhoenixLooksComposerChrome(view)) {
        return;
    }
    NSView *host = GGPPPhoenixFindGhostPunchHost(view, win);
    if (!host) {
        host = GGPPFindCellGraphicsHost(view);
    }
    if (!host ||
        GGPPViewIsComposerBranch(host) ||
        GGPPViewContainsComposer(host) ||
        GGPPPhoenixLooksComposerChrome(host) ||
        GGPPPhoenixRejectGhostPunchHost(host, view.window ?: host.window)) {
        return;
    }
    NSMutableArray<NSValue *> *holes = [NSMutableArray array];
    NSRect ghostHole = NSInsetRect([host convertRect:view.bounds fromView:view], -4.0, -4.0);
    [holes addObject:[NSValue valueWithRect:ghostHole]];
    NSView *parent = view.superview;
    if (parent) {
        NSRect leafInParent = [parent convertRect:view.bounds fromView:view];
        for (NSView *sib in parent.subviews) {
            NSString *name = NSStringFromClass(sib.class);
            if (![name containsString:@"FocusRingView"]) {
                continue;
            }
            if (!NSIntersectsRect(sib.frame, NSInsetRect(leafInParent, -8.0, -8.0))) {
                continue;
            }
            NSRect ringHole = NSInsetRect([host convertRect:sib.bounds fromView:sib], -4.0, -4.0);
            [holes addObject:[NSValue valueWithRect:ringHole]];
        }
    }
    NSWindow *window = view.window ?: host.window;
    NSSize hostSize = host.bounds.size;
    if (window &&
        hostSize.width >= 500.0 && hostSize.width <= 900.0 &&
        hostSize.height >= 80.0 && hostSize.height <= 280.0) {
        NSRect hostWin = [host convertRect:host.bounds toView:nil];
        if (NSMaxY(hostWin) >= window.frame.size.height - 160.0 &&
            NSMaxY(hostWin) < window.frame.size.height - 90.0 &&
            NSMinX(hostWin) >= 232.0 &&
            NSMaxY(win) >= window.frame.size.height - 160.0) {
            /* Transcript cell header only. Never the titlebar share pill. */
            NSRect ghostStripWin = NSMakeRect(NSMinX(hostWin) + 12.0,
                                              NSMaxY(hostWin) - 52.0,
                                              176.0,
                                              44.0);
            [holes addObject:[NSValue valueWithRect:[host convertRect:ghostStripWin fromView:nil]]];
        }
    }
    GGPPPunchHolesInHost(host, holes);
    static NSInteger punchLogs;
    if (punchLogs < 8) {
        punchLogs += 1;
        GGPPLog(@"phoenix ghostPunch host=%@ hole=%@",
                NSStringFromClass(host.class),
                NSStringFromRect(ghostHole));
    }
}

static void GGPPPhoenixHideGhostChain(NSView *view, NSString *ident, NSString *label, NSRect win) {
    static NSInteger hideLogs;
    if (!view ||
        GGPPViewIsComposerBranch(view) ||
        GGPPViewContainsComposer(view) ||
        GGPPPhoenixLooksComposerChrome(view) ||
        GGPPPhoenixLooksComposerControl(ident, label)) {
        return;
    }
    GGPPPhoenixLogGhostAncestors(view);
    GGPPHideView(view);
    if (hideLogs < 16) {
        hideLogs += 1;
        GGPPLog(@"phoenix ghostHide ident=%@ labels=%@ frame=%@",
                ident ?: @"",
                label ?: @"",
                NSStringFromRect(win));
    }
    NSView *current = view.superview;
    for (NSInteger hop = 0; hop < 6 && current; hop++, current = current.superview) {
        if ([current.identifier hasPrefix:@"GGPP."]) {
            break;
        }
        NSSize size = current.bounds.size;
        NSString *name = NSStringFromClass(current.class);
        if (size.height < 8.0 || size.height > 56.0 || size.width < 8.0 || size.width > 280.0) {
            continue;
        }
        if (GGPPViewIsComposerBranch(current) ||
            GGPPViewContainsComposer(current) ||
            GGPPPhoenixLooksComposerChrome(current)) {
            break;
        }
        if ([name containsString:@"FocusRingView"] ||
            [name containsString:@"StaticTooltip"] ||
            [name containsString:@"PlatformViewHost"] ||
            [name containsString:@"NSHostingView"] ||
            [name containsString:@"LumiKeyNSView"] ||
            ([name containsString:@"_NSGraphicsView"] && size.width <= 56.0)) {
            GGPPHideView(current);
        }
    }
    GGPPPhoenixPunchGhostHost(view, win);
}

static BOOL GGPPPhoenixLooksGhostHeaderAction(NSView *view, NSWindow *window, BOOL immersive) {
    if (!view || !window || [view.identifier hasPrefix:@"GGPP."]) {
        return NO;
    }
    NSSize size = view.bounds.size;
    if (size.height < 8.0 || size.height > 56.0 || size.width < 8.0 || size.width > 280.0) {
        return NO;
    }
    NSRect win = GGPPPhoenixWindowRect(view);
    CGFloat windowH = window.frame.size.height;
    CGFloat windowW = window.frame.size.width;
    CGFloat minY = immersive ? windowH - 180.0 : windowH - 140.0;
    if (NSMaxY(win) < minY) {
        return NO;
    }
    if (win.origin.x < 232.0 || win.origin.x > windowW - 250.0) {
        return NO;
    }
    NSString *name = NSStringFromClass(view.class);
    NSString *ident = GGPPViewAxIdent(view);
    NSString *label = GGPPPhoenixJoinedLabels(view);
    if ([label containsString:@"发起新对话"] ||
        [label containsString:@"New chat"] ||
        [ident containsString:@"sidebar"] ||
        [name containsString:@"NSTitlebar"] ||
        [name containsString:@"NSToolbar"] ||
        [name containsString:@"NSToolbarItemViewer"] ||
        (!immersive && [name containsString:@"Titlebar"])) {
        return NO;
    }
    if (GGPPViewIsComposerBranch(view) ||
        GGPPViewContainsComposer(view) ||
        GGPPPhoenixLooksComposerChrome(view) ||
        GGPPPhoenixLooksComposerControl(ident, label)) {
        return NO;
    }
    if (GGPPPhoenixRejectGhostPunchHost(view, window) &&
        !([name containsString:@"_NSGraphicsView"] && size.width <= 56.0)) {
        return NO;
    }
    if (GGPPPhoenixLooksAssistantAction(ident, label)) {
        return YES;
    }
    /* Ghost 👍 is the left content column. Canvas chrome can sit past x=520. */
    BOOL iconHost = [name containsString:@"LumiKeyNSView"] ||
                    [name containsString:@"PlatformViewHost"] ||
                    [name containsString:@"StaticTooltip"] ||
                    [name containsString:@"FocusRingView"] ||
                    ([name containsString:@"NSHostingView"] && size.width <= 56.0) ||
                    (immersive && [name containsString:@"_NSGraphicsView"] && size.width <= 56.0);
    if (immersive) {
        return iconHost;
    }
    return iconHost && win.origin.x < 520.0;
}

static void GGPPPhoenixHideDisclaimerStrips(NSView *scroller) {
    if (!scroller) {
        return;
    }
    NSTimeInterval now = CACurrentMediaTime();
    NSNumber *last = objc_getAssociatedObject(scroller, GGPPPhoenixLastDisclaimerScanKey);
    if (GGPPIsPeriodicApply() && last && (now - last.doubleValue) < 3.0) {
        return;
    }
    objc_setAssociatedObject(scroller, GGPPPhoenixLastDisclaimerScanKey, @(now), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    GGPPPhoenixWalk(scroller, 0, 24, ^(NSView *view, NSString *name) {
        if (!GGPPPhoenixIsDisclaimerText(GGPPPhoenixJoinedLabels(view))) {
            return;
        }
        NSSize size = view.bounds.size;
        if (GGPPViewIsComposerBranch(view) || GGPPViewContainsComposer(view)) {
            return;
        }
        BOOL strip = size.height >= 8.0 && size.height <= 36.0 &&
                     size.width >= 80.0 && size.width <= 900.0;
        BOOL footer = [name containsString:@"ChatFooter"] &&
                      size.height >= 12.0 && size.height <= 36.0 &&
                      size.width >= 80.0;
        if (!strip && !footer) {
            return;
        }
        GGPPHideView(view);
    });
}

static void GGPPPhoenixCollectGhost(NSView *view,
                                   NSWindow *window,
                                   NSRect ghostBand,
                                   BOOL immersive,
                                   NSMutableSet<NSValue *> *seen,
                                   NSInteger *visits,
                                   NSInteger *probeLogs,
                                   NSTimeInterval deadline) {
    if (!view || *visits >= 800 || CACurrentMediaTime() >= deadline) {
        return;
    }
    if ([view.identifier hasPrefix:@"GGPP."]) {
        return;
    }
    if (GGPPViewIsComposerBranch(view) || GGPPPhoenixLooksComposerChrome(view)) {
        return;
    }
    NSValue *key = [NSValue valueWithNonretainedObject:view];
    if ([seen containsObject:key]) {
        return;
    }
    [seen addObject:key];
    *visits += 1;
    NSRect win = GGPPPhoenixWindowRect(view);
    NSString *name = NSStringFromClass(view.class);
    BOOL remote = [name containsString:@"RemoteView"];
    BOOL localZero = win.origin.x <= 1.0 && win.origin.y <= 1.0;
    if (*visits > 1 && !remote && !localZero && !NSIntersectsRect(win, ghostBand)) {
        return;
    }
    if (!localZero && NSMaxX(win) <= 232.0) {
        return;
    }
    NSSize size = view.bounds.size;
    if (*probeLogs < 12 &&
        size.height >= 8.0 && size.height <= 56.0 &&
        win.origin.x >= 232.0 &&
        NSIntersectsRect(win, ghostBand)) {
        *probeLogs += 1;
        GGPPLog(@"phoenix ghostProbe class=%@ ident=%@ labels=%@ frame=%@",
                name,
                GGPPViewAxIdent(view),
                GGPPPhoenixJoinedLabels(view),
                NSStringFromRect(win));
    }
    CGFloat windowW = window.frame.size.width;
    BOOL canvasGlyph = immersive &&
                       NSIntersectsRect(win, ghostBand) &&
                       win.origin.x >= 232.0 && win.origin.x <= windowW - 250.0 &&
                       size.height >= 8.0 && size.height <= 56.0 &&
                       size.width >= 8.0 && size.width <= 56.0 &&
                       ([name containsString:@"_NSGraphicsView"] ||
                        [name containsString:@"FocusRingView"] ||
                        [name containsString:@"LumiKeyNSView"] ||
                        [name containsString:@"PlatformViewHost"] ||
                        [name containsString:@"StaticTooltip"] ||
                        ([name containsString:@"NSHostingView"] && size.width <= 56.0));
    NSString *ident = GGPPViewAxIdent(view);
    NSString *label = GGPPPhoenixJoinedLabels(view);
    BOOL composerControl = GGPPPhoenixLooksComposerControl(ident, label);
    if (!composerControl) {
        if (GGPPPhoenixLooksGhostHeaderAction(view, window, immersive) || canvasGlyph) {
            GGPPPhoenixHideGhostChain(view, ident, label, win);
        } else if ([name containsString:@"FocusRingView"] &&
                   size.height >= 8.0 && size.height <= 56.0 &&
                   size.width >= 8.0 && size.width <= 56.0 &&
                   win.origin.x >= 232.0 &&
                   NSIntersectsRect(win, ghostBand)) {
            GGPPPhoenixHideGhostChain(view, ident, label, win);
        } else if (NSIntersectsRect(win, ghostBand) &&
                   win.origin.x >= 232.0 &&
                   (immersive ? win.origin.x <= windowW - 250.0 : win.origin.x < 520.0) &&
                   size.height >= 16.0 && size.height <= 56.0 &&
                   size.width >= 80.0 && size.width <= 220.0 &&
                   !GGPPViewIsComposerBranch(view) &&
                   !GGPPViewContainsComposer(view) &&
                   ([name containsString:@"PlatformViewHost"] ||
                    [name containsString:@"StaticTooltip"] ||
                    [name containsString:@"_NSGraphicsView"])) {
            GGPPPhoenixHideGhostChain(view, ident, label, win);
        }
    }
    BOOL windowTitlebar = [name containsString:@"NSTitlebar"] ||
                          [name containsString:@"NSToolbar"] ||
                          [name containsString:@"NSToolbarItemViewer"];
    if ([name containsString:@"_NSText"] ||
        [name containsString:@"AccessibleMarkdown"] ||
        [name containsString:@"AttachmentTextView"] ||
        [name containsString:@"AppKitTextInteractionView"] ||
        windowTitlebar ||
        (!immersive && [name containsString:@"Titlebar"])) {
        return;
    }
    for (NSView *sub in view.subviews) {
        GGPPPhoenixCollectGhost(sub, window, ghostBand, immersive, seen, visits, probeLogs, deadline);
    }
}

static void GGPPPhoenixHideGhostHeaderActions(NSWindow *window, NSView *scroller) {
    (void)scroller;
    if (!window || window.frame.size.height < 1.0 || window.frame.size.width < 1.0) {
        return;
    }
    NSView *root = window.contentView;
    if (!root) {
        return;
    }
    if (!GGPPWindowHasTranscript(window)) {
        return;
    }
    CGFloat windowH = window.frame.size.height;
    CGFloat windowW = window.frame.size.width;
    BOOL immersive = (scroller && GGPPPhoenixLargeImmersiveOpen(scroller)) ||
                     GGPPPhoenixLargeImmersiveOpen(root);
    static NSInteger lastGhostWinNum;
    static NSSize lastGhostWinSize;
    static BOOL lastGhostImmersive;
    static NSTimeInterval lastGhostAt;
    NSTimeInterval now = CACurrentMediaTime();
    NSSize winSize = window.frame.size;
    if (GGPPIsPeriodicApply() &&
        lastGhostWinNum == window.windowNumber &&
        NSEqualSizes(lastGhostWinSize, winSize) &&
        lastGhostImmersive == immersive &&
        lastGhostAt > 0.0 &&
        (now - lastGhostAt) < 3.0) {
        return;
    }
    lastGhostWinNum = window.windowNumber;
    lastGhostWinSize = winSize;
    lastGhostImmersive = immersive;
    lastGhostAt = now;
    NSRect ghostBand;
    if (immersive) {
        /* Canvas top bar: below the 24–48pt titlebar, not the share pill. */
        ghostBand = NSMakeRect(232.0,
                               MAX(0.0, windowH - 180.0),
                               MAX(80.0, windowW - 232.0 - 250.0),
                               132.0);
    } else {
        ghostBand = NSMakeRect(232.0, MAX(0.0, windowH - 120.0), MIN(300.0, MAX(80.0, windowW - 500.0)), 120.0);
    }
    NSMutableSet<NSValue *> *seen = [NSMutableSet set];
    NSInteger visits = 0;
    static NSInteger ghostProbeLogs;
    static BOOL sawTranscriptProbe;
    if (!sawTranscriptProbe) {
        sawTranscriptProbe = YES;
        ghostProbeLogs = 0;
    }
    NSTimeInterval deadline = CACurrentMediaTime() + 0.016;
    GGPPPhoenixCollectGhost(root, window, ghostBand, immersive, seen, &visits, &ghostProbeLogs, deadline);
}

static void GGPPPhoenixApplyAppKit(BOOL navigator, BOOL stars) {
    NSArray<NSView *> *scrollers = GGPPPhoenixFindTranscriptScrollers();
    if (scrollers.count == 0) {
        NSMutableArray<NSView *> *retry = [NSMutableArray array];
        for (NSWindow *window in GGPPGeminiWindows()) {
            [retry addObjectsFromArray:GGPPFindBottomAnchoredScrollers(window)];
        }
        scrollers = retry;
    }
    if (scrollers.count == 0) {
        static NSTimeInterval lastEmpty;
        NSTimeInterval now = CACurrentMediaTime();
        if (lastEmpty <= 0 || now - lastEmpty > 8.0) {
            lastEmpty = now;
            GGPPLog(@"phoenix appkit scan scrollers=0");
        }
        for (NSWindow *window in GGPPGeminiWindows()) {
            GGPPPhoenixHideGhostHeaderActions(window, nil);
        }
        return;
    }
    for (NSView *scroller in scrollers) {
        BOOL fullWindow = GGPPPhoenixIsFullWindowScroller(scroller);
        if (fullWindow) {
            GGPPPhoenixRemoveOverlaysOnScroller(scroller);
        } else {
            GGPPPhoenixEnsureScrollObservers(scroller);
        }
        NSArray<NSView *> *cells = fullWindow ? @[] : GGPPPhoenixMessageCells(scroller);
        if (![objc_getAssociatedObject(scroller, GGPPPhoenixAppKitKey) boolValue]) {
            objc_setAssociatedObject(scroller, GGPPPhoenixAppKitKey, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
            GGPPPhoenixAppKitAttachedCount += 1;
            GGPPLog(@"phoenix appkit attach scroller=1 cells=%ld", (long)cells.count);
        }
        BOOL showAsst = GGPPBoolSetting(GGPPPatchNamed(@"betterNavigator"), @"showAssistant", YES);
        NSArray<GGPPPhoenixNavItem *> *navItems = fullWindow ? @[] : GGPPPhoenixBuildNavItems(scroller, cells, showAsst);
        BOOL hideRail = !navigator || navItems.count < 2 || GGPPPhoenixLargeImmersiveOpen(scroller) || fullWindow;
        GGPPPhoenixSyncForeignTimelines(scroller.window, scroller, !hideRail);
        if (!hideRail) {
            GGPPPhoenixRailView *rail = GGPPPhoenixEnsureRail(scroller);
            objc_setAssociatedObject(rail, GGPPPhoenixRailItemsKey, navItems, OBJC_ASSOCIATION_COPY_NONATOMIC);
            objc_setAssociatedObject(rail, GGPPPhoenixRailCellsKey, nil, OBJC_ASSOCIATION_COPY_NONATOMIC);
            GGPPPhoenixLayoutTicks(rail, scroller, navItems);
            rail.hidden = NO;
        } else {
            GGPPPhoenixRailView *rail = objc_getAssociatedObject(scroller, GGPPPhoenixRailKey);
            if ([rail isKindOfClass:[GGPPPhoenixRailView class]]) {
                rail.hidden = YES;
                [rail removeFromSuperview];
            }
        }
        NSMutableSet<NSValue *> *liveStars = [NSMutableSet set];
        NSInteger starCount = 0;
        GGPPPhoenixStarsView *starsHost = objc_getAssociatedObject(scroller, GGPPPhoenixStarsHostKey);
        if ([starsHost isKindOfClass:[GGPPPhoenixStarsView class]]) {
            starsHost.hidden = YES;
            [starsHost removeFromSuperview];
        }
        NSView *starHost = GGPPPhoenixStarOverlayHost(scroller);
        NSRect clipRect = GGPPPhoenixStarClipRect(scroller, starHost);
        if (stars && !fullWindow) {
            starHost.clipsToBounds = NO;
            if (starHost.layer) {
                starHost.layer.masksToBounds = NO;
            }
            NSInteger index = 0;
            for (NSView *cell in cells) {
                NSString *snippet = GGPPPhoenixCachedCellSnippet(cell);
                NSString *ident = GGPPPhoenixCellId(cell, scroller.window, index, snippet);
                GGPPPhoenixStarButton *star = GGPPPhoenixEnsureStar(starHost, cell, ident, GGPPPhoenixAppKitChatId(scroller.window));
                [liveStars addObject:[NSValue valueWithNonretainedObject:star]];
                starCount += 1;
                index += 1;
            }
        }
        GGPPPhoenixHideDisclaimerStrips(scroller);
        NSMutableArray<NSValue *> *placedStarRects = [NSMutableArray array];
        NSMutableArray<GGPPPhoenixStarButton *> *trackedStars = [NSMutableArray array];
        [CATransaction begin];
        [CATransaction setDisableActions:YES];
        for (NSView *cell in cells) {
            GGPPPhoenixStarButton *star = objc_getAssociatedObject(cell, GGPPPhoenixStarKey);
            if (![star isKindOfClass:[GGPPPhoenixStarButton class]]) {
                continue;
            }
            BOOL live = stars && !fullWindow && [liveStars containsObject:[NSValue valueWithNonretainedObject:star]];
            if (!live) {
                star.hidden = YES;
                [star removeFromSuperview];
                objc_setAssociatedObject(cell, GGPPPhoenixStarKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
                continue;
            }
            NSRect localRect = star.cachedLocalRect;
            if (NSIsEmptyRect(localRect) || !NSEqualSizes(cell.bounds.size, star.cachedCellSize)) {
                localRect = GGPPPhoenixStarFrame(cell);
                star.cachedLocalRect = localRect;
                star.cachedCellSize = cell.bounds.size;
            }
            NSRect sf = [cell convertRect:localRect toView:starHost];
            star.frame = sf;
            BOOL dupY = NO;
            for (NSValue *prevVal in placedStarRects) {
                if (fabs(NSMidY(sf) - NSMidY(prevVal.rectValue)) < 16.0) {
                    dupY = YES;
                    break;
                }
            }
            BOOL inView = !NSIsEmptyRect(sf) && NSIntersectsRect(sf, clipRect) && !dupY;
            if (inView) {
                [placedStarRects addObject:[NSValue valueWithRect:sf]];
            }
            if (star.superview != starHost) {
                [star removeFromSuperview];
                [starHost addSubview:star positioned:NSWindowAbove relativeTo:nil];
            }
            star.hidden = !inView;
            star.alphaValue = inView ? 1.0 : 0.0;
            [trackedStars addObject:star];
        }
        [CATransaction commit];
        objc_setAssociatedObject(scroller, GGPPPhoenixStarButtonsKey, trackedStars, OBJC_ASSOCIATION_COPY_NONATOMIC);
        if (starsHost) {
            for (NSView *sub in [starsHost.subviews copy]) {
                if (![sub isKindOfClass:[GGPPPhoenixStarButton class]]) {
                    continue;
                }
                if (!stars || fullWindow || ![liveStars containsObject:[NSValue valueWithNonretainedObject:sub]]) {
                    sub.hidden = YES;
                    [sub removeFromSuperview];
                }
            }
        }
        for (NSView *sub in [starHost.subviews copy]) {
            if (![sub isKindOfClass:[GGPPPhoenixStarButton class]]) {
                continue;
            }
            if (!stars || fullWindow || ![liveStars containsObject:[NSValue valueWithNonretainedObject:sub]]) {
                sub.hidden = YES;
                if (!stars || fullWindow) {
                    [sub removeFromSuperview];
                }
            }
        }
        GGPPPhoenixHideGhostHeaderActions(scroller.window, scroller);
        NSTimeInterval now = CACurrentMediaTime();
        if (GGPPPhoenixAppKitScanLogs < 8) {
            GGPPPhoenixAppKitScanLogs += 1;
            GGPPPhoenixAppKitLastScanLog = now;
            GGPPLog(@"phoenix appkit scroller class=%@ frame=%@ cells=%ld stars=%ld",
                    NSStringFromClass(scroller.class),
                    NSStringFromRect([scroller convertRect:scroller.bounds toView:nil]),
                    (long)cells.count,
                    (long)starCount);
        }
    }
}

static void GGPPPhoenixApplyWK(void) {
    static NSTimeInterval lastWKScan;
    NSTimeInterval now = CACurrentMediaTime();
    if (GGPPIsPeriodicApply() && lastWKScan > 0.0 && (now - lastWKScan) < 12.0) {
        return;
    }
    lastWKScan = now;
    NSArray<NSView *> *views = GGPPFindViews(^BOOL(NSView *view) {
        return [view isKindOfClass:[WKWebView class]];
    });
    for (NSView *view in views) {
        GGPPPhoenixEnsureView((WKWebView *)view);
    }
}

static void GGPPPhoenixApply(GGPPPatch *patch) {
    (void)patch;
    BOOL navigator = GGPPEffectiveOn(GGPPPatchNamed(@"betterNavigator"));
    BOOL starsOn = GGPPEffectiveOn(GGPPPatchNamed(@"messageStars"));
    GGPPPhoenixApplyWK();
    if (!navigator && !starsOn) {
        GGPPPhoenixRestoreForeignTimelines();
        GGPPPhoenixRemoveAllOverlays();
        return;
    }
    NSTimeInterval now = CACurrentMediaTime();
    if (GGPPIsPeriodicApply() && GGPPPhoenixAppKitLastScan > 0.0) {
        NSTimeInterval cooldown = (GGPPPhoenixAppKitAttachedCount > 0) ? 4.0 : 2.0;
        if ((now - GGPPPhoenixAppKitLastScan) < cooldown) {
            return;
        }
    }
    BOOL hasTranscript = NO;
    for (NSWindow *window in GGPPGeminiWindows()) {
        if (GGPPWindowHasTranscript(window)) {
            hasTranscript = YES;
            break;
        }
    }
    if (!hasTranscript && now - GGPPPhoenixAppKitLastScan < 0.35) {
        return;
    }
    GGPPPhoenixAppKitLastScan = now;
    /* HostTick's 16ms slice is often spent before order 52. Home has no
     * BottomAnchoredScrollView, so attached 0 appkit is expected there. */
    GGPPBeginWorkBudget();
    GGPPPhoenixApplyAppKit(navigator, starsOn);
}

static void GGPPScrollToTranscriptCell(NSView *cell, BOOL flash) {
    if (![cell isKindOfClass:[NSView class]] || !cell.superview) {
        return;
    }
    [cell scrollRectToVisible:NSInsetRect(cell.bounds, 0, -24)];
    if (!flash) {
        return;
    }
    cell.wantsLayer = YES;
    if (!cell.layer) {
        return;
    }
    CGFloat prevWidth = cell.layer.borderWidth;
    CGFloat prevRadius = cell.layer.cornerRadius;
    CGColorRef prevColor = cell.layer.borderColor;
    if (prevColor) {
        CGColorRetain(prevColor);
    }
    NSColor *accent = [NSColor colorWithSRGBRed:0x4a / 255.0 green:0x9e / 255.0 blue:1.0 alpha:0.95];
    cell.layer.borderWidth = 2.0;
    cell.layer.cornerRadius = 10.0;
    cell.layer.borderColor = accent.CGColor;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.2 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        if (cell.layer) {
            cell.layer.borderWidth = prevWidth;
            cell.layer.cornerRadius = prevRadius;
            cell.layer.borderColor = prevColor;
        }
        if (prevColor) {
            CGColorRelease(prevColor);
        }
    });
}

NSArray<NSDictionary *> *GGPPTranscriptMessages(NSWindow *window) {
    NSWindow *target = window ?: GGPPFrontGeminiWindow();
    if (!target) {
        return @[];
    }
    NSArray<NSView *> *scrollers = GGPPFindBottomAnchoredScrollers(target);
    NSMutableArray<NSDictionary *> *out = [NSMutableArray array];
    for (NSView *scroller in scrollers) {
        if (GGPPPhoenixIsFullWindowScroller(scroller)) {
            continue;
        }
        NSArray<NSView *> *cells = GGPPPhoenixMessageCells(scroller);
        NSInteger idx = 0;
        for (NSView *cell in cells) {
            NSString *snippet = GGPPPhoenixCellSnippet(cell);
            NSString *fullText = GGPPPhoenixCellFullText(cell);
            if (!fullText.length) {
                fullText = snippet;
            }
            if (!fullText.length) {
                idx += 1;
                continue;
            }
            BOOL isUser = GGPPPhoenixCellIsUser(cell);
            NSString *ident = GGPPPhoenixCellId(cell, target, idx, snippet);
            [out addObject:@{
                @"id": ident ?: @"",
                @"role": isUser ? @"user" : @"model",
                @"isUser": @(isUser),
                @"text": fullText ?: @"",
                @"snippet": snippet ?: @"",
                @"view": cell
            }];
            idx += 1;
        }
        if (out.count) {
            break;
        }
    }
    return out;
}

@interface GGPPStarredOwner : NSObject
@property (nonatomic, strong) NSWindow *window;
@property (nonatomic, strong) NSStackView *stack;
@property (nonatomic, strong) NSTextField *subtitle;
@property (nonatomic, strong) NSMutableArray<NSDictionary *> *rows;
@end

@implementation GGPPStarredOwner

+ (instancetype)shared {
    static GGPPStarredOwner *shared;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        shared = [[GGPPStarredOwner alloc] init];
    });
    return shared;
}

- (void)jumpRow:(NSButton *)sender {
    NSInteger idx = sender.tag;
    if (idx < 0 || (NSUInteger)idx >= self.rows.count) {
        return;
    }
    NSDictionary *entry = self.rows[(NSUInteger)idx];
    NSString *ident = entry[@"id"] ?: @"";
    NSString *snippet = entry[@"snippet"] ?: @"";
    NSWindow *win = GGPPFrontGeminiWindow();
    NSArray<NSDictionary *> *msgs = GGPPTranscriptMessages(win);
    NSView *targetCell = nil;
    for (NSDictionary *m in msgs) {
        if ([m[@"id"] isEqualToString:ident] ||
            (snippet.length && [m[@"snippet"] isEqualToString:snippet])) {
            targetCell = m[@"view"];
            break;
        }
    }
    if (targetCell) {
        [win makeKeyAndOrderFront:nil];
        [NSApp activateIgnoringOtherApps:YES];
        GGPPScrollToTranscriptCell(targetCell, YES);
    } else {
        GGPPShowFloatingToast(@"Starred message", @"Open that conversation first to jump.", 3.0, NO, nil);
    }
}

- (void)unstarRow:(NSButton *)sender {
    NSInteger idx = sender.tag;
    if (idx < 0 || (NSUInteger)idx >= self.rows.count) {
        return;
    }
    NSDictionary *entry = self.rows[(NSUInteger)idx];
    GGPPPhoenixSetStar(entry[@"chatId"] ?: @"", entry[@"id"] ?: @"", NO);
    GGPPPhoenixSetStarMeta(entry[@"chatId"] ?: @"", entry[@"id"] ?: @"", NO, nil, nil);
    [self reload];
    GGPPPhoenixApply(GGPPPatchNamed(@"messageStars"));
}

- (void)reload {
    if (!self.stack) {
        return;
    }
    for (NSView *v in [self.stack.arrangedSubviews copy]) {
        [self.stack removeArrangedSubview:v];
        [v removeFromSuperview];
    }
    self.rows = [NSMutableArray array];
    NSDictionary *starsRoot = [GGPPDefaults() dictionaryForKey:@"phoenix.stars"] ?: @{};
    NSDictionary *metaRoot = [GGPPDefaults() dictionaryForKey:@"phoenix.starMeta"] ?: @{};
    NSWindow *front = GGPPFrontGeminiWindow();
    NSString *activeChat = front ? GGPPPhoenixAppKitChatId(front) : @"";
    NSArray *activeIds = starsRoot[activeChat];
    BOOL scopedToChat = [activeIds isKindOfClass:[NSArray class]] && activeIds.count > 0;
    self.subtitle.stringValue = scopedToChat
        ? @"Starred messages in the active Gemini window (click to jump)."
        : @"All starred messages saved on this Mac.";

    NSArray<NSString *> *chatKeys = scopedToChat ? @[ activeChat ] : [starsRoot.allKeys sortedArrayUsingSelector:@selector(compare:)];
    for (NSString *chatKey in chatKeys) {
        NSArray *ids = starsRoot[chatKey];
        if (![ids isKindOfClass:[NSArray class]]) {
            continue;
        }
        NSDictionary *chatMeta = [metaRoot[chatKey] isKindOfClass:[NSDictionary class]] ? metaRoot[chatKey] : @{};
        for (id rawId in ids) {
            NSString *ident = [rawId description] ?: @"";
            if (!ident.length) {
                continue;
            }
            NSDictionary *meta = [chatMeta[ident] isKindOfClass:[NSDictionary class]] ? chatMeta[ident] : @{};
            [self.rows addObject:@{
                @"chatId": chatKey,
                @"id": ident,
                @"role": meta[@"role"] ?: @"model",
                @"snippet": meta[@"snippet"] ?: ident
            }];
        }
    }

    if (!self.rows.count) {
        NSTextField *empty = [NSTextField labelWithString:@"No starred messages yet. Click ☆ beside any message to star it."];
        empty.textColor = [NSColor secondaryLabelColor];
        empty.lineBreakMode = NSLineBreakByWordWrapping;
        [self.stack addArrangedSubview:empty];
        return;
    }

    [self.rows enumerateObjectsUsingBlock:^(NSDictionary *entry, NSUInteger idx, __unused BOOL *stop) {
        NSString *role = [entry[@"role"] isEqualToString:@"user"] ? @"You" : @"Gemini";
        NSString *snip = entry[@"snippet"] ?: @"Starred message";
        NSString *title = [NSString stringWithFormat:@"%@: %@", role, snip];
        if (title.length > 72) {
            title = [[title substringToIndex:72] stringByAppendingString:@"…"];
        }
        NSButton *jumpBtn = [NSButton buttonWithTitle:title target:self action:@selector(jumpRow:)];
        jumpBtn.tag = (NSInteger)idx;
        jumpBtn.bordered = NO;
        jumpBtn.alignment = NSTextAlignmentLeft;
        jumpBtn.lineBreakMode = NSLineBreakByTruncatingTail;

        NSButton *unstarBtn = [NSButton buttonWithTitle:@"★" target:self action:@selector(unstarRow:)];
        unstarBtn.tag = (NSInteger)idx;
        unstarBtn.bordered = NO;
        unstarBtn.toolTip = @"Remove star";
        [unstarBtn.widthAnchor constraintEqualToConstant:26].active = YES;

        NSStackView *row = [NSStackView stackViewWithViews:@[ jumpBtn, unstarBtn ]];
        row.orientation = NSUserInterfaceLayoutOrientationHorizontal;
        row.spacing = 6;
        [self.stack addArrangedSubview:row];
        [row.widthAnchor constraintEqualToAnchor:self.stack.widthAnchor constant:-16].active = YES;
    }];
}

- (void)show {
    if (!self.window) {
        NSWindow *w = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 460, 480)
                                                  styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskResizable
                                                    backing:NSBackingStoreBuffered
                                                      defer:NO];
        w.title = @"GG++ Starred Messages";
        w.releasedWhenClosed = NO;

        NSStackView *root = [[NSStackView alloc] initWithFrame:w.contentView.bounds];
        root.orientation = NSUserInterfaceLayoutOrientationVertical;
        root.alignment = NSLayoutAttributeLeading;
        root.spacing = 8;
        root.edgeInsets = NSEdgeInsetsMake(14, 14, 14, 14);
        root.translatesAutoresizingMaskIntoConstraints = NO;
        [w.contentView addSubview:root];
        [NSLayoutConstraint activateConstraints:@[
            [root.topAnchor constraintEqualToAnchor:w.contentView.topAnchor],
            [root.leadingAnchor constraintEqualToAnchor:w.contentView.leadingAnchor],
            [root.trailingAnchor constraintEqualToAnchor:w.contentView.trailingAnchor],
            [root.bottomAnchor constraintEqualToAnchor:w.contentView.bottomAnchor],
        ]];

        NSTextField *sub = [NSTextField labelWithString:@""];
        sub.font = [NSFont systemFontOfSize:11];
        sub.textColor = [NSColor secondaryLabelColor];
        self.subtitle = sub;
        [root addArrangedSubview:sub];

        NSScrollView *scroll = [[NSScrollView alloc] initWithFrame:NSZeroRect];
        scroll.hasVerticalScroller = YES;
        scroll.borderType = NSBezelBorder;
        scroll.translatesAutoresizingMaskIntoConstraints = NO;
        NSStackView *stack = [[NSStackView alloc] initWithFrame:NSZeroRect];
        stack.orientation = NSUserInterfaceLayoutOrientationVertical;
        stack.alignment = NSLayoutAttributeLeading;
        stack.spacing = 4;
        stack.edgeInsets = NSEdgeInsetsMake(8, 8, 8, 8);
        stack.translatesAutoresizingMaskIntoConstraints = NO;
        scroll.documentView = stack;
        [root addArrangedSubview:scroll];
        [stack.topAnchor constraintEqualToAnchor:scroll.contentView.topAnchor].active = YES;
        [stack.leadingAnchor constraintEqualToAnchor:scroll.contentView.leadingAnchor].active = YES;
        [stack.widthAnchor constraintEqualToAnchor:scroll.contentView.widthAnchor].active = YES;

        self.window = w;
        self.stack = stack;
    }
    [self reload];
    [self.window center];
    [self.window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
}

@end

void GGPPShowStarredMessages(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        [[GGPPStarredOwner shared] show];
    });
}

static NSString *GGPPPhoenixVerify(GGPPPatch *patch) {
    return [NSString stringWithFormat:@"attached %ld wk / %ld appkit %@",
            (long)GGPPPhoenixAttachedCount,
            (long)GGPPPhoenixAppKitAttachedCount,
            GGPPEffectiveOn(patch) ? @"on" : @"off"];
}

GGPP_PATCH(GGPPBetterNavigatorPatch) {
    .key = @"betterNavigator",
    .defaultOn = YES,
    .order = 52,
    .title = @"BetterNavigator",
    .detail = @"Tick rail, hover outline & keyboard navigation on the transcript scroller.",
    .section = @"Chats",
    .symbol = @"list.bullet.rectangle.portrait",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingBool, .key = @"showAssistant", .defaultBool = YES },
        { .kind = GGPPSettingBool, .key = @"jumpEffect", .defaultBool = YES },
        { .kind = GGPPSettingBool, .key = @"keyboard", .defaultBool = YES }
    ),
    .install = GGPPPhoenixInstall,
    .apply = GGPPPhoenixApply,
    .verify = GGPPPhoenixVerify,
};

GGPP_PATCH(GGPPMessageStarsPatch) {
    .key = @"messageStars",
    .defaultOn = YES,
    .order = 53,
    .title = @"MessageStars",
    .detail = @"Star messages in the AppKit transcript. Stored on this Mac only.",
    .section = @"Chats",
    .symbol = @"star",
    .install = GGPPPhoenixInstall,
    .apply = GGPPPhoenixApply,
    .verify = GGPPPhoenixVerify,
};
