#import "StdPatch.h"

static NSMutableArray<NSString *> *GGPPInputHistoryEntries(GGPPPatch *patch) {
    NSArray *saved = [GGPPDefaults() arrayForKey:@"inputHistory.entries"];
    NSMutableArray<NSString *> *entries = saved ? [saved mutableCopy] : [NSMutableArray array];
    double max = GGPPNumberSetting(patch, @"maxEntries", 100);
    while ((double)entries.count > max && entries.count) {
        [entries removeObjectAtIndex:0];
    }
    return entries;
}

static void GGPPInputHistorySave(GGPPPatch *patch, NSString *text) {
    NSString *trimmed = [text stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if (trimmed.length == 0) {
        return;
    }
    NSMutableArray<NSString *> *entries = GGPPInputHistoryEntries(patch);
    if ([entries.lastObject isEqualToString:trimmed]) {
        return;
    }
    [entries addObject:trimmed];
    double max = GGPPNumberSetting(patch, @"maxEntries", 100);
    while ((double)entries.count > max) {
        [entries removeObjectAtIndex:0];
    }
    [GGPPDefaults() setObject:entries forKey:@"inputHistory.entries"];
    [GGPPDefaults() synchronize];
}

BOOL GGPPInputHistoryCanStepAtBoundary(NSString *text, NSRange selection, BOOL isUp, BOOL browsing) {
    if (browsing) {
        return YES;
    }
    NSString *s = text ?: @"";
    NSUInteger loc = MIN(selection.location, s.length);
    NSUInteger end = MIN(NSMaxRange(selection), s.length);
    if (isUp) {
        NSString *before = [s substringToIndex:loc];
        return [before rangeOfString:@"\n"].location == NSNotFound;
    }
    NSString *after = [s substringFromIndex:end];
    return [after rangeOfString:@"\n"].location == NSNotFound;
}

static NSInteger GGPPHistoryIndex = -1;
static NSString *GGPPHistoryDraft;
static NSWindow *GGPPHistoryWindow;

static void GGPPInputHistoryInsert(NSString *text) {
    if (text.length == 0) {
        return;
    }
    NSWindow *window = GGPPFrontGeminiWindow();
    [window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
    NSTextView *composer = GGPPFindComposerTextView(window);
    if (composer) {
        [window makeFirstResponder:composer];
        NSString *cur = composer.string ?: @"";
        NSRange sel = composer.selectedRange;
        if (sel.location <= cur.length) {
            if ([composer shouldChangeTextInRange:sel replacementString:text]) {
                [composer replaceCharactersInRange:sel withString:text];
                [composer didChangeText];
            } else {
                GGPPSetComposerText(composer, [cur stringByAppendingString:text]);
            }
        } else {
            GGPPSetComposerText(composer, text);
        }
        return;
    }
    NSPasteboard *board = [NSPasteboard generalPasteboard];
    [board clearContents];
    [board setString:text forType:NSPasteboardTypeString];
    GGPPLog(@"inputHistory copied, composer not found");
}

@interface GGPPHistoryOwner : NSObject
@property(nonatomic, copy) NSArray<NSString *> *entries;
@end

@implementation GGPPHistoryOwner
- (void)pick:(NSButton *)sender {
    NSInteger index = sender.tag;
    if (index < 0 || (NSUInteger)index >= self.entries.count) {
        return;
    }
    GGPPInputHistoryInsert(self.entries[(NSUInteger)index]);
}
@end

static GGPPHistoryOwner *GGPPHistoryOwnerShared;

void GGPPShowInputHistory(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        GGPPPatch *patch = GGPPPatchNamed(@"inputHistory");
        NSArray<NSString *> *newestFirst = [[GGPPInputHistoryEntries(patch) reverseObjectEnumerator] allObjects];
        if (!GGPPHistoryOwnerShared) {
            GGPPHistoryOwnerShared = [[GGPPHistoryOwner alloc] init];
        }
        GGPPHistoryOwnerShared.entries = newestFirst;
        if (GGPPHistoryWindow) {
            [GGPPHistoryWindow close];
            GGPPHistoryWindow = nil;
        }
        NSRect frame = NSMakeRect(0, 0, 440, 480);
        NSWindow *window = [[NSWindow alloc] initWithContentRect:frame
                                                       styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskResizable
                                                         backing:NSBackingStoreBuffered
                                                           defer:NO];
        window.title = @"GG++ Input history";
        window.releasedWhenClosed = NO;
        NSScrollView *scroll = [[NSScrollView alloc] initWithFrame:window.contentView.bounds];
        scroll.hasVerticalScroller = YES;
        scroll.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
        scroll.borderType = NSNoBorder;
        NSStackView *stack = [[NSStackView alloc] initWithFrame:NSMakeRect(0, 0, 420, 8)];
        stack.orientation = NSUserInterfaceLayoutOrientationVertical;
        stack.alignment = NSLayoutAttributeWidth;
        stack.spacing = 4;
        stack.edgeInsets = NSEdgeInsetsMake(8, 8, 8, 8);
        stack.translatesAutoresizingMaskIntoConstraints = NO;
        if (!newestFirst.count) {
            NSTextField *empty = [NSTextField labelWithString:@"No saved prompts yet."];
            empty.textColor = [NSColor secondaryLabelColor];
            [stack addArrangedSubview:empty];
        }
        [newestFirst enumerateObjectsUsingBlock:^(NSString *entry, NSUInteger idx, BOOL *stop) {
            (void)stop;
            NSString *title = entry.length > 90 ? [[entry substringToIndex:90] stringByAppendingString:@"…"] : entry;
            NSButton *button = [NSButton buttonWithTitle:title
                                                  target:GGPPHistoryOwnerShared
                                                  action:@selector(pick:)];
            button.tag = (NSInteger)idx;
            button.toolTip = @"Click to insert into the composer";
            button.lineBreakMode = NSLineBreakByTruncatingTail;
            [stack addArrangedSubview:button];
        }];
        scroll.documentView = stack;
        [window.contentView addSubview:scroll];
        [NSLayoutConstraint activateConstraints:@[
            [stack.topAnchor constraintEqualToAnchor:scroll.contentView.topAnchor],
            [stack.leadingAnchor constraintEqualToAnchor:scroll.contentView.leadingAnchor],
            [stack.widthAnchor constraintEqualToAnchor:scroll.contentView.widthAnchor constant:-4],
        ]];
        GGPPHistoryWindow = window;
        [window center];
        [window makeKeyAndOrderFront:nil];
        [NSApp activateIgnoringOtherApps:YES];
        GGPPLog(@"inputHistory panel entries=%lu", (unsigned long)newestFirst.count);
    });
}

static void GGPPInputHistoryKeyDown(NSTextView *self, SEL _cmd, NSEvent *event) {
    GGPPPatch *patch = GGPPPatchNamed(@"inputHistory");
    if (!GGPPEffectiveOn(patch) || !GGPPIsComposerTextView(self) || self.hasMarkedText) {
        GGPPCallOriginal(GGPPInputHistoryKeyDown, self, event);
        return;
    }
    NSEventModifierFlags mods = event.modifierFlags & NSEventModifierFlagDeviceIndependentFlagsMask;
    BOOL hasMods = (mods & (NSEventModifierFlagShift | NSEventModifierFlagCommand | NSEventModifierFlagControl | NSEventModifierFlagOption)) != 0;
    NSString *chars = event.charactersIgnoringModifiers ?: @"";
    unichar key = chars.length ? [chars characterAtIndex:0] : 0;
    NSMutableArray<NSString *> *entries = GGPPInputHistoryEntries(patch);
    if (!hasMods && (key == NSUpArrowFunctionKey || key == NSDownArrowFunctionKey) && entries.count) {
        BOOL isUp = (key == NSUpArrowFunctionKey);
        if (!GGPPInputHistoryCanStepAtBoundary(self.string, self.selectedRange, isUp, GGPPHistoryIndex >= 0)) {
            GGPPCallOriginal(GGPPInputHistoryKeyDown, self, event);
            return;
        }
        if (GGPPHistoryIndex < 0) {
            GGPPHistoryDraft = [(self.string ?: @"") copy];
            GGPPHistoryIndex = (NSInteger)entries.count;
        }
        if (isUp) {
            GGPPHistoryIndex = MAX(0, GGPPHistoryIndex - 1);
        } else {
            GGPPHistoryIndex = MIN((NSInteger)entries.count, GGPPHistoryIndex + 1);
        }
        NSString *next = (GGPPHistoryIndex >= 0 && GGPPHistoryIndex < (NSInteger)entries.count)
            ? entries[(NSUInteger)GGPPHistoryIndex]
            : (GGPPHistoryDraft ?: @"");
        GGPPSetComposerText(self, next);
        return;
    }
    if (!hasMods && (key == 0x0d || key == NSEnterCharacter || key == NSCarriageReturnCharacter)) {
        GGPPInputHistorySave(patch, self.string);
        GGPPHistoryIndex = -1;
        GGPPHistoryDraft = nil;
    } else if (!hasMods && key == 0x1b && GGPPHistoryIndex >= 0) {
        if (GGPPHistoryDraft) {
            GGPPSetComposerText(self, GGPPHistoryDraft);
        }
        GGPPHistoryIndex = -1;
        GGPPHistoryDraft = nil;
        return;
    }
    GGPPCallOriginal(GGPPInputHistoryKeyDown, self, event);
}

static void GGPPInputHistoryInstall(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        GGPPHook("NSTextView", @selector(keyDown:), (IMP)GGPPInputHistoryKeyDown);
    });
}

GGPP_PATCH(GGPPInputHistoryPatch) {
    .key = @"inputHistory",
    .defaultOn = YES,
    .order = 42,
    .title = @"InputHistory",
    .detail = @"Recall earlier prompts with Up/Down in the composer. GG++ menu has the history list.",
    .section = @"Composer",
    .symbol = @"clock",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingNumber, .key = @"maxEntries", .defaultNumber = 100, .min = 10, .max = 500 }
    ),
    .install = GGPPInputHistoryInstall,
};
