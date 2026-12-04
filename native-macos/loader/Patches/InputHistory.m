#import "StdPatch.h"

static BOOL GGPPInputHistoryIgnore(NSView *view) {
    NSWindow *window = view.window;
    NSString *title = window.title ?: @"";
    return [title isEqualToString:@"GG++"] || [title hasPrefix:@"GG++ "];
}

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
    NSResponder *responder = window.firstResponder;
    if ([responder isKindOfClass:[NSTextView class]]) {
        NSTextView *field = (NSTextView *)responder;
        [field insertText:text replacementRange:field.selectedRange];
        return;
    }
    NSPasteboard *board = [NSPasteboard generalPasteboard];
    [board clearContents];
    [board setString:text forType:NSPasteboardTypeString];
    GGPPLog(@"inputHistory copied, composer not focused");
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
    if (!GGPPEffectiveOn(patch) || GGPPInputHistoryIgnore(self) || !self.isEditable) {
        GGPPCallOriginal(GGPPInputHistoryKeyDown, self, event);
        return;
    }
    NSString *chars = event.charactersIgnoringModifiers ?: @"";
    unichar key = chars.length ? [chars characterAtIndex:0] : 0;
    NSMutableArray<NSString *> *entries = GGPPInputHistoryEntries(patch);
    if (key == NSUpArrowFunctionKey || key == NSDownArrowFunctionKey) {
        if (GGPPHistoryIndex < 0) {
            GGPPHistoryDraft = [(self.string ?: @"") copy];
            GGPPHistoryIndex = (NSInteger)entries.count;
        }
        if (key == NSUpArrowFunctionKey) {
            GGPPHistoryIndex = MAX(0, GGPPHistoryIndex - 1);
        } else {
            GGPPHistoryIndex = MIN((NSInteger)entries.count, GGPPHistoryIndex + 1);
        }
        NSString *next = (GGPPHistoryIndex >= 0 && GGPPHistoryIndex < (NSInteger)entries.count)
            ? entries[(NSUInteger)GGPPHistoryIndex]
            : (GGPPHistoryDraft ?: @"");
        self.string = next;
        NSRange end = NSMakeRange(next.length, 0);
        [self setSelectedRange:end];
        return;
    }
    if (key == 0x0d || key == NSEnterCharacter || key == NSCarriageReturnCharacter) {
        GGPPInputHistorySave(patch, self.string);
        GGPPHistoryIndex = -1;
        GGPPHistoryDraft = nil;
    } else if (key == 0x1b) {
        if (GGPPHistoryDraft) {
            self.string = GGPPHistoryDraft;
        }
        GGPPHistoryIndex = -1;
        GGPPHistoryDraft = nil;
        return;
    }
    GGPPCallOriginal(GGPPInputHistoryKeyDown, self, event);
}

static void GGPPInputHistoryInstall(void) {
    GGPPHook("NSTextView", @selector(keyDown:), (IMP)GGPPInputHistoryKeyDown);
}

GGPP_PATCH(GGPPInputHistoryPatch) {
    .key = @"inputHistory",
    .defaultOn = NO,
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
