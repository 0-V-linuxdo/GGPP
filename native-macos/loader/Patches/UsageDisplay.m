#import "StdPatch.h"
#import <objc/message.h>

static NSString *GGPPUsageRPCSummary;
static NSString *GGPPUsageRPCDetail;
static BOOL GGPPUsageLoggedParse;

static NSInteger GGPPUsageSeenURLCount;

static BOOL GGPPUsageURLMatches(NSURL *url) {
    NSString *text = url.absoluteString ?: @"";
    return [text containsString:@"RobinService/GetUsageInfo"] ||
           [text containsString:@"GetUsageInfo"];
}

static BOOL GGPPUsageURLQuota(NSURL *url) {
    NSString *text = url.absoluteString ?: @"";
    return [text containsString:@"CheckGeminiQuota"];
}

static BOOL GGPPUsageURLInteresting(NSURL *url) {
    NSString *text = url.absoluteString ?: @"";
    if (!text.length) {
        return NO;
    }
    return [text localizedCaseInsensitiveContainsString:@"robin"] ||
           [text containsString:@"GetUsage"] ||
           [text containsString:@"UsageInfo"] ||
           [text localizedCaseInsensitiveContainsString:@"quota"];
}

static void GGPPUsageNoteURL(NSURL *url) {
    if (!GGPPUsageURLInteresting(url) || GGPPUsageSeenURLCount >= 12) {
        return;
    }
    GGPPUsageSeenURLCount += 1;
    GGPPLog(@"usageDisplay seen url=%@", url.absoluteString ?: @"");
}

static NSURL *GGPPUsageFetcherURL(id fetcher) {
    NSURL *url = nil;
    @try {
        id request = [fetcher valueForKey:@"request"];
        if ([request isKindOfClass:[NSURLRequest class]]) {
            url = [(NSURLRequest *)request URL];
        }
        if (!url) {
            url = [fetcher valueForKey:@"requestURL"];
        }
    } @catch (__unused NSException *ex) {
    }
    return url;
}

static NSString *GGPPUsageStripTitlePrefix(NSString *text) {
    NSString *out = text ?: @"";
    while ([out hasPrefix:@"Usage: "]) {
        out = [out substringFromIndex:7];
    }
    if ([out hasPrefix:@"Usage:"]) {
        out = [[out substringFromIndex:6] stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceCharacterSet]];
    }
    return out;
}

static BOOL GGPPUsageIsOwnChrome(NSString *text) {
    if (!text.length) {
        return YES;
    }
    for (NSString *needle in @[
             @"UsageDisplay",
             @"waiting for GetUsageInfo",
             @"Usage: Usage:",
             @"Usage: off",
             @"Patches…",
             @"Patches...",
             @"Input history",
             @"了解详情",
             @"tab_stop_usage_limits"
         ]) {
        if ([text containsString:needle]) {
            return YES;
        }
    }
    return NO;
}

static NSArray<NSString *> *GGPPUsagePercentsIn(NSString *text) {
    if (!text.length || ![text containsString:@"%"]) {
        return @[];
    }
    static NSRegularExpression *regex;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        regex = [NSRegularExpression regularExpressionWithPattern:@"(\\d{1,3})%"
                                                         options:0
                                                           error:nil];
    });
    if (!regex) {
        return @[];
    }
    NSMutableArray<NSString *> *found = [NSMutableArray array];
    NSArray<NSTextCheckingResult *> *matches =
        [regex matchesInString:text options:0 range:NSMakeRange(0, text.length)];
    for (NSTextCheckingResult *match in matches) {
        if (match.numberOfRanges < 2) {
            continue;
        }
        NSInteger value = [[text substringWithRange:[match rangeAtIndex:1]] integerValue];
        if (value < 0 || value > 100) {
            continue;
        }
        NSString *percent = [NSString stringWithFormat:@"%ld%%", (long)value];
        if (![found containsObject:percent]) {
            [found addObject:percent];
        }
    }
    return found;
}

static BOOL GGPPUsageTextHasHour(NSString *text) {
    return [text containsString:@"当前用量"] ||
           [text containsString:@"已使用"] ||
           [text localizedCaseInsensitiveContainsString:@"5-hour"] ||
           [text localizedCaseInsensitiveContainsString:@"5 hour"];
}

static BOOL GGPPUsageTextHasWeek(NSString *text) {
    return [text containsString:@"每周限额"] ||
           [text containsString:@"每周"] ||
           [text localizedCaseInsensitiveContainsString:@"weekly"];
}

static BOOL GGPPUsageLabelLooksMetric(NSString *label) {
    if (GGPPUsageIsOwnChrome(label) || ![label containsString:@"%"]) {
        return NO;
    }
    if (GGPPUsageTextHasHour(label) || GGPPUsageTextHasWeek(label)) {
        return YES;
    }
    return [label localizedCaseInsensitiveContainsString:@"resets"] ||
           [label containsString:@"重置"];
}

static void GGPPUsageConsiderText(NSString *text, NSString **hour, NSString **week) {
    if (!hour || !week || GGPPUsageIsOwnChrome(text)) {
        return;
    }
    NSArray<NSString *> *percents = GGPPUsagePercentsIn(text);
    if (!percents.count) {
        return;
    }
    BOOL hasHour = GGPPUsageTextHasHour(text);
    BOOL hasWeek = GGPPUsageTextHasWeek(text);
    if (hasHour && hasWeek && percents.count >= 2) {
        if (!*hour) {
            *hour = percents[0];
        }
        if (!*week) {
            *week = percents[1];
        }
        return;
    }
    if (hasHour && !*hour) {
        *hour = percents.firstObject;
    }
    if (hasWeek && !*week) {
        *week = percents.firstObject;
    }
}

static NSData *GGPPUsageUnwrapRPCData(NSData *data) {
    if (data.length < 5) {
        return data;
    }
    const uint8_t *bytes = data.bytes;
    uint32_t length = ((uint32_t)bytes[1] << 24) | ((uint32_t)bytes[2] << 16) |
                      ((uint32_t)bytes[3] << 8) | (uint32_t)bytes[4];
    if (1u + 4u + length <= data.length && length > 0 && length + 16 >= data.length) {
        NSData *payload = [data subdataWithRange:NSMakeRange(5, length)];
        if ((bytes[0] & 0x1) && payload.length >= 2) {
            const uint8_t *pb = payload.bytes;
            if (pb[0] == 0x1f && pb[1] == 0x8b) {
                GGPPLog(@"usageDisplay gzip frame, left unparsed");
                return payload;
            }
        }
        return payload;
    }
    return data;
}

static id GGPPUsageValue(id object, NSString *key) {
    if (!object || key.length == 0) {
        return nil;
    }
    id value = nil;
    @try {
        value = [object valueForKey:key];
    } @catch (__unused NSException *ex) {
        value = nil;
    }
    return value;
}

static NSArray *GGPPUsageAsArray(id value) {
    if ([value isKindOfClass:[NSArray class]]) {
        return value;
    }
    if (value) {
        return @[ value ];
    }
    return @[];
}

static BOOL GGPPUsageHasFlag(id object, NSString *key) {
    id value = GGPPUsageValue(object, key);
    if ([value isKindOfClass:[NSNumber class]]) {
        return [value boolValue];
    }
    return value != nil;
}

static NSString *GGPPUsagePoolName(id usage) {
    NSString *title = [GGPPUsageValue(usage, @"title") description];
    if (title.length) {
        if ([title localizedCaseInsensitiveContainsString:@"week"] ||
            [title containsString:@"周"]) {
            return @"Weekly";
        }
        if ([title localizedCaseInsensitiveContainsString:@"hour"] ||
            [title containsString:@"小时"] ||
            [title containsString:@"5-"] ||
            [title containsString:@"五"]) {
            return @"5-hour";
        }
        return title;
    }
    id pool = GGPPUsageValue(usage, @"budgetPoolType") ?: GGPPUsageValue(usage, @"poolType");
    NSString *desc = [pool description] ?: @"";
    if ([desc localizedCaseInsensitiveContainsString:@"WEEK"]) {
        return @"Weekly";
    }
    if ([desc localizedCaseInsensitiveContainsString:@"FIVE"] ||
        [desc localizedCaseInsensitiveContainsString:@"HOUR"]) {
        return @"5-hour";
    }
    if ([desc localizedCaseInsensitiveContainsString:@"OVERAGE"] ||
        [desc localizedCaseInsensitiveContainsString:@"CREDIT"]) {
        return @"Credits";
    }
    return nil;
}

static NSNumber *GGPPUsagePct(id usage) {
    id gxu = GGPPUsageValue(usage, @"gxu") ?: usage;
    BOOL has = GGPPUsageHasFlag(gxu, @"hasPctUsed") || GGPPUsageValue(gxu, @"pctUsed") != nil;
    if (!has && usage != gxu) {
        has = GGPPUsageHasFlag(usage, @"hasPctUsed") || GGPPUsageValue(usage, @"pctUsed") != nil;
        if (has) {
            gxu = usage;
        }
    }
    if (!has) {
        return nil;
    }
    id raw = GGPPUsageValue(gxu, @"pctUsed");
    if (![raw isKindOfClass:[NSNumber class]]) {
        return nil;
    }
    double value = [raw doubleValue];
    if (value < 0 || value > 100) {
        return nil;
    }
    if (value > 0 && value <= 1.0 && [raw description].length > 3) {
        GGPPLog(@"usageDisplay raw pctUsed=%@ not shown as percent", raw);
        return nil;
    }
    return raw;
}

static NSString *GGPPUsageReset(id usage) {
    id gxu = GGPPUsageValue(usage, @"gxu") ?: usage;
    id stamp = GGPPUsageValue(gxu, @"windowRefreshesAt") ?:
               GGPPUsageValue(usage, @"windowRefreshesAt") ?:
               GGPPUsageValue(gxu, @"windowRefreshesAtEpochSeconds");
    long long seconds = 0;
    if ([stamp isKindOfClass:[NSNumber class]]) {
        seconds = [stamp longLongValue];
    } else {
        id sec = GGPPUsageValue(stamp, @"seconds");
        if ([sec isKindOfClass:[NSNumber class]]) {
            seconds = [sec longLongValue];
        }
    }
    if (seconds <= 0) {
        return nil;
    }
    NSDate *date = [NSDate dateWithTimeIntervalSince1970:seconds];
    NSDateFormatter *fmt = [[NSDateFormatter alloc] init];
    fmt.dateStyle = NSDateFormatterShortStyle;
    fmt.timeStyle = NSDateFormatterShortStyle;
    return [fmt stringFromDate:date];
}

static NSString *GGPPUsageFormatResponse(id response) {
    if (!response) {
        return nil;
    }
    id body = GGPPUsageValue(response, @"body") ?: response;
    NSMutableArray *usages = [NSMutableArray array];
    for (NSString *key in @[ @"usageArray", @"usage", @"usages" ]) {
        NSArray *list = GGPPUsageAsArray(GGPPUsageValue(body, key));
        if (!list.count) {
            list = GGPPUsageAsArray(GGPPUsageValue(response, key));
        }
        for (id item in list) {
            if (item && ![usages containsObject:item]) {
                [usages addObject:item];
            }
        }
    }
    NSMutableArray<NSString *> *parts = [NSMutableArray array];
    NSMutableArray<NSString *> *resets = [NSMutableArray array];
    for (id usage in usages) {
        NSString *name = GGPPUsagePoolName(usage);
        NSNumber *pct = GGPPUsagePct(usage);
        id credits = GGPPUsageValue(GGPPUsageValue(usage, @"credits"), @"creditsRemaining") ?:
                     GGPPUsageValue(usage, @"creditsRemaining");
        if (pct) {
            NSString *label = name.length ? name : @"usage";
            [parts addObject:[NSString stringWithFormat:@"%@ %.0f%%", label, pct.doubleValue]];
        } else if ([credits isKindOfClass:[NSNumber class]]) {
            [parts addObject:[NSString stringWithFormat:@"%@ credits", credits]];
        }
        NSString *reset = GGPPUsageReset(usage);
        if (reset.length && name.length) {
            [resets addObject:[NSString stringWithFormat:@"%@ resets %@", name, reset]];
        }
    }
    if (!parts.count) {
        return nil;
    }
    GGPPUsageRPCDetail = [resets componentsJoinedByString:@" · "];
    return [parts componentsJoinedByString:@" · "];
}

static id GGPPUsageParseResponse(NSData *data) {
    Class cls = objc_getClass("ROBINQuotaGetUsageInfoResponse");
    if (!cls || data.length == 0) {
        return nil;
    }
    NSData *payload = GGPPUsageUnwrapRPCData(data);
    SEL sel = NSSelectorFromString(@"parseFromData:error:");
    if (![cls respondsToSelector:sel]) {
        sel = NSSelectorFromString(@"parseFromData:");
    }
    if (![cls respondsToSelector:sel]) {
        return nil;
    }
    NSError *error = nil;
    id message = nil;
    @try {
        if ([NSStringFromSelector(sel) containsString:@"error:"]) {
            message = ((id (*)(id, SEL, NSData *, NSError **))objc_msgSend)(cls, sel, payload, &error);
        } else {
            message = ((id (*)(id, SEL, NSData *))objc_msgSend)(cls, sel, payload);
        }
    } @catch (__unused NSException *ex) {
        message = nil;
    }
    if (!GGPPUsageLoggedParse) {
        GGPPUsageLoggedParse = YES;
        const uint8_t *bytes = data.bytes;
        GGPPLog(@"usageDisplay parse class=%@ bytes=%lu head=%02x%02x%02x%02x ok=%d err=%@",
                NSStringFromClass(cls),
                (unsigned long)data.length,
                data.length ? bytes[0] : 0,
                data.length > 1 ? bytes[1] : 0,
                data.length > 2 ? bytes[2] : 0,
                data.length > 3 ? bytes[3] : 0,
                message != nil,
                error);
        if (message) {
            GGPPLog(@"usageDisplay keys body=%@ usage=%@ pct=%@",
                    GGPPUsageValue(message, @"body") ? @"yes" : @"no",
                    GGPPUsageValue(message, @"usage") ?: GGPPUsageValue(message, @"usageArray"),
                    GGPPUsageFormatResponse(message));
        }
    }
    return message;
}

static void GGPPUsagePublish(NSString *summary) {
    NSString *body = GGPPUsageStripTitlePrefix(summary);
    GGPPUsageRPCSummary = body.length ? [body copy] : nil;
    if (body.length) {
        GGPPHostSetUsageTitle([NSString stringWithFormat:@"Usage: %@", body]);
        return;
    }
    GGPPHostSetUsageTitle(@"Usage: GetUsageInfo received, unparsed");
}

static void GGPPUsageCaptureData(NSData *data, NSURL *url) {
    if (!GGPPEffectiveOn(GGPPPatchNamed(@"usageDisplay"))) {
        return;
    }
    GGPPLog(@"usageDisplay rpc url=%@ bytes=%lu", url.absoluteString ?: @"", (unsigned long)data.length);
    id parsed = GGPPUsageParseResponse(data);
    NSString *summary = GGPPUsageFormatResponse(parsed);
    if (summary.length) {
        GGPPLog(@"usageDisplay parsed %@", summary);
        GGPPUsagePublish(summary);
        return;
    }
    GGPPUsagePublish(nil);
}

static void GGPPUsageCaptureQuota(NSData *data, NSURL *url) {
    if (!GGPPEffectiveOn(GGPPPatchNamed(@"usageDisplay")) || !data.length) {
        return;
    }
    id parsed = GGPPUsageParseResponse(data);
    NSString *summary = GGPPUsageFormatResponse(parsed);
    if (!summary.length) {
        return;
    }
    GGPPLog(@"usageDisplay quota parsed %@ url=%@", summary, url.absoluteString ?: @"");
    GGPPUsagePublish(summary);
}

static void GGPPUsageMaybeReceive(NSData *data, NSURL *url) {
    GGPPUsageNoteURL(url);
    if (!data.length) {
        return;
    }
    if (GGPPUsageURLMatches(url)) {
        GGPPUsageCaptureData(data, url);
        return;
    }
    if (GGPPUsageURLQuota(url)) {
        GGPPUsageCaptureQuota(data, url);
    }
}

static BOOL GGPPUsageShouldWrap(NSURL *url) {
    return GGPPUsageURLMatches(url) || GGPPUsageURLQuota(url);
}

static void GGPPUsageBeginFetch(id self, SEL _cmd, id handler) {
    NSURL *url = GGPPUsageFetcherURL(self);
    GGPPUsageNoteURL(url);
    void (^original)(NSData *, NSError *) = handler;
    void (^wrapped)(NSData *, NSError *) = ^(NSData *data, NSError *error) {
        GGPPUsageMaybeReceive(data, url);
        if (original) {
            original(data, error);
        }
    };
    GGPPCallOriginal(GGPPUsageBeginFetch, self, GGPPUsageShouldWrap(url) ? wrapped : original);
}

static void GGPPUsageBeginFetchDelegate(id self, SEL _cmd, id delegate) {
    GGPPUsageNoteURL(GGPPUsageFetcherURL(self));
    GGPPCallOriginal(GGPPUsageBeginFetchDelegate, self, delegate);
}

static void GGPPUsageBeginFetchDelegateSel(id self, SEL _cmd, id delegate, SEL sel) {
    GGPPUsageNoteURL(GGPPUsageFetcherURL(self));
    GGPPCallOriginal(GGPPUsageBeginFetchDelegateSel, self, delegate, sel);
}

static id GGPPUsageDataTask(id self, SEL _cmd, NSURLRequest *request, id handler) {
    GGPPUsageNoteURL(request.URL);
    void (^original)(NSData *, NSURLResponse *, NSError *) = handler;
    void (^wrapped)(NSData *, NSURLResponse *, NSError *) = ^(NSData *data, NSURLResponse *response, NSError *error) {
        GGPPUsageMaybeReceive(data, request.URL);
        if (original) {
            original(data, response, error);
        }
    };
    return GGPPCallOriginal(GGPPUsageDataTask, self, request, GGPPUsageShouldWrap(request.URL) ? wrapped : original);
}

static id GGPPUsageDataTaskPlain(id self, SEL _cmd, NSURLRequest *request) {
    GGPPUsageNoteURL(request.URL);
    return GGPPCallOriginal(GGPPUsageDataTaskPlain, self, request);
}

static id GGPPUsageUploadTask(id self, SEL _cmd, NSURLRequest *request, NSData *fromData, id handler) {
    GGPPUsageNoteURL(request.URL);
    void (^original)(NSData *, NSURLResponse *, NSError *) = handler;
    void (^wrapped)(NSData *, NSURLResponse *, NSError *) = ^(NSData *data, NSURLResponse *response, NSError *error) {
        GGPPUsageMaybeReceive(data, request.URL);
        if (original) {
            original(data, response, error);
        }
    };
    return GGPPCallOriginal(GGPPUsageUploadTask, self, request, fromData, GGPPUsageShouldWrap(request.URL) ? wrapped : original);
}

static id GGPPUsageDownloadTask(id self, SEL _cmd, NSURLRequest *request, id handler) {
    GGPPUsageNoteURL(request.URL);
    void (^original)(NSURL *, NSURLResponse *, NSError *) = handler;
    void (^wrapped)(NSURL *, NSURLResponse *, NSError *) = ^(NSURL *location, NSURLResponse *response, NSError *error) {
        if (GGPPUsageShouldWrap(request.URL) && location.path.length) {
            NSData *data = [NSData dataWithContentsOfURL:location];
            GGPPUsageMaybeReceive(data, request.URL);
        } else {
            GGPPUsageNoteURL(request.URL);
        }
        if (original) {
            original(location, response, error);
        }
    };
    return GGPPCallOriginal(GGPPUsageDownloadTask, self, request, GGPPUsageShouldWrap(request.URL) ? wrapped : original);
}

static NSString *GGPPUsageViewBlob(NSView *view) {
    NSMutableArray<NSString *> *parts = [NSMutableArray array];
    void (^add)(NSView *) = ^(NSView *candidate) {
        if (!candidate) {
            return;
        }
        NSString *ident = candidate.identifier ?: @"";
        if ([ident containsString:@"tab_stop_usage_limits"]) {
            return;
        }
        for (NSString *label in GGPPElementLabels(candidate)) {
            if (!label.length || GGPPUsageIsOwnChrome(label) || [parts containsObject:label]) {
                continue;
            }
            [parts addObject:label];
        }
    };
    add(view);
    for (NSView *sub in view.subviews) {
        add(sub);
    }
    add(view.superview);
    return [parts componentsJoinedByString:@" "];
}

static NSString *GGPPUsageReadout(void) {
    __block NSString *hour = nil;
    __block NSString *week = nil;
    GGPPFindViews(^BOOL(NSView *view) {
        NSWindow *window = view.window;
        NSString *title = window.title ?: @"";
        if ([title isEqualToString:@"GG++"] || [title hasPrefix:@"GG++ "]) {
            return NO;
        }
        NSString *ident = view.identifier ?: @"";
        if ([ident containsString:@"tab_stop_usage_limits"]) {
            return NO;
        }
        NSMutableArray<NSString *> *labels = [NSMutableArray array];
        for (NSString *label in GGPPElementLabels(view)) {
            if (label.length) {
                [labels addObject:label];
            }
        }
        NSString *blob = GGPPUsageViewBlob(view);
        if (blob.length) {
            [labels addObject:blob];
        }
        BOOL metric = NO;
        for (NSString *label in labels) {
            if (GGPPUsageLabelLooksMetric(label) ||
                ((GGPPUsageTextHasHour(label) || GGPPUsageTextHasWeek(label)) &&
                 [GGPPUsageViewBlob(view) containsString:@"%"])) {
                metric = YES;
            }
            GGPPUsageConsiderText(label, &hour, &week);
        }
        if (metric) {
            GGPPUsageConsiderText(blob, &hour, &week);
        }
        return NO;
    });
    NSMutableArray<NSString *> *parts = [NSMutableArray array];
    if (hour.length) {
        [parts addObject:[NSString stringWithFormat:@"5-hour %@", hour]];
    }
    if (week.length) {
        [parts addObject:[NSString stringWithFormat:@"Weekly %@", week]];
    }
    if (!parts.count) {
        return nil;
    }
    return [parts componentsJoinedByString:@" · "];
}

static NSString *GGPPUsageVerify(GGPPPatch *patch) {
    (void)patch;
    if (GGPPUsageRPCSummary.length) {
        NSMutableString *text = [NSMutableString stringWithFormat:@"rpc %@", GGPPUsageStripTitlePrefix(GGPPUsageRPCSummary)];
        if (GGPPUsageRPCDetail.length) {
            [text appendFormat:@" (%@)", GGPPUsageRPCDetail];
        }
        return text;
    }
    NSString *text = GGPPUsageReadout();
    return text.length ? [NSString stringWithFormat:@"on-screen %@", text] : @"waiting for GetUsageInfo";
}

static void GGPPUsageApply(GGPPPatch *patch) {
    static BOOL wasOff = YES;
    static NSTimeInterval last;
    if (!GGPPEffectiveOn(patch)) {
        wasOff = YES;
        last = 0;
        GGPPHostSetUsageTitle(@"Usage: off");
        return;
    }
    if (GGPPUsageRPCSummary.length) {
        wasOff = NO;
        GGPPUsagePublish(GGPPUsageRPCSummary);
        return;
    }
    NSTimeInterval now = CACurrentMediaTime();
    if (wasOff) {
        wasOff = NO;
        last = 0;
    } else if (last > 0 && now - last < 8) {
        return;
    }
    last = now;
    NSString *text = GGPPUsageStripTitlePrefix(GGPPUsageReadout());
    if (text.length) {
        GGPPLog(@"usageDisplay live %@", text);
        GGPPHostSetUsageTitle([NSString stringWithFormat:@"Usage: %@", text]);
        return;
    }
    GGPPHostSetUsageTitle(@"Usage: waiting for GetUsageInfo");
}

static void GGPPUsageInstall(void) {
    GGPPHook("GTMSessionFetcher", @selector(beginFetchWithCompletionHandler:), (IMP)GGPPUsageBeginFetch);
    GGPPHook("GTMSessionFetcher", @selector(beginFetchWithDelegate:), (IMP)GGPPUsageBeginFetchDelegate);
    GGPPHook("GTMSessionFetcher", @selector(beginFetchWithDelegate:didFinishSelector:), (IMP)GGPPUsageBeginFetchDelegateSel);
    GGPPHook("NSURLSession", @selector(dataTaskWithRequest:completionHandler:), (IMP)GGPPUsageDataTask);
    GGPPHook("NSURLSession", @selector(dataTaskWithRequest:), (IMP)GGPPUsageDataTaskPlain);
    GGPPHook("NSURLSession", @selector(uploadTaskWithRequest:fromData:completionHandler:), (IMP)GGPPUsageUploadTask);
    GGPPHook("NSURLSession", @selector(downloadTaskWithRequest:completionHandler:), (IMP)GGPPUsageDownloadTask);
}

GGPP_PATCH(GGPPUsageDisplayPatch) {
    .key = @"usageDisplay",
    .defaultOn = YES,
    .order = 40,
    .title = @"UsageDisplay",
    .detail = @"Show real GetUsageInfo in the GG++ menu. Falls back to on-screen text. Never invents percentages.",
    .section = @"Usage",
    .symbol = @"chart.pie",
    .classes = GGPPClasses(
        "_TtC96googlemac_Janus_MacApplication_Services_UsageLimitsService_Implementation_Implementation_ImplLib22UsageLimitsServiceImpl"
    ),
    .install = GGPPUsageInstall,
    .apply = GGPPUsageApply,
    .verify = GGPPUsageVerify,
};
