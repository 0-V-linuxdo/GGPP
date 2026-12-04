#import "StdPatch.h"

@interface GGPPHost : NSObject
@property(nonatomic, strong) NSWindow *window;
@property(nonatomic, strong) NSStackView *stack;
@property(nonatomic, strong) NSTextField *usageField;
@property(nonatomic, strong) NSMenuItem *patchesMenuItem;
@property(nonatomic, strong) NSMenuItem *ggppTopItem;
@property(nonatomic, strong) NSStatusItem *statusItem;
@property(nonatomic, assign) BOOL menuObserverInstalled;
@end

static NSString *GGPPUsageTitleCached;

@implementation GGPPHost

static GGPPHost *GGPPHostShared;

+ (instancetype)shared {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        GGPPHostShared = [[GGPPHost alloc] init];
    });
    return GGPPHostShared;
}

- (NSMenu *)geminiAppMenu {
    NSMenu *main = NSApp.mainMenu;
    if (!main.numberOfItems) {
        return nil;
    }
    for (NSMenuItem *item in main.itemArray) {
        NSString *title = item.title ?: @"";
        if ([title isEqualToString:@"Gemini"] || [title hasPrefix:@"Gemini"]) {
            return item.submenu;
        }
    }
    if (main.numberOfItems > 1) {
        return main.itemArray[1].submenu;
    }
    return nil;
}

- (BOOL)looksSettingsItem:(NSMenuItem *)item {
    NSString *title = item.title ?: @"";
    return [title hasPrefix:@"Settings"] ||
           [title hasPrefix:@"Preferences"] ||
           [title hasPrefix:@"设置"] ||
           [title hasPrefix:@"偏好设置"];
}

- (NSMenuItem *)patchesMenuItemWithTitle:(NSString *)title {
    NSMenuItem *patches = [[NSMenuItem alloc] initWithTitle:title ?: @"Patches…"
                                                    action:@selector(showWindow)
                                             keyEquivalent:@","];
    patches.target = self;
    patches.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagShift;
    return patches;
}

- (NSMenu *)ggppPatchesMenu {
    NSMenu *menu = [[NSMenu alloc] initWithTitle:@"GG++"];
    [menu addItem:[self patchesMenuItemWithTitle:@"Patches…"]];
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

- (void)installAppMenu {
    [self installTopLevelMenu];
    [self installStatusItem];
    NSMenu *appMenu = [self geminiAppMenu];
    if (!appMenu) {
        return;
    }
    for (NSMenuItem *item in appMenu.itemArray) {
        if (item.target == self && item.action == @selector(showWindow)) {
            item.title = @"Patches…";
            item.keyEquivalent = @",";
            item.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagShift;
            self.patchesMenuItem = item;
            GGPPLog(@"app menu patches installed");
            return;
        }
        if ([item.title isEqualToString:@"Patches…"] ||
            [item.title isEqualToString:@"Patches"] ||
            [item.title isEqualToString:@"GG++"]) {
            item.title = @"Patches…";
            item.target = self;
            item.action = @selector(showWindow);
            item.keyEquivalent = @",";
            item.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagShift;
            self.patchesMenuItem = item;
            GGPPLog(@"app menu patches installed");
            return;
        }
    }
    NSMenuItem *patches = [self patchesMenuItemWithTitle:@"Patches…"];
    NSInteger insertAt = (NSInteger)appMenu.numberOfItems;
    for (NSInteger i = 0; i < (NSInteger)appMenu.numberOfItems; i++) {
        if ([self looksSettingsItem:appMenu.itemArray[(NSUInteger)i]]) {
            insertAt = i + 1;
            break;
        }
    }
    [appMenu insertItem:patches atIndex:insertAt];
    self.patchesMenuItem = patches;
    NSMutableArray<NSString *> *titles = [NSMutableArray array];
    for (NSMenuItem *item in appMenu.itemArray) {
        [titles addObject:item.title.length ? item.title : @"(empty)"];
    }
    GGPPLog(@"app menu patches installed titles=%@", [titles componentsJoinedByString:@" | "]);
}

- (void)start {
    [self installAppMenu];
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
        [weakSelf installAppMenu];
    }];
    [center addObserverForName:NSMenuDidBeginTrackingNotification
                        object:nil
                         queue:[NSOperationQueue mainQueue]
                    usingBlock:^(__unused NSNotification *note) {
        [weakSelf installAppMenu];
    }];
    for (NSNumber *delay in @[ @0.6, @1.5, @3.0, @6.0 ]) {
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(delay.doubleValue * NSEC_PER_SEC)),
                       dispatch_get_main_queue(), ^{
            [weakSelf installAppMenu];
        });
    }
}

- (void)rebuildMenu {
    [self installAppMenu];
    if (self.stack) {
        [self fillStack];
    }
}

- (void)togglePatch:(NSMenuItem *)sender {
    if (sender.tag < 0 || (NSUInteger)sender.tag >= GGPPPatchCount) {
        return;
    }
    GGPPPatch *patch = (GGPPPatch *)GGPPPatches[sender.tag];
    if (patch->unavailable) {
        return;
    }
    GGPPSetPatch(patch, !patch->on, YES);
    [self reloadChecks];
}

- (void)checkbox:(NSButton *)sender {
    if (sender.tag < 0 || (NSUInteger)sender.tag >= GGPPPatchCount) {
        return;
    }
    GGPPPatch *patch = (GGPPPatch *)GGPPPatches[sender.tag];
    if (patch->unavailable) {
        sender.state = NSControlStateValueOff;
        return;
    }
    GGPPSetPatch(patch, sender.state == NSControlStateValueOn, YES);
    [self rebuildMenu];
}

- (void)reloadChecks {
    [self rebuildMenu];
    if (self.stack) {
        [self fillStack];
    }
}

- (void)copyTree {
    GGPPCopyViewTree();
}

- (void)exportChat {
    NSString *dump = GGPPDumpViewTree();
    NSString *path = GGPPSupportPath(@"export-chat.txt");
    [dump writeToFile:path atomically:YES encoding:NSUTF8StringEncoding error:nil];
    [[NSWorkspace sharedWorkspace] activateFileViewerSelectingURLs:@[ [NSURL fileURLWithPath:path] ]];
    GGPPLog(@"export chat path=%@", path);
}

- (void)openLog {
    NSString *path = [GGPPLogDir() stringByAppendingPathComponent:@"loader.log"];
    [[NSWorkspace sharedWorkspace] openURL:[NSURL fileURLWithPath:path]];
}

- (void)showHistory {
    GGPPShowInputHistory();
}

static NSString *GGPPHostUsageText(void) {
    NSString *raw = GGPPUsageTitleCached.length ? GGPPUsageTitleCached : @"waiting for GetUsageInfo";
    while ([raw hasPrefix:@"Usage: "]) {
        raw = [raw substringFromIndex:7];
    }
    if ([raw hasPrefix:@"Usage:"]) {
        raw = [[raw substringFromIndex:6] stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceCharacterSet]];
    }
    if (!raw.length) {
        raw = @"waiting for GetUsageInfo";
    }
    return [NSString stringWithFormat:@"Usage: %@", raw];
}

void GGPPHostSetUsageTitle(NSString *title) {
    GGPPUsageTitleCached = [title copy];
    dispatch_async(dispatch_get_main_queue(), ^{
        GGPPHost *host = [GGPPHost shared];
        if (host.usageField) {
            host.usageField.stringValue = GGPPHostUsageText();
        }
    });
}

- (NSTextField *)label:(NSString *)text bold:(BOOL)bold size:(CGFloat)size color:(NSColor *)color {
    NSTextField *field = [NSTextField labelWithString:text ?: @""];
    field.font = bold ? [NSFont boldSystemFontOfSize:size] : [NSFont systemFontOfSize:size];
    field.textColor = color;
    field.lineBreakMode = NSLineBreakByWordWrapping;
    field.maximumNumberOfLines = 3;
    return field;
}

- (void)fillStack {
    NSStackView *stack = self.stack;
    for (NSView *view in [stack.arrangedSubviews copy]) {
        [stack removeArrangedSubview:view];
        [view removeFromSuperview];
    }
    /* Usage belongs in the window header only. A second line here showed
     * "Usage: waiting…" twice in the Patches list. */
    if (self.usageField) {
        self.usageField.stringValue = GGPPHostUsageText();
    }
    NSString *section = nil;
    for (NSUInteger i = 0; i < GGPPPatchCount; i++) {
        GGPPPatch *patch = (GGPPPatch *)GGPPPatches[i];
        NSString *name = patch->section ?: @"Patches";
        if (![name isEqualToString:section]) {
            section = name;
            [stack addArrangedSubview:[self label:section bold:YES size:13 color:[NSColor secondaryLabelColor]]];
        }
        NSButton *check = [NSButton checkboxWithTitle:patch->title ?: patch->key
                                               target:self
                                               action:@selector(checkbox:)];
        check.tag = (NSInteger)i;
        check.state = patch->on ? NSControlStateValueOn : NSControlStateValueOff;
        check.enabled = !patch->unavailable;
        [stack addArrangedSubview:check];
        NSMutableString *detail = [NSMutableString stringWithString:patch->detail ?: @""];
        if (patch->unavailable) {
            [detail appendString:@" Unavailable on this build."];
        }
        if (patch->verify) {
            NSString *status = patch->verify(patch);
            if (status.length) {
                [detail appendFormat:@" (%@)", status];
            }
        }
        if (detail.length) {
            [stack addArrangedSubview:[self label:detail bold:NO size:11 color:[NSColor tertiaryLabelColor]]];
        }
    }
}

- (void)showWindow {
    if (self.window) {
        [self fillStack];
        [self.window makeKeyAndOrderFront:nil];
        [NSApp activateIgnoringOtherApps:YES];
        return;
    }
    NSRect frame = NSMakeRect(0, 0, 420, 560);
    NSWindow *window = [[NSWindow alloc] initWithContentRect:frame
                                                   styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskResizable
                                                     backing:NSBackingStoreBuffered
                                                       defer:NO];
    window.title = @"GG++";
    window.releasedWhenClosed = NO;
    window.minSize = NSMakeSize(360, 360);

    NSView *content = window.contentView;
    NSStackView *root = [[NSStackView alloc] initWithFrame:content.bounds];
    root.orientation = NSUserInterfaceLayoutOrientationVertical;
    root.alignment = NSLayoutAttributeLeading;
    root.spacing = 8;
    root.edgeInsets = NSEdgeInsetsMake(16, 16, 16, 16);
    root.translatesAutoresizingMaskIntoConstraints = NO;
    [content addSubview:root];
    [NSLayoutConstraint activateConstraints:@[
        [root.topAnchor constraintEqualToAnchor:content.topAnchor],
        [root.leadingAnchor constraintEqualToAnchor:content.leadingAnchor],
        [root.trailingAnchor constraintEqualToAnchor:content.trailingAnchor],
        [root.bottomAnchor constraintEqualToAnchor:content.bottomAnchor],
    ]];

    [root addArrangedSubview:[self label:@"Patches" bold:YES size:15 color:[NSColor labelColor]]];
    NSTextField *usageField = [self label:GGPPHostUsageText() bold:NO size:11 color:[NSColor secondaryLabelColor]];
    self.usageField = usageField;
    [root addArrangedSubview:usageField];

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
    [scroll.heightAnchor constraintGreaterThanOrEqualToConstant:360].active = YES;
    [stack.topAnchor constraintEqualToAnchor:scroll.contentView.topAnchor].active = YES;
    [stack.leadingAnchor constraintEqualToAnchor:scroll.contentView.leadingAnchor].active = YES;
    [stack.widthAnchor constraintEqualToAnchor:scroll.contentView.widthAnchor].active = YES;
    self.stack = stack;

    NSStackView *buttons = [NSStackView stackViewWithViews:@[]];
    buttons.orientation = NSUserInterfaceLayoutOrientationHorizontal;
    buttons.spacing = 8;
    NSButton *copy = [NSButton buttonWithTitle:@"Copy View Tree" target:self action:@selector(copyTree)];
    NSButton *exportBtn = [NSButton buttonWithTitle:@"Export dump" target:self action:@selector(exportChat)];
    NSButton *log = [NSButton buttonWithTitle:@"Open log" target:self action:@selector(openLog)];
    NSButton *historyBtn = [NSButton buttonWithTitle:@"Input history" target:self action:@selector(showHistory)];
    [buttons addArrangedSubview:copy];
    [buttons addArrangedSubview:exportBtn];
    [buttons addArrangedSubview:log];
    [buttons addArrangedSubview:historyBtn];
    [root addArrangedSubview:buttons];

    self.window = window;
    [self fillStack];
    [window center];
    [window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
}

@end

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
