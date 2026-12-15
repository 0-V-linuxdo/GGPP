#import "StdPatch.h"

static const void *GGPPUserQuotesStampKey = &GGPPUserQuotesStampKey;
static NSTimeInterval GGPPUserQuotesLastScan;

NSArray<NSValue *> *GGPPUserQuoteLineRanges(NSString *text) {
    if (!text.length) {
        return @[];
    }
    NSMutableArray<NSValue *> *ranges = [NSMutableArray array];
    NSUInteger len = text.length;
    NSUInteger pos = 0;
    while (pos < len) {
        NSRange lineRange = [text lineRangeForRange:NSMakeRange(pos, 0)];
        NSString *line = [text substringWithRange:lineRange];
        NSString *trimmed = [line stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceCharacterSet]];
        if ([trimmed hasPrefix:@">"]) {
            [ranges addObject:[NSValue valueWithRange:lineRange]];
        }
        pos = NSMaxRange(lineRange);
    }
    return ranges;
}

static void GGPPUserQuotesStyleTextView(NSTextView *tv, BOOL italic) {
    if (!tv.textStorage || !tv.string.length) {
        return;
    }
    NSString *stamp = [NSString stringWithFormat:@"%lu|%d", (unsigned long)tv.string.hash, italic ? 1 : 0];
    if ([objc_getAssociatedObject(tv, GGPPUserQuotesStampKey) isEqualToString:stamp]) {
        return;
    }
    objc_setAssociatedObject(tv, GGPPUserQuotesStampKey, stamp, OBJC_ASSOCIATION_COPY_NONATOMIC);

    NSArray<NSValue *> *lines = GGPPUserQuoteLineRanges(tv.string);
    if (!lines.count) {
        return;
    }
    NSMutableParagraphStyle *para = [[NSMutableParagraphStyle alloc] init];
    para.firstLineHeadIndent = 12.0;
    para.headIndent = 12.0;

    NSTextStorage *storage = tv.textStorage;
    [storage beginEditing];
    for (NSValue *val in lines) {
        NSRange r = val.rangeValue;
        if (NSMaxRange(r) > storage.length) {
            continue;
        }
        [storage addAttribute:NSParagraphStyleAttributeName value:para range:r];
        [storage addAttribute:NSForegroundColorAttributeName value:[NSColor secondaryLabelColor] range:r];
        if (italic) {
            NSFont *cur = [storage attribute:NSFontAttributeName atIndex:r.location effectiveRange:NULL];
            if (cur) {
                NSFont *it = [[NSFontManager sharedFontManager] convertFont:cur toHaveTrait:NSItalicFontMask];
                if (it) {
                    [storage addAttribute:NSFontAttributeName value:it range:r];
                }
            }
        }
    }
    [storage endEditing];
}

static void GGPPUserQuotesApply(GGPPPatch *patch) {
    if (!GGPPEffectiveOn(patch)) {
        return;
    }
    NSTimeInterval now = CACurrentMediaTime();
    if (GGPPIsPeriodicApply() && GGPPUserQuotesLastScan > 0.0 && (now - GGPPUserQuotesLastScan) < 4.0) {
        return;
    }
    GGPPUserQuotesLastScan = now;

    BOOL italic = GGPPBoolSetting(patch, @"italic", YES);
    for (NSWindow *win in GGPPGeminiWindows()) {
        for (NSDictionary *m in GGPPTranscriptMessages(win)) {
            if (![m[@"isUser"] boolValue]) {
                continue;
            }
            NSView *cell = m[@"view"];
            if (!cell) {
                continue;
            }
            NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:cell];
            while (stack.count) {
                NSView *v = stack.lastObject;
                [stack removeLastObject];
                if ([v isKindOfClass:[NSTextView class]] && !((NSTextView *)v).isEditable) {
                    GGPPUserQuotesStyleTextView((NSTextView *)v, italic);
                }
                [stack addObjectsFromArray:v.subviews];
            }
        }
    }
}

GGPP_PATCH(GGPPUserQuotesPatch) {
    .key = @"userQuotes",
    .defaultOn = YES,
    .order = 56,
    .title = @"UserQuotes",
    .detail = @"Style \"> quoted\" lines in your own messages with indentation and italic.",
    .section = @"Messages",
    .symbol = @"text.quote",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingBool, .key = @"italic", .defaultBool = YES }
    ),
    .apply = GGPPUserQuotesApply,
};
