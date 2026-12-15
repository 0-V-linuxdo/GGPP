#import "StdPatch.h"
#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#import <ApplicationServices/ApplicationServices.h>
#include <mach-o/dyld.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <stdatomic.h>

static BOOL GGPPPreferTaskEnabled(void);
static BOOL GGPPNoDictationEnabled(void);
static void GGPPScanPreferTask(void);
static void GGPPPreferTaskBeginPending(NSString *reason);
static void GGPPPreferTaskMarkSettled(void);
static void GGPPPreferTaskExpirePending(void);
static void GGPPPreferTaskInstallMonitor(void);
static void GGPPPreferTaskInstallComposerFocus(void);
static void GGPPPreferTaskNoteComposer(NSWindow *window);
static void GGPPPreferTaskNoteUserChromeClick(NSWindow *window, NSPoint winPoint);
static void GGPPPreferTaskNoteWindow(NSWindow *window);
static void GGPPPreferTaskResetForNewChat(NSString *reason);
static BOOL GGPPIdentLooksModePill(NSString *ident, BOOL assign);
static BOOL GGPPTextLooksAskMode(NSString *text);
static BOOL GGPPTextLooksTaskMode(NSString *text);
static void GGPPPreferTaskHideChatComposers(NSWindow *window);
static void GGPPPreferTaskRestoreChatComposers(void);
static BOOL GGPPWindowHasTaskComposer(NSWindow *window);
static BOOL GGPPPreferTaskWindowHasVisibleChat(NSWindow *window);
static BOOL GGPPPreferTaskAnyVisibleChat(void);
static BOOL GGPPPreferTaskTaskIsShowing(void);
static BOOL GGPPAnyWindowHasTranscript(void);
static BOOL GGPPPreferTaskTryMenu(NSString *reason, BOOL force);
static void GGPPPreferTaskPostDot(void);
static void GGPPPreferTaskStartFastTimer(void);
static BOOL GGPPPointInComposerBand(NSView *content, NSPoint local);
static void GGPPPreferTaskHookTextHide(NSView *view);
static void GGPPPreferTaskFocusComposerAtWindowPoint(NSWindow *window, NSPoint winPoint);
static void GGPPScanDictationAppKit(BOOL allowAx);
static void GGPPInstallDictationPulse(void);
static BOOL GGPPWindowComposerHasText(NSWindow *window);
static BOOL GGPPEditorTextPlaceholderGone(NSView *view);
static BOOL GGPPSizeLooksSendShaped(CGFloat width, CGFloat height);
static BOOL GGPPRectHitsSend(NSWindow *window, NSView *host, NSRect rect);

static BOOL GGPPLabelMatchesDictation(NSString *label) {
    if (label.length == 0) {
        return NO;
    }
    static NSArray<NSString *> *prefixes;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        prefixes = @[
            @"Use microphone",
            @"使用麦克风",
            @"Voice input",
            @"语音输入",
            @"Stop voice input",
            @"Stops voice dictation",
        ];
    });
    for (NSString *prefix in prefixes) {
        if ([label isEqualToString:prefix] || [label hasPrefix:[prefix stringByAppendingString:@" "]] ||
            [label hasPrefix:[prefix stringByAppendingString:@"("]]) {
            return YES;
        }
    }
    if ([label isEqualToString:@"mic_button"]) {
        return YES;
    }
    return NO;
}

static NSString *GGPPAxString(AXUIElementRef el, CFStringRef attr) {
    CFTypeRef value = NULL;
    if (AXUIElementCopyAttributeValue(el, attr, &value) != kAXErrorSuccess || !value) {
        return nil;
    }
    NSString *out = nil;
    if (CFGetTypeID(value) == CFStringGetTypeID()) {
        out = (__bridge_transfer NSString *)value;
        value = NULL;
    }
    if (value) {
        CFRelease(value);
    }
    return out;
}

static BOOL GGPPPreferTaskEnabled(void) {
    GGPPPatch *patch = GGPPPatchNamed(@"preferTask");
    return patch ? GGPPEffectiveOn(patch) : NO;
}

static BOOL GGPPTitleLooksThread(NSString *title) {
    if (title.length == 0) {
        return NO;
    }
    if (GGPPTitleLooksNewChat(title)) {
        return NO;
    }
    if ([title isEqualToString:@"Gemini"] ||
        [title isEqualToString:@"Gemini++"] ||
        [title isEqualToString:@"Gemini —"] ||
        [title isEqualToString:@"Gemini-"] ||
        [title isEqualToString:@"GG++"] ||
        [title hasPrefix:@"GG++ "] ||
        [title hasPrefix:@"Item-"] ||
        title.length < 3) {
        return NO;
    }
    return YES;
}

static BOOL GGPPWindowIsNewChat(NSWindow *window) {
    /* Mini Gemini windows often have an empty title. Title aliases are a
     * hint only; composer mode pills are the real home signal. */
    return GGPPTitleLooksNewChat(window.title ?: @"");
}

static NSWindow *GGPPNewChatWindow(void) {
    for (NSWindow *window in [NSApp windows]) {
        if ([window.title isEqualToString:@"GG++"]) {
            continue;
        }
        if (GGPPWindowIsNewChat(window)) {
            return window;
        }
    }
    return nil;
}

static void GGPPLogWindowsOnce(void) {
    static BOOL logged;
    if (logged) {
        return;
    }
    logged = YES;
    for (NSWindow *window in [NSApp windows]) {
        GGPPLog(@"window title=%@ key=%d main=%d", window.title ?: @"", window.isKeyWindow, window.isMainWindow);
    }
}

static void GGPPLogAxButtonOnce(NSString *ident, NSString *desc, NSString *title, NSString *help, NSString *role) {
    static NSMutableSet<NSString *> *seen;
    static NSInteger n;
    if (n >= 40) {
        return;
    }
    BOOL interesting = [role isEqualToString:@"AXButton"] ||
                       [role isEqualToString:@"AXRadioButton"] ||
                       [role isEqualToString:@"AXCheckBox"] ||
                       [ident containsString:@"chat-input"] ||
                       [desc localizedCaseInsensitiveContainsString:@"task"] ||
                       [title localizedCaseInsensitiveContainsString:@"task"];
    if (!interesting) {
        return;
    }
    NSString *line = [NSString stringWithFormat:@"ident=%@ desc=%@ title=%@ help=%@ role=%@",
                      ident ?: @"", desc ?: @"", title ?: @"", help ?: @"", role ?: @""];
    if (!seen) {
        seen = [NSMutableSet set];
    }
    if ([seen containsObject:line]) {
        return;
    }
    [seen addObject:line];
    n += 1;
    GGPPLog(@"ax btn %@", line);
}

static void GGPPClickTaskIfNeeded(id element, NSWindow *window);
static BOOL GGPPAnyWindowIsTaskMode(void);

static BOOL GGPPNoDictationEnabled(void) {
    GGPPPatch *patch = GGPPPatchNamed(@"noDictation");
    return patch ? GGPPEffectiveOn(patch) : NO;
}

static void GGPPHideElement(AXUIElementRef el, NSString *label) {
    AXError hiddenErr = AXUIElementSetAttributeValue(el, kAXHiddenAttribute, kCFBooleanTrue);
    AXValueRef zeroSize = AXValueCreate(kAXValueCGSizeType, &(CGSize){0, 0});
    AXError sizeErr = kAXErrorFailure;
    if (zeroSize) {
        sizeErr = AXUIElementSetAttributeValue(el, kAXSizeAttribute, zeroSize);
        CFRelease(zeroSize);
    }
    static NSInteger hideLogs;
    if (hideLogs < 8) {
        hideLogs += 1;
        GGPPLog(@"hide dictation '%@' hidden=%d size=%d", label, hiddenErr, sizeErr);
    }
}

static void GGPPAxPreferTaskIfNeeded(AXUIElementRef el, NSString *ident, NSString *desc, NSString *title);
static BOOL GGPPIdentIsSendButton(NSString *ident);

static void GGPPWalk(AXUIElementRef el, NSMutableSet<NSNumber *> *seen, NSInteger depth, NSTimeInterval deadline) {
    if (!el || depth > 24 || seen.count > 800 || CACurrentMediaTime() >= deadline) {
        return;
    }
    CFHashCode hash = CFHash(el);
    NSNumber *key = @(hash);
    if ([seen containsObject:key]) {
        return;
    }
    [seen addObject:key];

    NSString *title = GGPPAxString(el, kAXTitleAttribute);
    NSString *desc = GGPPAxString(el, kAXDescriptionAttribute);
    NSString *help = GGPPAxString(el, kAXHelpAttribute);
    NSString *ident = GGPPAxString(el, CFSTR("AXIdentifier"));
    NSString *role = GGPPAxString(el, kAXRoleAttribute);
    NSArray<NSString *> *labels = @[ title ?: @"", desc ?: @"", help ?: @"", ident ?: @"" ];
    if (!GGPPIdentIsSendButton(ident)) {
        for (NSString *label in labels) {
            if (GGPPLabelMatchesDictation(label) &&
                ([role isEqualToString:@"AXButton"] || [role isEqualToString:@"AXCheckBox"] || role.length == 0)) {
                GGPPHideElement(el, label);
                break;
            }
        }
    }
    GGPPLogAxButtonOnce(ident, desc, title, help, role);
    GGPPAxPreferTaskIfNeeded(el, ident, desc, title);

    CFTypeRef children = NULL;
    if (AXUIElementCopyAttributeValue(el, kAXChildrenAttribute, &children) != kAXErrorSuccess || !children) {
        return;
    }
    if (CFGetTypeID(children) == CFArrayGetTypeID()) {
        CFArrayRef array = (CFArrayRef)children;
        CFIndex count = CFArrayGetCount(array);
        for (CFIndex i = 0; i < count; i++) {
            AXUIElementRef child = (AXUIElementRef)CFArrayGetValueAtIndex(array, i);
            GGPPWalk(child, seen, depth + 1, deadline);
        }
    }
    CFRelease(children);
}

static NSString *GGPPMatchingDictationLabel(id element) {
    for (NSString *label in GGPPElementLabels(element)) {
        if (GGPPLabelMatchesDictation(label)) {
            return label;
        }
    }
    return nil;
}

static BOOL GGPPIsModelSelectorView(NSView *view) {
    if ([view.identifier isEqualToString:@"tab_stop_model_selector"]) {
        return YES;
    }
    @try {
        if ([view respondsToSelector:@selector(accessibilityIdentifier)] &&
            [[view accessibilityIdentifier] isEqualToString:@"tab_stop_model_selector"]) {
            return YES;
        }
    } @catch (__unused NSException *ex) {
    }
    for (NSString *label in GGPPElementLabels(view)) {
        NSString *lower = label.lowercaseString;
        if ([lower containsString:@"choose model"] || [lower containsString:@"hydrogen"] ||
            [lower containsString:@"thinking"]) {
            return YES;
        }
    }
    return NO;
}

static BOOL GGPPIdentIsSendButton(NSString *ident) {
    if (ident.length == 0) {
        return NO;
    }
    return [ident isEqualToString:@"send_button"] ||
           [ident isEqualToString:@"tab_stop_send_button"] ||
           [ident isEqualToString:@"send-button"] ||
           [ident isEqualToString:@"tab_stop_send-button"];
}

static BOOL GGPPSafeToHideView(NSView *view) {
    if ([view.identifier isEqualToString:@"GGPP.NoDictationCover"]) {
        return NO;
    }
    if (GGPPIsModelSelectorView(view)) {
        return NO;
    }
    @try {
        if ([view respondsToSelector:@selector(accessibilityIdentifier)]) {
            NSString *ident = [view accessibilityIdentifier];
            if (GGPPIdentIsSendButton(ident) ||
                [ident isEqualToString:@"tab_stop_model_selector"] ||
                [ident isEqualToString:@"stc_button"] ||
                [ident isEqualToString:@"tab_stop_stc_button"] ||
                [ident containsString:@"附加"] ||
                [ident containsString:@"search"] ||
                [ident containsString:@"sidebar_header_search"]) {
                return NO;
            }
            BOOL micIdent = [ident isEqualToString:@"mic_button"] ||
                            [ident isEqualToString:@"tab_stop_mic_button"];
            if (!micIdent && GGPPMatchingDictationLabel(view) == nil) {
                return NO;
            }
        }
    } @catch (__unused NSException *ex) {
    }
    NSSize size = view.bounds.size;
    /* Composer mic is 22–32px; 26px cut off the real 28px glyph. */
    if (size.width < 8 || size.height < 8 || size.width > 44 || size.height > 44) {
        return NO;
    }
    if (fabs(size.width - size.height) > 8.0) {
        return NO;
    }
    return YES;
}

static NSHashTable<NSView *> *GGPPHiddenViews;
static NSHashTable<CALayer *> *GGPPHiddenMicLayers;
static NSHashTable<NSView *> *GGPPKnownMicViews;
static NSMapTable<NSView *, id> *GGPPPreviousMasks;
static NSMapTable<NSWindow *, NSValue *> *GGPPStcFrames;
static NSMapTable<NSWindow *, NSMutableArray<NSValue *> *> *GGPPSendFrames;
static NSMapTable<NSWindow *, NSNumber *> *GGPPComposerHasText;
static NSMapTable<NSWindow *, NSNumber *> *GGPPComposerHasTextAt;
static NSMapTable<NSWindow *, NSView *> *GGPPKnownComposerEditors;
static NSMapTable<NSWindow *, NSNumber *> *GGPPTaskSelected;
static NSMapTable<NSWindow *, NSValue *> *GGPPModelFrames;
static NSMapTable<NSWindow *, NSMutableArray<NSValue *> *> *GGPPModePillFrames;
static NSMapTable<NSWindow *, NSView *> *GGPPModelViews;
static NSMapTable<NSWindow *, NSColor *> *GGPPCachedFills;
static NSMapTable<NSWindow *, NSDate *> *GGPPCachedFillDates;
static NSMutableSet<NSString *> *GGPPLoggedAppKitHides;
static NSMutableArray<NSDictionary *> *GGPPPendingMics;
static NSHashTable<NSWindow *> *GGPPPreferTaskDone;
static BOOL GGPPPreferTaskSettled;
static BOOL GGPPPreferTaskUserOverride;
static BOOL GGPPPreferTaskPressedOnce;
static BOOL GGPPPreferTaskMenuClicked;
static NSTimeInterval GGPPPreferTaskPressedAt;

static void GGPPPreferTaskNotePress(void) {
    GGPPPreferTaskPressedOnce = YES;
    if (GGPPPreferTaskPressedAt <= 0) {
        GGPPPreferTaskPressedAt = CACurrentMediaTime();
    }
}

static void GGPPPreferTaskSettleIfStable(NSString *reason) {
    if (GGPPPreferTaskSettled || GGPPPreferTaskUserOverride) {
        return;
    }
    if (!GGPPPreferTaskPressedOnce && !GGPPPreferTaskMenuClicked) {
        return;
    }
    if (!GGPPPreferTaskTaskIsShowing() || GGPPPreferTaskAnyVisibleChat()) {
        return;
    }
    if (GGPPPreferTaskPressedAt > 0 &&
        (CACurrentMediaTime() - GGPPPreferTaskPressedAt) < 0.8) {
        return;
    }
    GGPPLog(@"PreferTask settle %@ press=%.2f",
            reason ?: @"",
            GGPPPreferTaskPressedAt > 0 ? (CACurrentMediaTime() - GGPPPreferTaskPressedAt) : 0);
    GGPPPreferTaskMarkSettled();
}

static BOOL GGPPPreferTaskSawThread;
static NSInteger GGPPPreferTaskPillMisses;
static BOOL GGPPSawTaskAssign;
static NSTimeInterval GGPPAxLastWalk;
static NSTimeInterval GGPPPreferTaskPendingAt;
static NSInteger GGPPPreferTaskDotPosts;
static NSInteger GGPPPreferTaskPendingExtends;
static BOOL GGPPPreferTaskMenuTriedThisPending;
static BOOL GGPPPreferTaskDotWanted;
static NSHashTable<NSView *> *GGPPChatVeilViews;
static id GGPPPreferTaskKeyMonitor;
static dispatch_source_t GGPPPreferTaskFastTimer;

static void GGPPPreferTaskKick(NSString *reason) {
    if (GGPPPreferTaskUserOverride) {
        return;
    }
    if (!GGPPPreferTaskSettled && GGPPAxLastWalk == 0) {
        return;
    }
    GGPPPreferTaskSettled = NO;
    GGPPAxLastWalk = 0;
    static NSInteger logs;
    if (logs < 12) {
        logs += 1;
        GGPPLog(@"PreferTask kick (%@)", reason ?: @"");
    }
}

static BOOL GGPPPreferTaskPending(void) {
    if (GGPPPreferTaskPendingAt <= 0 || GGPPPreferTaskSettled) {
        return NO;
    }
    return (CACurrentMediaTime() - GGPPPreferTaskPendingAt) < 3.5;
}

static NSView *GGPPPreferTaskFlashHost(NSWindow *window) {
    if (!window) {
        return nil;
    }
    return window.contentView.superview ?: window.contentView;
}

static void GGPPPreferTaskRestoreVeilInWindow(NSWindow *window) {
    if (!window) {
        return;
    }
    NSMutableArray<NSView *> *hosts = [NSMutableArray array];
    if (window.contentView) {
        [hosts addObject:window.contentView];
        if (window.contentView.superview &&
            window.contentView.superview != window.contentView) {
            [hosts addObject:window.contentView.superview];
        }
    }
    NSView *flashHost = GGPPPreferTaskFlashHost(window);
    if (flashHost && ![hosts containsObject:flashHost]) {
        [hosts addObject:flashHost];
    }
    for (NSView *host in hosts) {
        for (NSView *sub in [host.subviews copy]) {
            if ([sub.identifier isEqualToString:@"GGPP.PreferTaskFlash"]) {
                [sub removeFromSuperview];
            }
        }
    }
}

static void GGPPPreferTaskRestoreVeil(void) {
    for (NSWindow *window in [[NSApp windows] copy]) {
        GGPPPreferTaskRestoreVeilInWindow(window);
    }
    if (!GGPPChatVeilViews) {
        return;
    }
    for (NSView *view in GGPPChatVeilViews.allObjects) {
        view.alphaValue = 1;
    }
    [GGPPChatVeilViews removeAllObjects];
}

static void GGPPPreferTaskMarkSettled(void) {
    GGPPPreferTaskSettled = YES;
    GGPPPreferTaskPendingAt = 0;
    GGPPPreferTaskRestoreVeil();
}

static BOOL GGPPPreferTaskMenuTitleSkipped(NSString *title) {
    if (title.length == 0) {
        return NO;
    }
    if ([title isEqualToString:@"GG++"] || [title hasPrefix:@"GG++ "]) {
        return YES;
    }
    if ([title isEqualToString:@"Patches"] ||
        [title isEqualToString:@"Patches…"] ||
        [title isEqualToString:@"Patches..."] ||
        [title hasPrefix:@"Patches"]) {
        return YES;
    }
    if ([title isEqualToString:@"设置"] ||
        [title isEqualToString:@"Settings"] ||
        [title isEqualToString:@"Preferences"] ||
        [title hasPrefix:@"设置"] ||
        [title localizedCaseInsensitiveContainsString:@"settings"]) {
        return YES;
    }
    return NO;
}

static BOOL GGPPPreferTaskMenuItemLooksTask(NSMenuItem *item) {
    if (!item) {
        return NO;
    }
    NSString *title = [item.title stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    while ([title hasSuffix:@"…"] || [title hasSuffix:@"..."]) {
        title = [title hasSuffix:@"..."] ? [title substringToIndex:title.length - 3]
                                        : [title substringToIndex:title.length - 1];
        title = [title stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    }
    if (title.length == 0) {
        return NO;
    }
    if ([title containsString:@"任务:"]) {
        return NO;
    }
    if ([title containsString:@"切换到任务"] ||
        [title localizedCaseInsensitiveContainsString:@"switch to task"]) {
        return YES;
    }
    return [title isEqualToString:@"任务"] ||
           [title isEqualToString:@"任务模式"] ||
           [title isEqualToString:@"Task"] ||
           [title isEqualToString:@"Tasks"];
}

static BOOL GGPPPreferTaskMenuItemLooksCommandDot(NSMenuItem *item) {
    if (!item) {
        return NO;
    }
    if (![item.keyEquivalent isEqualToString:@"."]) {
        return NO;
    }
    NSEventModifierFlags mods = item.keyEquivalentModifierMask & NSEventModifierFlagDeviceIndependentFlagsMask;
    if (mods & (NSEventModifierFlagOption | NSEventModifierFlagControl | NSEventModifierFlagShift)) {
        return NO;
    }
    return (mods & NSEventModifierFlagCommand) != 0 || mods == 0;
}

static void GGPPPreferTaskLogMenusOnce(void) {
    static BOOL logged;
    if (logged) {
        return;
    }
    logged = YES;
    NSMenu *main = NSApp.mainMenu;
    if (!main) {
        GGPPLog(@"PreferTask menu main=nil");
        return;
    }
    NSInteger logs = 0;
    NSInteger topIndex = 0;
    for (NSMenuItem *top in main.itemArray) {
        if (logs >= 80) {
            break;
        }
        logs += 1;
        GGPPLog(@"PreferTask menu top=%ld title=%@ key=%@ mods=%lu",
                (long)topIndex,
                top.title ?: @"",
                top.keyEquivalent ?: @"",
                (unsigned long)top.keyEquivalentModifierMask);
        NSInteger itemIndex = 0;
        for (NSMenuItem *item in top.submenu.itemArray) {
            if (logs >= 80) {
                break;
            }
            logs += 1;
            GGPPLog(@"PreferTask menu item top=%ld idx=%ld title=%@ key=%@ mods=%lu",
                    (long)topIndex,
                    (long)itemIndex,
                    item.title ?: @"",
                    item.keyEquivalent ?: @"",
                    (unsigned long)item.keyEquivalentModifierMask);
            NSInteger nestedIndex = 0;
            for (NSMenuItem *nested in item.submenu.itemArray) {
                if (logs >= 80) {
                    break;
                }
                logs += 1;
                GGPPLog(@"PreferTask menu nested top=%ld idx=%ld sub=%ld title=%@ key=%@ mods=%lu",
                        (long)topIndex,
                        (long)itemIndex,
                        (long)nestedIndex,
                        nested.title ?: @"",
                        nested.keyEquivalent ?: @"",
                        (unsigned long)nested.keyEquivalentModifierMask);
                nestedIndex += 1;
            }
            itemIndex += 1;
        }
        topIndex += 1;
    }
}

static BOOL GGPPPreferTaskPerformMenuItem(NSMenuItem *item) {
    if (!item || item.isSeparatorItem || item.hidden) {
        return NO;
    }
    NSMenu *menu = item.menu;
    if (!menu) {
        return NO;
    }
    /* Do not [menu update]. autoenablesItems rewrites enabled from
     * validateMenuItem and keeps 「切换到任务」 disabled through catalog load. */
    if (item.hidden) {
        return NO;
    }
    NSInteger index = [menu indexOfItem:item];
    if (index < 0) {
        return NO;
    }
    static NSInteger logs;
    if (logs < 8) {
        logs += 1;
        GGPPLog(@"PreferTask menu click title=%@ key=%@ index=%ld enabled=%d hidden=%d action=%@",
                item.title ?: @"",
                item.keyEquivalent ?: @"",
                (long)index,
                item.enabled ? 1 : 0,
                item.hidden ? 1 : 0,
                item.action ? NSStringFromSelector(item.action) : @"");
    }
    if (!item.enabled) {
        static NSInteger disabledLogs;
        if (disabledLogs < 8) {
            disabledLogs += 1;
            GGPPLog(@"PreferTask menu wait disabled title=%@ key=%@",
                    item.title ?: @"",
                    item.keyEquivalent ?: @"");
        }
        return NO;
    }
    if (item.action && [NSApp sendAction:item.action to:item.target from:item]) {
        return YES;
    }
    [menu performActionForItemAtIndex:index];
    return YES;
}

static void GGPPPreferTaskCollectMenuItems(NSMenu *menu,
                                          NSInteger depth,
                                          NSMutableArray<NSMenuItem *> *taskItems,
                                          NSMutableArray<NSMenuItem *> *dotItems) {
    if (!menu || depth > 4) {
        return;
    }
    for (NSMenuItem *item in menu.itemArray) {
        if (item.isSeparatorItem) {
            continue;
        }
        NSString *title = item.title ?: @"";
        if (GGPPPreferTaskMenuTitleSkipped(title) ||
            GGPPPreferTaskMenuTitleSkipped(item.submenu.title)) {
            continue;
        }
        if (!item.submenu && GGPPPreferTaskMenuItemLooksTask(item)) {
            [taskItems addObject:item];
        }
        if (!item.submenu && GGPPPreferTaskMenuItemLooksCommandDot(item)) {
            [dotItems addObject:item];
        }
        if (item.submenu) {
            GGPPPreferTaskCollectMenuItems(item.submenu, depth + 1, taskItems, dotItems);
        }
    }
}

static NSMenuItem *GGPPPreferTaskFindTaskMenuItem(void) {
    NSMenu *main = NSApp.mainMenu;
    if (!main) {
        return nil;
    }
    NSMutableArray<NSMenuItem *> *taskItems = [NSMutableArray array];
    NSMutableArray<NSMenuItem *> *dotItems = [NSMutableArray array];
    GGPPPreferTaskCollectMenuItems(main, 0, taskItems, dotItems);
    NSMenuItem *fallback = nil;
    for (NSMenuItem *item in taskItems) {
        if (item.hidden) {
            continue;
        }
        if (!fallback) {
            fallback = item;
        }
        if (item.enabled) {
            return item;
        }
    }
    return fallback;
}

static BOOL GGPPPreferTaskMenuReady(void) {
    NSMenuItem *item = GGPPPreferTaskFindTaskMenuItem();
    return item && item.enabled && !item.hidden;
}

static BOOL GGPPPreferTaskAnyTaskChrome(void) {
    for (NSWindow *window in GGPPGeminiWindows()) {
        if (GGPPWindowIsTaskMode(window) || GGPPWindowHasTaskComposer(window)) {
            return YES;
        }
    }
    return NO;
}

static BOOL GGPPPreferTaskTryMenu(NSString *reason, BOOL force) {
    if (!GGPPPreferTaskEnabled() ||
        GGPPPreferTaskUserOverride ||
        GGPPPreferTaskSettled ||
        GGPPAnyWindowHasTranscript()) {
        return NO;
    }
    if (!force && GGPPPreferTaskMenuTriedThisPending) {
        return GGPPPreferTaskMenuClicked;
    }
    for (NSWindow *window in GGPPGeminiWindows()) {
        if (GGPPTitleLooksThread(window.title ?: @"")) {
            return NO;
        }
    }
    if (GGPPPreferTaskTaskIsShowing()) {
        return NO;
    }
    GGPPPreferTaskLogMenusOnce();
    NSMenu *main = NSApp.mainMenu;
    if (!main) {
        return NO;
    }
    NSMutableArray<NSMenuItem *> *taskItems = [NSMutableArray array];
    NSMutableArray<NSMenuItem *> *dotItems = [NSMutableArray array];
    GGPPPreferTaskCollectMenuItems(main, 0, taskItems, dotItems);
    NSMenuItem *click = nil;
    for (NSMenuItem *item in taskItems) {
        if (item.hidden) {
            continue;
        }
        if (!click) {
            click = item;
        }
        if (!item.enabled) {
            continue;
        }
        click = item;
        if (GGPPPreferTaskMenuItemLooksCommandDot(item)) {
            break;
        }
    }
    if (!click) {
        for (NSMenuItem *item in dotItems) {
            if (!item.hidden) {
                click = item;
                break;
            }
        }
    }
    if (!click) {
        GGPPPreferTaskDotWanted = YES;
        static NSInteger missLogs;
        if (missLogs < 8) {
            missLogs += 1;
            GGPPLog(@"PreferTask menu miss (%@) task=%lu dot=%lu",
                    reason ?: @"",
                    (unsigned long)taskItems.count,
                    (unsigned long)dotItems.count);
        }
        GGPPPreferTaskPostDot();
        return NO;
    }
    BOOL ok = GGPPPreferTaskPerformMenuItem(click);
    if (ok) {
        GGPPPreferTaskMenuTriedThisPending = YES;
        GGPPPreferTaskMenuClicked = YES;
        static NSInteger hitLogs;
        if (hitLogs < 8) {
            hitLogs += 1;
            GGPPLog(@"PreferTask menu (%@) title=%@", reason ?: @"", click.title ?: @"");
        }
    } else if (click && !click.enabled) {
        static NSInteger waitLogs;
        if (waitLogs < 8) {
            waitLogs += 1;
            GGPPLog(@"PreferTask wait catalog title=%@ key=%@",
                    click.title ?: @"",
                    click.keyEquivalent ?: @"");
        }
    } else {
        GGPPPreferTaskDotWanted = YES;
        GGPPPreferTaskPostDot();
    }
    return ok;
}

static void GGPPPreferTaskExpirePending(void) {
    if (GGPPPreferTaskSettled || GGPPPreferTaskPendingAt <= 0) {
        return;
    }
    if ((CACurrentMediaTime() - GGPPPreferTaskPendingAt) < 3.5) {
        return;
    }
    if (!GGPPPreferTaskUserOverride && !GGPPAnyWindowHasTranscript()) {
        BOOL showing = GGPPPreferTaskTaskIsShowing();
        BOOL chat = GGPPPreferTaskAnyVisibleChat();
        if ((GGPPPreferTaskMenuClicked || GGPPPreferTaskPressedOnce) && showing && !chat) {
            GGPPPreferTaskSettleIfStable(@"pending task chrome");
            if (GGPPPreferTaskSettled) {
                return;
            }
        }
        if (GGPPPreferTaskPendingExtends < 16) {
            GGPPPreferTaskPendingExtends += 1;
            GGPPPreferTaskMenuTriedThisPending = NO;
            BOOL menuReady = GGPPPreferTaskMenuReady();
            GGPPPreferTaskDotWanted = menuReady;
            static NSInteger logs;
            if (logs < 12) {
                logs += 1;
                GGPPLog(@"PreferTask pending wait showing=%d chat=%d click=%d extend=%ld ready=%d",
                        showing ? 1 : 0,
                        chat ? 1 : 0,
                        GGPPPreferTaskMenuClicked ? 1 : 0,
                        (long)GGPPPreferTaskPendingExtends,
                        menuReady ? 1 : 0);
            }
            GGPPPreferTaskTryMenu(@"pending wait", YES);
            GGPPPreferTaskStartFastTimer();
            if (menuReady) {
                GGPPPreferTaskPostDot();
            }
            GGPPPreferTaskPendingAt = CACurrentMediaTime();
            return;
        }
    }
    static NSInteger giveLogs;
    if (giveLogs < 8) {
        giveLogs += 1;
        GGPPLog(@"PreferTask pending expired; keep waiting chat=%d",
                GGPPPreferTaskAnyVisibleChat() ? 1 : 0);
    }
    GGPPPreferTaskPendingAt = CACurrentMediaTime();
    GGPPPreferTaskMenuTriedThisPending = NO;
    GGPPPreferTaskTryMenu(@"expired wait", YES);
}

static void GGPPPreferTaskApplyVeil(void) {
    /* Opaque PreferTask flash painted leftover full NSThemeFrame covers
       ({{230,0},{1498,1084}}) and launch-white disks. Task click does not
       need a cover: always restore, including empty/tiny/huge slots. */
    GGPPPreferTaskRestoreVeil();
}

static BOOL GGPPPreferTaskWindowIsDotTarget(NSWindow *window) {
    if (!window) {
        return NO;
    }
    NSString *title = window.title ?: @"";
    if ([title isEqualToString:@"GG++"] || [title hasPrefix:@"GG++ "]) {
        return NO;
    }
    NSSize size = window.frame.size;
    if (size.height < 600.0) {
        return NO;
    }
    if (size.width >= 460.0 && size.width <= 540.0 &&
        size.height >= 460.0 && size.height <= 540.0) {
        return NO;
    }
    return YES;
}

static NSWindow *GGPPPreferTaskDotTargetWindow(void) {
    NSWindow *front = GGPPFrontGeminiWindow();
    if (GGPPPreferTaskWindowIsDotTarget(front)) {
        return front;
    }
    NSWindow *best = nil;
    CGFloat bestArea = 0;
    for (NSWindow *window in GGPPGeminiWindows()) {
        if (!GGPPPreferTaskWindowIsDotTarget(window)) {
            continue;
        }
        CGFloat area = window.frame.size.width * window.frame.size.height;
        if (area > bestArea) {
            bestArea = area;
            best = window;
        }
    }
    return best;
}

static void GGPPPreferTaskPostDot(void) {
    /* Menu performAction is the main Task switch. Cmd-. retries after a
     * menu miss; RDC typing Cmd-. does not land. */
    if (!GGPPPreferTaskDotWanted ||
        GGPPPreferTaskDotPosts >= 3 ||
        GGPPPreferTaskMenuClicked ||
        GGPPPreferTaskUserOverride ||
        GGPPPreferTaskSettled ||
        !GGPPPreferTaskPending() ||
        GGPPAnyWindowHasTranscript()) {
        return;
    }
    NSWindow *target = GGPPPreferTaskDotTargetWindow();
    if (!target) {
        static NSInteger skipLogs;
        if (skipLogs < 8) {
            skipLogs += 1;
            NSWindow *key = [NSApp keyWindow];
            GGPPLog(@"PreferTask post cmd-. skip key=%@", key.title ?: @"(nil)");
        }
        return;
    }
    NSTimeInterval now = [NSProcessInfo processInfo].systemUptime;
    NSEvent *down = [NSEvent keyEventWithType:NSEventTypeKeyDown
                                     location:NSZeroPoint
                                modifierFlags:NSEventModifierFlagCommand
                                    timestamp:now
                                 windowNumber:target.windowNumber
                                      context:nil
                                   characters:@"."
                  charactersIgnoringModifiers:@"."
                                    isARepeat:NO
                                      keyCode:47];
    if (!down) {
        static NSInteger skipLogs;
        if (skipLogs < 8) {
            skipLogs += 1;
            GGPPLog(@"PreferTask post cmd-. skip key=%@", target.title ?: @"(nil)");
        }
        return;
    }
    [target sendEvent:down];
    NSEvent *up = [NSEvent keyEventWithType:NSEventTypeKeyUp
                                   location:NSZeroPoint
                              modifierFlags:NSEventModifierFlagCommand
                                  timestamp:now
                               windowNumber:target.windowNumber
                                    context:nil
                                 characters:@"."
                charactersIgnoringModifiers:@"."
                                  isARepeat:NO
                                    keyCode:47];
    if (up) {
        [target sendEvent:up];
    }
    GGPPPreferTaskDotPosts += 1;
    if (GGPPPreferTaskDotPosts >= 3) {
        GGPPPreferTaskDotWanted = NO;
    }
    static NSInteger logs;
    if (logs < 8) {
        logs += 1;
        GGPPLog(@"PreferTask post cmd-.");
    }
}

static void GGPPPreferTaskFastTick(void) {
    GGPPBeginWorkBudget();
    GGPPPreferTaskExpirePending();
    if (!GGPPPreferTaskEnabled() || GGPPPreferTaskSettled || !GGPPPreferTaskPending()) {
        GGPPPreferTaskRestoreVeil();
        if (GGPPPreferTaskFastTimer) {
            dispatch_source_cancel(GGPPPreferTaskFastTimer);
            GGPPPreferTaskFastTimer = nil;
        }
        return;
    }
    GGPPPreferTaskApplyVeil();
    if (!GGPPPreferTaskMenuReady()) {
        static NSInteger waitLogs;
        if (waitLogs < 8) {
            waitLogs += 1;
            GGPPLog(@"PreferTask fast wait catalog");
        }
        /* 切换到任务 stays gray until 显示 validates it. Pills are already
         * live; click 任务 instead of waiting for the menu item. Do not
         * settle here: catalog bind can snap Chat back a beat later. */
        GGPPScanPreferTask();
        GGPPPreferTaskSettleIfStable(@"pill during catalog");
        return;
    }
    GGPPScanPreferTask();
    GGPPPreferTaskSettleIfStable(@"task composer");
    if (GGPPPreferTaskSettled) {
        return;
    }
    GGPPPreferTaskPostDot();
}

static void GGPPPreferTaskStartFastTimer(void) {
    if (GGPPPreferTaskFastTimer) {
        return;
    }
    dispatch_source_t timer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER,
                                                     0,
                                                     0,
                                                     dispatch_get_main_queue());
    GGPPPreferTaskFastTimer = timer;
    dispatch_source_set_timer(timer,
                              dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.08 * NSEC_PER_SEC)),
                              (int64_t)(0.12 * NSEC_PER_SEC),
                              (int64_t)(0.02 * NSEC_PER_SEC));
    dispatch_source_set_event_handler(timer, ^{
        GGPPPreferTaskFastTick();
    });
    dispatch_resume(timer);
}

static void GGPPPreferTaskBeginPending(NSString *reason) {
    if (!GGPPPreferTaskEnabled()) {
        return;
    }
    if (GGPPPreferTaskPending()) {
        /* Already pending: do not Kick (zero AX throttle / Settled / AxLastWalk). */
        GGPPPreferTaskApplyVeil();
        return;
    }
    GGPPPreferTaskKick(reason);
    static NSInteger logs;
    if (logs < 8) {
        logs += 1;
        GGPPLog(@"PreferTask pending (%@)", reason ?: @"");
    }
    GGPPPreferTaskPendingAt = CACurrentMediaTime();
    GGPPPreferTaskDotPosts = 0;
    GGPPPreferTaskPendingExtends = 0;
    GGPPPreferTaskMenuClicked = NO;
    GGPPPreferTaskMenuTriedThisPending = NO;
    GGPPPreferTaskDotWanted = NO;
    GGPPPreferTaskStartFastTimer();
    GGPPPreferTaskApplyVeil();
}

static void GGPPPreferTaskInstallMonitor(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        GGPPPreferTaskKeyMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown
                                                                          handler:^NSEvent *(NSEvent *event) {
            NSEventModifierFlags mods = event.modifierFlags & NSEventModifierFlagDeviceIndependentFlagsMask;
            BOOL cmd = (mods & NSEventModifierFlagCommand) != 0;
            BOOL shift = (mods & NSEventModifierFlagShift) != 0;
            BOOL opt = (mods & NSEventModifierFlagOption) != 0;
            BOOL ctrl = (mods & NSEventModifierFlagControl) != 0;
            NSString *chars = event.charactersIgnoringModifiers.lowercaseString;
            unichar ch = chars.length ? [chars characterAtIndex:0] : 0;
            if (cmd && shift && !opt && !ctrl && (ch == 'o' || event.keyCode == 31)) {
                dispatch_async(dispatch_get_main_queue(), ^{
                    GGPPPreferTaskUserOverride = NO;
                    GGPPPreferTaskPressedOnce = NO; GGPPPreferTaskPressedAt = 0;
                    GGPPPreferTaskSawThread = NO;
                    GGPPPreferTaskBeginPending(@"new chat shortcut");
                });
            }
            return event;
        }];
        GGPPLog(@"PreferTask key monitor installed");
    });
}

static void GGPPEnsureAppKitState(void) {
    if (!GGPPHiddenViews) {
        GGPPHiddenViews = [NSHashTable weakObjectsHashTable];
        GGPPHiddenMicLayers = [NSHashTable weakObjectsHashTable];
        GGPPPreviousMasks = [NSMapTable weakToStrongObjectsMapTable];
        GGPPStcFrames = [NSMapTable weakToStrongObjectsMapTable];
        GGPPSendFrames = [NSMapTable weakToStrongObjectsMapTable];
        GGPPComposerHasText = [NSMapTable weakToStrongObjectsMapTable];
        GGPPComposerHasTextAt = [NSMapTable weakToStrongObjectsMapTable];
        GGPPKnownComposerEditors = [NSMapTable weakToWeakObjectsMapTable];
        GGPPTaskSelected = [NSMapTable weakToStrongObjectsMapTable];
        GGPPModelFrames = [NSMapTable weakToStrongObjectsMapTable];
        GGPPModePillFrames = [NSMapTable weakToStrongObjectsMapTable];
        GGPPModelViews = [NSMapTable weakToStrongObjectsMapTable];
        GGPPCachedFills = [NSMapTable weakToStrongObjectsMapTable];
        GGPPCachedFillDates = [NSMapTable weakToStrongObjectsMapTable];
        GGPPLoggedAppKitHides = [NSMutableSet set];
        GGPPPendingMics = [NSMutableArray array];
        GGPPPreferTaskDone = [NSHashTable weakObjectsHashTable];
        GGPPKnownMicViews = [NSHashTable weakObjectsHashTable];
    }
}

static BOOL GGPPPressElement(id element) {
    if (!element) {
        return NO;
    }
    @try {
        if ([element respondsToSelector:@selector(accessibilityPerformPress)] &&
            [element accessibilityPerformPress]) {
            return YES;
        }
    } @catch (__unused NSException *ex) {
    }
    if ([element isKindOfClass:[NSView class]]) {
        NSView *view = (NSView *)element;
        NSWindow *window = view.window;
        if (window) {
            NSRect rect = [view convertRect:view.bounds toView:nil];
            NSPoint point = NSMakePoint(NSMidX(rect), NSMidY(rect));
            NSTimeInterval now = [NSProcessInfo processInfo].systemUptime;
            NSEvent *down = [NSEvent mouseEventWithType:NSEventTypeLeftMouseDown
                                               location:point
                                          modifierFlags:0
                                              timestamp:now
                                           windowNumber:window.windowNumber
                                                context:nil
                                            eventNumber:0
                                             clickCount:1
                                               pressure:1];
            NSEvent *up = [NSEvent mouseEventWithType:NSEventTypeLeftMouseUp
                                             location:point
                                        modifierFlags:0
                                            timestamp:now
                                         windowNumber:window.windowNumber
                                              context:nil
                                          eventNumber:0
                                           clickCount:1
                                             pressure:0];
            [window sendEvent:down];
            [window sendEvent:up];
            return YES;
        }
    }
    @try {
        if ([element respondsToSelector:@selector(performClick:)]) {
            [element performClick:nil];
            return YES;
        }
    } @catch (__unused NSException *ex) {
    }
    return NO;
}

static BOOL GGPPElementIsSelected(id element) {
    BOOL selected = NO;
    @try {
        if ([element respondsToSelector:@selector(isAccessibilitySelected)]) {
            selected = [element isAccessibilitySelected];
        }
    } @catch (__unused NSException *ex) {
        selected = NO;
    }
    if (selected) {
        return YES;
    }
    @try {
        if ([element respondsToSelector:@selector(accessibilityValue)]) {
            id value = [element accessibilityValue];
            if ([value isKindOfClass:[NSNumber class]] && [(NSNumber *)value boolValue]) {
                return YES;
            }
            if ([value isKindOfClass:[NSString class]]) {
                NSString *text = [(NSString *)value lowercaseString];
                if ([text isEqualToString:@"1"] || [text isEqualToString:@"true"] || [text isEqualToString:@"on"]) {
                    return YES;
                }
            }
        }
    } @catch (__unused NSException *ex) {
    }
    return NO;
}

static BOOL GGPPViewIsRichInputBranch(NSView *view) {
    for (NSView *current = view; current; current = current.superview) {
        NSString *name = NSStringFromClass(current.class);
        if ([name containsString:@"RichInput"] ||
            [name containsString:@"RichTextScrollView"]) {
            return YES;
        }
    }
    return NO;
}

static BOOL GGPPViewLooksBottomAnchored(NSView *view) {
    if (!view || GGPPViewIsRichInputBranch(view)) {
        return NO;
    }
    NSString *name = NSStringFromClass(view.class);
    if (![name containsString:@"BottomAnchoredScrollView"]) {
        return NO;
    }
    NSRect win = [view convertRect:view.bounds toView:nil];
    if (view.bounds.size.width < 300.0 || view.bounds.size.height < 240.0) {
        return NO;
    }
    /* Sidebar rail is narrow. A collapsed-sidebar transcript can sit at x≈0
     * and still be BottomAnchoredScrollView; keep it. */
    if (win.origin.x < 160.0 && view.bounds.size.width <= 360.0) {
        return NO;
    }
    return YES;
}

NSArray<NSView *> *GGPPFindBottomAnchoredScrollers(NSWindow *window) {
    if (!window) {
        return @[];
    }
    static NSMapTable<NSWindow *, NSArray<NSView *> *> *cache;
    static NSTimeInterval cacheAt;
    NSTimeInterval now = CACurrentMediaTime();
    if (!cache) {
        cache = [NSMapTable weakToStrongObjectsMapTable];
    }
    NSTimeInterval ttl = GGPPPreferTaskIsSettled() ? 8.0 : 0.35;
    if (cacheAt > 0 && now - cacheAt >= ttl) {
        [cache removeAllObjects];
        cacheAt = 0;
    }
    if (cacheAt > 0 && now - cacheAt < ttl) {
        NSArray<NSView *> *hit = [cache objectForKey:window];
        if (hit) {
            return hit;
        }
    }
    NSView *root = window.contentView;
    if (!root) {
        return @[];
    }
    NSMutableArray<NSView *> *found = [NSMutableArray array];
    NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:root];
    NSMutableSet<NSValue *> *seen = [NSMutableSet set];
    NSTimeInterval deadline = CACurrentMediaTime() + 0.010;
    NSInteger visits = 0;
    while (stack.count && visits < 900 && CACurrentMediaTime() < deadline) {
        NSView *view = stack.lastObject;
        [stack removeLastObject];
        if (!view) {
            continue;
        }
        NSValue *key = [NSValue valueWithNonretainedObject:view];
        if ([seen containsObject:key]) {
            continue;
        }
        [seen addObject:key];
        visits += 1;
        NSString *name = NSStringFromClass(view.class);
        if ([name containsString:@"RichInput"] ||
            [name containsString:@"RichTextScrollView"]) {
            continue;
        }
        NSRect win = [view convertRect:view.bounds toView:nil];
        if (visits > 1 &&
            win.origin.x < 40.0 &&
            view.bounds.size.width <= 320.0 &&
            view.bounds.size.height >= 400.0) {
            continue;
        }
        if (GGPPViewLooksBottomAnchored(view)) {
            [found addObject:view];
            break;
        }
        NSMutableArray<NSView *> *sidebar = [NSMutableArray array];
        NSMutableArray<NSView *> *rest = [NSMutableArray array];
        for (NSView *sub in [view.subviews copy]) {
            NSRect subWin = [sub convertRect:sub.bounds toView:nil];
            if (NSMaxX(subWin) < 160.0) {
                [sidebar addObject:sub];
            } else {
                [rest addObject:sub];
            }
        }
        for (NSView *sub in sidebar) {
            [stack addObject:sub];
        }
        for (NSView *sub in [rest reverseObjectEnumerator]) {
            [stack addObject:sub];
        }
    }
    if (found.count) {
        static NSInteger hitLogs;
        if (hitLogs < 8) {
            hitLogs += 1;
            NSView *scroller = found.firstObject;
            GGPPLog(@"transcript hit class=%@ frame=%@ visits=%ld",
                    NSStringFromClass(scroller.class),
                    NSStringFromRect([scroller convertRect:scroller.bounds toView:nil]),
                    (long)visits);
        }
    } else {
        static NSInteger missLogs;
        static NSTimeInterval lastMiss;
        if (missLogs < 12 && (lastMiss <= 0 || now - lastMiss > 2.0)) {
            lastMiss = now;
            missLogs += 1;
            GGPPLog(@"transcript miss title=%@ visits=%ld",
                    window.title ?: @"",
                    (long)visits);
        }
    }
    [cache setObject:found forKey:window];
    if (cacheAt <= 0) {
        cacheAt = now;
    }
    return found;
}

BOOL GGPPWindowHasTranscript(NSWindow *window) {
    return GGPPFindBottomAnchoredScrollers(window).count > 0;
}

static BOOL GGPPAnyWindowHasTranscript(void) {
    for (NSWindow *window in GGPPGeminiWindows()) {
        if (GGPPWindowHasTranscript(window)) {
            return YES;
        }
    }
    return NO;
}

BOOL GGPPWindowIsTaskMode(NSWindow *window) {
    if (!window) {
        return NO;
    }
    if (GGPPWindowHasTranscript(window)) {
        return NO;
    }
    NSNumber *flag = [GGPPTaskSelected objectForKey:window];
    if (!flag || !flag.boolValue) {
        return NO;
    }
    /* PreferTask sticks YES on this window. Counting/chat threads have no
     * 对话/任务 pills; home Task has both. Don't treat a thread as Task. */
    NSArray *pills = [GGPPModePillFrames objectForKey:window];
    if (pills.count >= 2) {
        return flag.boolValue;
    }
    if (pills.count == 1) {
        return NO;
    }
    /* Empty cache is a missed walk, not Chat. Home Task has no transcript. */
    return flag.boolValue && GGPPWindowIsNewChat(window);
}

static BOOL GGPPAnyWindowIsTaskMode(void) {
    if (!GGPPTaskSelected) {
        return NO;
    }
    for (NSWindow *window in [NSApp windows]) {
        if (GGPPWindowIsTaskMode(window)) {
            return YES;
        }
    }
    return NO;
}

static void GGPPRememberModePillFrame(id element, NSWindow *window) {
    if (!window || !element) {
        return;
    }
    GGPPEnsureAppKitState();
    NSRect winRect = NSZeroRect;
    if ([element isKindOfClass:[NSView class]]) {
        NSView *view = (NSView *)element;
        winRect = [view convertRect:view.bounds toView:nil];
    } else {
        @try {
            if ([element respondsToSelector:@selector(accessibilityFrame)]) {
                NSRect screen = [element accessibilityFrame];
                winRect = [window convertRectFromScreen:screen];
            }
        } @catch (__unused NSException *ex) {
            winRect = NSZeroRect;
        }
    }
    if (NSIsEmptyRect(winRect) || winRect.size.width < 8.0 || winRect.size.height < 8.0) {
        return;
    }
    NSMutableArray<NSValue *> *list = [GGPPModePillFrames objectForKey:window];
    if (!list) {
        list = [NSMutableArray array];
        [GGPPModePillFrames setObject:list forKey:window];
    }
    [list addObject:[NSValue valueWithRect:winRect]];
}

static BOOL GGPPRectHitsModePill(NSWindow *window, NSView *host, NSRect rect) {
    if (!window || !host) {
        return NO;
    }
    NSArray<NSValue *> *list = [GGPPModePillFrames objectForKey:window];
    for (NSValue *value in list) {
        NSRect pill = [host convertRect:value.rectValue fromView:nil];
        if (NSIntersectsRect(NSInsetRect(pill, -4.0, -4.0), rect)) {
            return YES;
        }
    }
    return NO;
}

static void GGPPNoteModePill(id element, NSWindow *window) {
    if (!window || [window.title isEqualToString:@"GG++"]) {
        return;
    }
    GGPPRememberModePillFrame(element, window);
    NSString *ident = nil;
    @try {
        if ([element respondsToSelector:@selector(accessibilityIdentifier)]) {
            ident = [element accessibilityIdentifier];
        }
    } @catch (__unused NSException *ex) {
        ident = nil;
    }
    BOOL assignPill = GGPPIdentLooksModePill(ident, YES);
    BOOL askPill = GGPPIdentLooksModePill(ident, NO);
    if (!assignPill && !askPill) {
        for (NSString *label in GGPPElementLabels(element)) {
            if (GGPPTextLooksTaskMode(label)) {
                assignPill = YES;
            } else if (GGPPTextLooksAskMode(label)) {
                askPill = YES;
            }
        }
        if (assignPill && askPill) {
            return;
        }
    }
    if (!assignPill && !askPill) {
        return;
    }
    GGPPEnsureAppKitState();
    BOOL selected = GGPPElementIsSelected(element);
    if (assignPill && selected) {
        [GGPPTaskSelected setObject:@YES forKey:window];
        return;
    }
    if (askPill && selected) {
        NSNumber *previous = [GGPPTaskSelected objectForKey:window];
        BOOL wasTask = previous && previous.boolValue;
        BOOL alreadyAsk = previous && !previous.boolValue;
        [GGPPTaskSelected setObject:@NO forKey:window];
        /* Stale Ask while we are still kicking Task is not a user choice.
         * PressedOnce is set by our synthetic press before the pill flips. */
        if (GGPPPreferTaskPending()) {
            return;
        }
        /* Ask/对话 selected is Chat even if TaskSelected was already cleared. */
        BOOL userChat = wasTask || GGPPPreferTaskUserOverride ||
                        (alreadyAsk && (GGPPPreferTaskSettled || GGPPPreferTaskSawThread));
        if (userChat) {
            GGPPPreferTaskUserOverride = YES;
            GGPPPreferTaskRestoreChatComposers();
            GGPPPreferTaskMarkSettled();
            static NSInteger overrideLogs;
            if (overrideLogs < 8) {
                overrideLogs += 1;
                GGPPLog(@"PreferTask user override (ask selected)");
            }
            return;
        }
        /* First home only: Gemini defaults to Ask, PreferTask still needs Task. */
        if (!alreadyAsk &&
            !GGPPPreferTaskUserOverride &&
            !GGPPPreferTaskPressedOnce &&
            !GGPPPreferTaskSettled) {
            GGPPPreferTaskBeginPending(@"ask selected");
        }
    }
}

static BOOL GGPPFrameIsComposerIcon(NSRect frame) {
    return frame.size.width >= 8.0 && frame.size.height >= 8.0 &&
           frame.size.width <= 72.0 && frame.size.height <= 72.0;
}

static void GGPPClickTaskIfNeeded(id element, NSWindow *window) {
    if (!GGPPPreferTaskEnabled() || !element) {
        return;
    }
    NSString *cls = NSStringFromClass([element class]);
    if ([cls containsString:@"StaticTooltip"]) {
        return;
    }
    GGPPSawTaskAssign = YES;
    if ((window && GGPPWindowHasTranscript(window)) || GGPPAnyWindowHasTranscript()) {
        GGPPPreferTaskUserOverride = YES;
        GGPPPreferTaskSawThread = YES;
        GGPPPreferTaskRestoreChatComposers();
        GGPPPreferTaskMarkSettled();
        return;
    }
    if (GGPPPreferTaskUserOverride) {
        if (!GGPPPreferTaskPending()) {
            GGPPPreferTaskMarkSettled();
        }
        return;
    }
    if (window) {
        NSArray *frames = [GGPPModePillFrames objectForKey:window];
        if (frames.count < 2) {
            return;
        }
    }
    if ((window && GGPPWindowIsTaskMode(window)) || GGPPAnyWindowIsTaskMode() || GGPPElementIsSelected(element)) {
        static NSInteger logs;
        if (!GGPPPreferTaskSettled && logs < 8) {
            logs += 1;
            GGPPLog(@"PreferTask already selected class=%@", NSStringFromClass([element class]));
        }
        GGPPPreferTaskNotePress();
        GGPPPreferTaskMarkSettled();
        return;
    }
    /* One-shot on new-chat home. Never Kick after settle — that yanked Chat
     * back to Task when assign was present but not detected selected. */
    if (GGPPPreferTaskSettled || GGPPPreferTaskPressedOnce) {
        return;
    }
    /* Assign pills only exist on the new-chat composer. Empty Mini titles
     * used to skip this press entirely. */
    BOOL clicked = GGPPPressElement(element);
    if (clicked) {
        GGPPPreferTaskNotePress();
        if (!GGPPPreferTaskPending()) {
            GGPPPreferTaskMarkSettled();
        }
        GGPPLog(@"PreferTask press=1 class=%@ title=%@",
                NSStringFromClass([element class]),
                window.title ?: @"");
        return;
    }
    static NSInteger failLogs;
    if (failLogs < 8) {
        failLogs += 1;
        GGPPLog(@"PreferTask press=0 class=%@ title=%@",
                NSStringFromClass([element class]),
                window.title ?: @"");
    }
}

static id GGPPFindAccessibilityIdent(id root, NSString *ident, NSInteger depth, NSMutableSet<NSValue *> *seen) {
    if (!root || ident.length == 0 || depth > 28 || seen.count > 800 || GGPPWorkExpired()) {
        return nil;
    }
    NSValue *key = [NSValue valueWithNonretainedObject:root];
    if ([seen containsObject:key]) {
        return nil;
    }
    [seen addObject:key];
    NSString *got = nil;
    @try {
        if ([root respondsToSelector:@selector(accessibilityIdentifier)]) {
            got = [root accessibilityIdentifier];
        }
    } @catch (__unused NSException *ex) {
        got = nil;
    }
    if ([got isEqualToString:ident]) {
        return root;
    }
    NSMutableArray *children = [NSMutableArray array];
    NSArray *subs = nil;
    if ([root isKindOfClass:[NSView class]]) {
        subs = [((NSView *)root).subviews copy];
        if (subs.count) {
            [children addObjectsFromArray:subs];
        }
    }
    if (subs.count == 0 && !GGPPBusyInput() && !GGPPWorkExpired() &&
        [root respondsToSelector:@selector(accessibilityChildren)]) {
        @try {
            NSArray *ax = [root accessibilityChildren];
            if ([ax isKindOfClass:[NSArray class]]) {
                [children addObjectsFromArray:ax];
            }
        } @catch (__unused NSException *ex) {
        }
    }
    for (id child in children) {
        if (GGPPWorkExpired()) {
            break;
        }
        id found = GGPPFindAccessibilityIdent(child, ident, depth + 1, seen);
        if (found) {
            return found;
        }
    }
    return nil;
}

static BOOL GGPPAxIsSelected(AXUIElementRef el) {
    CFTypeRef value = NULL;
    if (AXUIElementCopyAttributeValue(el, kAXSelectedAttribute, &value) == kAXErrorSuccess && value) {
        BOOL selected = CFGetTypeID(value) == CFBooleanGetTypeID() && CFBooleanGetValue((CFBooleanRef)value);
        CFRelease(value);
        return selected;
    }
    value = NULL;
    if (AXUIElementCopyAttributeValue(el, kAXValueAttribute, &value) == kAXErrorSuccess && value) {
        BOOL selected = CFGetTypeID(value) == CFBooleanGetTypeID() && CFBooleanGetValue((CFBooleanRef)value);
        CFRelease(value);
        return selected;
    }
    return NO;
}

static BOOL GGPPAxLooksLikeTaskAssign(NSString *ident, NSString *desc, NSString *title) {
    (void)desc;
    (void)title;
    /* Title/desc "Task"/"任务" also matches sidebar rows. Prefer composer ident. */
    return GGPPIdentLooksModePill(ident, YES);
}

static void GGPPAxPreferTaskIfNeeded(AXUIElementRef el, NSString *ident, NSString *desc, NSString *title) {
    if (!el || !GGPPPreferTaskEnabled() || !GGPPAxLooksLikeTaskAssign(ident, desc, title)) {
        return;
    }
    GGPPSawTaskAssign = YES;
    if (GGPPAnyWindowHasTranscript()) {
        GGPPPreferTaskUserOverride = YES;
        GGPPPreferTaskSawThread = YES;
        GGPPPreferTaskRestoreChatComposers();
        GGPPPreferTaskMarkSettled();
        return;
    }
    if (GGPPPreferTaskUserOverride) {
        if (!GGPPPreferTaskPending()) {
            GGPPPreferTaskMarkSettled();
        }
        return;
    }
    if (GGPPAnyWindowIsTaskMode() || GGPPAxIsSelected(el)) {
        static NSInteger logs;
        if (!GGPPPreferTaskSettled && logs < 8) {
            logs += 1;
            GGPPLog(@"PreferTask already selected ident=%@ desc=%@", ident, desc);
        }
        GGPPPreferTaskNotePress();
        GGPPPreferTaskMarkSettled();
        return;
    }
    if (GGPPPreferTaskSettled || GGPPPreferTaskPressedOnce) {
        return;
    }
    AXError err = AXUIElementPerformAction(el, kAXPressAction);
    if (err == kAXErrorSuccess) {
        GGPPPreferTaskNotePress();
        if (!GGPPPreferTaskPending()) {
            GGPPPreferTaskMarkSettled();
        }
    }
    GGPPLog(@"PreferTask ax click=%d ident=%@ desc=%@", err, ident, desc);
}

static BOOL GGPPPreferTaskEditorHasText(NSView *view) {
    if (!view) {
        return NO;
    }
    if ([view isKindOfClass:[NSTextView class]]) {
        return ((NSTextView *)view).string.length > 0;
    }
    if ([view isKindOfClass:[NSScrollView class]]) {
        return GGPPPreferTaskEditorHasText([(NSScrollView *)view documentView]);
    }
    NSString *name = NSStringFromClass(view.class);
    if ([name containsString:@"RichTextScrollView"] || [name containsString:@"NSClipView"]) {
        for (NSView *sub in view.subviews) {
            if (GGPPPreferTaskEditorHasText(sub)) {
                return YES;
            }
        }
    }
    return NO;
}

static BOOL GGPPPreferTaskEditorFocused(NSView *view) {
    NSWindow *window = view.window;
    if (!window) {
        return NO;
    }
    NSResponder *fr = window.firstResponder;
    if (fr == view) {
        return YES;
    }
    if ([view isKindOfClass:[NSView class]] && [fr isKindOfClass:[NSView class]]) {
        NSView *node = (NSView *)fr;
        while (node) {
            if (node == view) {
                return YES;
            }
            node = node.superview;
        }
    }
    return NO;
}

static BOOL GGPPPreferTaskJoinedLooksChat(NSString *joined) {
    if (joined.length == 0) {
        return NO;
    }
    return [joined containsString:@"问问 Gemini"] ||
           [joined containsString:@"询问 Gemini"] ||
           [joined containsString:@"Ask Gemini"] ||
           [joined containsString:@"想聊点什么"] ||
           [joined containsString:@"描述要创作的视频"] ||
           [joined containsString:@"一起开始创作吧"];
}

static BOOL GGPPPreferTaskJoinedLooksTask(NSString *joined) {
    if (joined.length == 0) {
        return NO;
    }
    BOOL task = [joined containsString:@"分配任务"] ||
                [joined containsString:@"描述任务"] ||
                [joined containsString:@"让我来"] ||
                [joined containsString:@"输入 @"] ||
                [joined containsString:@"输入@"] ||
                [joined containsString:@"指定使用关联的应用"] ||
                [joined containsString:@"关联的应用、技能"];
    if (!task) {
        return NO;
    }
    if (GGPPPreferTaskJoinedLooksChat(joined) &&
        ![joined containsString:@"输入 @"] &&
        ![joined containsString:@"指定使用关联的应用"]) {
        return NO;
    }
    return YES;
}

static BOOL GGPPWindowHasTaskComposer(NSWindow *window) {
    if (!window) {
        return NO;
    }
    NSView *root = window.contentView;
    while (root.superview) {
        root = root.superview;
    }
    if (!root) {
        root = window.contentView;
    }
    NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:root];
    NSMutableSet<NSValue *> *seen = [NSMutableSet set];
    NSTimeInterval deadline = CACurrentMediaTime() + 0.016;
    while (stack.count && seen.count < 800 && CACurrentMediaTime() < deadline) {
        NSView *view = stack.lastObject;
        [stack removeLastObject];
        if (!view) {
            continue;
        }
        NSValue *key = [NSValue valueWithNonretainedObject:view];
        if ([seen containsObject:key]) {
            continue;
        }
        [seen addObject:key];
        NSString *cls = NSStringFromClass(view.class);
        BOOL rich = [cls containsString:@"RichNSTextView"] || [cls containsString:@"RichTextScrollView"];
        if (rich) {
            NSString *joined = [GGPPElementLabels(view) componentsJoinedByString:@"\n"];
            if (GGPPPreferTaskJoinedLooksTask(joined)) {
                if ([cls containsString:@"RichNSTextView"]) {
                    GGPPPreferTaskHookTextHide(view);
                    if (view.hidden && !GGPPPreferTaskUserOverride) {
                        view.hidden = NO;
                    }
                }
                return YES;
            }
        }
        NSArray<NSView *> *subs = [view.subviews copy];
        for (NSInteger i = (NSInteger)subs.count - 1; i >= 0; i--) {
            [stack addObject:subs[(NSUInteger)i]];
        }
    }
    return NO;
}

static BOOL GGPPPreferTaskWindowHasVisibleChat(NSWindow *window) {
    if (!window) {
        return NO;
    }
    for (NSView *view in GGPPFindViews(^BOOL(NSView *candidate) {
        return [NSStringFromClass(candidate.class) containsString:@"RichNSTextView"];
    })) {
        if (view.window != window || view.hidden) {
            continue;
        }
        NSString *joined = [GGPPElementLabels(view) componentsJoinedByString:@"\n"];
        if (GGPPPreferTaskJoinedLooksChat(joined)) {
            return YES;
        }
    }
    return NO;
}

static BOOL GGPPPreferTaskAnyVisibleChat(void) {
    for (NSWindow *window in GGPPGeminiWindows()) {
        if (GGPPPreferTaskWindowHasVisibleChat(window)) {
            return YES;
        }
    }
    return NO;
}

static BOOL GGPPPreferTaskTaskIsShowing(void) {
    for (NSWindow *window in GGPPGeminiWindows()) {
        if (GGPPWindowIsTaskMode(window)) {
            return YES;
        }
        if (GGPPWindowHasTaskComposer(window) &&
            !GGPPPreferTaskWindowHasVisibleChat(window)) {
            return YES;
        }
    }
    return NO;
}

BOOL GGPPPreferTaskPatchOn(void) {
    return GGPPPreferTaskEnabled();
}

BOOL GGPPPreferTaskIsSettled(void) {
    return GGPPPreferTaskSettled;
}

BOOL GGPPPreferTaskHomeNeedsSwitch(void) {
    if (!GGPPPreferTaskEnabled() || GGPPPreferTaskUserOverride) {
        return NO;
    }
    if (GGPPAnyWindowHasTranscript()) {
        return NO;
    }
    if (GGPPPreferTaskTaskIsShowing() && !GGPPPreferTaskAnyVisibleChat()) {
        return NO;
    }
    if (GGPPPreferTaskSettled && !GGPPPreferTaskAnyVisibleChat()) {
        return NO;
    }
    return YES;
}

static void GGPPPreferTaskFocusTaskComposer(NSWindow *window, BOOL once) {
    if (!window || GGPPPreferTaskUserOverride || !window.isKeyWindow || [window.title isEqualToString:@"GG++"]) {
        return;
    }
    static NSHashTable<NSWindow *> *focused;
    if (!focused) {
        focused = [NSHashTable weakObjectsHashTable];
    }
    if (once && [focused containsObject:window]) {
        return;
    }
    for (NSView *view in GGPPFindViews(^BOOL(NSView *candidate) {
        return [NSStringFromClass(candidate.class) containsString:@"RichNSTextView"];
    })) {
        if (view.window != window) {
            continue;
        }
        NSString *joined = [GGPPElementLabels(view) componentsJoinedByString:@"\n"];
        if (!GGPPPreferTaskJoinedLooksTask(joined)) {
            continue;
        }
        GGPPPreferTaskHookTextHide(view);
        if (GGPPPreferTaskUserOverride ||
            GGPPWindowHasTranscript(window) ||
            GGPPAnyWindowHasTranscript()) {
            return;
        }
        view.hidden = NO;
        if ([window makeFirstResponder:view]) {
            [focused addObject:window];
            static NSInteger logs;
            if (logs < 8) {
                logs += 1;
                GGPPLog(@"PreferTask composer firstResponder class=%@", NSStringFromClass(view.class));
            }
            return;
        }
    }
}

static NSHashTable<NSView *> *GGPPPreferTaskHiddenChat;

static void GGPPPreferTaskRestoreChatComposers(void) {
    if (!GGPPPreferTaskHiddenChat) {
        return;
    }
    for (NSView *view in GGPPPreferTaskHiddenChat.allObjects) {
        view.hidden = NO;
    }
    [GGPPPreferTaskHiddenChat removeAllObjects];
}

static void GGPPPreferTaskHideChatComposers(NSWindow *window) {
    if (!window || [window.title isEqualToString:@"GG++"]) {
        return;
    }
    if (GGPPPreferTaskUserOverride ||
        GGPPWindowHasTranscript(window) ||
        GGPPAnyWindowHasTranscript()) {
        GGPPPreferTaskRestoreChatComposers();
        return;
    }
    if (!GGPPPreferTaskHiddenChat) {
        GGPPPreferTaskHiddenChat = [NSHashTable weakObjectsHashTable];
    }
    for (NSView *view in GGPPFindViews(^BOOL(NSView *candidate) {
        NSString *cls = NSStringFromClass(candidate.class);
        return [cls containsString:@"RichNSTextView"] || [cls containsString:@"RichTextScrollView"];
    })) {
        if (view.window != window) {
            continue;
        }
        NSString *joined = [GGPPElementLabels(view) componentsJoinedByString:@"\n"];
        if (GGPPPreferTaskEditorHasText(view) || GGPPPreferTaskEditorFocused(view) ||
            GGPPEditorTextPlaceholderGone(view) ||
            GGPPWindowComposerHasText(view.window)) {
            if (view.hidden) {
                view.hidden = NO;
            }
            continue;
        }
        if (GGPPPreferTaskJoinedLooksChat(joined)) {
            if (!view.hidden) {
                view.hidden = YES;
                [GGPPPreferTaskHiddenChat addObject:view];
                static NSInteger logs;
                if (logs < 8) {
                    logs += 1;
                    GGPPLog(@"PreferTask hide chat composer class=%@", NSStringFromClass(view.class));
                }
            }
        } else if (GGPPPreferTaskJoinedLooksTask(joined) && view.hidden) {
            view.hidden = NO;
        }
    }
}

static void GGPPPreferTaskNoteComposer(NSWindow *window) {
    if (!window || [window.title isEqualToString:@"GG++"]) {
        return;
    }
    if (GGPPWindowHasTranscript(window) || GGPPAnyWindowHasTranscript()) {
        GGPPPreferTaskUserOverride = YES;
        GGPPPreferTaskSawThread = YES;
        GGPPPreferTaskRestoreChatComposers();
        GGPPPreferTaskMarkSettled();
        return;
    }
    if (GGPPPreferTaskUserOverride) {
        GGPPPreferTaskRestoreChatComposers();
        return;
    }
    if (!GGPPWindowHasTaskComposer(window)) {
        return;
    }
    if (GGPPPreferTaskWindowHasVisibleChat(window)) {
        static NSInteger waitLogs;
        if (waitLogs < 8) {
            waitLogs += 1;
            GGPPLog(@"PreferTask wait chat still visible");
        }
        return;
    }
    if (!GGPPPreferTaskMenuClicked && !GGPPWindowIsTaskMode(window)) {
        static NSInteger waitLogs;
        if (waitLogs < 8) {
            waitLogs += 1;
            GGPPLog(@"PreferTask wait task chrome until switch");
        }
        return;
    }
    GGPPEnsureAppKitState();
    [GGPPTaskSelected setObject:@YES forKey:window];
    static NSInteger logs;
    if (!GGPPPreferTaskSettled && logs < 8) {
        logs += 1;
        GGPPLog(@"PreferTask composer task chrome");
    }
    GGPPPreferTaskHideChatComposers(window);
    GGPPPreferTaskMarkSettled();
    GGPPPreferTaskFocusTaskComposer(window, YES);
}

static IMP GGPPPreferTaskClipMouseDownOriginal;
static IMP GGPPPreferTaskTextSetHiddenOriginal;

static void GGPPPreferTaskTextSetHidden(NSView *self, SEL _cmd, BOOL hidden) {
    if (GGPPPreferTaskEnabled()) {
        NSString *joined = [GGPPElementLabels(self) componentsJoinedByString:@"\n"];
        if (hidden && !GGPPPreferTaskUserOverride && GGPPPreferTaskJoinedLooksTask(joined)) {
            hidden = NO;
        } else if (!hidden &&
                   !GGPPPreferTaskUserOverride &&
                   !GGPPPreferTaskSawThread &&
                   GGPPPreferTaskJoinedLooksChat(joined) &&
                   !GGPPPreferTaskEditorHasText(self) &&
                   !GGPPPreferTaskEditorFocused(self) &&
                   !GGPPEditorTextPlaceholderGone(self) &&
                   !GGPPWindowComposerHasText(self.window)) {
            NSWindow *window = self.window;
            if (window && (GGPPWindowIsTaskMode(window) || GGPPWindowHasTaskComposer(window))) {
                hidden = YES;
            }
        }
    }
    IMP original = GGPPPreferTaskTextSetHiddenOriginal;
    if (original) {
        ((void (*)(id, SEL, BOOL))original)(self, _cmd, hidden);
    }
}

static void GGPPPreferTaskHookTextHide(NSView *view) {
    if (!view) {
        return;
    }
    static NSMutableSet<NSString *> *hooked;
    if (!hooked) {
        hooked = [NSMutableSet set];
    }
    NSString *name = NSStringFromClass(view.class);
    if (name.length == 0 || [hooked containsObject:name]) {
        return;
    }
    [hooked addObject:name];
    Class cls = view.class;
    SEL sel = @selector(setHidden:);
    Method inherited = class_getInstanceMethod(cls, sel);
    if (!inherited) {
        return;
    }
    GGPPPreferTaskTextSetHiddenOriginal = method_getImplementation(inherited);
    const char *types = method_getTypeEncoding(inherited);
    if (!class_addMethod(cls, sel, (IMP)GGPPPreferTaskTextSetHidden, types)) {
        Method own = class_getInstanceMethod(cls, sel);
        GGPPPreferTaskTextSetHiddenOriginal = method_setImplementation(own, (IMP)GGPPPreferTaskTextSetHidden);
    }
    GGPPLog(@"PreferTask hooked %@ setHidden:", name);
}

static void GGPPPreferTaskClipMouseDown(NSClipView *self, SEL _cmd, NSEvent *event) {
    NSView *doc = self.documentView;
    NSString *cls = NSStringFromClass(doc.class);
    if (GGPPPreferTaskEnabled() && doc && [cls containsString:@"RichNSTextView"]) {
        NSString *joined = [GGPPElementLabels(doc) componentsJoinedByString:@"\n"];
        BOOL taskish = GGPPPreferTaskJoinedLooksTask(joined);
        BOOL prompt = [joined containsString:@"输入给 Gemini"];
        if (doc.hidden && (taskish || prompt) && !GGPPPreferTaskJoinedLooksChat(joined)) {
            doc.hidden = NO;
            NSWindow *window = self.window;
            if (window && ![window.title isEqualToString:@"GG++"]) {
                [window makeKeyAndOrderFront:nil];
                [window makeFirstResponder:doc];
                if (taskish) {
                    GGPPEnsureAppKitState();
                    [GGPPTaskSelected setObject:@YES forKey:window];
                    GGPPPreferTaskMarkSettled();
                }
            }
            static NSInteger logs;
            if (logs < 8) {
                logs += 1;
                GGPPLog(@"PreferTask composer mouseDown focus class=%@", cls);
            }
        }
    }
    IMP original = GGPPPreferTaskClipMouseDownOriginal;
    if (original) {
        ((void (*)(id, SEL, NSEvent *))original)(self, _cmd, event);
    }
}

static BOOL GGPPPointInComposerBand(NSView *content, NSPoint local) {
    if (!content) {
        return NO;
    }
    const CGFloat band = 280.0;
    NSRect bounds = content.bounds;
    if (content.isFlipped) {
        return local.y >= NSMaxY(bounds) - band;
    }
    return local.y <= band;
}

static void GGPPPreferTaskFocusComposerAtWindowPoint(NSWindow *window, NSPoint winPoint) {
    if (!window || GGPPPreferTaskUserOverride) {
        return;
    }
    NSResponder *fr = window.firstResponder;
    if ([fr isKindOfClass:[NSView class]]) {
        NSView *focused = (NSView *)fr;
        if (!focused.hidden &&
            [NSStringFromClass(focused.class) containsString:@"RichNSTextView"]) {
            return;
        }
    }
    NSView *content = window.contentView;
    if (!content) {
        return;
    }
    NSPoint local = [content convertPoint:winPoint fromView:nil];
    if (!GGPPPointInComposerBand(content, local)) {
        return;
    }
    NSView *hit = [content hitTest:local];
    NSView *node = hit;
    NSClipView *clip = nil;
    while (node) {
        if ([node isKindOfClass:[NSClipView class]]) {
            clip = (NSClipView *)node;
            break;
        }
        node = node.superview;
    }
    if (!clip || clip.window != window) {
        return;
    }
    NSView *doc = clip.documentView;
    NSString *cls = NSStringFromClass(doc.class);
    if (![cls containsString:@"RichNSTextView"]) {
        return;
    }
    NSString *joined = [GGPPElementLabels(doc) componentsJoinedByString:@"\n"];
    if (GGPPPreferTaskJoinedLooksChat(joined)) {
        return;
    }
    BOOL taskish = GGPPPreferTaskJoinedLooksTask(joined);
    BOOL prompt = [joined containsString:@"输入给 Gemini"];
    if (!taskish && !prompt) {
        return;
    }
    NSPoint clipLocal = [clip convertPoint:winPoint fromView:nil];
    if (!NSPointInRect(clipLocal, clip.bounds)) {
        return;
    }
    GGPPPreferTaskHookTextHide(doc);
    BOOL wasHidden = doc.hidden;
    if (wasHidden) {
        doc.hidden = NO;
    }
    /* sendEvent/monitor hit-test must not steal firstResponder on every
     * composer-band click (Task/Ask pills, model selector). Only unhide. */
    if (!wasHidden) {
        return;
    }
    if (window.firstResponder != doc) {
        [window makeFirstResponder:doc];
    }
    if (taskish) {
        GGPPEnsureAppKitState();
        [GGPPTaskSelected setObject:@YES forKey:window];
        GGPPPreferTaskMarkSettled();
    }
    static NSInteger logs;
    if (logs < 8) {
        logs += 1;
        GGPPLog(@"PreferTask composer sendEvent unhide class=%@", cls);
    }
}

static void GGPPPreferTaskWindowSendEvent(NSWindow *self, SEL _cmd, NSEvent *event) {
    GGPPSetInsideSendEvent(YES);
    @try {
        if (GGPPPreferTaskEnabled() &&
            event &&
            event.type == NSEventTypeLeftMouseDown &&
            event.eventNumber != 0 &&
            self &&
            ![self.title isEqualToString:@"GG++"]) {
            GGPPPreferTaskNoteUserChromeClick(self, event.locationInWindow);
            GGPPPreferTaskFocusComposerAtWindowPoint(self, event.locationInWindow);
        }
        IMP original = GGPPOriginalIMP(self, _cmd, (IMP)GGPPPreferTaskWindowSendEvent);
        if (original) {
            ((void (*)(id, SEL, NSEvent *))original)(self, _cmd, event);
        }
    } @finally {
        GGPPSetInsideSendEvent(NO);
    }
}

static void GGPPPreferTaskInstallComposerFocus(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        Class cls = objc_getClass("NSClipView");
        if (!cls) {
            GGPPLog(@"PreferTask missing NSClipView");
        } else {
            SEL sel = @selector(mouseDown:);
            Method inherited = class_getInstanceMethod(cls, sel);
            if (!inherited) {
                GGPPLog(@"PreferTask missing NSClipView mouseDown:");
            } else {
                GGPPPreferTaskClipMouseDownOriginal = method_getImplementation(inherited);
                const char *types = method_getTypeEncoding(inherited);
                if (!class_addMethod(cls, sel, (IMP)GGPPPreferTaskClipMouseDown, types)) {
                    Method own = class_getInstanceMethod(cls, sel);
                    GGPPPreferTaskClipMouseDownOriginal = method_setImplementation(own, (IMP)GGPPPreferTaskClipMouseDown);
                }
                GGPPLog(@"PreferTask hooked NSClipView mouseDown:");
            }
        }
        GGPPHook("NSWindow", @selector(sendEvent:), (IMP)GGPPPreferTaskWindowSendEvent);
        [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskLeftMouseDown
                                              handler:^NSEvent *(NSEvent *event) {
            NSWindow *window = event.window;
            if (GGPPPreferTaskEnabled() &&
                window &&
                event.eventNumber != 0 &&
                ![window.title isEqualToString:@"GG++"]) {
                GGPPPreferTaskNoteUserChromeClick(window, event.locationInWindow);
                GGPPPreferTaskFocusComposerAtWindowPoint(window, event.locationInWindow);
            }
            return event;
        }];
        GGPPLog(@"PreferTask mouse monitor installed");
    });
}

static void GGPPPreferTaskNoteWindow(NSWindow *window) {
    if (!window || [window.title isEqualToString:@"GG++"] || [window.title hasPrefix:@"GG++ "]) {
        return;
    }
    NSString *title = window.title ?: @"";
    if (GGPPWindowHasTranscript(window) || GGPPTitleLooksThread(title)) {
        GGPPPreferTaskSawThread = YES;
        GGPPPreferTaskUserOverride = YES;
        GGPPPreferTaskRestoreChatComposers();
        if (!GGPPPreferTaskPending()) {
            GGPPPreferTaskMarkSettled();
        }
        return;
    }
    if (!GGPPTitleLooksNewChat(title)) {
        /* Empty Mini titles can still be the Chinese home. Do not return
         * just because the main window has no title yet. */
        if (title.length > 0) {
            return;
        }
        if (window.frame.size.width < 600.0 || window.frame.size.height < 500.0) {
            return;
        }
    }
    if (GGPPWindowHasTranscript(window)) {
        GGPPPreferTaskUserOverride = YES;
        GGPPPreferTaskSawThread = YES;
        GGPPPreferTaskMarkSettled();
        return;
    }
    if (GGPPPreferTaskSawThread) {
        if (GGPPPreferTaskUserOverride) {
            return;
        }
        GGPPPreferTaskSawThread = NO;
        GGPPPreferTaskUserOverride = NO;
        GGPPPreferTaskPressedOnce = NO; GGPPPreferTaskPressedAt = 0;
        GGPPPreferTaskBeginPending(@"new chat window");
        return;
    }
    if (!GGPPPreferTaskUserOverride &&
        !GGPPPreferTaskSettled &&
        !GGPPPreferTaskPressedOnce &&
        !GGPPPreferTaskPending()) {
        GGPPPreferTaskBeginPending(@"new chat home");
    }
}

static NSView *GGPPHitViewAtWindowPoint(NSWindow *window, NSPoint winPoint) {
    if (!window) {
        return nil;
    }
    NSView *content = window.contentView;
    if (!content) {
        return nil;
    }
    NSView *space = content.superview ?: content;
    NSPoint inSpace = [space convertPoint:winPoint fromView:nil];
    return [space hitTest:inSpace];
}

static BOOL GGPPTextLooksAskMode(NSString *text) {
    if (text.length == 0) {
        return NO;
    }
    if ([text containsString:@"任务"] ||
        [text localizedCaseInsensitiveContainsString:@"task"] ||
        [text localizedCaseInsensitiveContainsString:@"assign"]) {
        return NO;
    }
    return [text isEqualToString:@"对话"] ||
           [text isEqualToString:@"Chat"] ||
           [text isEqualToString:@"Ask"] ||
           [text hasPrefix:@"对话"] ||
           [text localizedCaseInsensitiveContainsString:@"ask gemini"];
}

static BOOL GGPPTextLooksTaskMode(NSString *text) {
    if (text.length == 0) {
        return NO;
    }
    return [text isEqualToString:@"任务"] ||
           [text isEqualToString:@"Task"] ||
           [text isEqualToString:@"Tasks"];
}

static BOOL GGPPTextLooksNewChatControl(NSString *text) {
    if (text.length == 0) {
        return NO;
    }
    return [text containsString:@"发起新对话"] ||
           [text isEqualToString:@"New chat"] ||
           [text isEqualToString:@"新聊天"];
}

static void GGPPPreferTaskResetForNewChat(NSString *reason) {
    BOOL allowed = [reason isEqualToString:@"new chat click"] ||
                   [reason isEqualToString:@"new chat shortcut"];
    if (GGPPPreferTaskUserOverride && !allowed) {
        static NSInteger skipLogs;
        if (skipLogs < 8) {
            skipLogs += 1;
            GGPPLog(@"PreferTask skip reset (%@) override=1", reason ?: @"");
        }
        return;
    }
    GGPPPreferTaskUserOverride = NO;
    GGPPPreferTaskPressedOnce = NO; GGPPPreferTaskPressedAt = 0;
    GGPPPreferTaskSawThread = NO;
    GGPPPreferTaskSettled = NO;
    GGPPPreferTaskBeginPending(reason);
}

static void GGPPPreferTaskNoteUserChromeClick(NSWindow *window, NSPoint winPoint) {
    if (!window || !GGPPPreferTaskEnabled()) {
        return;
    }
    NSView *content = window.contentView;
    NSView *hit = nil;
    if (content.superview) {
        hit = [content hitTest:[content.superview convertPoint:winPoint fromView:nil]];
    }
    if (!hit || [hit.identifier hasPrefix:@"GGPP."]) {
        hit = GGPPHitViewAtWindowPoint(window, winPoint);
        if ([hit.identifier hasPrefix:@"GGPP."]) {
            hit = nil;
        }
    }
    for (NSView *current = hit; current; current = current.superview) {
        NSString *ident = GGPPViewAxIdent(current);
        if (GGPPIdentLooksModePill(ident, NO) || GGPPTextLooksAskMode(ident)) {
            GGPPPreferTaskUserOverride = YES;
            GGPPPreferTaskRestoreChatComposers();
            GGPPPreferTaskMarkSettled();
            GGPPEnsureAppKitState();
            [GGPPTaskSelected setObject:@NO forKey:window];
            static NSInteger logs;
            if (logs < 8) {
                logs += 1;
                GGPPLog(@"PreferTask user override (ask click)");
            }
            return;
        }
        if (GGPPIdentLooksModePill(ident, YES)) {
            return;
        }
        for (NSString *label in GGPPElementLabels(current)) {
            if (GGPPTextLooksNewChatControl(label)) {
                dispatch_async(dispatch_get_main_queue(), ^{
                    GGPPPreferTaskResetForNewChat(@"new chat click");
                });
                return;
            }
            if (GGPPTextLooksAskMode(label) && GGPPPointInComposerBand(window.contentView, [window.contentView convertPoint:winPoint fromView:nil])) {
                GGPPPreferTaskUserOverride = YES;
                GGPPPreferTaskRestoreChatComposers();
                GGPPPreferTaskMarkSettled();
                GGPPEnsureAppKitState();
                [GGPPTaskSelected setObject:@NO forKey:window];
                static NSInteger askLogs;
                if (askLogs < 8) {
                    askLogs += 1;
                    GGPPLog(@"PreferTask user override (ask label)");
                }
                return;
            }
        }
    }
}

static BOOL GGPPIdentLooksModePill(NSString *ident, BOOL assign) {
    if (ident.length == 0) {
        return NO;
    }
    NSString *folded = ident.lowercaseString;
    if (assign) {
        if ([folded containsString:@"chat-input-mode-assign"]) {
            return YES;
        }
        return [folded containsString:@"input-mode-assign"] && ![folded containsString:@"ask"];
    }
    if ([folded containsString:@"chat-input-mode-ask"]) {
        return YES;
    }
    return [folded containsString:@"input-mode-ask"];
}

static void GGPPScanPreferTask(void) {
    if (!GGPPPreferTaskEnabled()) {
        return;
    }
    if (GGPPBusyInput()) {
        return;
    }
    GGPPBeginWorkBudget();
    if (![NSThread isMainThread]) {
        dispatch_async(dispatch_get_main_queue(), ^{
            GGPPScanPreferTask();
        });
        return;
    }
    for (NSWindow *window in [[NSApp windows] copy]) {
        GGPPPreferTaskNoteWindow(window);
    }
    GGPPEnsureAppKitState();
    GGPPLogWindowsOnce();
    NSArray<NSView *> *pills = GGPPFindViews(^BOOL(NSView *view) {
        NSString *ident = GGPPViewAxIdent(view);
        if (GGPPIdentLooksModePill(ident, YES) || GGPPIdentLooksModePill(ident, NO)) {
            return YES;
        }
        NSWindow *window = view.window;
        NSView *content = window.contentView;
        if (!window || !content) {
            return NO;
        }
        NSSize size = view.bounds.size;
        if (size.width < 28.0 || size.width > 140.0 || size.height < 18.0 || size.height > 48.0) {
            return NO;
        }
        NSRect winRect = [view convertRect:view.bounds toView:nil];
        NSPoint local = [content convertPoint:NSMakePoint(NSMidX(winRect), NSMidY(winRect)) fromView:nil];
        if (!GGPPPointInComposerBand(content, local)) {
            return NO;
        }
        for (NSString *label in GGPPElementLabels(view)) {
            if (GGPPTextLooksTaskMode(label) || GGPPTextLooksAskMode(label)) {
                return YES;
            }
        }
        return NO;
    });
    static NSInteger scanLogs;
    BOOL anyTranscript = GGPPAnyWindowHasTranscript();
    BOOL titleThread = NO;
    for (NSWindow *window in GGPPGeminiWindows()) {
        if (GGPPTitleLooksThread(window.title ?: @"")) {
            titleThread = YES;
            break;
        }
    }
    if (scanLogs < 8) {
        scanLogs += 1;
        GGPPLog(@"PreferTask scan pills=%lu settled=%d pending=%d override=%d transcript=%d",
                (unsigned long)pills.count,
                GGPPPreferTaskSettled ? 1 : 0,
                GGPPPreferTaskPending() ? 1 : 0,
                GGPPPreferTaskUserOverride ? 1 : 0,
                anyTranscript ? 1 : 0);
    }
    if (GGPPPreferTaskSettled &&
        !GGPPPreferTaskUserOverride &&
        !anyTranscript &&
        !titleThread &&
        GGPPPreferTaskAnyVisibleChat() &&
        !GGPPPreferTaskTaskIsShowing()) {
        static NSInteger recoverLogs;
        if (recoverLogs < 8) {
            recoverLogs += 1;
            GGPPLog(@"PreferTask recover false settle chat still visible");
        }
        GGPPPreferTaskSettled = NO;
        GGPPPreferTaskPressedOnce = NO; GGPPPreferTaskPressedAt = 0;
        GGPPPreferTaskMenuClicked = NO;
        GGPPPreferTaskBeginPending(@"recover chat visible");
    }
    if (anyTranscript || titleThread) {
        GGPPPreferTaskUserOverride = YES;
        GGPPPreferTaskSawThread = YES;
        GGPPPreferTaskRestoreChatComposers();
        GGPPPreferTaskMarkSettled();
    }
    if (pills.count == 0) {
        if (titleThread || anyTranscript) {
            GGPPPreferTaskUserOverride = YES;
            GGPPPreferTaskSawThread = YES;
            GGPPPreferTaskRestoreChatComposers();
            GGPPPreferTaskMarkSettled();
        } else if (!GGPPPreferTaskUserOverride && !GGPPWorkExpired()) {
            /* Home with no 对话/任务 pills is not a thread. */
            GGPPPreferTaskPillMisses += 1;
            if (!GGPPPreferTaskSettled && !GGPPPreferTaskPressedOnce) {
                if (!GGPPPreferTaskPending()) {
                    GGPPPreferTaskBeginPending(@"home no pills");
                }
                GGPPPreferTaskTryMenu(@"home no pills", NO);
            }
        }
    } else if (pills.count >= 2 && GGPPPreferTaskSawThread && !anyTranscript) {
        GGPPPreferTaskPillMisses = 0;
        if (!GGPPPreferTaskUserOverride) {
            GGPPPreferTaskResetForNewChat(@"home pills after thread");
        }
    } else if (pills.count < 2) {
        /* Dirty leftover pill on Counting: do not click, do not reset. */
    } else {
        GGPPPreferTaskPillMisses = 0;
        if (!GGPPPreferTaskUserOverride &&
            !GGPPPreferTaskSettled &&
            !GGPPPreferTaskPressedOnce &&
            !GGPPPreferTaskPending()) {
            GGPPPreferTaskBeginPending(@"new chat pills");
        }
    }
    if (GGPPPreferTaskUserOverride) {
        if (!GGPPPreferTaskSettled) {
            GGPPPreferTaskMarkSettled();
        }
    } else if (pills.count >= 2) {
        for (NSView *pill in pills) {
            NSWindow *window = pill.window;
            if (!window || [window.title isEqualToString:@"GG++"]) {
                continue;
            }
            GGPPNoteModePill(pill, window);
        }
        for (NSView *pill in pills) {
            NSWindow *window = pill.window;
            if (!window || [window.title isEqualToString:@"GG++"]) {
                continue;
            }
            BOOL assign = GGPPIdentLooksModePill(GGPPViewAxIdent(pill), YES);
            if (!assign) {
                for (NSString *label in GGPPElementLabels(pill)) {
                    if (GGPPTextLooksTaskMode(label)) {
                        assign = YES;
                        break;
                    }
                }
            }
            if (assign) {
                GGPPClickTaskIfNeeded(pill, window);
            }
        }
    }
    for (NSWindow *window in [[NSApp windows] copy]) {
        if ([window.title isEqualToString:@"GG++"]) {
            continue;
        }
        GGPPPreferTaskNoteComposer(window);
        if (GGPPPreferTaskUserOverride || GGPPWindowHasTranscript(window)) {
            GGPPPreferTaskRestoreChatComposers();
        } else if (GGPPWindowIsTaskMode(window) ||
                   (GGPPWindowHasTaskComposer(window) &&
                    !GGPPPreferTaskWindowHasVisibleChat(window))) {
            GGPPPreferTaskHideChatComposers(window);
        }
    }
}

static void GGPPLogAppKitHide(NSString *label) {
    if (label.length == 0 || [GGPPLoggedAppKitHides containsObject:label]) {
        return;
    }
    [GGPPLoggedAppKitHides addObject:label];
    GGPPLog(@"hide dictation appkit '%@'", label);
}

static void GGPPFadeDictationView(NSView *view) {
    if (!view || [view.identifier hasPrefix:@"GGPP."]) {
        return;
    }
    GGPPEnsureAppKitState();
    [GGPPHiddenViews addObject:view];
    view.hidden = YES;
    view.alphaValue = 0;
    view.wantsLayer = YES;
    if (view.layer) {
        view.layer.opacity = 0;
        view.layer.hidden = YES;
        GGPPMarkMicLayerHidden(view.layer);
        [GGPPHiddenMicLayers addObject:view.layer];
    }
}

static void GGPPHideSmallMicHost(NSView *view) {
    if (!view) {
        return;
    }
    NSSize size = view.bounds.size;
    if (size.width < 8 || size.height < 8 || size.width > 44 || size.height > 44) {
        return;
    }
    if (GGPPIsModelSelectorView(view)) {
        return;
    }
    NSString *ident = GGPPViewAxIdent(view);
    if (GGPPIdentIsSendButton(ident) ||
        [ident isEqualToString:@"stc_button"] ||
        [ident isEqualToString:@"tab_stop_stc_button"] ||
        [ident isEqualToString:@"tab_stop_model_selector"]) {
        return;
    }
    GGPPFadeDictationView(view);
}

static void GGPPHideAppKitView(NSView *view, NSString *label) {
    if (!view || !GGPPSafeToHideView(view)) {
        return;
    }
    GGPPEnsureAppKitState();
    BOOL already = view.hidden && view.alphaValue <= 0.01 &&
                   (!view.layer || view.layer.opacity <= 0.01);
    GGPPFadeDictationView(view);
    if (!already) {
        GGPPLogAppKitHide(label);
    }
}

static NSMutableDictionary<NSString *, NSValue *> *GGPPMicHideOriginals;

static IMP GGPPMicHideOriginalFor(NSView *view) {
    if (!view || !GGPPMicHideOriginals) {
        return NULL;
    }
    Class cls = view.class;
    while (cls && cls != [NSView class]) {
        NSValue *value = GGPPMicHideOriginals[NSStringFromClass(cls)];
        if (value) {
            return value.pointerValue;
        }
        cls = class_getSuperclass(cls);
    }
    return NULL;
}

static void GGPPMicSetHidden(NSView *self, SEL _cmd, BOOL hidden) {
    if (!hidden && GGPPNoDictationEnabled()) {
        NSString *ident = self.identifier ?: @"";
        @try {
            if ([self respondsToSelector:@selector(accessibilityIdentifier)]) {
                NSString *ax = [self accessibilityIdentifier];
                if (ax.length) {
                    ident = ax;
                }
            }
        } @catch (__unused NSException *ex) {
        }
        if (!GGPPIdentIsSendButton(ident) &&
            ([ident isEqualToString:@"mic_button"] ||
             [ident isEqualToString:@"tab_stop_mic_button"] ||
             GGPPMatchingDictationLabel(self))) {
            hidden = YES;
        }
    }
    IMP original = GGPPMicHideOriginalFor(self);
    if (original) {
        ((void (*)(id, SEL, BOOL))original)(self, _cmd, hidden);
    }
}

static void GGPPHookMicHide(NSView *view) {
    if (!view) {
        return;
    }
    NSString *name = NSStringFromClass(view.class);
    if (name.length == 0 ||
        [name containsString:@"Tooltip"] ||
        [name containsString:@"RichNSTextView"]) {
        return;
    }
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
    if (![ident isEqualToString:@"mic_button"] &&
        ![ident isEqualToString:@"tab_stop_mic_button"] &&
        GGPPMatchingDictationLabel(view) == nil) {
        return;
    }
    if (!GGPPMicHideOriginals) {
        GGPPMicHideOriginals = [NSMutableDictionary dictionary];
    }
    if (GGPPMicHideOriginals[name]) {
        return;
    }
    Class cls = view.class;
    SEL sel = @selector(setHidden:);
    Method inherited = class_getInstanceMethod(cls, sel);
    if (!inherited) {
        return;
    }
    IMP original = method_getImplementation(inherited);
    const char *types = method_getTypeEncoding(inherited);
    if (!class_addMethod(cls, sel, (IMP)GGPPMicSetHidden, types)) {
        Method own = class_getInstanceMethod(cls, sel);
        original = method_setImplementation(own, (IMP)GGPPMicSetHidden);
    }
    GGPPMicHideOriginals[name] = [NSValue valueWithPointer:original];
    GGPPLog(@"NoDictation hooked %@ setHidden:", name);
}

static NSWindow *GGPPWindowForScreenRect(NSRect screenRect) {
    NSPoint center = NSMakePoint(NSMidX(screenRect), NSMidY(screenRect));
    NSWindow *fallback = nil;
    for (NSWindow *window in [NSApp windows]) {
        if ([window.title isEqualToString:@"GG++"]) {
            continue;
        }
        if (NSPointInRect(center, window.frame)) {
            if (window.level <= NSNormalWindowLevel || !fallback) {
                fallback = window;
            }
            if (window.isKeyWindow || window.isMainWindow) {
                return window;
            }
        }
    }
    return fallback;
}

@interface GGPPDictationCover : NSView
@end

@implementation GGPPDictationCover
- (BOOL)acceptsFirstResponder {
    return NO;
}
- (BOOL)acceptsFirstMouse:(NSEvent *)event {
    (void)event;
    return YES;
}
- (NSView *)hitTest:(NSPoint)point {
    /* hitTest: receives a point in the superview. Comparing it to
       bounds (local origin) made the cover miss every real click. */
    NSPoint local = [self convertPoint:point fromView:self.superview];
    if (!NSPointInRect(local, self.bounds)) {
        return nil;
    }
    NSView *content = self.window.contentView;
    NSView *parent = content.superview;
    if (content && parent) {
        NSPoint win = [self convertPoint:local toView:nil];
        NSView *hit = [content hitTest:[parent convertPoint:win fromView:nil]];
        for (NSView *current = hit; current && current != content; current = current.superview) {
            NSString *ident = GGPPViewAxIdent(current);
            if (GGPPIdentLooksModePill(ident, YES) || GGPPIdentLooksModePill(ident, NO)) {
                return nil;
            }
        }
    }
    return self;
}
- (void)mouseDown:(NSEvent *)event {
    (void)event;
    static NSInteger ate;
    if (ate < 6) {
        ate += 1;
        GGPPLog(@"cover ate mouseDown frame=%@", NSStringFromRect(self.frame));
    }
}
- (void)mouseUp:(NSEvent *)event {
    (void)event;
}
- (void)rightMouseDown:(NSEvent *)event {
    (void)event;
}
@end

static void GGPPRemoveCovers(NSWindow *window) {
    NSMutableArray<NSView *> *stack = [NSMutableArray array];
    if (window.contentView) {
        [stack addObject:window.contentView];
        if (window.contentView.superview) {
            [stack addObject:window.contentView.superview];
        }
    }
    NSInteger visits = 0;
    while (stack.count && visits < 800) {
        NSView *view = stack.lastObject;
        [stack removeLastObject];
        visits += 1;
        if ([view.identifier isEqualToString:@"GGPP.NoDictationCover"] ||
            [view isKindOfClass:[GGPPDictationCover class]]) {
            [view removeFromSuperview];
            continue;
        }
        [stack addObjectsFromArray:view.subviews];
    }
}

static void GGPPApplyMask(NSView *host, NSArray<NSValue *> *holes) {
    if (!host) {
        return;
    }
    GGPPEnsureAppKitState();
    host.wantsLayer = YES;
    if (![GGPPPreviousMasks objectForKey:host]) {
        [GGPPPreviousMasks setObject:(host.layer.mask ?: (id)[NSNull null]) forKey:host];
    }
    if (holes.count == 0) {
        id previous = [GGPPPreviousMasks objectForKey:host];
        host.layer.mask = (previous == [NSNull null]) ? nil : previous;
        [GGPPPreviousMasks removeObjectForKey:host];
        return;
    }
    /* Even-odd contentView punches cut glass/composer into black holes.
       Dictation uses layer-hide + clear covers instead. */
    return;
}

static void GGPPRestoreAppKitDictation(void) {
    if (![NSThread isMainThread]) {
        dispatch_async(dispatch_get_main_queue(), ^{
            GGPPRestoreAppKitDictation();
        });
        return;
    }
    GGPPEnsureAppKitState();
    for (NSView *view in GGPPHiddenViews.allObjects) {
        view.hidden = NO;
        view.alphaValue = 1;
        if (view.layer) {
            view.layer.opacity = 1;
            view.layer.hidden = NO;
        }
    }
    [GGPPHiddenViews removeAllObjects];
    for (NSView *view in [[GGPPPreviousMasks keyEnumerator] allObjects]) {
        id previous = [GGPPPreviousMasks objectForKey:view];
        if (view.layer) {
            view.layer.mask = (previous == [NSNull null]) ? nil : previous;
        }
    }
    [GGPPPreviousMasks removeAllObjects];
    for (NSWindow *window in [NSApp windows]) {
        GGPPRemoveCovers(window);
    }
    for (CALayer *layer in GGPPHiddenMicLayers.allObjects) {
        GGPPClearMicLayerHidden(layer);
        layer.opacity = 1;
        layer.hidden = NO;
    }
    [GGPPHiddenMicLayers removeAllObjects];
    [GGPPLoggedAppKitHides removeAllObjects];
    [GGPPCachedFills removeAllObjects];
    [GGPPCachedFillDates removeAllObjects];
}

static BOOL GGPPFrameIsButtonSized(NSRect frame) {
    return frame.size.width >= 4 && frame.size.height >= 4 && frame.size.width <= 48 && frame.size.height <= 48;
}


static BOOL GGPPIsSpeakToWindow(id element) {
    NSString *ident = nil;
    @try {
        if ([element respondsToSelector:@selector(accessibilityIdentifier)]) {
            ident = [element accessibilityIdentifier];
        }
    } @catch (__unused NSException *ex) {
        ident = nil;
    }
    if ([ident isEqualToString:@"stc_button"]) {
        return YES;
    }
    for (NSString *label in GGPPElementLabels(element)) {
        if ([label isEqualToString:@"Speak to Window"] || [label hasPrefix:@"Speak to Window ("] ||
            [label isEqualToString:@"全局语音输入"] || [label hasPrefix:@"全局语音输入 "]) {
            return YES;
        }
    }
    return NO;
}

static NSRect GGPPScreenRectInView(NSWindow *window, NSView *view, NSRect screenRect) {
    NSRect inWindow = [window convertRectFromScreen:screenRect];
    return [view convertRect:inWindow fromView:nil];
}

static BOOL GGPPLayerIsDescendantOf(CALayer *layer, CALayer *host) {
    if (!layer || !host) {
        return NO;
    }
    for (CALayer *current = layer; current; current = current.superlayer) {
        if (current == host) {
            return YES;
        }
    }
    return NO;
}

static BOOL GGPPViewIsThemeFrameHost(NSView *view) {
    if (!view) {
        return YES;
    }
    NSString *name = NSStringFromClass(view.class);
    return [name containsString:@"NSThemeFrame"] ||
           [name containsString:@"NSNextStepFrame"];
}

static BOOL GGPPViewIsWideMicHost(NSView *view) {
    return !view || view.bounds.size.width > 400.0 || view.bounds.size.height > 200.0;
}

static NSView *GGPPTightMicHost(NSView *mic) {
    if (!mic || GGPPViewIsThemeFrameHost(mic) || GGPPViewIsWideMicHost(mic)) {
        return nil;
    }
    NSSize size = mic.bounds.size;
    if (size.width <= 48.0 && size.height <= 48.0) {
        return mic;
    }
    NSView *host = mic.superview;
    while (host) {
        if (GGPPViewIsThemeFrameHost(host) || GGPPViewIsWideMicHost(host)) {
            return mic;
        }
        NSSize hostSize = host.bounds.size;
        if (hostSize.width <= 48.0 && hostSize.height <= 48.0) {
            return host;
        }
        host = host.superview;
    }
    return mic;
}

static BOOL GGPPViewIsMicButton(NSView *view) {
    if (!view) {
        return NO;
    }
    NSString *ident = GGPPViewAxIdent(view);
    return [ident isEqualToString:@"mic_button"] ||
           [ident isEqualToString:@"tab_stop_mic_button"] ||
           GGPPMatchingDictationLabel(view) != nil;
}

static void GGPPRememberMicView(NSView *view) {
    if (!view) {
        return;
    }
    GGPPEnsureAppKitState();
    if (!GGPPKnownMicViews) {
        GGPPKnownMicViews = [NSHashTable weakObjectsHashTable];
    }
    [GGPPKnownMicViews addObject:view];
}

static NSView *GGPPMicLayerWalkHost(NSView *mic) {
    if (!mic || GGPPViewIsThemeFrameHost(mic)) {
        return nil;
    }
    NSView *cluster = nil;
    NSView *composer = nil;
    NSView *host = mic;
    for (NSInteger hop = 0; hop < 10 && host; hop++, host = host.superview) {
        if (GGPPViewIsThemeFrameHost(host)) {
            break;
        }
        if (!host.layer) {
            continue;
        }
        NSSize size = host.bounds.size;
        if (size.width >= 48.0 && size.width <= 240.0 && size.height <= 80.0) {
            cluster = host;
        }
        if (size.width > 280.0 && size.width <= 1400.0 &&
            size.height >= 16.0 && size.height <= 360.0) {
            composer = host;
            break;
        }
    }
    return cluster ?: composer ?: GGPPTightMicHost(mic);
}

static NSRect GGPPWindowRectInView(NSView *host, NSRect winRect) {
    if (!host || NSIsEmptyRect(winRect)) {
        return NSZeroRect;
    }
    NSRect hostWin = [host convertRect:host.bounds toView:nil];
    if (NSIsEmptyRect(hostWin)) {
        return NSZeroRect;
    }
    NSRect local = winRect;
    local.origin.x = NSMinX(host.bounds) + (NSMinX(winRect) - NSMinX(hostWin));
    if (host.isFlipped) {
        local.origin.y = NSMinY(host.bounds) + (NSMaxY(hostWin) - NSMaxY(winRect));
    } else {
        local.origin.y = NSMinY(host.bounds) + (NSMinY(winRect) - NSMinY(hostWin));
    }
    return local;
}

static NSRect GGPPClampMicKillRect(NSRect kill) {
    if (kill.size.width > 40.0) {
        kill.origin.x = NSMaxX(kill) - 40.0;
        kill.size.width = 40.0;
    }
    if (kill.size.height > 32.0) {
        CGFloat extra = kill.size.height - 32.0;
        kill.origin.y += extra * 0.5;
        kill.size.height = 32.0;
    }
    return kill;
}

static NSRect GGPPMicRectInHost(NSView *host, NSView *mic) {
    if (!host || !mic) {
        return NSZeroRect;
    }
    NSWindow *window = mic.window ?: host.window;
    if (window) {
        @try {
            if ([mic respondsToSelector:@selector(accessibilityFrame)]) {
                NSRect screen = [mic accessibilityFrame];
                if (!NSIsEmptyRect(screen) &&
                    screen.size.width >= 8.0 && screen.size.height >= 8.0 &&
                    screen.size.width <= 48.0 && screen.size.height <= 48.0) {
                    NSRect inWindow = [window convertRectFromScreen:screen];
                    NSRect inHost = GGPPWindowRectInView(host, inWindow);
                    static NSInteger axLogs;
                    if (axLogs < 8) {
                        axLogs += 1;
                        GGPPLog(@"mic ax host=%@ hostB=%@ win=%@ local=%@ flipped=%d",
                                NSStringFromClass(host.class),
                                NSStringFromRect(host.bounds),
                                NSStringFromRect(inWindow),
                                NSStringFromRect(inHost),
                                host.isFlipped ? 1 : 0);
                    }
                    if (inHost.size.width >= 8.0 && inHost.size.height >= 8.0 &&
                        inHost.size.width <= 48.0 && inHost.size.height <= 48.0) {
                        return inHost;
                    }
                }
            }
        } @catch (__unused NSException *ex) {
        }
    }
    return [host convertRect:mic.bounds fromView:mic];
}

static NSRect GGPPTightKillFromMic(NSView *host, NSView *mic) {
    if (!host || !mic) {
        return NSZeroRect;
    }
    NSRect kill = GGPPMicRectInHost(host, mic);
    if (NSIsEmptyRect(kill) || kill.size.width < 8.0 || kill.size.height < 8.0) {
        kill = host == mic ? mic.bounds : [host convertRect:NSMakeRect(0, 0, 30, 30) fromView:mic];
    }
    return GGPPClampMicKillRect(kill);
}

static BOOL GGPPHideMicGlyph(NSView *mic);
static NSArray<NSView *> *GGPPFindAllMicButtons(NSWindow *window);

static NSView *GGPPMicViewForLayer(CALayer *layer) {
    for (CALayer *current = layer; current; current = current.superlayer) {
        if ([current.delegate isKindOfClass:[NSView class]]) {
            return (NSView *)current.delegate;
        }
    }
    return nil;
}

static BOOL GGPPSizeLooksSendShaped(CGFloat width, CGFloat height) {
    return width >= 24.0 && width <= 40.0 &&
           height >= 24.0 && height <= 40.0 &&
           fabs(width - height) <= 8.0;
}

static BOOL GGPPJoinedLooksComposerPlaceholder(NSString *joined) {
    if (joined.length == 0) {
        return NO;
    }
    if (GGPPPreferTaskJoinedLooksChat(joined) || GGPPPreferTaskJoinedLooksTask(joined)) {
        return YES;
    }
    return [joined containsString:@"Enter a prompt"] ||
           [joined containsString:@"Let's write"] ||
           [joined containsString:@"Let's write or build together"];
}

static NSString *GGPPEditorRawString(NSView *view) {
    if (!view) {
        return nil;
    }
    if ([view isKindOfClass:[NSTextView class]]) {
        return ((NSTextView *)view).string;
    }
    if ([view isKindOfClass:[NSScrollView class]]) {
        return GGPPEditorRawString([(NSScrollView *)view documentView]);
    }
    @try {
        id string = [view valueForKey:@"string"];
        if ([string isKindOfClass:[NSString class]]) {
            return string;
        }
    } @catch (__unused NSException *ex) {
    }
    @try {
        if ([view respondsToSelector:@selector(accessibilityValue)]) {
            id value = [view accessibilityValue];
            if ([value isKindOfClass:[NSString class]]) {
                return value;
            }
        }
    } @catch (__unused NSException *ex) {
    }
    return nil;
}

static BOOL GGPPEditorTextPlaceholderGone(NSView *view) {
    NSString *text = GGPPEditorRawString(view);
    NSString *trimmed = [text stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if (trimmed.length == 0) {
        return NO;
    }
    return !GGPPJoinedLooksComposerPlaceholder(trimmed);
}

static BOOL GGPPViewLooksComposerEditor(NSView *view) {
    if (!view) {
        return NO;
    }
    if ([view isKindOfClass:[NSTextView class]]) {
        return GGPPIsComposerTextView((NSTextView *)view);
    }
    NSString *cls = NSStringFromClass(view.class);
    if ([cls containsString:@"RichNSTextView"]) {
        return YES;
    }
    if ([cls containsString:@"RichTextScrollView"] && [view isKindOfClass:[NSScrollView class]]) {
        NSView *doc = [(NSScrollView *)view documentView];
        return [doc isKindOfClass:[NSTextView class]] && GGPPIsComposerTextView((NSTextView *)doc);
    }
    return NO;
}

static BOOL GGPPScanComposerHasText(NSWindow *window) {
    if (!window) {
        return NO;
    }
    GGPPEnsureAppKitState();
    NSView *known = [GGPPKnownComposerEditors objectForKey:window];
    if (known && known.window == window && !known.hidden && GGPPViewLooksComposerEditor(known)) {
        return GGPPEditorTextPlaceholderGone(known);
    }
    NSResponder *fr = window.firstResponder;
    if ([fr isKindOfClass:[NSView class]]) {
        NSView *node = (NSView *)fr;
        for (NSInteger hop = 0; hop < 8 && node; hop++, node = node.superview) {
            if (GGPPViewLooksComposerEditor(node)) {
                [GGPPKnownComposerEditors setObject:node forKey:window];
                if (GGPPEditorTextPlaceholderGone(node)) {
                    return YES;
                }
            }
            if ([node isKindOfClass:[NSScrollView class]]) {
                NSView *doc = [(NSScrollView *)node documentView];
                if (GGPPViewLooksComposerEditor(doc)) {
                    [GGPPKnownComposerEditors setObject:doc forKey:window];
                    if (GGPPEditorTextPlaceholderGone(doc)) {
                        return YES;
                    }
                }
            }
        }
    }
    NSView *root = window.contentView;
    if (!root) {
        return NO;
    }
    NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:root];
    NSInteger visits = 0;
    NSTimeInterval deadline = CACurrentMediaTime() + 0.008;
    while (stack.count && visits < 500 && CACurrentMediaTime() < deadline) {
        NSView *view = stack.lastObject;
        [stack removeLastObject];
        visits += 1;
        if (GGPPViewLooksComposerEditor(view)) {
            [GGPPKnownComposerEditors setObject:view forKey:window];
            return GGPPEditorTextPlaceholderGone(view);
        }
        if (view.subviews.count) {
            [stack addObjectsFromArray:view.subviews];
        }
    }
    return NO;
}

static BOOL GGPPWindowComposerHasText(NSWindow *window) {
    if (!window) {
        return NO;
    }
    GGPPEnsureAppKitState();
    NSNumber *cached = [GGPPComposerHasText objectForKey:window];
    NSNumber *at = [GGPPComposerHasTextAt objectForKey:window];
    NSTimeInterval now = CACurrentMediaTime();
    if (cached != nil && at != nil && (now - at.doubleValue) < 0.25) {
        return cached.boolValue;
    }
    BOOL found = GGPPScanComposerHasText(window);
    [GGPPComposerHasText setObject:@(found) forKey:window];
    [GGPPComposerHasTextAt setObject:@(now) forKey:window];
    return found;
}

static BOOL GGPPLayerLooksLikeSendInMicSlot(NSWindow *window,
                                           NSView *host,
                                           CALayer *layer,
                                           NSRect layerRect,
                                           NSRect kill) {
    if (GGPPIdentIsSendButton(GGPPViewAxIdent(host))) {
        return YES;
    }
    NSView *layerView = GGPPMicViewForLayer(layer);
    if (GGPPIdentIsSendButton(GGPPViewAxIdent(layerView))) {
        return YES;
    }
    if (GGPPRectHitsSend(window, host, layerRect) ||
        GGPPRectHitsSend(window, host, NSInsetRect(kill, 1, 1))) {
        CGFloat width = NSWidth(layerRect);
        CGFloat height = NSHeight(layerRect);
        return GGPPSizeLooksSendShaped(width, height) ||
               GGPPSizeLooksSendShaped(CGRectGetWidth(layer.bounds),
                                       CGRectGetHeight(layer.bounds));
    }
    return NO;
}

static BOOL GGPPLayerLooksLikeText(CALayer *layer, CGFloat width, CGFloat height) {
    NSString *cls = NSStringFromClass(layer.class);
    if ([cls containsString:@"CGDrawingLayer"] &&
        (width > 36.0 || height > 36.0 || width > height + 2.0)) {
        return YES;
    }
    if (width > 40.0 && fabs(width - height) > 6.0) {
        return YES;
    }
    return NO;
}

static BOOL GGPPLayerLooksLikeComposerGlyph(NSView *host, CALayer *layer, NSRect layerRect) {
    NSView *layerView = GGPPMicViewForLayer(layer);
    if (GGPPViewIsMicButton(layerView)) {
        return NO;
    }
    CGFloat w = NSWidth(layerRect);
    CGFloat h = NSHeight(layerRect);
    CGFloat bw = CGRectGetWidth(layer.bounds);
    CGFloat bh = CGRectGetHeight(layer.bounds);
    if (GGPPLayerLooksLikeText(layer, w, h) || GGPPLayerLooksLikeText(layer, bw, bh)) {
        return YES;
    }
    if (!host || NSWidth(host.bounds) < 160.0) {
        return NO;
    }
    if (NSMaxX(layerRect) < NSMaxX(host.bounds) - 132.0 &&
        NSMinX(layerRect) >= NSMinX(host.bounds) &&
        w >= 4.0 && h >= 4.0 && w <= 80.0 && h <= 48.0) {
        return YES;
    }
    return NO;
}

static BOOL GGPPLayerIsSendControl(CALayer *layer) {
    NSView *view = GGPPMicViewForLayer(layer);
    for (NSView *current = view; current; current = current.superview) {
        if (GGPPIdentIsSendButton(GGPPViewAxIdent(current))) {
            return YES;
        }
        NSSize size = current.bounds.size;
        if (size.width > 80.0 || size.height > 80.0) {
            break;
        }
    }
    return NO;
}

static BOOL GGPPRectHitsSend(NSWindow *window, NSView *host, NSRect rect) {
    NSArray<NSValue *> *frames = [GGPPSendFrames objectForKey:window];
    for (NSValue *value in frames) {
        NSRect send = NSInsetRect(GGPPScreenRectInView(window, host, value.rectValue), -1, -1);
        if (NSIntersectsRect(send, rect)) {
            return YES;
        }
    }
    return NO;
}

static NSView *GGPPMicViewAtScreenRect(NSWindow *window, NSRect screenRect) {
    NSView *content = window.contentView;
    if (!content) {
        return nil;
    }
    NSRect inWindow = [window convertRectFromScreen:screenRect];
    NSRect inContent = [content convertRect:inWindow fromView:nil];
    NSPoint local = NSMakePoint(NSMidX(inContent), NSMidY(inContent));
    NSView *hit = [content hitTest:local];
    for (NSView *current = hit; current && current != content; current = current.superview) {
        if (GGPPIdentIsSendButton(GGPPViewAxIdent(current))) {
            continue;
        }
        NSSize size = current.bounds.size;
        if (size.width >= 8.0 && size.height >= 8.0 && size.width <= 48.0 && size.height <= 48.0) {
            return current;
        }
    }
    return nil;
}

static BOOL GGPPRectHitsKill(NSRect rect, NSRect kill) {
    NSRect hit = NSIntersectionRect(rect, kill);
    return hit.size.width >= 2.0 && hit.size.height >= 2.0;
}

static NSRect GGPPLayerRectInView(NSView *host, CALayer *layer) {
    if (!host || !layer || !host.layer || !GGPPLayerIsDescendantOf(layer, host.layer)) {
        return NSZeroRect;
    }
    CGRect frame = [layer convertRect:layer.bounds toLayer:host.layer];
    NSRect rect = NSMakeRect(frame.origin.x, frame.origin.y,
                             CGRectGetWidth(frame), CGRectGetHeight(frame));
    if (host.isFlipped != host.layer.geometryFlipped) {
        rect.origin.y = NSMinY(host.bounds) + NSMaxY(host.bounds) - NSMaxY(rect);
    }
    return rect;
}

static CGRect GGPPMicRootLayerRect(NSView *mic, CALayer *rootLayer) {
    if (!mic || !rootLayer) {
        return CGRectZero;
    }
    if (mic.layer && GGPPLayerIsDescendantOf(mic.layer, rootLayer)) {
        return [mic.layer convertRect:mic.layer.bounds toLayer:rootLayer];
    }
    NSWindow *window = mic.window;
    NSView *content = window.contentView;
    if (!content || !content.layer) {
        return CGRectZero;
    }
    NSRect r = GGPPMicRectInHost(content, mic);
    if (content.isFlipped != content.layer.geometryFlipped) {
        r.origin.y = NSMinY(content.bounds) + NSMaxY(content.bounds) - NSMaxY(r);
    }
    CGRect cr = NSRectToCGRect(r);
    return (content.layer == rootLayer) ? cr : [content.layer convertRect:cr toLayer:rootLayer];
}

static BOOL GGPPLayerStillInMicKill(CALayer *layer) {
    if (!layer || !GGPPKnownMicViews) {
        return NO;
    }
    for (NSView *mic in GGPPKnownMicViews.allObjects) {
        if (!mic.window || !GGPPViewIsMicButton(mic)) {
            continue;
        }
        NSWindow *win = mic.window;
        if (GGPPWindowComposerHasText(win)) {
            continue;
        }
        NSView *host = GGPPTightMicHost(mic) ?: mic;
        if (host.layer && GGPPLayerIsDescendantOf(layer, host.layer) &&
            host.bounds.size.width <= 48.0 && host.bounds.size.height <= 48.0) {
            NSRect kill = GGPPTightKillFromMic(host, mic);
            if (GGPPRectHitsKill(GGPPLayerRectInView(host, layer), kill)) {
                return YES;
            }
        }
        if (GGPPLayerMatchesMarkedMicGlyph(layer)) {
            CALayer *rootLayer = win.contentView.layer;
            if (rootLayer && GGPPLayerIsDescendantOf(layer, rootLayer)) {
                CGRect micRoot = GGPPMicRootLayerRect(mic, rootLayer);
                CGRect lr = [layer convertRect:layer.bounds toLayer:rootLayer];
                if (!CGRectIsEmpty(micRoot) && CGRectIntersectsRect(lr, CGRectInset(micRoot, 2.0, 2.0))) {
                    return YES;
                }
            }
        }
    }
    return NO;
}

static BOOL GGPPViewIsProtectedComposerChrome(NSView *view) {
    if (!view) {
        return YES;
    }
    NSString *ident = GGPPViewAxIdent(view);
    if (GGPPIdentIsSendButton(ident) ||
        GGPPIsModelSelectorView(view) ||
        [ident isEqualToString:@"stc_button"] ||
        [ident isEqualToString:@"tab_stop_stc_button"] ||
        [ident isEqualToString:@"tab_stop_model_selector"] ||
        [ident containsString:@"chat-input-mode"] ||
        [ident containsString:@"附加"] ||
        [ident containsString:@"search"]) {
        return YES;
    }
    NSString *cls = NSStringFromClass(view.class);
    if ([cls containsString:@"RichNSTextView"] ||
        [cls containsString:@"TextView"] ||
        [cls containsString:@"Tooltip"]) {
        return YES;
    }
    for (NSString *label in GGPPElementLabels(view)) {
        if (GGPPLabelMatchesDictation(label)) {
            return NO;
        }
        NSString *lower = label.lowercaseString;
        if ([lower containsString:@"attach"] ||
            [lower containsString:@"folder"] ||
            [lower containsString:@"share screen"] ||
            [lower containsString:@"submit"] ||
            [lower containsString:@"choose model"] ||
            [lower containsString:@"neon"] ||
            [lower containsString:@"附加"] ||
            [lower containsString:@"文件夹"] ||
            [lower containsString:@"发送"] ||
            [lower containsString:@"send"]) {
            return YES;
        }
    }
    return NO;
}

static void GGPPUnhideStaleMicLayers(NSWindow *window, NSView *host, NSRect kill) {
    if (!host.layer || !GGPPHiddenMicLayers) {
        return;
    }
    CALayer *hostLayer = host.layer;
    for (CALayer *layer in GGPPHiddenMicLayers.allObjects) {
        CGFloat bw = CGRectGetWidth(layer.bounds);
        CGFloat bh = CGRectGetHeight(layer.bounds);
        BOOL text = GGPPLayerLooksLikeText(layer, bw, bh);
        BOOL send = GGPPLayerIsSendControl(layer);
        NSRect layerRect = GGPPLayerRectInView(host, layer);
        BOOL inKill = GGPPRectHitsKill(layerRect, kill);
        NSView *layerView = GGPPMicViewForLayer(layer);
        BOOL markedGlyph = GGPPLayerMatchesMarkedMicGlyph(layer);
        BOOL micView = GGPPViewIsMicButton(layerView) || markedGlyph;
        if (!markedGlyph && !text && !send && GGPPLayerIsDescendantOf(layer, hostLayer)) {
            text = GGPPLayerLooksLikeComposerGlyph(host, layer, layerRect);
            send = send || GGPPLayerLooksLikeSendInMicSlot(window, host, layer, layerRect, kill);
        }
        if (!markedGlyph && GGPPViewIsProtectedComposerChrome(layerView) && !micView) {
            text = YES;
        }
        if (!micView || text || send) {
            GGPPClearMicLayerHidden(layer);
            layer.opacity = 1;
            layer.hidden = NO;
            [GGPPHiddenMicLayers removeObject:layer];
            continue;
        }
        if (GGPPLayerKeepMicHidden(layer) &&
            (inKill || GGPPLayerStillInMicKill(layer))) {
            continue;
        }
        GGPPClearMicLayerHidden(layer);
        layer.opacity = 1;
        layer.hidden = NO;
        [GGPPHiddenMicLayers removeObject:layer];
    }
}

static NSRect GGPPKillRectForMic(NSWindow *window, NSView *host, NSRect micInHost) {
    NSRect kill = micInHost;
    NSValue *modelVal = [GGPPModelFrames objectForKey:window];
    if (modelVal) {
        NSRect model = GGPPScreenRectInView(window, host, modelVal.rectValue);
        if (NSMaxX(model) > NSMinX(kill) && NSMaxX(model) < NSMaxX(kill) - 8.0) {
            kill.size.width = NSMaxX(kill) - (NSMaxX(model) + 1.0);
            kill.origin.x = NSMaxX(model) + 1.0;
        }
    }
    if ([GGPPStcFrames objectForKey:window] != nil) {
        NSRect stc = GGPPScreenRectInView(window, host, [GGPPStcFrames objectForKey:window].rectValue);
        if (NSMaxX(kill) > NSMinX(stc) - 1.0) {
            kill.size.width = MAX(10.0, NSMinX(stc) - 1.0 - NSMinX(kill));
        }
    }
    NSArray<NSValue *> *sends = [GGPPSendFrames objectForKey:window];
    for (NSValue *value in sends) {
        NSRect send = GGPPScreenRectInView(window, host, value.rectValue);
        if (NSIntersectsRect(NSInsetRect(send, -1.0, -1.0), kill) && NSMinX(send) > NSMinX(kill)) {
            kill.size.width = MAX(8.0, NSMinX(send) - 1.0 - NSMinX(kill));
        }
    }
    return GGPPClampMicKillRect(kill);
}

static BOOL GGPPRectHitsModel(NSWindow *window, NSView *host, NSRect rect) {
    NSValue *modelVal = [GGPPModelFrames objectForKey:window];
    if (!modelVal) {
        return NO;
    }
    NSRect model = NSInsetRect(GGPPScreenRectInView(window, host, modelVal.rectValue), -1, -1);
    return NSIntersectsRect(model, rect);
}

static NSColor *GGPPUsableFillColor(NSColor *color) {
    if (!color) {
        return nil;
    }
    NSColor *rgb = [color colorUsingColorSpace:NSColorSpace.sRGBColorSpace];
    if (!rgb) {
        return nil;
    }
    CGFloat r = 0, g = 0, b = 0, a = 0;
    [rgb getRed:&r green:&g blue:&b alpha:&a];
    if (a < 0.35) {
        return nil;
    }
    CGFloat lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    /* Canvas/window black punches through a hidden glyph; skip it. */
    if (lum < 0.08 || lum > 0.96) {
        return nil;
    }
    CGFloat chroma = MAX(r, MAX(g, b)) - MIN(r, MIN(g, b));
    if (chroma > 0.22) {
        return nil;
    }
    return rgb;
}

static NSColor *GGPPPixelColor(NSView *view, NSPoint point) {
    if (!view || !NSPointInRect(point, view.bounds)) {
        return nil;
    }
    NSRect sample = NSMakeRect(floor(point.x), floor(point.y), 1, 1);
    NSBitmapImageRep *rep = [view bitmapImageRepForCachingDisplayInRect:sample];
    if (!rep) {
        return nil;
    }
    [view cacheDisplayInRect:sample toBitmapImageRep:rep];
    return GGPPUsableFillColor([rep colorAtX:0 y:0]);
}

static NSColor *GGPPLayerFillContaining(NSView *view, NSRect rect) {
    if (!view.layer) {
        return nil;
    }
    NSColor *best = nil;
    CGFloat bestArea = CGFLOAT_MAX;
    NSMutableArray<CALayer *> *stack = [NSMutableArray arrayWithObject:view.layer];
    while (stack.count) {
        CALayer *layer = stack.lastObject;
        [stack removeLastObject];
        if ([layer.name isEqualToString:@"GGPP.NoDictationCover"]) {
            continue;
        }
        CGColorRef cg = layer.backgroundColor;
        if (cg) {
            CGRect frame = [layer convertRect:layer.bounds toLayer:view.layer];
            NSRect layerRect = NSMakeRect(frame.origin.x, frame.origin.y, frame.size.width, frame.size.height);
            if (NSContainsRect(layerRect, rect) && frame.size.width >= 80 && frame.size.height >= 28) {
                NSColor *color = GGPPUsableFillColor([NSColor colorWithCGColor:cg]);
                CGFloat area = frame.size.width * frame.size.height;
                if (color && area < bestArea) {
                    best = color;
                    bestArea = area;
                }
            }
        }
        if (layer.sublayers.count) {
            [stack addObjectsFromArray:layer.sublayers];
        }
    }
    return best;
}

static NSColor *GGPPSampleView(NSView *view, NSPoint point) {
    return view ? GGPPPixelColor(view, point) : nil;
}

static NSColor *GGPPSampleComposerFill(NSWindow *window, NSView *host, NSRect kill) __attribute__((unused));
static NSColor *GGPPSampleComposerFill(NSWindow *window, NSView *host, NSRect kill) {
    if (!GGPPCachedFills) {
        GGPPCachedFills = [NSMapTable weakToStrongObjectsMapTable];
        GGPPCachedFillDates = [NSMapTable weakToStrongObjectsMapTable];
    }
    NSDate *cachedAt = [GGPPCachedFillDates objectForKey:window];
    NSColor *cached = [GGPPCachedFills objectForKey:window];
    if (cached && cachedAt && [[NSDate date] timeIntervalSinceDate:cachedAt] < 1.5) {
        return cached;
    }
    NSView *content = window.contentView;
    NSRect killInContent = content ? [content convertRect:kill fromView:host] : kill;
    NSColor *fill = nil;
    /* Model/Hydrogen sits on the pill; sample its padding, not the hidden mic hole. */
    NSView *modelView = [GGPPModelViews objectForKey:window];
    if (modelView) {
        NSSize sz = modelView.bounds.size;
        NSPoint modelProbes[] = {
            NSMakePoint(MAX(2.0, sz.width - 6.0), 3.0),
            NSMakePoint(MAX(2.0, sz.width / 2.0), 3.0),
            NSMakePoint(MAX(2.0, sz.width - 6.0), MAX(2.0, sz.height - 4.0)),
            NSMakePoint(3.0, 3.0),
        };
        for (size_t i = 0; i < sizeof(modelProbes) / sizeof(modelProbes[0]); i++) {
            fill = GGPPSampleView(modelView, modelProbes[i]);
            if (fill) {
                break;
            }
        }
    }
    NSValue *modelVal = [GGPPModelFrames objectForKey:window];
    if (!fill && modelVal && content) {
        NSRect model = GGPPScreenRectInView(window, content, modelVal.rectValue);
        NSPoint modelProbes[] = {
            NSMakePoint(NSMidX(model), NSMinY(model) + 3.0),
            NSMakePoint(NSMaxX(model) + 4.0, NSMinY(model) + 4.0),
            NSMakePoint(NSMinX(model) - 4.0, NSMinY(model) + 4.0),
            NSMakePoint(NSMidX(model), NSMaxY(model) - 3.0),
        };
        for (size_t i = 0; i < sizeof(modelProbes) / sizeof(modelProbes[0]); i++) {
            fill = GGPPSampleView(content, modelProbes[i]);
            if (fill) {
                break;
            }
        }
    }
    if (!fill && content) {
        NSPoint pillProbes[] = {
            NSMakePoint(NSMinX(killInContent) - 10.0, NSMinY(killInContent) + 4.0),
            NSMakePoint(NSMinX(killInContent) - 18.0, NSMidY(killInContent)),
            NSMakePoint(NSMinX(killInContent) - 10.0, NSMaxY(killInContent) - 4.0),
        };
        for (size_t i = 0; i < sizeof(pillProbes) / sizeof(pillProbes[0]); i++) {
            fill = GGPPSampleView(content, pillProbes[i]);
            if (fill) {
                break;
            }
        }
        if (!fill) {
            fill = GGPPLayerFillContaining(content, NSInsetRect(killInContent, -24, -8));
        }
    }
    if (!fill && host && host != content) {
        NSPoint hostProbes[] = {
            NSMakePoint(NSMinX(kill) - 10.0, NSMinY(kill) + 4.0),
            NSMakePoint(NSMinX(kill) - 18.0, NSMidY(kill)),
        };
        for (size_t i = 0; i < sizeof(hostProbes) / sizeof(hostProbes[0]); i++) {
            fill = GGPPSampleView(host, hostProbes[i]);
            if (fill) {
                break;
            }
        }
        if (!fill) {
            fill = GGPPLayerFillContaining(host, NSInsetRect(kill, -24, -8));
        }
    }
    if (fill) {
        [GGPPCachedFills setObject:fill forKey:window];
        [GGPPCachedFillDates setObject:[NSDate date] forKey:window];
    }
    return fill;
}

static void GGPPPlaceMicCover(NSWindow *window, NSView *host, NSRect kill, NSString *mode) {
    if (!window || !host || NSIsEmptyRect(kill) || kill.size.width < 8 || kill.size.height < 8) {
        return;
    }
    if (GGPPViewIsThemeFrameHost(host) || GGPPViewIsWideMicHost(host)) {
        return;
    }
    if (host.bounds.size.width > 48.0 || host.bounds.size.height > 48.0) {
        return;
    }
    if (GGPPWindowComposerHasText(window)) {
        return;
    }
    kill = GGPPClampMicKillRect(kill);
    if (GGPPIdentIsSendButton(GGPPViewAxIdent(host))) {
        return;
    }
    if (GGPPRectHitsSend(window, host, NSInsetRect(kill, 1, 1))) {
        return;
    }
    if (GGPPRectHitsModePill(window, host, NSInsetRect(kill, 1, 1))) {
        CGFloat minX = NSMinX(kill);
        NSArray<NSValue *> *pills = [GGPPModePillFrames objectForKey:window];
        for (NSValue *value in pills) {
            NSRect pill = [host convertRect:value.rectValue fromView:nil];
            if (NSIntersectsRect(NSInsetRect(pill, -4.0, -4.0), kill)) {
                minX = MAX(minX, NSMaxX(pill) + 4.0);
            }
        }
        if (minX < NSMaxX(kill) - 8.0) {
            kill.size.width = NSMaxX(kill) - minX;
            kill.origin.x = minX;
        }
        if (NSIsEmptyRect(kill) || kill.size.width < 8.0 ||
            GGPPRectHitsModePill(window, host, NSInsetRect(kill, 1, 1))) {
            static NSInteger skipPill;
            if (skipPill < 6) {
                skipPill += 1;
                GGPPLog(@"cover skip mode pill kill=%@", NSStringFromRect(kill));
            }
            return;
        }
    }
    if (GGPPRectHitsModel(window, host, NSInsetRect(kill, 1, 1))) {
        NSValue *modelVal = [GGPPModelFrames objectForKey:window];
        if (modelVal) {
            NSRect model = GGPPScreenRectInView(window, host, modelVal.rectValue);
            CGFloat left = NSMaxX(model) + 1.0;
            if (left < NSMaxX(kill) - 8.0) {
                kill.size.width = NSMaxX(kill) - left;
                kill.origin.x = left;
            }
        }
        if (GGPPRectHitsModel(window, host, NSInsetRect(kill, 1, 1)) ||
            kill.size.width < 8 || kill.size.height < 8) {
            return;
        }
    }
    if (GGPPRectHitsSend(window, host, NSInsetRect(kill, 1, 1))) {
        return;
    }
    GGPPDictationCover *cover = nil;
    for (NSView *sub in [host.subviews copy]) {
        if ([sub.identifier isEqualToString:@"GGPP.NoDictationCover"] &&
            [sub isKindOfClass:[GGPPDictationCover class]]) {
            cover = (GGPPDictationCover *)sub;
            break;
        }
    }
    if (!cover) {
        cover = [[GGPPDictationCover alloc] initWithFrame:kill];
        cover.identifier = @"GGPP.NoDictationCover";
        cover.wantsLayer = YES;
        cover.layer.name = @"GGPP.NoDictationCover";
        /* Frosted composer: never paint a sampled/bg disk. Layer-hide the glyph
           and keep a clear click-eater so the real pill shows through. */
        cover.layer.backgroundColor = NSColor.clearColor.CGColor;
        [host addSubview:cover positioned:NSWindowAbove relativeTo:nil];
    } else if (!NSEqualRects(cover.frame, kill)) {
        cover.frame = kill;
    }
    cover.layer.backgroundColor = NSColor.clearColor.CGColor;
    static NSInteger coverLogs;
    if (coverLogs < 8) {
        coverLogs += 1;
        GGPPLog(@"cover %@ frame=%@ kill=%@ host=%@ fill=clear",
                mode,
                NSStringFromRect(cover.frame),
                NSStringFromRect(kill),
                NSStringFromClass([host class]));
    }
}

static BOOL GGPPHideLayersIntersecting(NSView *host, NSRect kill, NSWindow *window, BOOL *hidIcon) {
    if (hidIcon) {
        *hidIcon = NO;
    }
    if (!host || !host.layer) {
        return NO;
    }
    if (GGPPViewIsThemeFrameHost(host)) {
        return NO;
    }
    if (GGPPViewIsWideMicHost(host) && (kill.size.width > 48.0 || kill.size.height > 48.0)) {
        return NO;
    }
    GGPPUnhideStaleMicLayers(window, host, kill);
    BOOL hid = NO;
    BOOL tightKill = kill.size.width <= 48.0 && kill.size.height <= 48.0;
    NSMutableArray<CALayer *> *stack = [NSMutableArray arrayWithObject:host.layer];
    NSMutableArray<NSString *> *miss = [NSMutableArray array];
    while (stack.count) {
        CALayer *layer = stack.lastObject;
        [stack removeLastObject];
        if ([layer.name isEqualToString:@"GGPP.NoDictationCover"]) {
            continue;
        }
        if (!GGPPLayerIsDescendantOf(layer, host.layer)) {
            continue;
        }
        NSRect layerRect = GGPPLayerRectInView(host, layer);
        CGFloat w = NSWidth(layerRect);
        CGFloat h = NSHeight(layerRect);
        CGFloat bw = CGRectGetWidth(layer.bounds);
        CGFloat bh = CGRectGetHeight(layer.bounds);
        BOOL drawing = [NSStringFromClass(layer.class) containsString:@"CGDrawingLayer"];
        if (GGPPLayerLooksLikeComposerGlyph(host, layer, layerRect) ||
            GGPPLayerLooksLikeText(layer, w, h) || GGPPLayerLooksLikeText(layer, bw, bh) ||
            (drawing && (w > h + 2.0 || bw > bh + 2.0))) {
            continue;
        }
        if (GGPPLayerIsSendControl(layer) ||
            GGPPRectHitsSend(window, host, layerRect) ||
            GGPPLayerLooksLikeSendInMicSlot(window, host, layer, layerRect, kill)) {
            if (layer.sublayers.count) {
                [stack addObjectsFromArray:layer.sublayers];
            }
            continue;
        }
        if (GGPPRectHitsModel(window, host, layerRect) && w > 20) {
            if (layer.sublayers.count) {
                [stack addObjectsFromArray:layer.sublayers];
            }
            continue;
        }
        NSView *layerView = GGPPMicViewForLayer(layer);
        if (GGPPViewIsProtectedComposerChrome(layerView)) {
            if (layer.sublayers.count) {
                [stack addObjectsFromArray:layer.sublayers];
            }
            continue;
        }
        if (w > 120.0 || h > 80.0) {
            if (layer.sublayers.count) {
                [stack addObjectsFromArray:layer.sublayers];
            }
            continue;
        }
        BOOL inKill = GGPPRectHitsKill(layerRect, kill);
        BOOL iconish = (w >= 8.0 && w <= 48.0 && h >= 8.0 && h <= 48.0);
        BOOL layerMic = GGPPViewIsMicButton(layerView);
        BOOL hostMic = GGPPViewIsMicButton(host) &&
                       host.bounds.size.width <= 48.0 &&
                       host.bounds.size.height <= 48.0;
        BOOL hide = iconish && inKill && (layerMic || hostMic) &&
                    !GGPPRectHitsModel(window, host, NSInsetRect(layerRect, 2, 2)) &&
                    !GGPPRectHitsSend(window, host, layerRect);
        if (hide) {
            layer.opacity = 0;
            layer.hidden = YES;
            GGPPEnsureAppKitState();
            if (layerMic || hostMic) {
                GGPPMarkMicLayerHidden(layer);
            }
            [GGPPHiddenMicLayers addObject:layer];
            hid = YES;
            if (hidIcon) {
                *hidIcon = YES;
            }
        } else if (miss.count < 12 && w >= 4.0 && h >= 4.0 && w <= 80.0 && h <= 80.0) {
            [miss addObject:[NSString stringWithFormat:@"%@ %@ in=%d",
                             NSStringFromClass(layer.class),
                             NSStringFromRect(layerRect),
                             inKill ? 1 : 0]];
        }
        if (drawing && w <= 48.0 && h <= 48.0) {
            continue;
        }
        if (layer.sublayers.count) {
            [stack addObjectsFromArray:layer.sublayers];
        }
    }
    static NSInteger missLogs;
    if (!hid && tightKill && missLogs < 8) {
        missLogs += 1;
        GGPPLog(@"mic layer miss host=%@ flipped=%d/%d kill=%@ %@",
                NSStringFromClass(host.class),
                host.isFlipped ? 1 : 0,
                host.layer.geometryFlipped ? 1 : 0,
                NSStringFromRect(kill),
                miss.count ? [miss componentsJoinedByString:@" | "] : @"none");
    }
    return hid;
}



static NSArray<NSView *> *GGPPFindAllMicButtons(NSWindow *window) {
    NSView *root = window.contentView;
    if (!root) {
        return @[];
    }
    NSMutableArray<NSView *> *matches = [NSMutableArray array];
    NSTimeInterval deadline = CACurrentMediaTime() + 0.015;
    NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:root];
    NSInteger visits = 0;
    while (stack.count && visits < 2500 && CACurrentMediaTime() < deadline) {
        NSView *view = stack.lastObject;
        [stack removeLastObject];
        visits += 1;
        if (!view) {
            continue;
        }
        NSSize size = view.bounds.size;
        if (size.width >= 8.0 && size.width <= 48.0 &&
            size.height >= 8.0 && size.height <= 48.0 &&
            GGPPViewIsMicButton(view) &&
            !GGPPIdentIsSendButton(GGPPViewAxIdent(view))) {
            [matches addObject:view];
            continue;
        }
        NSArray<NSView *> *subs = [view.subviews copy];
        for (NSView *sub in subs) {
            [stack addObject:sub];
        }
    }
    return matches;
}

static BOOL GGPPHideMicSiblingViews(NSView *mic) {
    if (!mic) {
        return NO;
    }
    BOOL hid = NO;
    NSView *parent = mic.superview;
    for (NSInteger hop = 0; hop < 6 && parent; hop++, parent = parent.superview) {
        if (GGPPViewIsThemeFrameHost(parent)) {
            break;
        }
        NSRect micInParent = GGPPMicRectInHost(parent, mic);
        for (NSView *sib in [parent.subviews copy]) {
            if (sib == mic || [sib.identifier hasPrefix:@"GGPP."]) {
                continue;
            }
            if (!GGPPViewIsMicButton(sib)) {
                continue;
            }
            NSSize size = sib.bounds.size;
            if (size.width < 8.0 || size.height < 8.0 ||
                size.width > 48.0 || size.height > 48.0) {
                continue;
            }
            NSRect sibRect = GGPPMicRectInHost(parent, sib);
            if (NSIsEmptyRect(sibRect)) {
                sibRect = [parent convertRect:sib.bounds fromView:sib];
            }
            if (!GGPPRectHitsKill(sibRect, micInParent)) {
                continue;
            }
            GGPPFadeDictationView(sib);
            if (sib.layer) {
                BOOL dummy = NO;
                GGPPHideLayersIntersecting(sib, sib.bounds, sib.window, &dummy);
            }
            hid = YES;
        }
        if (parent.bounds.size.width > 400.0 || parent.bounds.size.height > 200.0) {
            break;
        }
    }
    return hid;
}

static BOOL GGPPHideSwiftUIMicGlyphLayers(NSView *mic, NSWindow *window) {
    if (!mic || !window || !window.contentView.layer) {
        return NO;
    }
    if (GGPPWindowComposerHasText(window)) {
        return NO;
    }
    CALayer *rootLayer = window.contentView.layer;
    CGRect micRoot = GGPPMicRootLayerRect(mic, rootLayer);
    if (CGRectIsEmpty(micRoot) || CGRectGetWidth(micRoot) < 8.0 || CGRectGetHeight(micRoot) < 8.0) {
        return NO;
    }
    NSView *searchRoot = mic;
    for (NSInteger hop = 0; hop < 10 && searchRoot.superview; hop++) {
        NSView *parent = searchRoot.superview;
        NSString *pCls = NSStringFromClass(parent.class);
        if (GGPPViewIsThemeFrameHost(parent) ||
            [parent isKindOfClass:[NSSplitView class]] ||
            [pCls containsString:@"NavigationSplit"]) {
            break;
        }
        if (parent.layer) {
            searchRoot = parent;
        }
        if ([pCls containsString:@"HostingScrollView"] ||
            [pCls containsString:@"PlatformGroupContainer"] ||
            [pCls containsString:@"_NSSplitViewItemViewWrapper"]) {
            break;
        }
    }
    CALayer *startLayer = searchRoot.layer ?: rootLayer;
    NSRect micInContent = [window.contentView convertRect:mic.bounds fromView:mic];
    CGRect targetArea = CGRectInset(micRoot, -6.0, -6.0);
    NSMutableArray<CALayer *> *stack = [NSMutableArray arrayWithObject:startLayer];
    NSInteger visits = 0;
    BOOL hid = NO;
    while (stack.count && visits < 12000) {
        CALayer *layer = stack.lastObject;
        [stack removeLastObject];
        visits += 1;
        if ([layer.name isEqualToString:@"GGPP.NoDictationCover"]) {
            continue;
        }
        if (GGPPLayerIsSendControl(layer)) {
            continue;
        }
        NSView *layerView = GGPPMicViewForLayer(layer);
        if (layerView) {
            NSString *lvCls = NSStringFromClass(layerView.class);
            if (GGPPIsWebContent(layerView) ||
                [layerView isKindOfClass:[NSTextView class]] ||
                [layerView isKindOfClass:[NSOutlineView class]] ||
                [lvCls containsString:@"BottomAnchored"]) {
                continue;
            }
            if (GGPPViewIsProtectedComposerChrome(layerView) && !GGPPViewIsMicButton(layerView)) {
                if (layer.sublayers.count) {
                    [stack addObjectsFromArray:layer.sublayers];
                }
                continue;
            }
        }
        CGRect lr = [layer convertRect:layer.bounds toLayer:rootLayer];
        if (layer != startLayer && layer.masksToBounds && !CGRectIntersectsRect(lr, targetArea)) {
            continue;
        }
        CGFloat w = CGRectGetWidth(lr);
        CGFloat h = CGRectGetHeight(lr);
        if (w >= 6.0 && w <= 42.0 && h >= 6.0 && h <= 42.0 && !(w > h + 8.0 && w > 30.0)) {
            CGPoint center = CGPointMake(CGRectGetMidX(lr), CGRectGetMidY(lr));
            if (CGRectContainsPoint(targetArea, center) && CGRectIntersectsRect(lr, micRoot)) {
                if (!GGPPRectHitsModel(window, window.contentView, NSInsetRect(micInContent, 2, 2))) {
                    [CATransaction begin];
                    [CATransaction setDisableActions:YES];
                    layer.opacity = 0;
                    layer.hidden = YES;
                    [CATransaction commit];
                    GGPPEnsureAppKitState();
                    GGPPMarkMicGlyphLayerHidden(layer, mic);
                    [GGPPHiddenMicLayers addObject:layer];
                    hid = YES;
                    static NSInteger glyphLogs;
                    if (glyphLogs < 16) {
                        glyphLogs += 1;
                        GGPPLog(@"mic glyph hidden class=%@ layerRoot=%@ micRoot=%@",
                                NSStringFromClass(layer.class),
                                NSStringFromRect(NSRectFromCGRect(lr)),
                                NSStringFromRect(NSRectFromCGRect(micRoot)));
                    }
                }
            }
        }
        if (layer.sublayers.count) {
            [stack addObjectsFromArray:layer.sublayers];
        }
    }
    return hid;
}

static BOOL GGPPHideMicGlyph(NSView *mic) {
    if (!mic || GGPPIdentIsSendButton(GGPPViewAxIdent(mic))) {
        return NO;
    }
    NSWindow *window = mic.window;
    if (!window || [window.title isEqualToString:@"GG++"]) {
        return NO;
    }
    GGPPRememberMicView(mic);
    GGPPHookMicHide(mic);
    BOOL hid = NO;
    BOOL hidIcon = NO;
    NSView *tight = GGPPTightMicHost(mic) ?: mic;
    if (tight.layer && !GGPPViewIsThemeFrameHost(tight) &&
        !GGPPIdentIsSendButton(GGPPViewAxIdent(tight))) {
        NSRect kill = GGPPTightKillFromMic(tight, mic);
        hid = GGPPHideLayersIntersecting(tight, kill, window, &hidIcon) || hid;
    }
    NSView *walk = GGPPMicLayerWalkHost(mic);
    if (walk && walk != tight && walk.layer &&
        !GGPPViewIsThemeFrameHost(walk) &&
        !GGPPIdentIsSendButton(GGPPViewAxIdent(walk))) {
        NSRect kill = GGPPTightKillFromMic(walk, mic);
        hid = GGPPHideLayersIntersecting(walk, kill, window, &hidIcon) || hid;
    }
    hid = GGPPHideSwiftUIMicGlyphLayers(mic, window) || hid;
    hid = GGPPHideMicSiblingViews(mic) || hid;
    NSView *climb = mic;
    NSMutableArray<NSString *> *chain = [NSMutableArray array];
    for (NSInteger hop = 0; hop < 5 && climb; hop++, climb = climb.superview) {
        if (!climb || GGPPViewIsThemeFrameHost(climb) || GGPPViewIsProtectedComposerChrome(climb)) {
            break;
        }
        NSSize size = climb.bounds.size;
        [chain addObject:[NSString stringWithFormat:@"%@ %.0fx%.0f ident=%@",
                          NSStringFromClass(climb.class),
                          size.width, size.height,
                          GGPPViewAxIdent(climb) ?: @"-"]];
        if (size.width < 8.0 || size.height < 8.0) {
            continue;
        }
        if (size.width > 36.0 || size.height > 36.0) {
            break;
        }
        if (!GGPPViewIsMicButton(climb)) {
            break;
        }
        GGPPFadeDictationView(climb);
        hid = YES;
    }
    static NSInteger climbLogs;
    if (climbLogs < 8) {
        climbLogs += 1;
        GGPPLog(@"mic climb %@", [chain componentsJoinedByString:@" -> "]);
    }
    return hid;
}

static void GGPPRememberHole(NSMutableDictionary<NSValue *, NSMutableArray<NSValue *> *> *holes,
                             NSWindow *window,
                             NSRect screenRect,
                             NSString *label,
                             NSView *micView) {
    if (!window.contentView || !GGPPFrameIsButtonSized(screenRect)) {
        return;
    }
    NSView *content = window.contentView;
    NSRect inWindow = [window convertRectFromScreen:screenRect];
    NSRect inContent = [content convertRect:inWindow fromView:nil];
    if (!GGPPFrameIsButtonSized(inContent)) {
        return;
    }
    NSValue *key = [NSValue valueWithNonretainedObject:window];
    NSMutableArray<NSValue *> *list = holes[key];
    if (!list) {
        list = [NSMutableArray array];
        holes[key] = list;
    }
    [list addObject:[NSValue valueWithRect:inContent]];
    if (!micView) {
        micView = GGPPMicViewAtScreenRect(window, screenRect);
    }
    if (micView && GGPPIdentIsSendButton(GGPPViewAxIdent(micView))) {
        return;
    }
    BOOL taskMode = GGPPWindowIsTaskMode(window);
    NSRect kill = GGPPKillRectForMic(window, content, inContent);
    if (NSIsEmptyRect(kill) || kill.size.width < 8 || kill.size.height < 8) {
        static NSInteger emptyLogs;
        if (emptyLogs < 4) {
            emptyLogs += 1;
            GGPPLog(@"skip empty kill %@ mic=%@ model=%@ stc=%@",
                    taskMode ? @"task" : @"chat",
                    NSStringFromRect(inContent),
                    NSStringFromRect([GGPPModelFrames objectForKey:window].rectValue),
                    NSStringFromRect([GGPPStcFrames objectForKey:window].rectValue));
        }
        return;
    }
    BOOL hidIcon = NO;
    BOOL hidLayer = NO;
    if (micView && GGPPIdentIsSendButton(GGPPViewAxIdent(micView))) {
        return;
    }
    if (!micView && GGPPRectHitsSend(window, content, NSInsetRect(kill, 1, 1))) {
        return;
    }
    if (micView) {
        hidLayer = GGPPHideMicGlyph(micView);
        hidIcon = hidLayer;
    }
    NSView *walkHost = GGPPMicLayerWalkHost(micView) ?: GGPPTightMicHost(micView);
    if (walkHost && GGPPIdentIsSendButton(GGPPViewAxIdent(walkHost))) {
        return;
    }
    if (walkHost && !micView && !GGPPViewIsThemeFrameHost(walkHost)) {
        NSRect killInWalk = GGPPTightKillFromMic(walkHost, micView);
        BOOL walkIcon = NO;
        hidLayer = GGPPHideLayersIntersecting(walkHost, killInWalk, window, &walkIcon) || hidLayer;
        hidIcon = hidIcon || walkIcon;
    }
    GGPPLogAppKitHide(label);
    static NSInteger layerLogs;
    if (layerLogs < 8) {
        layerLogs += 1;
        GGPPLog(@"%@ layer=%d icon=%d kill=%@ mic=%@ host=%@",
                taskMode ? @"task" : @"chat",
                hidLayer, hidIcon,
                NSStringFromRect(kill),
                NSStringFromRect(inContent),
                walkHost ? NSStringFromClass(walkHost.class) : @"-");
    }
    NSView *coverHost = GGPPTightMicHost(micView);
    if (coverHost && !GGPPViewIsThemeFrameHost(coverHost) &&
        !GGPPViewIsWideMicHost(coverHost) &&
        coverHost.bounds.size.width <= 48.0 &&
        coverHost.bounds.size.height <= 48.0 &&
        !GGPPWindowComposerHasText(window) &&
        (!micView ? !GGPPRectHitsSend(window, coverHost, NSInsetRect(GGPPTightKillFromMic(coverHost, micView), 1, 1)) : YES)) {
        GGPPPlaceMicCover(window, coverHost, GGPPTightKillFromMic(coverHost, micView), taskMode ? @"task" : @"chat");
    }
}

static void GGPPVisitAppKitElement(id element,
                                   NSMutableSet<NSValue *> *seen,
                                   NSInteger depth,
                                   NSMutableDictionary<NSValue *, NSMutableArray<NSValue *> *> *holes,
                                   NSInteger *visits,
                                   NSTimeInterval deadline,
                                   BOOL allowAx) {
    if (!element || depth > 36 || *visits > 2500 || CACurrentMediaTime() >= deadline) {
        return;
    }
    NSValue *key = [NSValue valueWithNonretainedObject:element];
    if ([seen containsObject:key]) {
        return;
    }
    [seen addObject:key];
    *visits += 1;
    NSString *earlyIdent = nil;
    @try {
        if ([element respondsToSelector:@selector(accessibilityIdentifier)]) {
            earlyIdent = [element accessibilityIdentifier];
        }
    } @catch (__unused NSException *ex) {
        earlyIdent = nil;
    }
    if (GGPPIdentLooksModePill(earlyIdent, YES)) {
        NSWindow *target = nil;
        if ([element isKindOfClass:[NSView class]]) {
            target = ((NSView *)element).window;
        }
        if (!target && [element respondsToSelector:@selector(accessibilityFrame)]) {
            @try {
                target = GGPPWindowForScreenRect([element accessibilityFrame]);
            } @catch (__unused NSException *ex) {
                target = nil;
            }
        }
        GGPPNoteModePill(element, target);
        GGPPClickTaskIfNeeded(element, target);
    }

    if (GGPPIsWebContent(element)) {
        return;
    }

    if ([element respondsToSelector:@selector(accessibilityFrame)]) {
        @try {
            NSString *ident = earlyIdent;
            if (!ident && [element respondsToSelector:@selector(accessibilityIdentifier)]) {
                ident = [element accessibilityIdentifier];
            }
            if (GGPPIdentLooksModePill(ident, YES)) {
                NSWindow *target = nil;
                if ([element isKindOfClass:[NSView class]]) {
                    target = ((NSView *)element).window;
                }
                if (!target && [element respondsToSelector:@selector(accessibilityFrame)]) {
                    target = GGPPWindowForScreenRect([element accessibilityFrame]);
                }
                GGPPClickTaskIfNeeded(element, target);
            }
            if (GGPPIdentLooksModePill(ident, YES) || GGPPIdentLooksModePill(ident, NO)) {
                NSWindow *modeWindow = nil;
                if ([element isKindOfClass:[NSView class]]) {
                    modeWindow = ((NSView *)element).window;
                }
                if (!modeWindow && [element respondsToSelector:@selector(accessibilityFrame)]) {
                    modeWindow = GGPPWindowForScreenRect([element accessibilityFrame]);
                }
                GGPPNoteModePill(element, modeWindow);
            }
            BOOL isModel = [ident isEqualToString:@"tab_stop_model_selector"];
            BOOL isSend = GGPPIdentIsSendButton(ident);
            if (!isModel) {
                for (NSString *item in GGPPElementLabels(element)) {
                    NSString *lower = item.lowercaseString;
                    if ([lower containsString:@"choose model"]) {
                        isModel = YES;
                        break;
                    }
                }
            }
            if (isSend) {
                NSRect frame = [element accessibilityFrame];
                if (GGPPFrameIsButtonSized(frame) || GGPPFrameIsComposerIcon(frame)) {
                    NSWindow *target = nil;
                    if ([element isKindOfClass:[NSView class]]) {
                        target = ((NSView *)element).window;
                    }
                    if (!target) {
                        target = GGPPWindowForScreenRect(frame);
                    }
                    if (target) {
                        GGPPEnsureAppKitState();
                        NSMutableArray<NSValue *> *list = [GGPPSendFrames objectForKey:target];
                        if (!list) {
                            list = [NSMutableArray array];
                            [GGPPSendFrames setObject:list forKey:target];
                        }
                        [list addObject:[NSValue valueWithRect:frame]];
                    }
                }
            }
            if (isModel || GGPPIsSpeakToWindow(element)) {
                NSRect frame = [element accessibilityFrame];
                if (GGPPFrameIsButtonSized(frame)) {
                    NSWindow *target = nil;
                    if ([element isKindOfClass:[NSView class]]) {
                        target = ((NSView *)element).window;
                    }
                    if (!target) {
                        target = GGPPWindowForScreenRect(frame);
                    }
                    if (target) {
                        GGPPEnsureAppKitState();
                        if (isModel) {
                            [GGPPModelFrames setObject:[NSValue valueWithRect:frame] forKey:target];
                            if ([element isKindOfClass:[NSView class]]) {
                                [GGPPModelViews setObject:(NSView *)element forKey:target];
                            }
                        } else if (GGPPFrameIsComposerIcon(frame)) {
                            [GGPPStcFrames setObject:[NSValue valueWithRect:frame] forKey:target];
                        }
                    }
                }
            }
        } @catch (__unused NSException *ex) {
        }
    }

    NSString *label = GGPPMatchingDictationLabel(element);
    if (label) {
        NSView *asView = [element isKindOfClass:[NSView class]] ? (NSView *)element : nil;
        NSString *hideIdent = earlyIdent.length ? earlyIdent : (asView ? GGPPViewAxIdent(asView) : nil);
        if (GGPPIdentIsSendButton(hideIdent)) {
            label = nil;
        }
    }
    if (label) {
        if ([element isKindOfClass:[NSView class]]) {
            NSView *view = (NSView *)element;
            if (GGPPSafeToHideView(view)) {
                GGPPHideAppKitView(view, label);
            }
        }
        NSRect frame = NSZeroRect;
        BOOL haveFrame = NO;
        if ([element respondsToSelector:@selector(accessibilityFrame)]) {
            @try {
                frame = [element accessibilityFrame];
                haveFrame = YES;
            } @catch (__unused NSException *ex) {
                haveFrame = NO;
            }
        }
        if (haveFrame) {
            NSWindow *window = nil;
            if ([element isKindOfClass:[NSView class]]) {
                window = ((NSView *)element).window;
            }
            if (!window) {
                window = GGPPWindowForScreenRect(frame);
            }
            if (window && ![window.title isEqualToString:@"GG++"]) {
                if (!GGPPPendingMics) {
                    GGPPPendingMics = [NSMutableArray array];
                }
                NSMutableDictionary *hit = [@{
                    @"window": window,
                    @"rect": [NSValue valueWithRect:frame],
                    @"label": label ?: @"",
                } mutableCopy];
                if ([element isKindOfClass:[NSView class]]) {
                    hit[@"view"] = element;
                }
                [GGPPPendingMics addObject:hit];
            }
        }
    }

    if ([element isKindOfClass:[NSTextView class]] ||
        [NSStringFromClass([element class]) containsString:@"TextView"]) {
        if ([element isKindOfClass:[NSView class]]) {
            NSView *editor = (NSView *)element;
            if (GGPPViewLooksComposerEditor(editor) && editor.window) {
                GGPPEnsureAppKitState();
                [GGPPKnownComposerEditors setObject:editor forKey:editor.window];
                if (GGPPEditorTextPlaceholderGone(editor)) {
                    [GGPPComposerHasText setObject:@YES forKey:editor.window];
                    [GGPPComposerHasTextAt setObject:@(CACurrentMediaTime()) forKey:editor.window];
                }
            }
        }
        return;
    }

    NSArray *subviews = nil;
    NSWindow *window = nil;
    if ([element isKindOfClass:[NSView class]]) {
        NSView *view = (NSView *)element;
        window = view.window;
        subviews = [view.subviews copy];
        for (NSView *subview in subviews.reverseObjectEnumerator) {
            GGPPVisitAppKitElement(subview, seen, depth + 1, holes, visits, deadline, allowAx);
        }
    }
    BOOL skipAx = subviews.count > 0 || !allowAx || GGPPBusyInput() || CACurrentMediaTime() >= deadline;
    if (!skipAx && window && !window.isMainWindow && window.frame.size.width < 900.0) {
        skipAx = YES;
    }
    if (!skipAx && [element respondsToSelector:@selector(accessibilityChildren)]) {
        NSArray *children = nil;
        @try {
            children = [element accessibilityChildren];
        } @catch (__unused NSException *ex) {
            children = nil;
        }
        if ([children isKindOfClass:[NSArray class]]) {
            for (id child in children) {
                GGPPVisitAppKitElement(child, seen, depth + 1, holes, visits, deadline, allowAx);
            }
        }
    }
}

static _Atomic BOOL GGPPScanQueued;
static BOOL GGPPScanRunning;
static NSTimeInterval GGPPLastAppKitScan;
static _Atomic BOOL GGPPForceMicScan;

static void GGPPTriggerMicRescanSoon(void) {
    atomic_store(&GGPPForceMicScan, true);
    for (NSNumber *delay in @[ @0.0, @0.06, @0.25, @0.60 ]) {
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(delay.doubleValue * NSEC_PER_SEC)),
                       dispatch_get_main_queue(), ^{
            atomic_store(&GGPPForceMicScan, true);
            GGPPBeginWorkBudget();
            GGPPScanDictationAppKit(NO);
        });
    }
}

static void GGPPInstallModeSwitchMicMonitor(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskLeftMouseUp handler:^NSEvent *(NSEvent *event) {
            NSWindow *w = event.window;
            if (w && ![w.title isEqualToString:@"GG++"] && GGPPNoDictationEnabled()) {
                GGPPTriggerMicRescanSoon();
            }
            return event;
        }];
    });
}

static NSInteger GGPPCountLiveHiddenMicLayers(void) {
    if (!GGPPHiddenMicLayers) {
        return 0;
    }
    NSInteger live = 0;
    for (CALayer *layer in GGPPHiddenMicLayers.allObjects) {
        if (!layer.superlayer || !GGPPLayerKeepMicHidden(layer)) {
            continue;
        }
        NSView *layerView = GGPPMicViewForLayer(layer);
        BOOL validMicLayer = GGPPLayerMatchesMarkedMicGlyph(layer) ||
                             (GGPPViewIsMicButton(layerView) &&
                              layerView.bounds.size.width <= 48.0 &&
                              layerView.bounds.size.height <= 48.0);
        if (validMicLayer && GGPPLayerStillInMicKill(layer)) {
            live += 1;
        }
    }
    return live;
}

static void GGPPScanDictationAppKit(BOOL allowAx) {
    if (![NSThread isMainThread]) {
        bool expected = false;
        if (!atomic_compare_exchange_strong(&GGPPScanQueued, &expected, true)) {
            return;
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            atomic_store(&GGPPScanQueued, false);
            GGPPScanDictationAppKit(allowAx);
        });
        return;
    }
    if (GGPPScanRunning) {
        return;
    }
    BOOL forced = atomic_exchange(&GGPPForceMicScan, false);
    if (GGPPBusyInput() && !allowAx && !forced) {
        if (GGPPNoDictationEnabled()) {
            GGPPEnsureAppKitState();
            for (NSWindow *window in [NSApp windows]) {
                if ([window.title isEqualToString:@"GG++"]) {
                    continue;
                }
                GGPPRemoveCovers(window);
                for (NSView *mic in GGPPKnownMicViews.allObjects) {
                    if (mic.window == window) {
                        GGPPHideMicGlyph(mic);
                    }
                }
                for (NSView *found in GGPPFindAllMicButtons(window)) {
                    GGPPHideMicGlyph(found);
                }
            }
        }
        return;
    }
    NSTimeInterval now = CACurrentMediaTime();
    if (!forced && GGPPPreferTaskIsSettled() && !GGPPPreferTaskHomeNeedsSwitch()) {
        NSInteger liveMic = GGPPCountLiveHiddenMicLayers();
        BOOL micPending = GGPPNoDictationEnabled() && liveMic == 0;
        NSTimeInterval minGap = micPending ? 0.35 : 6.0;
        if (GGPPLastAppKitScan > 0 && now - GGPPLastAppKitScan < minGap) {
            return;
        }
    }
    if (!forced && GGPPPreferTaskEnabled() && !GGPPPreferTaskSettled && !GGPPPreferTaskMenuReady()) {
        GGPPPreferTaskExpirePending();
        GGPPPreferTaskTryMenu(@"catalog idle", YES);
        static NSInteger skipLogs;
        if (skipLogs < 8) {
            skipLogs += 1;
            GGPPLog(@"PreferTask skip scan wait catalog");
        }
        return;
    }
    if (!GGPPNoDictationEnabled()) {
        GGPPRestoreAppKitDictation();
        return;
    }
    if (GGPPWorkExpired()) {
        GGPPBeginWorkBudget();
    }
    GGPPScanRunning = YES;
    static NSInteger scans;
    scans += 1;
    NSMutableSet<NSValue *> *seen = [NSMutableSet set];
    NSMutableDictionary<NSValue *, NSMutableArray<NSValue *> *> *holes = [NSMutableDictionary dictionary];
    NSInteger visits = 0;
    @autoreleasepool {
    NSArray<NSWindow *> *windows = [[NSApp windows] copy];
    GGPPEnsureAppKitState();
    GGPPPreferTaskExpirePending();
    NSMapTable<NSWindow *, NSMutableArray<NSValue *> *> *pillSnap = [NSMapTable weakToStrongObjectsMapTable];
    NSMapTable<NSWindow *, NSMutableArray<NSValue *> *> *sendSnap = [NSMapTable weakToStrongObjectsMapTable];
    NSMapTable<NSWindow *, NSValue *> *modelSnap = [NSMapTable weakToStrongObjectsMapTable];
    NSMapTable<NSWindow *, NSView *> *modelViewSnap = [NSMapTable weakToStrongObjectsMapTable];
    NSMapTable<NSWindow *, NSNumber *> *textSnap = [NSMapTable weakToStrongObjectsMapTable];
    for (NSWindow *window in GGPPModePillFrames.keyEnumerator) {
        NSArray *list = [GGPPModePillFrames objectForKey:window];
        if (list.count) {
            [pillSnap setObject:[list mutableCopy] forKey:window];
        }
    }
    for (NSWindow *window in GGPPSendFrames.keyEnumerator) {
        NSArray *list = [GGPPSendFrames objectForKey:window];
        if (list.count) {
            [sendSnap setObject:[list mutableCopy] forKey:window];
        }
    }
    for (NSWindow *window in GGPPModelFrames.keyEnumerator) {
        NSValue *val = [GGPPModelFrames objectForKey:window];
        if (val) {
            [modelSnap setObject:val forKey:window];
        }
    }
    for (NSWindow *window in GGPPModelViews.keyEnumerator) {
        NSView *mv = [GGPPModelViews objectForKey:window];
        if (mv) {
            [modelViewSnap setObject:mv forKey:window];
        }
    }
    for (NSWindow *window in GGPPComposerHasText.keyEnumerator) {
        NSNumber *val = [GGPPComposerHasText objectForKey:window];
        if (val.boolValue) {
            [textSnap setObject:val forKey:window];
        }
    }
    [GGPPStcFrames removeAllObjects];
    [GGPPModelFrames removeAllObjects];
    [GGPPModePillFrames removeAllObjects];
    [GGPPModelViews removeAllObjects];
    [GGPPSendFrames removeAllObjects];
    [GGPPComposerHasText removeAllObjects];
    [GGPPComposerHasTextAt removeAllObjects];
    [GGPPPendingMics removeAllObjects];
    for (CALayer *layer in GGPPHiddenMicLayers.allObjects) {
        BOOL text = GGPPLayerLooksLikeText(layer, CGRectGetWidth(layer.bounds), CGRectGetHeight(layer.bounds));
        BOOL send = GGPPLayerIsSendControl(layer);
        NSView *layerView = GGPPMicViewForLayer(layer);
        BOOL micView = GGPPViewIsMicButton(layerView) || GGPPLayerMatchesMarkedMicGlyph(layer);
        BOOL stillMic = micView && GGPPLayerStillInMicKill(layer);
        if (!layer.superlayer || text || send || !micView || !stillMic ||
            (GGPPViewIsProtectedComposerChrome(layerView) && !micView)) {
            GGPPClearMicLayerHidden(layer);
            layer.opacity = 1;
            layer.hidden = NO;
            [GGPPHiddenMicLayers removeObject:layer];
            continue;
        }
        if (GGPPLayerKeepMicHidden(layer) && stillMic) {
            layer.opacity = 0;
            layer.hidden = YES;
            continue;
        }
        layer.opacity = 1;
        layer.hidden = NO;
        [GGPPHiddenMicLayers removeObject:layer];
    }
    for (NSWindow *window in windows) {
        if ([window.title isEqualToString:@"GG++"]) {
            continue;
        }
        GGPPRemoveCovers(window);
        if (window.contentView.layer.mask) {
            GGPPApplyMask(window.contentView, @[]);
        }
        NSTimeInterval deadline = GGPPWorkDeadline();
        GGPPVisitAppKitElement(window.contentView, seen, 0, holes, &visits, deadline, allowAx && !GGPPBusyInput());
    }
    for (NSWindow *window in pillSnap.keyEnumerator) {
        NSArray *now = [GGPPModePillFrames objectForKey:window];
        if (now.count < 2) {
            [GGPPModePillFrames setObject:[pillSnap objectForKey:window] forKey:window];
        }
    }
    if (visits == 0) {
        for (NSWindow *window in sendSnap.keyEnumerator) {
            NSArray *now = [GGPPSendFrames objectForKey:window];
            if (now.count == 0) {
                [GGPPSendFrames setObject:[sendSnap objectForKey:window] forKey:window];
            }
        }
    }
    for (NSWindow *window in modelSnap.keyEnumerator) {
        if (![GGPPModelFrames objectForKey:window]) {
            [GGPPModelFrames setObject:[modelSnap objectForKey:window] forKey:window];
        }
    }
    for (NSWindow *window in modelViewSnap.keyEnumerator) {
        if (![GGPPModelViews objectForKey:window]) {
            [GGPPModelViews setObject:[modelViewSnap objectForKey:window] forKey:window];
        }
    }
    if (visits == 0) {
        NSTimeInterval snapAt = CACurrentMediaTime();
        for (NSWindow *window in textSnap.keyEnumerator) {
            if (![GGPPComposerHasText objectForKey:window]) {
                [GGPPComposerHasText setObject:[textSnap objectForKey:window] forKey:window];
                [GGPPComposerHasTextAt setObject:@(snapAt) forKey:window];
            }
        }
    }
    /* Task threads drop the assign pill. Re-read composer chrome before
     * covers so 描述任务 is not treated as Chat. Skip on the window-update
     * pulse so menu clicks are not blocked by another SwiftUI walk. */
    if (allowAx && GGPPPreferTaskEnabled() && !GGPPPreferTaskSettled) {
        for (NSWindow *window in windows) {
            if ([window.title isEqualToString:@"GG++"]) {
                continue;
            }
            GGPPPreferTaskNoteComposer(window);
        }
    }
    /* Place covers after the full walk so STC vs Task is known. */
    NSMutableSet<NSValue *> *handledMics = [NSMutableSet set];
    NSMutableSet<NSValue *> *windowsWithMic = [NSMutableSet set];
    for (NSDictionary *hit in [GGPPPendingMics copy]) {
        NSWindow *window = hit[@"window"];
        NSValue *rectValue = hit[@"rect"];
        NSString *label = hit[@"label"];
        NSView *micView = [hit[@"view"] isKindOfClass:[NSView class]] ? hit[@"view"] : nil;
        if (window && rectValue) {
            if (micView) {
                [handledMics addObject:[NSValue valueWithNonretainedObject:micView]];
                [windowsWithMic addObject:[NSValue valueWithNonretainedObject:window]];
            }
            GGPPRememberHole(holes, window, rectValue.rectValue, label, micView);
        }
    }
    [GGPPPendingMics removeAllObjects];
    if (GGPPNoDictationEnabled()) {
        for (NSWindow *window in windows) {
            if ([window.title isEqualToString:@"GG++"]) {
                continue;
            }
            NSValue *winKey = [NSValue valueWithNonretainedObject:window];
            for (NSView *mic in GGPPKnownMicViews.allObjects) {
                if (mic.window != window || !GGPPViewIsMicButton(mic)) {
                    continue;
                }
                [windowsWithMic addObject:winKey];
                NSValue *micKey = [NSValue valueWithNonretainedObject:mic];
                if ([handledMics containsObject:micKey]) {
                    continue;
                }
                [handledMics addObject:micKey];
                NSRect winRect = [mic convertRect:mic.bounds toView:nil];
                NSRect screen = [window convertRectToScreen:winRect];
                GGPPRememberHole(holes, window, screen, GGPPViewAxIdent(mic), mic);
            }
            if (![windowsWithMic containsObject:winKey]) {
                for (NSView *found in GGPPFindAllMicButtons(window)) {
                    NSRect winRect = [found convertRect:found.bounds toView:nil];
                    NSRect screen = [window convertRectToScreen:winRect];
                    GGPPRememberHole(holes, window, screen, GGPPViewAxIdent(found), found);
                }
            }
        }
    }
    if (scans <= 8) {
        GGPPLog(@"appkit scan windows=%lu visits=%ld holes=%lu stc=%lu",
                (unsigned long)windows.count,
                (long)visits,
                (unsigned long)holes.count,
                (unsigned long)GGPPStcFrames.count);
    }
    } /* @autoreleasepool */
    GGPPLastAppKitScan = CACurrentMediaTime();
    GGPPScanRunning = NO;
}

static void GGPPScanDictation(void) {
    BOOL allowAx = !GGPPBusyInput();
    GGPPScanDictationAppKit(allowAx);
    if (GGPPBusyInput() || GGPPWorkExpired()) {
        return;
    }
    static int axLogs;
    BOOL trusted = AXIsProcessTrusted();
    if (axLogs < 4 || (trusted && axLogs < 8)) {
        axLogs += 1;
        GGPPLog(@"AX trusted=%d (scan)", trusted);
    }
    BOOL prefer = GGPPPreferTaskEnabled();
    BOOL dictation = GGPPNoDictationEnabled();
    if (!prefer && !dictation) {
        return;
    }
    if (prefer && GGPPPreferTaskSettled && !GGPPPreferTaskPending() && dictation) {
        /* Insert hooks + AppKit scan hide mics; skip the process-wide AX tree. */
        return;
    }
    if (!trusted) {
        static BOOL logged;
        if (!logged) {
            logged = YES;
            GGPPLog(@"AX trusted=0; skip PreferTask AX walk");
        }
        return;
    }
    NSTimeInterval now = CACurrentMediaTime();
    BOOL menuReady = !prefer || GGPPPreferTaskSettled || GGPPPreferTaskMenuReady();
    NSTimeInterval wait = (prefer && !GGPPPreferTaskSettled && menuReady) ? 1.0 : 8.0;
    if (GGPPAxLastWalk > 0 && now - GGPPAxLastWalk < wait) {
        return;
    }
    if (GGPPBusyInput() || GGPPWorkExpired()) {
        return;
    }
    GGPPAxLastWalk = now;
    void (^walk)(void) = ^{
        pid_t pid = getpid();
        AXUIElementRef app = AXUIElementCreateApplication(pid);
        if (!app) {
            GGPPLog(@"AXUIElementCreateApplication failed");
            return;
        }
        GGPPSawTaskAssign = NO;
        NSMutableSet<NSNumber *> *seen = [NSMutableSet set];
        GGPPWalk(app, seen, 0, GGPPWorkDeadline());
        CFRelease(app);
        /* Thread pages have no assign pill. Keep settled so we do not re-click
         * 任务 on home after an 8s miss, and so the AX walk stays at 8s. */
    };
    if ([NSThread isMainThread]) {
        walk();
    } else {
        dispatch_async(dispatch_get_main_queue(), walk);
    }
}

static void GGPPInstallDictationPulse(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        NSNotificationCenter *center = [NSNotificationCenter defaultCenter];
        [center addObserverForName:NSWindowDidUpdateNotification
                            object:nil
                             queue:nil
                        usingBlock:^(NSNotification *note) {
            NSWindow *window = note.object;
            if (![window isKindOfClass:[NSWindow class]]) {
                return;
            }
            if ([window.title isEqualToString:@"GG++"]) {
                return;
            }
            if (window.frame.size.width < 600.0 || window.frame.size.height < 500.0) {
                return;
            }
            static _Atomic BOOL queued;
            static NSTimeInterval last;
            NSTimeInterval now = CACurrentMediaTime();
            if (last > 0 && now - last < 0.45) {
                return;
            }
            NSInteger liveMic = GGPPCountLiveHiddenMicLayers();
            BOOL micPending = GGPPNoDictationEnabled() && liveMic == 0;
            NSTimeInterval gap = micPending ? 0.45 : ((GGPPPreferTaskIsSettled() && !GGPPPreferTaskHomeNeedsSwitch()) ? 8.0 : 0.45);
            if (last > 0 && now - last < gap) {
                return;
            }
            bool expected = false;
            if (!atomic_compare_exchange_strong(&queued, &expected, true)) {
                return;
            }
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.18 * NSEC_PER_SEC)),
                           dispatch_get_main_queue(), ^{
                atomic_store(&queued, false);
                NSInteger liveNow = GGPPCountLiveHiddenMicLayers();
                BOOL pendingNow = GGPPNoDictationEnabled() && liveNow == 0;
                if (GGPPBusyInput() && !pendingNow) {
                    return;
                }
                NSTimeInterval fired = CACurrentMediaTime();
                NSTimeInterval firedGap = pendingNow ? 0.35 : 8.0;
                if (last > 0 && fired - last < firedGap) {
                    return;
                }
                last = fired;
                GGPPBeginWorkBudget();
                GGPPScanDictationAppKit(NO);
            });
        }];
        GGPPLog(@"dictation pulse installed");
    });
}

void GGPPChromeNoteInserted(NSView *view) {
    if (!view || !GGPPNoDictationEnabled()) {
        return;
    }
    if ([view.identifier hasPrefix:@"GGPP."]) {
        return;
    }
    NSString *ident = view.identifier ?: @"";
    @try {
        if (!ident.length && [view respondsToSelector:@selector(accessibilityIdentifier)]) {
            NSString *ax = [view accessibilityIdentifier];
            if (ax.length) {
                ident = ax;
            }
        }
    } @catch (__unused NSException *ex) {
    }
    BOOL micIdent = [ident isEqualToString:@"mic_button"] ||
                    [ident isEqualToString:@"tab_stop_mic_button"];
    NSString *clsName = NSStringFromClass(view.class);
    if ([clsName containsString:@"Tooltip"]) {
        return;
    }
    if ([ident containsString:@"附加"] ||
        [ident containsString:@"search"] ||
        GGPPIdentIsSendButton(ident) ||
        [ident isEqualToString:@"stc_button"] ||
        [ident isEqualToString:@"tab_stop_stc_button"] ||
        [ident isEqualToString:@"tab_stop_model_selector"]) {
        return;
    }
    if ([ident containsString:@"chat-input-mode"] ||
        [clsName containsString:@"ChatInputControls"]) {
        GGPPTriggerMicRescanSoon();
        return;
    }
    NSString *label = @"";
    if (!micIdent && !GGPPBusyInput() &&
        (GGPPViewIsComposerBranch(view) ||
         (view.bounds.size.width <= 48.0 && view.bounds.size.height <= 48.0))) {
        label = GGPPMatchingDictationLabel(view);
    }
    if (!micIdent && label.length == 0) {
        return;
    }
    GGPPEnsureAppKitState();
    NSWindow *window = view.window;
    GGPPHookMicHide(view);
    BOOL hid = GGPPHideMicGlyph(view);
    if (window && ![window.title isEqualToString:@"GG++"]) {
        static NSInteger logs;
        if (logs < 12) {
            logs += 1;
            GGPPLog(@"NoDictation insert hide ident=%@ task=%d hid=%d bounds=%@",
                    ident.length ? ident : @"-",
                    GGPPWindowIsTaskMode(window),
                    hid,
                    NSStringFromRect(view.bounds));
        }
        GGPPTriggerMicRescanSoon();
    }
}

void GGPPChromeScan(void) {
    GGPPInstallInsertHooks();
    GGPPPreferTaskInstallMonitor();
    GGPPPreferTaskInstallComposerFocus();
    GGPPInstallModeSwitchMicMonitor();
    GGPPInstallDictationPulse();
    if (GGPPPreferTaskEnabled() && !GGPPPreferTaskSettled && !GGPPPreferTaskMenuReady()) {
        GGPPPreferTaskExpirePending();
        GGPPPreferTaskTryMenu(@"catalog idle", YES);
        /* Menu item stays disabled until the model catalog binds. Still scan
         * the Task pill. Skipping this left Chat up forever, and ModelLock
         * waits for PreferTask to settle. Heavy AX/dictation walk stays off. */
        GGPPBeginWorkBudget();
        GGPPScanPreferTask();
        GGPPPreferTaskApplyVeil();
        static NSInteger skipLogs;
        if (skipLogs < 8) {
            skipLogs += 1;
            GGPPLog(@"PreferTask skip heavy scan wait catalog");
        }
        return;
    }
    GGPPScanDictation();
    if (GGPPPreferTaskEnabled()) {
        GGPPBeginWorkBudget();
        GGPPPreferTaskExpirePending();
        static NSTimeInterval lastPreferScan;
        NSTimeInterval now = CACurrentMediaTime();
        BOOL idle = GGPPPreferTaskIsSettled() && !GGPPPreferTaskHomeNeedsSwitch();
        if (!idle || lastPreferScan <= 0 || now - lastPreferScan >= 8.0) {
            lastPreferScan = now;
            GGPPScanPreferTask();
        }
        GGPPPreferTaskApplyVeil();
    } else {
        GGPPPreferTaskRestoreVeil();
    }
}

void GGPPChromeForceScan(void) {
    if (!NSApp) {
        return;
    }
    atomic_store(&GGPPForceMicScan, true);
    GGPPBeginWorkBudget();
    GGPPScanDictationAppKit(NO);
}

void GGPPChromeRestoreDictation(void) {
    GGPPRestoreAppKitDictation();
}

NSView *GGPPModelView(NSWindow *window) {
    GGPPEnsureAppKitState();
    if (!window) {
        return nil;
    }
    NSView *cached = [GGPPModelViews objectForKey:window];
    if (cached && cached.window == window) {
        return cached;
    }
    if (!window.contentView) {
        return nil;
    }
    NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:window.contentView];
    NSInteger visits = 0;
    while (stack.count && visits < 2500) {
        NSView *v = stack.lastObject;
        [stack removeLastObject];
        visits += 1;
        if (!v) continue;
        if (GGPPIsModelSelectorView(v)) {
            [GGPPModelViews setObject:v forKey:window];
            return v;
        }
        for (NSView *sub in v.subviews) {
            [stack addObject:sub];
        }
    }
    return nil;
}
