#import "StdPatch.h"

static id GGPPRecentKeyMonitor;
static BOOL GGPPRecentSession;
static BOOL GGPPRecentLoggedRows;
static NSInteger GGPPRecentSessionIndex;
static NSArray<NSDictionary *> *GGPPRecentSessionList;
static NSTimeInterval GGPPRecentLastRecord;

static NSArray<NSString *> *GGPPRecentRowLabels(NSView *row) {
    NSMutableArray<NSString *> *labels = [NSMutableArray array];
    NSMutableSet<NSValue *> *seen = [NSMutableSet set];
    __block void (^__weak weakWalk)(NSView *, NSInteger) = nil;
    void (^walk)(NSView *, NSInteger) = ^(NSView *view, NSInteger depth) {
        if (!view || depth > 6) {
            return;
        }
        NSValue *key = [NSValue valueWithNonretainedObject:view];
        if ([seen containsObject:key]) {
            return;
        }
        [seen addObject:key];
        for (NSString *label in GGPPElementLabels(view)) {
            if (label.length && ![labels containsObject:label]) {
                [labels addObject:label];
            }
        }
        @try {
            NSArray *children = [view accessibilityChildren];
            for (id child in children) {
                if ([child isKindOfClass:[NSView class]]) {
                    weakWalk(child, depth + 1);
                } else {
                    for (NSString *label in GGPPElementLabels(child)) {
                        if (label.length && ![labels containsObject:label]) {
                            [labels addObject:label];
                        }
                    }
                }
            }
        } @catch (__unused NSException *ex) {
        }
        for (NSView *sub in view.subviews) {
            weakWalk(sub, depth + 1);
        }
    };
    weakWalk = walk;
    walk(row, 0);
    return labels;
}

static BOOL GGPPRecentIdentIsGeneric(NSString *ident) {
    return [ident isEqualToString:@"ListRow"] || [ident isEqualToString:@"ListCell"];
}

static BOOL GGPPRecentSkipLabel(NSString *label) {
    return [label isEqualToString:@"ListRow"] ||
           [label isEqualToString:@"ListCell"] ||
           [label isEqualToString:@"边栏"];
}

static BOOL GGPPRecentChromeName(NSString *label) {
    if (label.length == 0 || GGPPRecentSkipLabel(label)) {
        return NO;
    }
    static NSArray<NSString *> *names;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        names = @[
            @"自定义", @"Custom", @"Gems",
            @"库", @"Library",
            @"已排定", @"Scheduled",
            @"全部", @"All",
            @"图片", @"Images",
            @"视频", @"Videos",
            @"ListHeader", @"已固定",
            @"用量限额", @"Usage limits", @"Usage Limits",
            @"设置", @"Settings", @"常规"
        ];
    });
    for (NSString *name in names) {
        if ([label isEqualToString:name] ||
            [label caseInsensitiveCompare:name] == NSOrderedSame) {
            return YES;
        }
    }
    return NO;
}

static NSString *GGPPRecentIdent(NSView *row) {
    NSMutableArray<NSString *> *idents = [NSMutableArray array];
    __block void (^__weak weakWalk)(NSView *, NSInteger) = nil;
    void (^walk)(NSView *, NSInteger) = ^(NSView *view, NSInteger depth) {
        if (!view || depth > 6) {
            return;
        }
        @try {
            NSString *ident = view.identifier ?: @"";
            if ([view respondsToSelector:@selector(accessibilityIdentifier)]) {
                NSString *ax = [view accessibilityIdentifier];
                if (ax.length) {
                    ident = ax;
                }
            }
            if (ident.length && ![idents containsObject:ident]) {
                [idents addObject:ident];
            }
            NSArray *children = [view accessibilityChildren];
            for (id child in children) {
                if ([child isKindOfClass:[NSView class]]) {
                    weakWalk(child, depth + 1);
                } else {
                    NSString *ax = @"";
                    if ([child respondsToSelector:@selector(accessibilityIdentifier)]) {
                        ax = [child accessibilityIdentifier] ?: @"";
                    }
                    if (ax.length && ![idents containsObject:ax]) {
                        [idents addObject:ax];
                    }
                }
            }
        } @catch (__unused NSException *ex) {
        }
        for (NSView *sub in view.subviews) {
            weakWalk(sub, depth + 1);
        }
    };
    weakWalk = walk;
    walk(row, 0);
    for (NSString *ident in idents) {
        if ([ident hasPrefix:@"sidebar.conversation.c_"] ||
            [ident hasPrefix:@"gemini_search_row_c_"] ||
            ([ident hasPrefix:@"gemini_sidebar_row_"] && [ident containsString:@"c_"])) {
            return ident;
        }
    }
    for (NSString *ident in idents) {
        if (!GGPPRecentIdentIsGeneric(ident)) {
            return ident;
        }
    }
    return @"";
}

static BOOL GGPPRecentIsChrome(NSArray<NSString *> *labels, NSString *ident) {
    if ([ident isEqualToString:@"newNotebookRow"] ||
        [ident hasPrefix:@"gemini_sidebar_section_header"] ||
        [ident hasPrefix:@"gemini_sidebar_filter"] ||
        [ident hasPrefix:@"notebooks/"]) {
        return YES;
    }
    NSInteger real = 0;
    for (NSString *label in labels) {
        if (GGPPRecentSkipLabel(label)) {
            continue;
        }
        real += 1;
        if ([label isEqualToString:@"ListHeader"] ||
            [label hasPrefix:@"发起新对话"] ||
            [label hasPrefix:@"New chat"] ||
            [label containsString:@"探索图片"] ||
            [label containsString:@"探索视频"] ||
            [label containsString:@"按任务状态过滤"] ||
            [label containsString:@"已固定"] ||
            GGPPRecentChromeName(label)) {
            return YES;
        }
    }
    if (GGPPRecentIdentIsGeneric(ident) && real == 0) {
        return YES;
    }
    return NO;
}

static BOOL GGPPRecentEntryIsChrome(NSDictionary *entry) {
    NSString *ident = entry[@"ident"] ?: @"";
    NSString *title = entry[@"title"] ?: @"";
    if ([entry[@"home"] boolValue] || [ident isEqualToString:@"home"]) {
        return NO;
    }
    if (GGPPRecentIdentIsGeneric(ident)) {
        return YES;
    }
    NSArray<NSString *> *labels = title.length ? @[ title ] : @[];
    return GGPPRecentIsChrome(labels, ident);
}

static BOOL GGPPRecentIsHome(NSArray<NSString *> *labels) {
    for (NSString *label in labels) {
        if ([label hasPrefix:@"发起新对话"] || [label hasPrefix:@"New chat"]) {
            return YES;
        }
    }
    return NO;
}

static BOOL GGPPRecentRowSelected(NSView *row) {
    @try {
        if ([row respondsToSelector:@selector(isAccessibilitySelected)] &&
            [row isAccessibilitySelected]) {
            return YES;
        }
    } @catch (__unused NSException *ex) {
    }
    NSView *parent = row;
    while (parent) {
        if ([parent isKindOfClass:[NSTableView class]]) {
            NSTableView *table = (NSTableView *)parent;
            NSInteger index = [table rowForView:row];
            return index >= 0 && index == table.selectedRow;
        }
        parent = parent.superview;
    }
    return NO;
}

static NSView *GGPPRecentPressTarget(NSView *row) {
    __block NSView *detector = nil;
    __block void (^__weak weakWalk)(NSView *, NSInteger) = nil;
    void (^walk)(NSView *, NSInteger) = ^(NSView *view, NSInteger depth) {
        if (!view || depth > 8 || detector) {
            return;
        }
        NSString *name = NSStringFromClass([view class]);
        if ([name containsString:@"TouchdownDetector"]) {
            detector = view;
            return;
        }
        for (NSView *sub in view.subviews) {
            weakWalk(sub, depth + 1);
        }
    };
    weakWalk = walk;
    walk(row, 0);
    return detector ?: row;
}

static NSArray<NSDictionary *> *GGPPRecentCollectRows(void) {
    NSMutableArray<NSDictionary *> *rows = [NSMutableArray array];
    NSArray<NSView *> *views = GGPPFindViews(^BOOL(NSView *view) {
        NSString *name = NSStringFromClass([view class]);
        if ([name containsString:@"ListTableRowView"] ||
            [name containsString:@"ListTableCellView"]) {
            return YES;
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
        return [ident hasPrefix:@"sidebar.conversation.c_"] ||
               [ident hasPrefix:@"gemini_search_row_c_"] ||
               ([ident hasPrefix:@"gemini_sidebar_row_"] && [ident containsString:@"c_"]);
    });
    for (NSView *row in views) {
        if (row.bounds.size.height < 20 || row.bounds.size.height > 44) {
            continue;
        }
        NSArray<NSString *> *labels = GGPPRecentRowLabels(row);
        NSString *ident = GGPPRecentIdent(row);
        BOOL home = GGPPRecentIsHome(labels);
        BOOL chrome = GGPPRecentIsChrome(labels, ident);
        if (chrome && !home) {
            continue;
        }
        NSString *title = nil;
        for (NSString *label in labels) {
            if ([label isEqualToString:@"ListRow"] ||
                [label isEqualToString:@"ListCell"] ||
                [label isEqualToString:@"边栏"] ||
                [label isEqualToString:ident]) {
                continue;
            }
            title = label;
            break;
        }
        if (home) {
            ident = @"home";
            title = title.length ? title : @"New chat";
        } else if (!ident.length && title.length) {
            ident = title;
        }
        if (!ident.length && !title.length) {
            ident = [NSString stringWithFormat:@"row:%.0f", row.frame.origin.y];
        }
        [rows addObject:@{
            @"ident": ident ?: @"",
            @"title": title ?: ident ?: @"",
            @"home": @(home),
            @"selected": @(GGPPRecentRowSelected(row)),
            @"view": row
        }];
    }
    if (!rows.count) {
        static BOOL loggedEmpty;
        if (!loggedEmpty) {
            loggedEmpty = YES;
            GGPPLog(@"recentTopics no chat rows (sidebar chrome only)");
            for (NSView *row in views) {
                NSArray<NSString *> *labels = GGPPRecentRowLabels(row);
                NSString *ident = GGPPRecentIdent(row);
                NSString *title = nil;
                for (NSString *label in labels) {
                    if (GGPPRecentSkipLabel(label) || [label isEqualToString:ident]) {
                        continue;
                    }
                    title = label;
                    break;
                }
                if (GGPPRecentChromeName(title) &&
                    ([title isEqualToString:@"全部"] ||
                     [title caseInsensitiveCompare:@"All"] == NSOrderedSame)) {
                    GGPPLog(@"recentTopics collapsed section ident=%@ title=%@", ident, title);
                }
            }
        }
    } else if (!GGPPRecentLoggedRows) {
        GGPPRecentLoggedRows = YES;
        NSUInteger limit = MIN((NSUInteger)20, rows.count);
        for (NSUInteger i = 0; i < limit; i++) {
            NSDictionary *row = rows[i];
            GGPPLog(@"recentTopics row[%lu] ident=%@ selected=%@ home=%@ title=%@",
                    (unsigned long)i,
                    row[@"ident"],
                    row[@"selected"],
                    row[@"home"],
                    row[@"title"]);
        }
    }
    return rows;
}

static NSMutableArray<NSDictionary *> *GGPPRecentLoad(GGPPPatch *patch) {
    NSArray *saved = [GGPPDefaults() arrayForKey:@"recentTopics.recent"];
    NSMutableArray<NSDictionary *> *entries = [NSMutableArray array];
    for (id item in saved) {
        if ([item isKindOfClass:[NSDictionary class]] && [item[@"ident"] length] &&
            !GGPPRecentEntryIsChrome(item)) {
            [entries addObject:item];
        }
    }
    double max = GGPPNumberSetting(patch, @"maxRecent", 5);
    while ((double)entries.count > max && entries.count) {
        [entries removeLastObject];
    }
    return entries;
}

static void GGPPRecentSave(GGPPPatch *patch, NSArray<NSDictionary *> *entries) {
    double max = GGPPNumberSetting(patch, @"maxRecent", 5);
    NSMutableArray *slim = [NSMutableArray array];
    for (NSDictionary *entry in entries) {
        if (slim.count >= (NSUInteger)max) {
            break;
        }
        NSString *ident = entry[@"ident"];
        if (!ident.length) {
            continue;
        }
        [slim addObject:@{
            @"ident": ident,
            @"title": entry[@"title"] ?: ident
        }];
    }
    [GGPPDefaults() setObject:slim forKey:@"recentTopics.recent"];
}

static BOOL GGPPRecentIdentIsThread(NSString *ident, BOOL home) {
    if (home || [ident isEqualToString:@"home"]) {
        return YES;
    }
    return [ident containsString:@"c_"];
}

static void GGPPRecentRecord(GGPPPatch *patch, NSDictionary *entry) {
    if (!entry[@"ident"]) {
        return;
    }
    if (GGPPRecentEntryIsChrome(entry)) {
        return;
    }
    if (!GGPPRecentIdentIsThread(entry[@"ident"], [entry[@"home"] boolValue])) {
        return;
    }
    if ([entry[@"home"] boolValue] && !GGPPBoolSetting(patch, @"includeHome", YES)) {
        return;
    }
    NSMutableArray<NSDictionary *> *entries = GGPPRecentLoad(patch);
    NSString *ident = entry[@"ident"];
    NSDictionary *stored = @{
        @"ident": ident,
        @"title": entry[@"title"] ?: ident
    };
    [entries filterUsingPredicate:[NSPredicate predicateWithBlock:^BOOL(NSDictionary *item, NSDictionary *bindings) {
        (void)bindings;
        return ![item[@"ident"] isEqualToString:ident];
    }]];
    [entries insertObject:stored atIndex:0];
    GGPPRecentSave(patch, entries);
}

static NSView *GGPPRecentFindView(NSString *ident, NSString *title) {
    for (NSDictionary *row in GGPPRecentCollectRows()) {
        if (ident.length && [row[@"ident"] isEqualToString:ident]) {
            return row[@"view"];
        }
    }
    if (title.length) {
        for (NSDictionary *row in GGPPRecentCollectRows()) {
            if ([row[@"title"] isEqualToString:title]) {
                return row[@"view"];
            }
        }
    }
    return nil;
}

static BOOL GGPPRecentActivate(NSDictionary *entry) {
    NSString *ident = entry[@"ident"] ?: @"";
    NSString *title = entry[@"title"] ?: @"";
    if (GGPPRecentEntryIsChrome(entry) || GGPPRecentIdentIsGeneric(ident)) {
        GGPPLog(@"recentTopics skip chrome ident=%@ title=%@", ident, title);
        return NO;
    }
    NSView *view = GGPPRecentFindView(ident, title);
    if (!view) {
        GGPPLog(@"recentTopics missing ident=%@ title=%@", ident, title);
        return NO;
    }
    NSView *table = view.superview;
    while (table && ![table isKindOfClass:[NSTableView class]]) {
        table = table.superview;
    }
    if ([table isKindOfClass:[NSTableView class]]) {
        NSInteger index = [(NSTableView *)table rowForView:view];
        if (index >= 0) {
            [(NSTableView *)table scrollRowToVisible:index];
        }
    }
    BOOL ok = GGPPPressView(GGPPRecentPressTarget(view));
    GGPPLog(@"recentTopics press ident=%@ title=%@ ok=%d", entry[@"ident"], entry[@"title"], ok);
    return ok;
}

static void GGPPRecentCommit(void) {
    if (!GGPPRecentSession) {
        return;
    }
    GGPPPatch *patch = GGPPPatchNamed(@"recentTopics");
    if (GGPPRecentSessionList.count) {
        NSInteger index = GGPPRecentSessionIndex;
        if (index < 0) {
            index = 0;
        }
        if ((NSUInteger)index >= GGPPRecentSessionList.count) {
            index = (NSInteger)GGPPRecentSessionList.count - 1;
        }
        GGPPRecentRecord(patch, GGPPRecentSessionList[(NSUInteger)index]);
    }
    GGPPRecentSession = NO;
    GGPPRecentSessionList = nil;
}

static BOOL GGPPRecentIsTrigger(NSEvent *event) {
    NSEventModifierFlags mods = event.modifierFlags & NSEventModifierFlagDeviceIndependentFlagsMask;
    BOOL control = (mods & NSEventModifierFlagControl) != 0;
    BOOL command = (mods & NSEventModifierFlagCommand) != 0;
    BOOL option = (mods & NSEventModifierFlagOption) != 0;
    if (!control || command || option) {
        return NO;
    }
    if (event.keyCode == 50 || event.keyCode == 10) {
        return YES;
    }
    NSString *chars = event.charactersIgnoringModifiers ?: @"";
    return [chars containsString:@"`"] || [chars containsString:@"~"] ||
           [chars containsString:@"·"] || [chars containsString:@"｀"] ||
           [chars containsString:@"～"];
}

static void GGPPRecentCycle(BOOL reverse) {
    GGPPPatch *patch = GGPPPatchNamed(@"recentTopics");
    if (!GGPPEffectiveOn(patch)) {
        return;
    }
    if (!GGPPRecentSession) {
        NSMutableArray<NSDictionary *> *entries = GGPPRecentLoad(patch);
        if (entries.count < 2) {
            for (NSDictionary *row in GGPPRecentCollectRows()) {
                GGPPRecentRecord(patch, row);
            }
            entries = GGPPRecentLoad(patch);
        }
        if (entries.count == 0) {
            GGPPLog(@"recentTopics empty");
            return;
        }
        GGPPRecentSession = YES;
        GGPPRecentSessionList = [entries copy];
        GGPPRecentSessionIndex = reverse ? (NSInteger)entries.count - 1 : MIN(1, (NSInteger)entries.count - 1);
    } else if (GGPPRecentSessionList.count) {
        NSInteger delta = reverse ? -1 : 1;
        NSInteger count = (NSInteger)GGPPRecentSessionList.count;
        GGPPRecentSessionIndex = (GGPPRecentSessionIndex + delta + count) % count;
    }
    if ((NSUInteger)GGPPRecentSessionIndex < GGPPRecentSessionList.count) {
        GGPPRecentActivate(GGPPRecentSessionList[(NSUInteger)GGPPRecentSessionIndex]);
    }
}

static void GGPPRecentTopicsInstall(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        GGPPRecentKeyMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:
                                (NSEventMaskKeyDown | NSEventMaskKeyUp | NSEventMaskFlagsChanged)
                                                                     handler:^NSEvent *(NSEvent *event) {
            NSWindow *key = [NSApp keyWindow];
            NSString *title = key.title ?: @"";
            if ([title isEqualToString:@"GG++"] || [title hasPrefix:@"GG++ "]) {
                return event;
            }
            if (event.type == NSEventTypeFlagsChanged) {
                if (GGPPRecentSession && (event.modifierFlags & NSEventModifierFlagControl) == 0) {
                    GGPPRecentCommit();
                }
                return event;
            }
            if (!GGPPRecentIsTrigger(event)) {
                return event;
            }
            if (event.type == NSEventTypeKeyDown) {
                if (!event.isARepeat) {
                    GGPPRecentCycle((event.modifierFlags & NSEventModifierFlagShift) != 0);
                }
                return nil;
            }
            return event;
        }];
    });
}

static void GGPPRecentTopicsApply(GGPPPatch *patch) {
    if (!GGPPEffectiveOn(patch) || GGPPRecentSession) {
        return;
    }
    NSTimeInterval now = CACurrentMediaTime();
    if (GGPPRecentLastRecord > 0 && now - GGPPRecentLastRecord < 0.8) {
        return;
    }
    GGPPRecentLastRecord = now;
    for (NSDictionary *row in GGPPRecentCollectRows()) {
        if (![row[@"selected"] boolValue]) {
            continue;
        }
        if (GGPPRecentEntryIsChrome(row) && ![row[@"home"] boolValue]) {
            continue;
        }
        GGPPRecentRecord(patch, row);
        break;
    }
}

static NSString *GGPPRecentTopicsVerify(GGPPPatch *patch) {
    NSUInteger n = GGPPRecentLoad(patch).count;
    return [NSString stringWithFormat:@"recent %lu", (unsigned long)n];
}

GGPP_PATCH(GGPPRecentTopicsPatch) {
    .key = @"recentTopics",
    .defaultOn = YES,
    .order = 48,
    .title = @"RecentTopics",
    .detail = @"Control-` cycles recently opened sidebar chats. No overlay.",
    .section = @"Chats",
    .symbol = @"clock.arrow.circlepath",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingNumber, .key = @"maxRecent", .defaultNumber = 5, .min = 3, .max = 12 },
        { .kind = GGPPSettingBool, .key = @"includeHome", .defaultBool = YES }
    ),
    .install = GGPPRecentTopicsInstall,
    .apply = GGPPRecentTopicsApply,
    .verify = GGPPRecentTopicsVerify,
};
