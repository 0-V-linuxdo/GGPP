#import "StdPatch.h"

static const void *GGPPBetterLinksStampKey = &GGPPBetterLinksStampKey;
static NSTimeInterval GGPPBetterLinksLastScan;

NSArray<NSTextCheckingResult *> *GGPPBetterLinksFindDomains(NSString *text) {
    if (!text.length) {
        return @[];
    }
    static NSRegularExpression *regex;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        NSString *tlds = @"com|org|net|io|dev|app|co|ai|gov|edu|me|xyz|gg|tv|cc|so|is|info|tech|pro|site|store|cloud|online|icu|top|be|ly|sh|to|fm|am|us|uk|ca|de|fr|es|it|nl|jp|cn|ru|br|au|in|eu";
        NSString *pat = [NSString stringWithFormat:
                         @"(?<![\\w@/:.#-])((?:www\\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+(?:%@)(?:/[^\\s<>\"'\\)\\]},，。]*)?)(?![\\w-])",
                         tlds];
        regex = [NSRegularExpression regularExpressionWithPattern:pat
                                                         options:NSRegularExpressionCaseInsensitive
                                                           error:nil];
    });
    if (!regex) {
        return @[];
    }
    return [regex matchesInString:text options:0 range:NSMakeRange(0, text.length)];
}

static NSColor *GGPPBetterLinksParseHex(NSString *hex, NSColor *fallback) {
    NSString *clean = [[hex ?: @"" stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]] lowercaseString];
    if ([clean hasPrefix:@"#"]) {
        clean = [clean substringFromIndex:1];
    }
    if (clean.length != 6) {
        return fallback;
    }
    unsigned int rgb = 0;
    NSScanner *scanner = [NSScanner scannerWithString:clean];
    if (![scanner scanHexInt:&rgb]) {
        return fallback;
    }
    return [NSColor colorWithSRGBRed:((rgb >> 16) & 0xff) / 255.0
                               green:((rgb >> 8) & 0xff) / 255.0
                                blue:(rgb & 0xff) / 255.0
                               alpha:1.0];
}

static BOOL GGPPBetterLinksIsMonospace(NSFont *font) {
    if (!font) {
        return NO;
    }
    if (font.isFixedPitch) {
        return YES;
    }
    NSString *name = font.fontName ?: @"";
    return [name localizedCaseInsensitiveContainsString:@"Mono"] ||
           [name localizedCaseInsensitiveContainsString:@"Menlo"] ||
           [name localizedCaseInsensitiveContainsString:@"Courier"];
}

static void GGPPBetterLinksProcessTextView(NSTextView *tv, NSColor *color, BOOL linkify) {
    tv.linkTextAttributes = @{
        NSForegroundColorAttributeName: color,
        NSUnderlineStyleAttributeName: @(NSUnderlineStyleSingle),
        NSCursorAttributeName: [NSCursor pointingHandCursor]
    };
    if (!linkify || !tv.textStorage || !tv.string.length) {
        return;
    }
    NSString *stamp = [NSString stringWithFormat:@"%lu|%@", (unsigned long)tv.string.hash, color.description];
    NSString *prev = objc_getAssociatedObject(tv, GGPPBetterLinksStampKey);
    if ([prev isEqualToString:stamp]) {
        return;
    }
    objc_setAssociatedObject(tv, GGPPBetterLinksStampKey, stamp, OBJC_ASSOCIATION_COPY_NONATOMIC);

    NSArray<NSTextCheckingResult *> *matches = GGPPBetterLinksFindDomains(tv.string);
    if (!matches.count) {
        return;
    }
    NSTextStorage *storage = tv.textStorage;
    [storage beginEditing];
    for (NSTextCheckingResult *m in matches) {
        if (m.numberOfRanges < 2) {
            continue;
        }
        NSRange r = [m rangeAtIndex:1];
        if (NSMaxRange(r) > storage.length) {
            continue;
        }
        if ([storage attribute:NSLinkAttributeName atIndex:r.location effectiveRange:NULL]) {
            continue;
        }
        NSFont *font = [storage attribute:NSFontAttributeName atIndex:r.location effectiveRange:NULL];
        if (GGPPBetterLinksIsMonospace(font)) {
            continue;
        }
        NSString *domain = [tv.string substringWithRange:r];
        NSURL *url = [NSURL URLWithString:[NSString stringWithFormat:@"https://%@", domain]];
        if (!url) {
            continue;
        }
        [storage addAttribute:NSLinkAttributeName value:url range:r];
        [storage addAttribute:NSForegroundColorAttributeName value:color range:r];
    }
    [storage endEditing];
}

static void GGPPBetterLinksApply(GGPPPatch *patch) {
    if (!GGPPEffectiveOn(patch)) {
        return;
    }
    NSTimeInterval now = CACurrentMediaTime();
    if (now - GGPPBetterLinksLastScan < 1.5) {
        return;
    }
    GGPPBetterLinksLastScan = now;

    NSWindow *front = GGPPFrontGeminiWindow();
    if (GGPPWindowIsGenerating(front)) {
        return;
    }
    BOOL linkify = GGPPBoolSetting(patch, @"linkifyDomains", YES);
    NSString *hex = GGPPStringSetting(patch, @"linkColor", @"#4a9eff");
    NSColor *color = GGPPBetterLinksParseHex(hex, [NSColor colorWithSRGBRed:0x4a / 255.0 green:0x9e / 255.0 blue:1.0 alpha:1.0]);

    NSArray<NSView *> *views = GGPPFindViews(^BOOL(NSView *view) {
        if (![view isKindOfClass:[NSTextView class]]) {
            return NO;
        }
        NSTextView *tv = (NSTextView *)view;
        if (tv.isEditable || GGPPViewIsInGGPPWindow(tv) || GGPPIsWebContent(tv)) {
            return NO;
        }
        NSString *cls = NSStringFromClass(tv.class);
        return [cls containsString:@"LinkAccessibleTextView"] ||
               [cls containsString:@"UnifiedMessageTextView"] ||
               [cls containsString:@"AccessibleMarkdown"] ||
               [cls containsString:@"AppKitTextInteractionView"];
    });
    for (NSView *v in views) {
        GGPPBetterLinksProcessTextView((NSTextView *)v, color, linkify);
    }
}

GGPP_PATCH(GGPPBetterLinksPatch) {
    .key = @"betterLinks",
    .defaultOn = NO,
    .order = 55,
    .title = @"BetterLinks",
    .detail = @"Color links in replies and turn bare domains (example.com) into clickable links.",
    .section = @"Messages",
    .symbol = @"link",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingBool, .key = @"linkifyDomains", .defaultBool = YES },
        { .kind = GGPPSettingString, .key = @"linkColor", .defaultString = @"#4a9eff" }
    ),
    .apply = GGPPBetterLinksApply,
};
