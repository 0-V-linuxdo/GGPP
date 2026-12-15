#import "StdPatch.h"
#import "settings_host_html.h"
#import <QuartzCore/QuartzCore.h>
#import <WebKit/WebKit.h>

@interface GGPPSidebarSettingsButton : NSButton
@property(nonatomic, strong) NSTrackingArea *hoverArea;
@property(nonatomic, assign) BOOL hovered;
@end

@implementation GGPPSidebarSettingsButton

- (void)updateTrackingAreas {
    [super updateTrackingAreas];
    if (self.hoverArea) {
        [self removeTrackingArea:self.hoverArea];
    }
    NSTrackingAreaOptions opts = NSTrackingMouseEnteredAndExited | NSTrackingActiveAlways | NSTrackingInVisibleRect;
    self.hoverArea = [[NSTrackingArea alloc] initWithRect:self.bounds options:opts owner:self userInfo:nil];
    [self addTrackingArea:self.hoverArea];
}

- (void)viewDidChangeEffectiveAppearance {
    [super viewDidChangeEffectiveAppearance];
    [self syncAppearance];
}

- (void)syncAppearance {
    self.wantsLayer = YES;
    self.layer.cornerRadius = 14.0;
    NSAppearance *app = self.effectiveAppearance ?: self.window.effectiveAppearance ?: NSApp.effectiveAppearance;
    BOOL dark = [[app bestMatchFromAppearancesWithNames:@[ NSAppearanceNameDarkAqua, NSAppearanceNameAqua ]]
                 isEqualToString:NSAppearanceNameDarkAqua];
    if (self.hovered) {
        self.layer.backgroundColor = (dark
            ? [NSColor colorWithSRGBRed:227.0 / 255.0 green:227.0 / 255.0 blue:227.0 / 255.0 alpha:0.10]
            : [NSColor colorWithSRGBRed:68.0 / 255.0 green:71.0 / 255.0 blue:70.0 / 255.0 alpha:0.08]).CGColor;
        self.contentTintColor = dark
            ? [NSColor whiteColor]
            : [NSColor colorWithSRGBRed:31.0 / 255.0 green:31.0 / 255.0 blue:31.0 / 255.0 alpha:1.0];
    } else {
        self.layer.backgroundColor = [NSColor clearColor].CGColor;
        self.contentTintColor = dark
            ? [NSColor colorWithSRGBRed:227.0 / 255.0 green:227.0 / 255.0 blue:227.0 / 255.0 alpha:0.90]
            : [NSColor colorWithSRGBRed:68.0 / 255.0 green:71.0 / 255.0 blue:70.0 / 255.0 alpha:0.90];
    }
}

- (void)mouseEntered:(NSEvent *)event {
    (void)event;
    self.hovered = YES;
    [self syncAppearance];
}

- (void)mouseExited:(NSEvent *)event {
    (void)event;
    self.hovered = NO;
    [self syncAppearance];
}

@end

@interface GGPPHost : NSObject <WKScriptMessageHandler, WKNavigationDelegate, NSMenuItemValidation, NSMenuDelegate>
@property(nonatomic, strong) NSWindow *window;
@property(nonatomic, strong) WKWebView *webView;
@property(nonatomic, strong) NSMenuItem *patchesMenuItem;
@property(nonatomic, strong) NSMenuItem *ggppTopItem;
@property(nonatomic, strong) NSStatusItem *statusItem;
@property(nonatomic, assign) BOOL menuObserverInstalled;
@property(nonatomic, assign) BOOL webReady;
@property(nonatomic, copy) NSString *pendingTab;
@property(nonatomic, copy) NSString *pendingPatchKey;
@property(nonatomic, assign) BOOL modalOpen;
@property(nonatomic, strong) NSEvent *lastMouseDownEvent;
@property(nonatomic, strong) NSView *topDragView;
@property(nonatomic, strong) id hostMouseMonitor;
@end

@interface GGPPHostTopDragView : NSView
@property(nonatomic, weak) GGPPHost *host;
@property(nonatomic, assign) NSPoint dragStartLocationInWindow;
@property(nonatomic, assign) BOOL manualDragging;
@end

@implementation GGPPHostTopDragView

- (BOOL)mouseDownCanMoveWindow {
    return YES;
}

- (BOOL)acceptsFirstMouse:(NSEvent *)event {
    (void)event;
    return YES;
}

- (NSView *)hitTest:(NSPoint)point {
    if (self.host.modalOpen) {
        return nil;
    }
    return [super hitTest:point];
}

- (void)mouseDown:(NSEvent *)event {
    self.dragStartLocationInWindow = event.locationInWindow;
    self.manualDragging = NO;
    [self.window makeKeyAndOrderFront:nil];
    if (([NSEvent pressedMouseButtons] & 1) != 0) {
        [self.window performWindowDragWithEvent:event];
    } else {
        self.manualDragging = YES;
    }
}

- (void)mouseDragged:(NSEvent *)event {
    if (!self.manualDragging || !self.window) {
        return;
    }
    CGFloat dx = event.locationInWindow.x - self.dragStartLocationInWindow.x;
    CGFloat dy = event.locationInWindow.y - self.dragStartLocationInWindow.y;
    NSPoint o = self.window.frame.origin;
    [self.window setFrameOrigin:NSMakePoint(o.x + dx, o.y + dy)];
}

- (void)mouseUp:(NSEvent *)event {
    (void)event;
    self.manualDragging = NO;
}

@end

static NSString *GGPPUsageTitleCached;

static NSString *GGPPHostUsageText(void) {
    GGPPPatch *up = GGPPPatchNamed(@"usageDisplay");
    BOOL usageOn = up ? GGPPEffectiveOn(up) : YES;
    if (!usageOn) {
        return @"Usage: off";
    }
    NSString *raw = GGPPUsageTitleCached.length ? GGPPUsageTitleCached : @"waiting for GetUsageInfo";
    while ([raw hasPrefix:@"Usage: "]) {
        raw = [raw substringFromIndex:7];
    }
    if ([raw hasPrefix:@"Usage:"]) {
        raw = [[raw substringFromIndex:6] stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceCharacterSet]];
    }
    if (!raw.length || [[raw lowercaseString] isEqualToString:@"off"]) {
        raw = @"waiting for GetUsageInfo";
    }
    return [NSString stringWithFormat:@"Usage: %@", raw];
}

static NSString *GGPPHostThemeName(void) {
    NSAppearance *app = NSApp.effectiveAppearance;
    NSAppearanceName match = [app bestMatchFromAppearancesWithNames:@[ NSAppearanceNameDarkAqua, NSAppearanceNameAqua ]];
    return [match isEqualToString:NSAppearanceNameDarkAqua] ? @"dark" : @"light";
}

@interface GGPPHost (MenuHooks)
- (void)refreshMenusForced:(BOOL)forced;
- (void)ensureAppMenuItemsInMenu:(NSMenu *)appMenu forced:(BOOL)forced;
- (NSMenu *)geminiAppMenu;
@end

static GGPPHost *GGPPHostShared;
static BOOL GGPPInMenuHook = NO;

static NSMutableDictionary<NSString *, NSValue *> *GGPPMenuNeedsUpdateOrigs;
static NSMutableDictionary<NSString *, NSValue *> *GGPPMenuWillOpenOrigs;
static NSMutableDictionary<NSString *, NSValue *> *GGPPMenuUpdateOrigs;
static NSMutableDictionary<NSString *, NSValue *> *GGPPMenuSetDelegateOrigs;
static IMP GGPPAppOrigSetMainMenu = NULL;

static NSMutableSet<NSString *> *GGPPActiveMenuNeedsUpdate;
static NSMutableSet<NSString *> *GGPPActiveMenuWillOpen;
static NSMutableSet<NSString *> *GGPPActiveMenuUpdate;
static NSMutableSet<NSString *> *GGPPActiveMenuSetDelegate;

static Class GGPPDefiningClassForSelector(Class cls, SEL sel) {
    for (Class cur = cls; cur != Nil; cur = class_getSuperclass(cur)) {
        unsigned int count = 0;
        Method *list = class_copyMethodList(cur, &count);
        BOOL found = NO;
        if (list) {
            for (unsigned int i = 0; i < count; i++) {
                if (method_getName(list[i]) == sel) {
                    found = YES;
                    break;
                }
            }
            free(list);
        }
        if (found) {
            return cur;
        }
    }
    return Nil;
}

static void GGPPInstallHookForClass(Class cls,
                                    SEL sel,
                                    IMP replacement,
                                    NSMutableDictionary<NSString *, NSValue *> *origDict) {
    if (!cls || !sel || !replacement || !origDict) {
        return;
    }
    Class defCls = GGPPDefiningClassForSelector(cls, sel);
    if (!defCls) {
        return;
    }
    NSString *key = NSStringFromClass(defCls);
    if (!key.length || origDict[key]) {
        return;
    }
    Method m = class_getInstanceMethod(defCls, sel);
    if (!m) {
        return;
    }
    IMP orig = method_setImplementation(m, replacement);
    if (orig) {
        origDict[key] = [NSValue valueWithPointer:(const void *)orig];
    }
}

static void GGPPSyncMenusAfterTargetMenu(NSMenu *menu) {
    if (GGPPInMenuHook || !GGPPHostShared || ![NSThread isMainThread] || !menu) {
        return;
    }
    NSMenu *main = NSApp.mainMenu;
    NSMenu *appMenu = [GGPPHostShared geminiAppMenu];
    BOOL isTopGGPP = (GGPPHostShared.ggppTopItem && menu == GGPPHostShared.ggppTopItem.submenu);
    if (menu != main && menu != appMenu && !isTopGGPP) {
        return;
    }
    GGPPInMenuHook = YES;
    @try {
        if (menu == appMenu) {
            [GGPPHostShared ensureAppMenuItemsInMenu:menu forced:NO];
        } else {
            [GGPPHostShared refreshMenusForced:NO];
        }
    } @finally {
        GGPPInMenuHook = NO;
    }
}

static void GGPPHookMenuDelegateObject(id delegate);

static void GGPPDelegateHookedMenuNeedsUpdate(id self, SEL _cmd, NSMenu *menu) {
    for (Class c = object_getClass(self); c != Nil; c = class_getSuperclass(c)) {
        NSString *cname = NSStringFromClass(c);
        NSValue *v = cname.length ? GGPPMenuNeedsUpdateOrigs[cname] : nil;
        if (!v) {
            continue;
        }
        NSString *tok = [NSString stringWithFormat:@"%p:%@", (__bridge void *)self, cname];
        if ([GGPPActiveMenuNeedsUpdate containsObject:tok]) {
            continue;
        }
        IMP orig = (IMP)v.pointerValue;
        [GGPPActiveMenuNeedsUpdate addObject:tok];
        @try {
            if (orig) {
                ((void (*)(id, SEL, NSMenu *))orig)(self, _cmd, menu);
            }
        } @finally {
            [GGPPActiveMenuNeedsUpdate removeObject:tok];
        }
        break;
    }
    if (GGPPActiveMenuNeedsUpdate.count == 0) {
        GGPPSyncMenusAfterTargetMenu(menu);
    }
}

static void GGPPDelegateHookedMenuWillOpen(id self, SEL _cmd, NSMenu *menu) {
    for (Class c = object_getClass(self); c != Nil; c = class_getSuperclass(c)) {
        NSString *cname = NSStringFromClass(c);
        NSValue *v = cname.length ? GGPPMenuWillOpenOrigs[cname] : nil;
        if (!v) {
            continue;
        }
        NSString *tok = [NSString stringWithFormat:@"%p:%@", (__bridge void *)self, cname];
        if ([GGPPActiveMenuWillOpen containsObject:tok]) {
            continue;
        }
        IMP orig = (IMP)v.pointerValue;
        [GGPPActiveMenuWillOpen addObject:tok];
        @try {
            if (orig) {
                ((void (*)(id, SEL, NSMenu *))orig)(self, _cmd, menu);
            }
        } @finally {
            [GGPPActiveMenuWillOpen removeObject:tok];
        }
        break;
    }
    if (GGPPActiveMenuWillOpen.count == 0) {
        GGPPSyncMenusAfterTargetMenu(menu);
    }
}

static void GGPPHookMenuDelegateClass(Class cls) {
    if (!cls) {
        return;
    }
    if ([cls instancesRespondToSelector:@selector(menuNeedsUpdate:)]) {
        GGPPInstallHookForClass(cls,
                                @selector(menuNeedsUpdate:),
                                (IMP)GGPPDelegateHookedMenuNeedsUpdate,
                                GGPPMenuNeedsUpdateOrigs);
    }
    if ([cls instancesRespondToSelector:@selector(menuWillOpen:)]) {
        GGPPInstallHookForClass(cls,
                                @selector(menuWillOpen:),
                                (IMP)GGPPDelegateHookedMenuWillOpen,
                                GGPPMenuWillOpenOrigs);
    }
}

static void GGPPHookMenuDelegateObject(id delegate) {
    if (!delegate || delegate == GGPPHostShared || ![NSThread isMainThread]) {
        return;
    }
    GGPPHookMenuDelegateClass(object_getClass(delegate));
}

static void GGPPMenuHookedUpdate(NSMenu *self, SEL _cmd) {
    for (Class c = object_getClass(self); c != Nil; c = class_getSuperclass(c)) {
        NSString *cname = NSStringFromClass(c);
        NSValue *v = cname.length ? GGPPMenuUpdateOrigs[cname] : nil;
        if (!v) {
            continue;
        }
        NSString *tok = [NSString stringWithFormat:@"%p:%@", (__bridge void *)self, cname];
        if ([GGPPActiveMenuUpdate containsObject:tok]) {
            continue;
        }
        IMP orig = (IMP)v.pointerValue;
        [GGPPActiveMenuUpdate addObject:tok];
        @try {
            if (orig) {
                ((void (*)(id, SEL))orig)(self, _cmd);
            }
        } @finally {
            [GGPPActiveMenuUpdate removeObject:tok];
        }
        break;
    }
    if (GGPPActiveMenuUpdate.count == 0) {
        GGPPHookMenuDelegateObject(self.delegate);
        GGPPSyncMenusAfterTargetMenu(self);
    }
}

static void GGPPMenuHookedSetDelegate(NSMenu *self, SEL _cmd, id<NSMenuDelegate> delegate) {
    for (Class c = object_getClass(self); c != Nil; c = class_getSuperclass(c)) {
        NSString *cname = NSStringFromClass(c);
        NSValue *v = cname.length ? GGPPMenuSetDelegateOrigs[cname] : nil;
        if (!v) {
            continue;
        }
        NSString *tok = [NSString stringWithFormat:@"%p:%@", (__bridge void *)self, cname];
        if ([GGPPActiveMenuSetDelegate containsObject:tok]) {
            continue;
        }
        IMP orig = (IMP)v.pointerValue;
        [GGPPActiveMenuSetDelegate addObject:tok];
        @try {
            if (orig) {
                ((void (*)(id, SEL, id))orig)(self, _cmd, delegate);
            }
        } @finally {
            [GGPPActiveMenuSetDelegate removeObject:tok];
        }
        break;
    }
    GGPPHookMenuDelegateObject(delegate);
}

static void GGPPAppHookedSetMainMenu(NSApplication *self, SEL _cmd, NSMenu *menu) {
    if (GGPPAppOrigSetMainMenu) {
        ((void (*)(id, SEL, NSMenu *))GGPPAppOrigSetMainMenu)(self, _cmd, menu);
    }
    if (GGPPInMenuHook || !GGPPHostShared || ![NSThread isMainThread]) {
        return;
    }
    GGPPInMenuHook = YES;
    @try {
        [GGPPHostShared refreshMenusForced:NO];
    } @finally {
        GGPPInMenuHook = NO;
    }
}

@implementation GGPPHost

+ (instancetype)shared {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        GGPPHostShared = [[GGPPHost alloc] init];
    });
    return GGPPHostShared;
}

- (BOOL)validateMenuItem:(NSMenuItem *)menuItem {
    (void)menuItem;
    return YES;
}

- (NSMenu *)geminiAppMenu {
    NSMenu *main = NSApp.mainMenu;
    if (!main.numberOfItems) {
        return nil;
    }
    for (NSMenuItem *item in main.itemArray) {
        NSString *title = item.title ?: @"";
        NSString *subTitle = item.submenu.title ?: @"";
        if ([title isEqualToString:@"Gemini"] || [title hasPrefix:@"Gemini"] ||
            [subTitle isEqualToString:@"Gemini"] || [subTitle hasPrefix:@"Gemini"]) {
            return item.submenu;
        }
    }
    return main.itemArray[0].submenu;
}

- (BOOL)looksSettingsItem:(NSMenuItem *)item {
    NSString *title = item.title ?: @"";
    if ([title hasPrefix:@"Settings"] ||
        [title hasPrefix:@"Preferences"] ||
        [title hasPrefix:@"设置"] ||
        [title hasPrefix:@"偏好设置"]) {
        return YES;
    }
    NSEventModifierFlags mods = item.keyEquivalentModifierMask & NSEventModifierFlagDeviceIndependentFlagsMask;
    return [item.keyEquivalent isEqualToString:@","] && mods == NSEventModifierFlagCommand;
}

- (NSMenuItem *)patchesMenuItemWithTitle:(NSString *)title {
    NSMenuItem *patches = [[NSMenuItem alloc] initWithTitle:title ?: @"Patches…"
                                                    action:@selector(showWindow)
                                             keyEquivalent:@","];
    patches.target = self;
    patches.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagShift;
    return patches;
}

- (void)syncQuickJumpInMenu:(NSMenu *)menu afterItem:(NSMenuItem *)anchor forced:(BOOL)forced {
    if (!menu) {
        return;
    }
    NSMenuItem *existing = nil;
    for (NSMenuItem *item in menu.itemArray) {
        if ([item.representedObject isKindOfClass:[NSString class]] &&
            [(NSString *)item.representedObject isEqualToString:@"GGPP.QuickJump"]) {
            existing = item;
            break;
        }
    }
    GGPPPatch *flyout = GGPPPatchNamed(@"settingsFlyout");
    BOOL flyoutOn = flyout && GGPPEffectiveOn(flyout);
    if (!flyoutOn) {
        if (existing) {
            [menu removeItem:existing];
        }
        return;
    }
    if (!existing) {
        existing = [[NSMenuItem alloc] initWithTitle:@"Quick Jump" action:nil keyEquivalent:@""];
        existing.representedObject = @"GGPP.QuickJump";
        existing.submenu = GGPPBuildSettingsFlyoutMenu();
        NSInteger idx = anchor ? [menu indexOfItem:anchor] : -1;
        if (idx >= 0 && idx + 1 <= (NSInteger)menu.numberOfItems) {
            [menu insertItem:existing atIndex:idx + 1];
        } else {
            [menu addItem:existing];
        }
    } else {
        if (forced || !existing.submenu) {
            existing.submenu = GGPPBuildSettingsFlyoutMenu();
        }
        NSInteger idx = anchor ? [menu indexOfItem:anchor] : -1;
        if (idx >= 0) {
            NSInteger qIdx = [menu indexOfItem:existing];
            NSInteger wantIdx = (qIdx < idx) ? idx : (idx + 1);
            if (qIdx != wantIdx) {
                [menu removeItem:existing];
                [menu insertItem:existing atIndex:MIN(wantIdx, (NSInteger)menu.numberOfItems)];
            }
        }
    }
}

- (NSMenuItem *)actionMenuItemWithTitle:(NSString *)title
                                   action:(SEL)action
                            keyEquivalent:(NSString *)key
                                modifiers:(NSEventModifierFlags)mods {
    NSMenuItem *item = [[NSMenuItem alloc] initWithTitle:title
                                                  action:action
                                           keyEquivalent:key ?: @""];
    item.target = self;
    if (key.length) {
        item.keyEquivalentModifierMask = mods;
    }
    return item;
}

- (NSMenu *)ggppPatchesMenu {
    NSMenu *menu = [[NSMenu alloc] initWithTitle:@"GG++"];
    NSMenuItem *patches = [self patchesMenuItemWithTitle:@"Patches…"];
    [menu addItem:patches];
    [self syncQuickJumpInMenu:menu afterItem:patches forced:YES];
    [menu addItem:[NSMenuItem separatorItem]];
    [menu addItem:[self actionMenuItemWithTitle:@"Export Chat…"
                                         action:@selector(exportChat)
                                  keyEquivalent:@"e"
                                      modifiers:NSEventModifierFlagCommand | NSEventModifierFlagShift]];
    [menu addItem:[self actionMenuItemWithTitle:@"Starred Messages…"
                                         action:@selector(showStarred)
                                  keyEquivalent:@"s"
                                      modifiers:NSEventModifierFlagCommand | NSEventModifierFlagShift]];
    [menu addItem:[self actionMenuItemWithTitle:@"Input History…"
                                         action:@selector(showHistory)
                                  keyEquivalent:@""
                                      modifiers:0]];
    [menu addItem:[self actionMenuItemWithTitle:@"Quote Selection"
                                         action:@selector(quoteSelection)
                                  keyEquivalent:@"q"
                                      modifiers:NSEventModifierFlagCommand | NSEventModifierFlagShift]];
    [menu addItem:[self actionMenuItemWithTitle:@"Toggle Sidebar"
                                         action:@selector(toggleSidebar)
                                  keyEquivalent:@""
                                      modifiers:0]];
    [menu addItem:[NSMenuItem separatorItem]];
    [menu addItem:[self actionMenuItemWithTitle:@"Copy View Tree"
                                         action:@selector(copyTree)
                                  keyEquivalent:@""
                                      modifiers:0]];
    [menu addItem:[self actionMenuItemWithTitle:@"Open Log"
                                         action:@selector(openLog)
                                  keyEquivalent:@""
                                      modifiers:0]];
    return menu;
}

- (void)installStatusItem {
    if (self.statusItem) {
        [[NSStatusBar systemStatusBar] removeStatusItem:self.statusItem];
        self.statusItem = nil;
        GGPPLog(@"status item removed");
    }
}

- (void)installTopLevelMenu {
    NSMenu *main = NSApp.mainMenu;
    if (!main) {
        return;
    }
    for (NSMenuItem *item in main.itemArray) {
        if ([item.title isEqualToString:@"GG++"]) {
            self.ggppTopItem = item;
            if (!item.submenu) {
                item.submenu = [self ggppPatchesMenu];
            }
            return;
        }
    }
    NSMenuItem *top = [[NSMenuItem alloc] initWithTitle:@"GG++" action:nil keyEquivalent:@""];
    top.submenu = [self ggppPatchesMenu];
    NSInteger insertAt = (NSInteger)main.numberOfItems;
    for (NSInteger i = 0; i < (NSInteger)main.numberOfItems; i++) {
        if ([main.itemArray[(NSUInteger)i].title hasPrefix:@"帮助"] ||
            [main.itemArray[(NSUInteger)i].title hasPrefix:@"Help"]) {
            insertAt = i;
            break;
        }
    }
    [main insertItem:top atIndex:insertAt];
    self.ggppTopItem = top;
    GGPPLog(@"GG++ menu installed");
}

- (void)ensureAppMenuItemsInMenu:(NSMenu *)appMenu forced:(BOOL)forced {
    if (!appMenu) {
        return;
    }
    NSInteger settingsIdx = -1;
    NSMenuItem *patches = nil;
    for (NSInteger i = 0; i < (NSInteger)appMenu.numberOfItems; i++) {
        NSMenuItem *item = appMenu.itemArray[(NSUInteger)i];
        if (settingsIdx < 0 && [self looksSettingsItem:item]) {
            settingsIdx = i;
        }
        if (!patches &&
            ((item.target == self && item.action == @selector(showWindow)) ||
             [item.title isEqualToString:@"Patches…"] ||
             [item.title isEqualToString:@"Patches"] ||
             [item.title isEqualToString:@"GG++"])) {
            patches = item;
        }
    }
    BOOL inserted = NO;
    if (!patches) {
        patches = [self patchesMenuItemWithTitle:@"Patches…"];
        NSInteger insertAt = (settingsIdx >= 0 && settingsIdx + 1 <= (NSInteger)appMenu.numberOfItems)
            ? (settingsIdx + 1)
            : (NSInteger)appMenu.numberOfItems;
        [appMenu insertItem:patches atIndex:insertAt];
        inserted = YES;
    } else {
        patches.title = @"Patches…";
        patches.target = self;
        patches.action = @selector(showWindow);
        patches.keyEquivalent = @",";
        patches.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagShift;
        if (patches.submenu) {
            patches.submenu = nil;
        }
        if (settingsIdx >= 0) {
            NSInteger curIdx = [appMenu indexOfItem:patches];
            NSInteger wantIdx = (curIdx < settingsIdx) ? settingsIdx : (settingsIdx + 1);
            if (curIdx != wantIdx) {
                [appMenu removeItem:patches];
                [appMenu insertItem:patches atIndex:MIN(wantIdx, (NSInteger)appMenu.numberOfItems)];
            }
        }
    }
    self.patchesMenuItem = patches;
    [self syncQuickJumpInMenu:appMenu afterItem:patches forced:forced];
    if (inserted) {
        NSMutableArray<NSString *> *titles = [NSMutableArray array];
        for (NSMenuItem *item in appMenu.itemArray) {
            [titles addObject:item.title.length ? item.title : @"(empty)"];
        }
        GGPPLog(@"app menu patches installed titles=%@", [titles componentsJoinedByString:@" | "]);
    }
}

- (void)refreshMenusForced:(BOOL)forced {
    [self installTopLevelMenu];
    [self installStatusItem];
    NSMenu *main = NSApp.mainMenu;
    if (main) {
        GGPPHookMenuDelegateObject(main.delegate);
        for (NSMenuItem *topItem in main.itemArray) {
            GGPPHookMenuDelegateObject(topItem);
            GGPPHookMenuDelegateObject(topItem.submenu.delegate);
        }
    }
    if (self.ggppTopItem.submenu) {
        NSMenuItem *topPatches = nil;
        for (NSMenuItem *item in self.ggppTopItem.submenu.itemArray) {
            if (item.action == @selector(showWindow) || [item.title isEqualToString:@"Patches…"]) {
                topPatches = item;
                break;
            }
        }
        [self syncQuickJumpInMenu:self.ggppTopItem.submenu afterItem:topPatches forced:forced];
    }
    NSMenu *appMenu = [self geminiAppMenu];
    if (!appMenu) {
        return;
    }
    GGPPHookMenuDelegateObject(appMenu.delegate);
    [self ensureAppMenuItemsInMenu:appMenu forced:forced];
}

- (void)installAppMenu {
    [self refreshMenusForced:YES];
}

- (void)start {
    GGPPHostShared = self;
    static dispatch_once_t menuHookOnce;
    dispatch_once(&menuHookOnce, ^{
        GGPPMenuNeedsUpdateOrigs = [NSMutableDictionary dictionary];
        GGPPMenuWillOpenOrigs = [NSMutableDictionary dictionary];
        GGPPMenuUpdateOrigs = [NSMutableDictionary dictionary];
        GGPPMenuSetDelegateOrigs = [NSMutableDictionary dictionary];
        GGPPActiveMenuNeedsUpdate = [NSMutableSet set];
        GGPPActiveMenuWillOpen = [NSMutableSet set];
        GGPPActiveMenuUpdate = [NSMutableSet set];
        GGPPActiveMenuSetDelegate = [NSMutableSet set];

        for (NSString *cname in @[ @"NSMenu", @"SwiftUI.SwiftUIMenu", @"SwiftUI.PresentationBridgeMenu" ]) {
            Class entry = NSClassFromString(cname);
            if (entry) {
                GGPPInstallHookForClass(entry,
                                        @selector(update),
                                        (IMP)GGPPMenuHookedUpdate,
                                        GGPPMenuUpdateOrigs);
                GGPPInstallHookForClass(entry,
                                        @selector(setDelegate:),
                                        (IMP)GGPPMenuHookedSetDelegate,
                                        GGPPMenuSetDelegateOrigs);
            }
        }
        GGPPHookMenuDelegateClass(NSClassFromString(@"SwiftUI.AppKitMainMenuItem"));
        GGPPHookMenuDelegateClass(NSClassFromString(@"SwiftUI.SharedMenuDelegate"));

        Method mSetMain = class_getInstanceMethod([NSApplication class], @selector(setMainMenu:));
        if (mSetMain) {
            GGPPAppOrigSetMainMenu = method_setImplementation(mSetMain, (IMP)GGPPAppHookedSetMainMenu);
        }
    });
    [self refreshMenusForced:YES];
    if (self.menuObserverInstalled) {
        return;
    }
    self.menuObserverInstalled = YES;
    NSNotificationCenter *center = [NSNotificationCenter defaultCenter];
    __weak GGPPHost *weakSelf = self;
    [center addObserverForName:NSApplicationDidFinishLaunchingNotification
                        object:nil
                         queue:[NSOperationQueue mainQueue]
                    usingBlock:^(__unused NSNotification *note) {
        [weakSelf refreshMenusForced:YES];
    }];
    [center addObserverForName:NSMenuDidBeginTrackingNotification
                        object:nil
                         queue:nil
                    usingBlock:^(__unused NSNotification *note) {
        if ([NSThread isMainThread] && !GGPPInMenuHook) {
            GGPPInMenuHook = YES;
            @try {
                [weakSelf refreshMenusForced:NO];
            } @finally {
                GGPPInMenuHook = NO;
            }
        }
    }];
    static id keyMonitor;
    if (!keyMonitor) {
        keyMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown
                                                           handler:^NSEvent *(NSEvent *event) {
            NSEventModifierFlags mods = event.modifierFlags & (NSEventModifierFlagCommand | NSEventModifierFlagShift | NSEventModifierFlagOption | NSEventModifierFlagControl);
            if (mods == (NSEventModifierFlagCommand | NSEventModifierFlagShift) && event.keyCode == 43) {
                GGPPLog(@"hotkey cmd+shift+, showWindow");
                [weakSelf showWindow];
                return nil;
            }
            return event;
        }];
    }
    [[NSDistributedNotificationCenter defaultCenter] addObserverForName:@"AppleInterfaceThemeChangedNotification"
                                                                 object:nil
                                                                  queue:[NSOperationQueue mainQueue]
                                                             usingBlock:^(__unused NSNotification *note) {
        dispatch_async(dispatch_get_main_queue(), ^{
            GGPPHost *host = weakSelf;
            if (host.window) {
                host.window.backgroundColor = [GGPPHostThemeName() isEqualToString:@"dark"]
                    ? [NSColor colorWithSRGBRed:0x1e / 255.0 green:0x1f / 255.0 blue:0x20 / 255.0 alpha:1.0]
                    : [NSColor whiteColor];
            }
            [host pushState];
        });
    }];
    for (NSNumber *delay in @[ @0.6, @1.5, @3.0, @6.0 ]) {
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(delay.doubleValue * NSEC_PER_SEC)),
                       dispatch_get_main_queue(), ^{
            [weakSelf refreshMenusForced:YES];
        });
    }
}

- (void)copyTree {
    GGPPCopyViewTree();
}

- (void)exportChat {
    GGPPExportChatDialog();
}

- (void)showStarred {
    GGPPShowStarredMessages();
}

- (void)quoteSelection {
    GGPPQuoteCurrentSelection();
}

- (void)toggleSidebar {
    GGPPToggleSidebar();
}

- (void)openLog {
    NSString *path = [GGPPLogDir() stringByAppendingPathComponent:@"loader.log"];
    [[NSWorkspace sharedWorkspace] openURL:[NSURL fileURLWithPath:path]];
}

- (void)showHistory {
    GGPPShowInputHistory();
}

- (NSDictionary *)serializedState {
    NSMutableArray<NSDictionary *> *patches = [NSMutableArray arrayWithCapacity:GGPPPatchCount];
    for (NSUInteger i = 0; i < GGPPPatchCount; i++) {
        GGPPPatch *patch = (GGPPPatch *)GGPPPatches[i];
        NSMutableArray<NSDictionary *> *settings = [NSMutableArray array];
        if (patch->settings) {
            for (const GGPPSetting *s = patch->settings; s->kind != GGPPSettingNone; s++) {
                if (!s->key.length) {
                    continue;
                }
                if (s->kind == GGPPSettingBool) {
                    BOOL val = GGPPBoolSetting(patch, s->key, s->defaultBool);
                    [settings addObject:@{
                        @"kind": @"bool",
                        @"key": s->key,
                        @"value": @(val),
                        @"defaultBool": @(s->defaultBool)
                    }];
                } else if (s->kind == GGPPSettingNumber) {
                    double val = GGPPNumberSetting(patch, s->key, s->defaultNumber);
                    [settings addObject:@{
                        @"kind": @"number",
                        @"key": s->key,
                        @"value": @(val),
                        @"defaultNumber": @(s->defaultNumber),
                        @"min": @(s->min),
                        @"max": @(s->max)
                    }];
                } else if (s->kind == GGPPSettingString) {
                    NSString *val = GGPPStringSetting(patch, s->key, s->defaultString ?: @"");
                    [settings addObject:@{
                        @"kind": @"string",
                        @"key": s->key,
                        @"value": val ?: @"",
                        @"defaultString": s->defaultString ?: @""
                    }];
                }
            }
        }
        NSString *verifyText = @"";
        if (patch->verify) {
            verifyText = patch->verify(patch) ?: @"";
        }
        [patches addObject:@{
            @"key": patch->key ?: @"",
            @"title": patch->title ?: (patch->key ?: @""),
            @"detail": patch->detail ?: @"",
            @"section": patch->section ?: @"Patches",
            @"on": @(patch->on ? YES : NO),
            @"unavailable": @(patch->unavailable ? YES : NO),
            @"verify": verifyText,
            @"settings": settings
        }];
    }
    NSArray *favorites = [GGPPDefaults() arrayForKey:@"host.favorites"] ?: @[];
    NSArray *pins = [GGPPDefaults() arrayForKey:@"host.pins"] ?: @[];
    return @{
        @"theme": GGPPHostThemeName(),
        @"usage": GGPPHostUsageText(),
        @"favorites": favorites,
        @"pins": pins,
        @"patches": patches
    };
}

- (void)pushState {
    if (!self.webView || !self.webReady) {
        return;
    }
    NSData *json = [NSJSONSerialization dataWithJSONObject:[self serializedState] options:0 error:nil];
    if (!json) {
        return;
    }
    NSString *str = [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
    if (!str.length) {
        return;
    }
    NSString *js = [NSString stringWithFormat:@"window.GGPPHostUI&&window.GGPPHostUI.setState(%@);", str];
    [self.webView evaluateJavaScript:js completionHandler:nil];
}

- (void)pushUsage {
    if (!self.webView || !self.webReady) {
        return;
    }
    NSData *json = [NSJSONSerialization dataWithJSONObject:@[ GGPPHostUsageText() ] options:0 error:nil];
    if (!json) {
        return;
    }
    NSString *arr = [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
    if (!arr.length) {
        return;
    }
    NSString *js = [NSString stringWithFormat:@"window.GGPPHostUI&&window.GGPPHostUI.setUsage((%@)[0]);", arr];
    [self.webView evaluateJavaScript:js completionHandler:nil];
}

- (void)pushVerifyForPatch:(GGPPPatch *)patch {
    if (!patch || !self.webView || !self.webReady) {
        return;
    }
    NSString *verifyText = @"";
    if (patch->verify) {
        verifyText = patch->verify(patch) ?: @"";
    }
    NSData *json = [NSJSONSerialization dataWithJSONObject:@[ patch->key ?: @"", verifyText ] options:0 error:nil];
    if (!json) {
        return;
    }
    NSString *arr = [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
    if (!arr.length) {
        return;
    }
    NSString *js = [NSString stringWithFormat:@"window.GGPPHostUI&&window.GGPPHostUI.setVerify((%@)[0],(%@)[1]);", arr, arr];
    [self.webView evaluateJavaScript:js completionHandler:nil];
}

- (void)userContentController:(WKUserContentController *)controller
      didReceiveScriptMessage:(WKScriptMessage *)message {
    (void)controller;
    id body = message.body;
    if (![body isKindOfClass:[NSDictionary class]]) {
        return;
    }
    NSDictionary *msg = body;
    NSString *type = [msg[@"type"] description] ?: @"";
    if ([type isEqualToString:@"ready"]) {
        self.webReady = YES;
        [self pushState];
        return;
    }
    if ([type isEqualToString:@"toggle"]) {
        NSString *key = [msg[@"key"] description] ?: @"";
        BOOL on = [msg[@"on"] boolValue];
        GGPPPatch *patch = GGPPPatchNamed(key);
        if (patch && !patch->unavailable) {
            GGPPSetPatch(patch, on, YES);
            [self installAppMenu];
            [self pushVerifyForPatch:patch];
        }
        return;
    }
    if ([type isEqualToString:@"setSetting"]) {
        NSString *patchKey = [msg[@"patch"] description] ?: @"";
        NSString *settingKey = [msg[@"key"] description] ?: @"";
        NSString *kind = [msg[@"kind"] description] ?: @"";
        GGPPPatch *patch = GGPPPatchNamed(patchKey);
        if (!patch || !settingKey.length) {
            return;
        }
        if ([kind isEqualToString:@"bool"]) {
            GGPPSetBoolSetting(patch, settingKey, [msg[@"value"] boolValue]);
        } else if ([kind isEqualToString:@"number"]) {
            GGPPSetNumberSetting(patch, settingKey, [msg[@"value"] doubleValue]);
        } else if ([kind isEqualToString:@"string"]) {
            GGPPSetStringSetting(patch, settingKey, [msg[@"value"] description] ?: @"");
        }
        if (patch->apply) {
            patch->apply(patch);
        }
        GGPPApplyHides();
        [self refreshMenusForced:YES];
        [self pushVerifyForPatch:patch];
        return;
    }
    if ([type isEqualToString:@"resetSettings"]) {
        NSString *patchKey = [msg[@"patch"] description] ?: @"";
        GGPPPatch *patch = GGPPPatchNamed(patchKey);
        if (patch && patch->settings) {
            for (const GGPPSetting *s = patch->settings; s->kind != GGPPSettingNone; s++) {
                if (!s->key.length) {
                    continue;
                }
                if (s->kind == GGPPSettingBool) {
                    GGPPSetBoolSetting(patch, s->key, s->defaultBool);
                } else if (s->kind == GGPPSettingNumber) {
                    GGPPSetNumberSetting(patch, s->key, s->defaultNumber);
                } else if (s->kind == GGPPSettingString) {
                    GGPPSetStringSetting(patch, s->key, s->defaultString ?: @"");
                }
            }
            if (patch->apply) {
                patch->apply(patch);
            }
            GGPPApplyHides();
            [self refreshMenusForced:YES];
            [self pushState];
        }
        return;
    }
    if ([type isEqualToString:@"setFavorites"]) {
        if ([msg[@"value"] isKindOfClass:[NSArray class]]) {
            [GGPPDefaults() setObject:msg[@"value"] forKey:@"host.favorites"];
            [GGPPDefaults() synchronize];
        }
        return;
    }
    if ([type isEqualToString:@"setPins"]) {
        if ([msg[@"value"] isKindOfClass:[NSArray class]]) {
            [GGPPDefaults() setObject:msg[@"value"] forKey:@"host.pins"];
            [GGPPDefaults() synchronize];
        }
        return;
    }
    if ([type isEqualToString:@"startWindowDrag"]) {
        if (self.window && self.lastMouseDownEvent && ([NSEvent pressedMouseButtons] & 1) != 0) {
            [self.window performWindowDragWithEvent:self.lastMouseDownEvent];
        }
        return;
    }
    if ([type isEqualToString:@"moveWindowBy"]) {
        if (self.window) {
            double dx = [msg[@"dx"] doubleValue];
            double dy = [msg[@"dy"] doubleValue];
            NSPoint o = self.window.frame.origin;
            [self.window setFrameOrigin:NSMakePoint(o.x + dx, o.y - dy)];
        }
        return;
    }
    if ([type isEqualToString:@"closeWindow"]) {
        [self.window orderOut:nil];
        return;
    }
    if ([type isEqualToString:@"modalState"]) {
        self.modalOpen = [msg[@"open"] boolValue];
        return;
    }
    if ([type isEqualToString:@"action"]) {
        NSString *ident = [msg[@"id"] description] ?: @"";
        if ([ident isEqualToString:@"exportChat"]) {
            [self exportChat];
        } else if ([ident isEqualToString:@"showStarred"]) {
            [self showStarred];
        } else if ([ident isEqualToString:@"showHistory"]) {
            [self showHistory];
        } else if ([ident isEqualToString:@"quoteSelection"]) {
            [self quoteSelection];
        } else if ([ident isEqualToString:@"toggleSidebar"]) {
            [self toggleSidebar];
        } else if ([ident isEqualToString:@"copyTree"]) {
            [self copyTree];
        } else if ([ident isEqualToString:@"openLog"]) {
            [self openLog];
        }
    }
}

- (void)flyoutOpenSettings:(id)sender {
    (void)sender;
    [self openSection:@"plugins" patchKey:nil];
}

- (void)flyoutOpenTab:(NSMenuItem *)sender {
    NSString *tab = [sender.representedObject isKindOfClass:[NSString class]] ? sender.representedObject : @"plugins";
    [self openSection:tab patchKey:nil];
}

- (void)flyoutOpenPlugin:(NSMenuItem *)sender {
    NSString *key = [sender.representedObject isKindOfClass:[NSString class]] ? sender.representedObject : @"";
    [self openSection:@"plugins" patchKey:key.length ? key : nil];
}

- (void)applyPendingSection {
    if (!self.webReady || !self.webView || !self.pendingTab.length) {
        return;
    }
    NSString *tab = self.pendingTab;
    NSString *patchKey = self.pendingPatchKey ?: @"";
    self.pendingTab = nil;
    self.pendingPatchKey = nil;
    NSData *json = [NSJSONSerialization dataWithJSONObject:@[ tab, patchKey ] options:0 error:nil];
    NSString *args = json ? [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding] : @"[\"plugins\",\"\"]";
    NSString *js = [NSString stringWithFormat:@"if(window.GGPPHostUI&&window.GGPPHostUI.openSection){var a=%@;window.GGPPHostUI.openSection(a[0],a[1]);}", args];
    [self.webView evaluateJavaScript:js completionHandler:nil];
}

- (void)openSection:(NSString *)tab patchKey:(NSString *)patchKey {
    self.pendingTab = tab.length ? tab : @"plugins";
    self.pendingPatchKey = patchKey ?: @"";
    [self showWindow];
    [self applyPendingSection];
}

- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
    (void)webView;
    (void)navigation;
    self.webReady = YES;
    [self pushState];
    [self applyPendingSection];
}

- (void)webViewWebContentProcessDidTerminate:(WKWebView *)webView {
    GGPPLog(@"host webContentProcessDidTerminate; reloading");
    self.webReady = NO;
    NSString *html = [NSString stringWithUTF8String:GGPPSettingsHostHTML];
    [webView loadHTMLString:html baseURL:nil];
}

- (void)showWindow {
    GGPPLog(@"host showWindow existing=%d", self.window != nil ? 1 : 0);
    if (self.window) {
        self.modalOpen = NO;
        self.window.backgroundColor = [GGPPHostThemeName() isEqualToString:@"dark"]
            ? [NSColor colorWithSRGBRed:0x1e / 255.0 green:0x1f / 255.0 blue:0x20 / 255.0 alpha:1.0]
            : [NSColor whiteColor];
        BOOL onScreen = NO;
        for (NSScreen *scr in NSScreen.screens) {
            if (NSIntersectsRect(self.window.frame, scr.visibleFrame)) {
                onScreen = YES;
                break;
            }
        }
        if (!onScreen) {
            [self.window center];
        }
        if (self.window.isMiniaturized) {
            [self.window deminiaturize:nil];
        }
        [self pushState];
        [self.window makeKeyAndOrderFront:nil];
        [self.window orderFrontRegardless];
        [NSApp activateIgnoringOtherApps:YES];
        return;
    }
    NSRect frame = NSMakeRect(0, 0, 960, 740);
    NSWindow *window = [[NSWindow alloc] initWithContentRect:frame
                                                   styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable | NSWindowStyleMaskFullSizeContentView
                                                     backing:NSBackingStoreBuffered
                                                       defer:NO];
    window.title = @"GG++";
    window.titleVisibility = NSWindowTitleHidden;
    window.titlebarAppearsTransparent = YES;
    window.movableByWindowBackground = NO;
    window.releasedWhenClosed = NO;
    window.collectionBehavior = NSWindowCollectionBehaviorMoveToActiveSpace | NSWindowCollectionBehaviorFullScreenAuxiliary;
    window.minSize = NSMakeSize(760, 540);
    window.backgroundColor = [GGPPHostThemeName() isEqualToString:@"dark"]
        ? [NSColor colorWithSRGBRed:0x1e / 255.0 green:0x1f / 255.0 blue:0x20 / 255.0 alpha:1.0]
        : [NSColor whiteColor];

    WKWebViewConfiguration *config = [[WKWebViewConfiguration alloc] init];
    WKUserContentController *ucc = [[WKUserContentController alloc] init];
    [ucc addScriptMessageHandler:self name:@"ggppHost"];
    config.userContentController = ucc;

    WKWebView *wv = [[WKWebView alloc] initWithFrame:window.contentView.bounds configuration:config];
    wv.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    wv.navigationDelegate = self;
    [wv setValue:@NO forKey:@"drawsBackground"];
    [window.contentView addSubview:wv];

    CGFloat topH = 56.0;
    GGPPHostTopDragView *dragBar = [[GGPPHostTopDragView alloc] initWithFrame:NSMakeRect(78.0,
                                                                                        window.contentView.bounds.size.height - topH,
                                                                                        window.contentView.bounds.size.width - 78.0 - 52.0,
                                                                                        topH)];
    dragBar.autoresizingMask = NSViewWidthSizable | NSViewMinYMargin;
    dragBar.identifier = @"GGPP.HostTopDragView";
    dragBar.host = self;
    [window.contentView addSubview:dragBar positioned:NSWindowAbove relativeTo:wv];
    self.topDragView = dragBar;

    if (!self.hostMouseMonitor) {
        __weak GGPPHost *weakSelf = self;
        self.hostMouseMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskLeftMouseDown
                                                                      handler:^NSEvent *(NSEvent *event) {
            GGPPHost *strongSelf = weakSelf;
            if (strongSelf && strongSelf.window && event.window == strongSelf.window) {
                strongSelf.lastMouseDownEvent = event;
            }
            return event;
        }];
    }

    NSString *html = [NSString stringWithUTF8String:GGPPSettingsHostHTML];
    [wv loadHTMLString:html baseURL:nil];

    self.window = window;
    self.webView = wv;
    [window center];
    [window makeKeyAndOrderFront:nil];
    [window orderFrontRegardless];
    [NSApp activateIgnoringOtherApps:YES];
}

@end

void GGPPHostSetUsageTitle(NSString *title) {
    GGPPUsageTitleCached = [title copy];
    dispatch_async(dispatch_get_main_queue(), ^{
        [[GGPPHost shared] pushUsage];
    });
}

void GGPPStartHost(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        [[GGPPHost shared] start];
    });
}

void GGPPShowHost(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        GGPPHost *host = [GGPPHost shared];
        [host start];
        [host showWindow];
    });
}

WKWebView *GGPPHostWebView(void) {
    return [GGPPHost shared].webView;
}

NSMenu *GGPPBuildSettingsFlyoutMenu(void) {
    GGPPPatch *flyout = GGPPPatchNamed(@"settingsFlyout");
    BOOL showOpen = flyout ? GGPPBoolSetting(flyout, @"showOpenSettings", YES) : YES;
    BOOL showTabs = flyout ? GGPPBoolSetting(flyout, @"tabShortcuts", YES) : YES;
    BOOL showPlugins = flyout ? GGPPBoolSetting(flyout, @"pluginShortcuts", YES) : YES;

    GGPPHost *host = [GGPPHost shared];
    NSMenu *menu = [[NSMenu alloc] initWithTitle:@"GG++ Settings"];
    if (showOpen || (!showTabs && !showPlugins)) {
        NSMenuItem *openItem = [[NSMenuItem alloc] initWithTitle:@"Open Settings"
                                                          action:@selector(flyoutOpenSettings:)
                                                   keyEquivalent:@""];
        openItem.target = host;
        [menu addItem:openItem];
    }
    if (showTabs) {
        if (menu.numberOfItems > 0) {
            [menu addItem:[NSMenuItem separatorItem]];
        }
        NSMenuItem *pluginsItem = [[NSMenuItem alloc] initWithTitle:@"Plugins"
                                                             action:@selector(flyoutOpenTab:)
                                                      keyEquivalent:@""];
        pluginsItem.target = host;
        pluginsItem.representedObject = @"plugins";
        [menu addItem:pluginsItem];
    }
    if (showPlugins) {
        if (menu.numberOfItems > 0) {
            [menu addItem:[NSMenuItem separatorItem]];
        }
        NSMenu *sub = [[NSMenu alloc] initWithTitle:@"Plugin Settings"];
        NSMutableArray<NSValue *> *configurable = [NSMutableArray array];
        for (NSUInteger i = 0; i < GGPPPatchCount; i++) {
            GGPPPatch *p = (GGPPPatch *)GGPPPatches[i];
            if (p && p->settings != NULL && p->key.length) {
                [configurable addObject:[NSValue valueWithPointer:p]];
            }
        }
        [configurable sortUsingComparator:^NSComparisonResult(NSValue *a, NSValue *b) {
            GGPPPatch *pa = (GGPPPatch *)a.pointerValue;
            GGPPPatch *pb = (GGPPPatch *)b.pointerValue;
            return [(pa->title ?: pa->key) localizedCaseInsensitiveCompare:(pb->title ?: pb->key)];
        }];
        for (NSValue *val in configurable) {
            GGPPPatch *p = (GGPPPatch *)val.pointerValue;
            NSMenuItem *pi = [[NSMenuItem alloc] initWithTitle:(p->title ?: p->key)
                                                        action:@selector(flyoutOpenPlugin:)
                                                 keyEquivalent:@""];
            pi.target = host;
            pi.representedObject = p->key;
            [sub addItem:pi];
        }
        NSMenuItem *parentItem = [[NSMenuItem alloc] initWithTitle:@"Plugin settings" action:nil keyEquivalent:@""];
        parentItem.submenu = sub;
        [menu addItem:parentItem];
    }
    return menu;
}

static NSView *GGPPFindSidebarZoneInView(NSView *root, NSInteger depth) {
    if (!root || depth > 24) {
        return nil;
    }
    NSString *ident = root.identifier ?: @"";
    if (!ident.length && [root respondsToSelector:@selector(accessibilityIdentifier)]) {
        @try {
            ident = [root accessibilityIdentifier] ?: @"";
        } @catch (__unused NSException *ex) {
            ident = @"";
        }
    }
    if ([ident isEqualToString:@"tab_zone_sidebar"]) {
        return root;
    }
    for (NSView *sub in root.subviews) {
        NSView *hit = GGPPFindSidebarZoneInView(sub, depth + 1);
        if (hit) {
            return hit;
        }
    }
    return nil;
}

void GGPPHostRefreshMenus(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        [[GGPPHost shared] refreshMenusForced:YES];
    });
}

static NSMapTable<NSWindow *, GGPPSidebarSettingsButton *> *GGPPSidebarButtons;

/* SwiftUI's hosting view owns hit-testing in the sidebar, so mount the button on
 * window.contentView above SwiftUI overlays AND route clicks cleanly. */
static void GGPPInstallSidebarButtonMonitor(void) {
    static id monitor;
    static BOOL swallowNextLeftUp = NO;
    if (monitor) {
        return;
    }
    monitor = [NSEvent addLocalMonitorForEventsMatchingMask:(NSEventMaskLeftMouseDown | NSEventMaskLeftMouseUp | NSEventMaskRightMouseDown | NSEventMaskMouseMoved)
                                                    handler:^NSEvent *(NSEvent *event) {
        if (event.type == NSEventTypeLeftMouseUp && swallowNextLeftUp) {
            swallowNextLeftUp = NO;
            return nil;
        }
        NSWindow *w = event.window ?: [NSApp windowWithWindowNumber:event.windowNumber];
        if (!w || !GGPPSidebarButtons) {
            return event;
        }
        GGPPSidebarSettingsButton *btn = [GGPPSidebarButtons objectForKey:w];
        if (!btn || !btn.superview || btn.window != w || btn.isHiddenOrHasHiddenAncestor) {
            return event;
        }
        NSPoint p = [btn convertPoint:event.locationInWindow fromView:nil];
        BOOL inside = NSPointInRect(p, NSInsetRect(btn.bounds, -3.0, -3.0));
        if (event.type == NSEventTypeMouseMoved) {
            if (btn.hovered != inside) {
                btn.hovered = inside;
                [btn syncAppearance];
            }
            return event;
        }
        if (!inside) {
            if (btn.hovered) {
                btn.hovered = NO;
                [btn syncAppearance];
            }
            return event;
        }
        BOOL menuClick = event.type == NSEventTypeRightMouseDown ||
                         (event.modifierFlags & NSEventModifierFlagControl) != 0;
        GGPPLog(@"sidebar settings click menu=%d", menuClick ? 1 : 0);
        if (menuClick) {
            GGPPPatch *flyout = GGPPPatchNamed(@"settingsFlyout");
            if (flyout && GGPPEffectiveOn(flyout)) {
                [NSMenu popUpContextMenu:GGPPBuildSettingsFlyoutMenu() withEvent:event forView:btn];
                return nil;
            }
        }
        if (event.type == NSEventTypeLeftMouseDown) {
            swallowNextLeftUp = YES;
            btn.hovered = NO;
            [btn syncAppearance];
            [[GGPPHost shared] showWindow];
            return nil;
        }
        return event;
    }];
}

void GGPPHostSyncSidebarButton(void) {
    if (![NSThread isMainThread]) {
        dispatch_async(dispatch_get_main_queue(), ^{
            GGPPHostSyncSidebarButton();
        });
        return;
    }
    GGPPInstallSidebarButtonMonitor();
    if (!GGPPSidebarButtons) {
        GGPPSidebarButtons = [NSMapTable weakToStrongObjectsMapTable];
    }
    for (NSWindow *window in GGPPGeminiWindows()) {
        if (!window.visible || [window.title isEqualToString:@"GG++"]) {
            continue;
        }
        NSView *sidebar = GGPPFindSidebarZoneInView(window.contentView, 0);
        GGPPSidebarSettingsButton *btn = [GGPPSidebarButtons objectForKey:window];
        if (!sidebar) {
            if (btn) btn.hidden = YES;
            continue;
        }
        NSRect winRect = [sidebar convertRect:sidebar.bounds toView:nil];
        if (sidebar.isHiddenOrHasHiddenAncestor || winRect.size.width < 120.0 || NSMaxX(winRect) <= 80.0) {
            if (btn) btn.hidden = YES;
            continue;
        }
        NSView *host = sidebar.superview ?: window.contentView;
        if (!host) {
            continue;
        }
        if (!btn) {
            btn = [[GGPPSidebarSettingsButton alloc] initWithFrame:NSMakeRect(0, 0, 28, 28)];
            btn.identifier = @"GGPP.SidebarSettingsButton";
            btn.bordered = NO;
            btn.bezelStyle = NSBezelStyleShadowlessSquare;
            btn.imagePosition = NSImageOnly;
            btn.focusRingType = NSFocusRingTypeNone;
            btn.toolTip = @"GG++ Settings (⌘⇧,)";
            [btn setAccessibilityLabel:@"GG++ Settings"];
            NSImage *img = [NSImage imageWithSystemSymbolName:@"slider.horizontal.3"
                                     accessibilityDescription:@"GG++ Settings"];
            if (!img) {
                img = [NSImage imageWithSystemSymbolName:@"gearshape"
                                accessibilityDescription:@"GG++ Settings"];
            }
            if (@available(macOS 12.0, *)) {
                NSImageSymbolConfiguration *cfg = [NSImageSymbolConfiguration configurationWithPointSize:14.0
                                                                                                  weight:NSFontWeightMedium];
                img = [img imageWithSymbolConfiguration:cfg] ?: img;
            }
            btn.image = img;
            btn.target = [GGPPHost shared];
            btn.action = @selector(showWindow);
            [GGPPSidebarButtons setObject:btn forKey:window];
        }
        if (btn.superview != host) {
            [btn removeFromSuperview];
            [host addSubview:btn positioned:NSWindowAbove relativeTo:nil];
        } else if (host.subviews.lastObject != btn) {
            [host addSubview:btn positioned:NSWindowAbove relativeTo:nil];
        }
        NSRect local = [host convertRect:sidebar.bounds fromView:sidebar];
        CGFloat x = NSMaxX(local) - 42.0;
        CGFloat y = host.isFlipped ? (NSMaxY(local) - 42.0) : (NSMinY(local) + 14.0);
        NSRect desired = NSMakeRect(round(x), round(y), 28.0, 28.0);
        if (!NSEqualRects(btn.frame, desired)) {
            btn.frame = desired;
        }
        btn.hidden = NO;
        GGPPPatch *flyout = GGPPPatchNamed(@"settingsFlyout");
        btn.menu = (flyout && GGPPEffectiveOn(flyout)) ? GGPPBuildSettingsFlyoutMenu() : nil;
        [btn syncAppearance];
    }
}
