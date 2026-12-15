#import "StdPatch.h"

static const NSUInteger GGPPMessageTimestampsMax = 5000;
static NSTimeInterval GGPPMessageTimestampsLastScan;

NSString *GGPPFormatTimestamp(NSTimeInterval ts, BOOL showDate, NSDate *nowDate) {
    if (ts <= 0) {
        return @"";
    }
    NSDate *date = [NSDate dateWithTimeIntervalSince1970:ts];
    NSDate *ref = nowDate ?: [NSDate date];
    NSCalendar *cal = [NSCalendar currentCalendar];
    BOOL sameDay = [cal isDate:date inSameDayAsDate:ref];

    static NSDateFormatter *timeFmt;
    static NSDateFormatter *dateFmt;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        timeFmt = [[NSDateFormatter alloc] init];
        timeFmt.dateFormat = @"HH:mm";
        dateFmt = [[NSDateFormatter alloc] init];
        dateFmt.dateFormat = @"MMM d HH:mm";
    });
    return (sameDay || !showDate) ? [timeFmt stringFromDate:date] : [dateFmt stringFromDate:date];
}

static NSMutableDictionary<NSString *, NSNumber *> *GGPPMessageTimestampMap(void) {
    NSDictionary *saved = [GGPPDefaults() dictionaryForKey:@"messageTimestamps.map"];
    return saved ? [saved mutableCopy] : [NSMutableDictionary dictionary];
}

static void GGPPMessageTimestampSaveMap(NSMutableDictionary<NSString *, NSNumber *> *map) {
    if (map.count > GGPPMessageTimestampsMax) {
        NSArray<NSString *> *sorted = [map keysSortedByValueUsingComparator:^NSComparisonResult(NSNumber *a, NSNumber *b) {
            return [a compare:b];
        }];
        NSUInteger drop = map.count - GGPPMessageTimestampsMax;
        for (NSUInteger i = 0; i < drop; i++) {
            [map removeObjectForKey:sorted[i]];
        }
    }
    [GGPPDefaults() setObject:map forKey:@"messageTimestamps.map"];
    [GGPPDefaults() synchronize];
}

static void GGPPMessageTimestampsRemoveAll(void) {
    for (NSWindow *win in GGPPGeminiWindows()) {
        if (!win.contentView) {
            continue;
        }
        for (NSView *sub in [win.contentView.subviews copy]) {
            if ([sub.identifier isEqualToString:@"GGPP.Timestamp"]) {
                [sub removeFromSuperview];
            }
        }
    }
}

static void GGPPMessageTimestampsApply(GGPPPatch *patch) {
    if (!GGPPEffectiveOn(patch)) {
        GGPPMessageTimestampsRemoveAll();
        return;
    }
    NSTimeInterval now = CACurrentMediaTime();
    if (now - GGPPMessageTimestampsLastScan < 0.75) {
        return;
    }
    GGPPMessageTimestampsLastScan = now;

    BOOL showDate = GGPPBoolSetting(patch, @"showDate", YES);
    BOOL hideOwn = GGPPBoolSetting(patch, @"hideOwnMessages", NO);
    NSMutableDictionary<NSString *, NSNumber *> *map = GGPPMessageTimestampMap();
    BOOL dirty = NO;
    NSTimeInterval wallNow = [[NSDate date] timeIntervalSince1970];
    NSDate *nowDate = [NSDate date];

    for (NSWindow *win in GGPPGeminiWindows()) {
        NSView *host = win.contentView;
        if (!host) {
            continue;
        }
        NSMutableDictionary<NSString *, NSTextField *> *existing = [NSMutableDictionary dictionary];
        for (NSView *sub in [host.subviews copy]) {
            if ([sub.identifier isEqualToString:@"GGPP.Timestamp"] && [sub isKindOfClass:[NSTextField class]]) {
                NSString *tagKey = sub.toolTip ?: @"";
                if (tagKey.length && !existing[tagKey]) {
                    existing[tagKey] = (NSTextField *)sub;
                } else {
                    [sub removeFromSuperview];
                }
            }
        }

        NSMutableSet<NSString *> *liveKeys = [NSMutableSet set];
        NSArray<NSDictionary *> *msgs = GGPPTranscriptMessages(win);
        for (NSDictionary *m in msgs) {
            NSString *ident = m[@"id"];
            NSView *cell = m[@"view"];
            BOOL isUser = [m[@"isUser"] boolValue];
            if (!ident.length || !cell || !cell.superview) {
                continue;
            }
            if (!map[ident]) {
                map[ident] = @(wallNow);
                dirty = YES;
            }
            if (hideOwn && isUser) {
                continue;
            }
            NSRect cellRect = [cell convertRect:cell.bounds toView:host];
            if (NSIsEmptyRect(cellRect) || NSMaxY(cellRect) < 0 || NSMinY(cellRect) > host.bounds.size.height) {
                continue;
            }
            NSTimeInterval ts = [map[ident] doubleValue];
            NSString *formatted = GGPPFormatTimestamp(ts, showDate, nowDate);
            if (!formatted.length) {
                continue;
            }
            [liveKeys addObject:ident];
            NSAppearance *app = win.effectiveAppearance ?: NSApp.effectiveAppearance;
            BOOL dark = [[app bestMatchFromAppearancesWithNames:@[ NSAppearanceNameDarkAqua, NSAppearanceNameAqua ]]
                         isEqualToString:NSAppearanceNameDarkAqua];
            NSColor *tsColor = dark
                ? [NSColor colorWithSRGBRed:142.0 / 255.0 green:145.0 / 255.0 blue:143.0 / 255.0 alpha:1.0]
                : [NSColor colorWithSRGBRed:116.0 / 255.0 green:119.0 / 255.0 blue:117.0 / 255.0 alpha:1.0];
            NSTextField *label = existing[ident];
            if (!label) {
                label = [NSTextField labelWithString:formatted];
                label.identifier = @"GGPP.Timestamp";
                label.toolTip = ident;
                label.font = [NSFont monospacedDigitSystemFontOfSize:10 weight:NSFontWeightRegular];
                label.textColor = tsColor;
                label.drawsBackground = NO;
                label.selectable = NO;
                [host addSubview:label positioned:NSWindowAbove relativeTo:nil];
            } else {
                label.stringValue = formatted;
                label.textColor = tsColor;
            }
            [label sizeToFit];
            NSSize sz = label.frame.size;
            CGFloat y = host.isFlipped ? (NSMinY(cellRect) + 2.0) : (NSMaxY(cellRect) - sz.height - 2.0);
            CGFloat x = MAX(8.0, NSMaxX(cellRect) - sz.width - 28.0);
            label.frame = NSMakeRect(x, y, sz.width + 2.0, sz.height);
        }

        [existing enumerateKeysAndObjectsUsingBlock:^(NSString *k, NSTextField *lbl, __unused BOOL *stop) {
            if (![liveKeys containsObject:k]) {
                [lbl removeFromSuperview];
            }
        }];
    }
    if (dirty) {
        GGPPMessageTimestampSaveMap(map);
    }
}

GGPP_PATCH(GGPPMessageTimestampsPatch) {
    .key = @"messageTimestamps",
    .defaultOn = NO,
    .order = 54,
    .title = @"MessageTimestamps",
    .detail = @"Show send/receive timestamps next to transcript messages.",
    .section = @"Messages",
    .symbol = @"clock.badge",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingBool, .key = @"showDate", .defaultBool = YES },
        { .kind = GGPPSettingBool, .key = @"hideOwnMessages", .defaultBool = NO }
    ),
    .apply = GGPPMessageTimestampsApply,
};
