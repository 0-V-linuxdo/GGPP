#import "StdPatch.h"
#import "phoenix_transcript_js.h"
#import <WebKit/WebKit.h>
#import <objc/runtime.h>

static const void *GGPPPhoenixUCCKey = &GGPPPhoenixUCCKey;
static const void *GGPPPhoenixViewKey = &GGPPPhoenixViewKey;
static const void *GGPPPhoenixAppKitKey = &GGPPPhoenixAppKitKey;
static const void *GGPPPhoenixRailKey = &GGPPPhoenixRailKey;
static const void *GGPPPhoenixStarKey = &GGPPPhoenixStarKey;
static const void *GGPPPhoenixStarsHostKey = &GGPPPhoenixStarsHostKey;
static const void *GGPPPhoenixTickCellKey = &GGPPPhoenixTickCellKey;
static NSInteger GGPPPhoenixAttachedCount;
static NSInteger GGPPPhoenixAppKitAttachedCount;
static NSInteger GGPPPhoenixAppKitScanLogs;
static NSTimeInterval GGPPPhoenixAppKitLastScan;
static NSTimeInterval GGPPPhoenixAppKitLastScanLog;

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
@end

@implementation GGPPPhoenixRailView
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

@implementation GGPPPhoenixStarButton
- (BOOL)acceptsFirstResponder {
    return NO;
}
- (BOOL)canBecomeKeyView {
    return NO;
}
@end

static NSColor *GGPPPhoenixStarColor(void) {
    return [NSColor colorWithSRGBRed:1.0 green:(CGFloat)0x7a / 255.0 blue:(CGFloat)0x17 / 255.0 alpha:1.0];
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
        GGPPPhoenixSetStar(chatId, ident, on);
    }
}

- (void)appkitTick:(id)sender {
    NSView *cell = objc_getAssociatedObject(sender, GGPPPhoenixTickCellKey);
    if (![cell isKindOfClass:[NSView class]] || !cell.superview) {
        return;
    }
    [cell scrollRectToVisible:NSInsetRect(cell.bounds, 0, -12)];
}

- (void)appkitStar:(GGPPPhoenixStarButton *)sender {
    if (![sender isKindOfClass:[GGPPPhoenixStarButton class]]) {
        return;
    }
    NSString *ident = sender.starId ?: @"";
    BOOL next = !GGPPPhoenixStarred(ident);
    GGPPPhoenixSetStar(sender.chatId, ident, next);
    NSString *glyph = next ? @"★" : @"☆";
    NSMutableAttributedString *title = [[NSMutableAttributedString alloc] initWithString:glyph];
    [title addAttribute:NSForegroundColorAttributeName
                  value:GGPPPhoenixStarColor()
                  range:NSMakeRange(0, title.length)];
    sender.attributedTitle = title;
    sender.toolTip = next ? @"Unstar" : @"Star";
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
    return [NSString stringWithFormat:
            @"(function(){if(window.GGPPPhoenix&&window.GGPPPhoenix.setConfig){window.GGPPPhoenix.setConfig({navigator:%@,stars:%@});}})();",
            navigator ? @"true" : @"false",
            stars ? @"true" : @"false"];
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

static void GGPPPhoenixInstall(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        GGPPHook("WKWebView", @selector(initWithFrame:configuration:), (IMP)GGPPPhoenixInitFrameConfig);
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
        if (!GGPPPhoenixClassLooksGenericRow(name)) {
            if ([name containsString:@"ChatFooterView"] ||
                [name containsString:@"ChatLoadingMoreView"] ||
                [name containsString:@"ChatFailedTurnBannerView"] ||
                [name containsString:@"ComputerControlConsent"] ||
                [name containsString:@"DailyBriefChatContextCardView"] ||
                [name containsString:@"NotificationPrePrompt"]) {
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

static NSString *GGPPPhoenixAxIdent(NSView *view) {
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

static NSString *GGPPPhoenixCellAXId(NSView *cell) {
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
            return ax;
        }
    }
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
        if (size.width >= scroller.bounds.size.width - 8.0 &&
            size.height >= scroller.bounds.size.height * 0.55) {
            return;
        }
        NSWindow *window = view.window ?: scroller.window;
        if (window) {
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
    CGFloat width = 12.0;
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
    CGFloat y = NSMinY(target) + MAX(0.0, (target.size.height - 16.0) / 2.0);
    CGFloat x = before ? NSMinX(target) - 18.0 : NSMaxX(target) + 2.0;
    x = MIN(MAX(4.0, x), MAX(4.0, NSMaxX(bounds) - 18.0));
    y = MIN(MAX(2.0, y), MAX(2.0, NSMaxY(bounds) - 18.0));
    return NSMakeRect(x, y, 16.0, 16.0);
}

static NSRect GGPPPhoenixStarFrame(NSView *cell) {
    NSRect bounds = cell.bounds;
    NSView *action = GGPPPhoenixFindDescendant(cell, ^BOOL(NSView *view, NSString *name) {
        (void)name;
        NSString *ident = view.identifier ?: @"";
        return [ident containsString:@"thumb-up"] ||
               [ident isEqualToString:@"copy-button"] ||
               [ident containsString:@"tab_stop_Regenerate"];
    });
    if (action) {
        return GGPPPhoenixAlignStar([action convertRect:action.bounds toView:cell], bounds, YES);
    }
    NSView *expand = GGPPPhoenixFindDescendant(cell, ^BOOL(NSView *view, NSString *name) {
        (void)name;
        return [view.identifier containsString:@"userMessage.expandButton"];
    });
    if (expand) {
        return GGPPPhoenixAlignStar([expand convertRect:expand.bounds toView:cell], bounds, YES);
    }
    NSView *bubble = GGPPPhoenixFindDescendant(cell, ^BOOL(NSView *view, NSString *name) {
        return [name containsString:@"AppKitTextInteractionView"] &&
               !GGPPPhoenixIsDisclaimerText(GGPPPhoenixJoinedLabels(view));
    });
    if (bubble) {
        return GGPPPhoenixAlignStar([bubble convertRect:bubble.bounds toView:cell], bounds, YES);
    }
    NSView *box = GGPPPhoenixFindDescendant(cell, ^BOOL(NSView *view, NSString *name) {
        if ([name containsString:@"AttachmentTextView"] || [name containsString:@"UnifiedMessageTextView"]) {
            return YES;
        }
        if ([name containsString:@"AccessibleMarkdown"] || [name containsString:@"LinkAccessibleTextView"]) {
            return !GGPPPhoenixIsDisclaimerText(GGPPPhoenixJoinedLabels(view));
        }
        return NO;
    });
    if (box) {
        return GGPPPhoenixAlignStar([box convertRect:box.bounds toView:cell], bounds, YES);
    }
    return NSMakeRect(MAX(4.0, NSMaxX(bounds) - 22.0), 8.0, 16.0, 16.0);
}

static void GGPPPhoenixPaintStar(GGPPPhoenixStarButton *star, BOOL on) {
    NSString *glyph = on ? @"★" : @"☆";
    NSMutableAttributedString *title = [[NSMutableAttributedString alloc] initWithString:glyph];
    [title addAttribute:NSForegroundColorAttributeName
                  value:GGPPPhoenixStarColor()
                  range:NSMakeRange(0, title.length)];
    [title addAttribute:NSFontAttributeName
                  value:[NSFont systemFontOfSize:13]
                  range:NSMakeRange(0, title.length)];
    star.attributedTitle = title;
    star.toolTip = on ? @"Unstar" : @"Star";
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
        star = [[GGPPPhoenixStarButton alloc] initWithFrame:NSMakeRect(0, 0, 16, 16)];
        star.identifier = @"GGPP.Phoenix.Star";
        star.bordered = NO;
        star.buttonType = NSButtonTypeMomentaryChange;
        star.bezelStyle = NSBezelStyleShadowlessSquare;
        star.focusRingType = NSFocusRingTypeNone;
        star.imagePosition = NSNoImage;
        star.target = [GGPPPhoenixBridge shared];
        star.action = @selector(appkitStar:);
        objc_setAssociatedObject(cell, GGPPPhoenixStarKey, star, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
    star.starId = starId;
    star.chatId = chatId;
    GGPPPhoenixPaintStar(star, GGPPPhoenixStarred(starId));
    star.frame = [cell convertRect:GGPPPhoenixStarFrame(cell) toView:host];
    if (star.superview && star.superview != host) {
        [star removeFromSuperview];
    }
    if (star.superview != host) {
        [host addSubview:star positioned:NSWindowAbove relativeTo:nil];
    } else {
        [host addSubview:star positioned:NSWindowAbove relativeTo:nil];
    }
    star.hidden = NO;
    star.alphaValue = 1.0;
    return star;
}

static void GGPPPhoenixLayoutTicks(GGPPPhoenixRailView *rail, NSView *scroller, NSArray<NSView *> *cells) {
    NSArray<NSView *> *existing = [rail.subviews copy];
    NSInteger needed = (NSInteger)cells.count;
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
            tick.layer.cornerRadius = 2.0;
            tick.target = [GGPPPhoenixBridge shared];
            tick.action = @selector(appkitTick:);
            [rail addSubview:tick];
        }
        NSView *cell = cells[i];
        objc_setAssociatedObject(tick, GGPPPhoenixTickCellKey, cell, OBJC_ASSOCIATION_ASSIGN);
        NSString *snippet = GGPPPhoenixCellSnippet(cell);
        tick.toolTip = snippet.length ? snippet : [NSString stringWithFormat:@"Message %ld", (long)(i + 1)];
        BOOL user = GGPPPhoenixCellIsUser(cell);
        BOOL starred = GGPPPhoenixStarred(GGPPPhoenixCellId(cell, cell.window, i, snippet));
        CGFloat alpha = user ? 0.45 : 0.28;
        tick.layer.backgroundColor = [[NSColor labelColor] colorWithAlphaComponent:alpha].CGColor;
        tick.layer.borderWidth = starred ? 1.0 : 0.0;
        tick.layer.borderColor = starred ? GGPPPhoenixStarColor().CGColor : nil;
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
    NSView *doc = scroller;
    if ([scroller isKindOfClass:[NSScrollView class]]) {
        NSView *document = [(NSScrollView *)scroller documentView];
        if (document) {
            doc = document;
        }
    }
    NSRect docBounds = doc.bounds;
    CGFloat docH = MAX(1.0, docBounds.size.height);
    for (NSInteger i = 0; i < n; i++) {
        NSView *tick = rail.subviews[i];
        NSView *cell = cells[i];
        NSRect cellRect = [cell convertRect:cell.bounds toView:doc];
        CGFloat t = (NSMidY(cellRect) - docBounds.origin.y) / docH;
        if (t < 0) {
            t = 0;
        }
        if (t > 1) {
            t = 1;
        }
        if (!doc.isFlipped) {
            t = 1.0 - t;
        }
        CGFloat height = 6.0;
        CGFloat y = t * MAX(0.0, bounds.size.height - height);
        tick.frame = NSMakeRect(2.0, y, MAX(6.0, bounds.size.width - 4.0), height);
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
    NSArray<NSView *> *leftover = [scroller.subviews copy];
    for (NSView *sub in leftover) {
        if ([sub.identifier hasPrefix:@"GGPP.Phoenix"]) {
            [sub removeFromSuperview];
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
    NSWindow *window = scroller.window;
    return window.contentView ?: scroller;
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
    NSString *ident = GGPPPhoenixAxIdent(view);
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
                GGPPPhoenixAxIdent(view),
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
    NSString *ident = GGPPPhoenixAxIdent(view);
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
        }
        NSArray<NSView *> *cells = fullWindow ? @[] : GGPPPhoenixMessageCells(scroller);
        if (![objc_getAssociatedObject(scroller, GGPPPhoenixAppKitKey) boolValue]) {
            objc_setAssociatedObject(scroller, GGPPPhoenixAppKitKey, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
            GGPPPhoenixAppKitAttachedCount += 1;
            GGPPLog(@"phoenix appkit attach scroller=1 cells=%ld", (long)cells.count);
        }
        BOOL hideRail = !navigator || cells.count < 2 || GGPPPhoenixLargeImmersiveOpen(scroller) || fullWindow;
        if (!hideRail) {
            GGPPPhoenixRailView *rail = GGPPPhoenixEnsureRail(scroller);
            GGPPPhoenixLayoutTicks(rail, scroller, cells);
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
        if (stars && !fullWindow) {
            starHost.clipsToBounds = NO;
            if (starHost.layer) {
                starHost.layer.masksToBounds = NO;
            }
            NSInteger index = 0;
            for (NSView *cell in cells) {
                NSString *snippet = GGPPPhoenixCellSnippet(cell);
                NSString *ident = GGPPPhoenixCellId(cell, scroller.window, index, snippet);
                GGPPPhoenixStarButton *star = GGPPPhoenixEnsureStar(starHost, cell, ident, GGPPPhoenixAppKitChatId(scroller.window));
                [liveStars addObject:[NSValue valueWithNonretainedObject:star]];
                starCount += 1;
                index += 1;
            }
        }
        GGPPPhoenixHideDisclaimerStrips(scroller);
        GGPPPhoenixWalk(scroller, 0, 24, ^(NSView *view, NSString *name) {
            if (!GGPPPhoenixClassLooksRow(name)) {
                return;
            }
            GGPPPhoenixStarButton *star = objc_getAssociatedObject(view, GGPPPhoenixStarKey);
            if (![star isKindOfClass:[GGPPPhoenixStarButton class]]) {
                return;
            }
            BOOL live = stars && !fullWindow && [liveStars containsObject:[NSValue valueWithNonretainedObject:star]];
            if (!live) {
                star.hidden = YES;
                [star removeFromSuperview];
                objc_setAssociatedObject(view, GGPPPhoenixStarKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
                return;
            }
            star.frame = [view convertRect:GGPPPhoenixStarFrame(view) toView:starHost];
            if (star.superview != starHost) {
                [star removeFromSuperview];
                [starHost addSubview:star positioned:NSWindowAbove relativeTo:nil];
            } else {
                [starHost addSubview:star positioned:NSWindowAbove relativeTo:nil];
            }
            star.hidden = NO;
            star.alphaValue = 1.0;
        });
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
        if (GGPPPhoenixAppKitScanLogs < 2 || now - GGPPPhoenixAppKitLastScanLog > 8.0) {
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
    if (!navigator && !starsOn) {
        GGPPPhoenixRemoveAllOverlays();
        return;
    }
    GGPPPhoenixApplyWK();
    NSTimeInterval now = CACurrentMediaTime();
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
    .detail = @"Tick rail on the AppKit transcript scroller (WK fallback). No gemini.google.com wrapper.",
    .section = @"Chats",
    .symbol = @"list.bullet.rectangle.portrait",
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
