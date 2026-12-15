#import <Foundation/Foundation.h>
#import <AppKit/AppKit.h>
#import <assert.h>
#import "StdPatch.h"

extern NSString *GGPPExportRenderMarkdown(NSString *title, NSArray<NSDictionary *> *turns);
extern NSString *GGPPExportRenderPlainText(NSString *title, NSArray<NSDictionary *> *turns);
extern NSString *GGPPExportRenderJSON(NSString *title, NSArray<NSDictionary *> *turns);
extern NSString *GGPPExportRenderHTML(NSString *title, NSArray<NSDictionary *> *turns);
extern NSArray<NSTextCheckingResult *> *GGPPBetterLinksFindDomains(NSString *text);
extern NSArray<NSValue *> *GGPPUserQuoteLineRanges(NSString *text);
extern BOOL GGPPInputHistoryCanStepAtBoundary(NSString *text, NSRange selection, BOOL isUp, BOOL browsing);
extern BOOL GGPPSkillBlockerMatches(NSString *blockedSetting, NSString *text);
extern NSArray<NSString *> *GGPPCustomGreetingParsePhrases(NSString *raw);
extern NSInteger GGPPCustomGreetingNextIndex(NSInteger current, NSInteger count, BOOL randomOrder);
extern NSString *GGPPFormatTimestamp(NSTimeInterval ts, BOOL showDate, NSDate *nowDate);

static void test_export_chat(void) {
    NSArray<NSDictionary *> *turns = @[
        @{ @"id": @"u1", @"role": @"user", @"isUser": @YES, @"text": @"Hello <world> & \"friends\"" },
        @{ @"id": @"m1", @"role": @"model", @"isUser": @NO, @"text": @"Line 1\nLine 2 'ok'" }
    ];

    NSString *md = GGPPExportRenderMarkdown(@"Test Chat", turns);
    assert([md containsString:@"# Test Chat"]);
    assert([md containsString:@"## You"]);
    assert([md containsString:@"## Gemini"]);
    assert([md containsString:@"Hello <world> & \"friends\""]);

    NSString *txt = GGPPExportRenderPlainText(@"Test Chat", turns);
    assert([txt containsString:@"Test Chat\n========="]);
    assert([txt containsString:@"You\n\nHello"]);
    assert([txt containsString:@"Gemini\n\nLine 1\nLine 2 'ok'"]);

    NSString *jsonStr = GGPPExportRenderJSON(@"Test Chat", turns);
    NSData *jsonData = [jsonStr dataUsingEncoding:NSUTF8StringEncoding];
    NSError *err = nil;
    NSDictionary *parsed = [NSJSONSerialization JSONObjectWithData:jsonData options:0 error:&err];
    assert(err == nil && [parsed isKindOfClass:[NSDictionary class]]);
    assert([parsed[@"title"] isEqualToString:@"Test Chat"]);
    assert([parsed[@"messages"] count] == 2);
    assert([parsed[@"messages"][0][@"role"] isEqualToString:@"user"]);

    NSString *html = GGPPExportRenderHTML(@"A & <B>", turns);
    assert([html containsString:@"<title>A &amp; &lt;B&gt;</title>"]);
    assert([html containsString:@"Hello &lt;world&gt; &amp; &quot;friends&quot;"]);
    assert([html containsString:@"Line 1<br>Line 2 &#39;ok&#39;"]);
}

static void test_better_links(void) {
    NSArray<NSTextCheckingResult *> *m1 = GGPPBetterLinksFindDomains(@"Visit example.com/docs and sub.github.io today.");
    assert(m1.count == 2);
    NSArray<NSTextCheckingResult *> *m2 = GGPPBetterLinksFindDomains(@"Email me at user@example.com or https://already.org/path");
    assert(m2.count == 0);
}

static void test_user_quotes(void) {
    NSString *text = @"Intro\n> first quoted line\n  > indented quote\nNormal tail";
    NSArray<NSValue *> *ranges = GGPPUserQuoteLineRanges(text);
    assert(ranges.count == 2);
    NSString *first = [text substringWithRange:ranges[0].rangeValue];
    assert([first hasPrefix:@"> first"]);
    NSString *second = [text substringWithRange:ranges[1].rangeValue];
    assert([second containsString:@"> indented"]);
}

static void test_input_history_boundaries(void) {
    NSString *multi = @"line1\nline2";
    assert(GGPPInputHistoryCanStepAtBoundary(multi, NSMakeRange(2, 0), YES, NO) == YES);
    assert(GGPPInputHistoryCanStepAtBoundary(multi, NSMakeRange(8, 0), YES, NO) == NO);
    assert(GGPPInputHistoryCanStepAtBoundary(multi, NSMakeRange(2, 0), NO, NO) == NO);
    assert(GGPPInputHistoryCanStepAtBoundary(multi, NSMakeRange(8, 0), NO, NO) == YES);
    assert(GGPPInputHistoryCanStepAtBoundary(multi, NSMakeRange(8, 0), YES, YES) == YES);
}

static void test_skill_blocker(void) {
    NSString *blocked = @"Coding Partner, Brainstormer\nTranslator";
    assert(GGPPSkillBlockerMatches(blocked, @"coding partner") == YES);
    assert(GGPPSkillBlockerMatches(blocked, @"Translator") == YES);
    assert(GGPPSkillBlockerMatches(blocked, @"Coding") == NO);
    assert(GGPPSkillBlockerMatches(@"New chat, Send", @"New chat") == NO);
    assert(GGPPSkillBlockerMatches(@"Send", @"Send") == NO);
}

static void test_custom_greeting(void) {
    NSArray<NSString *> *phrases = GGPPCustomGreetingParsePhrases(@"Alpha | Beta \n Gamma | ");
    assert(phrases.count == 3);
    assert([phrases[0] isEqualToString:@"Alpha"]);
    assert([phrases[1] isEqualToString:@"Beta"]);
    assert([phrases[2] isEqualToString:@"Gamma"]);
    assert(GGPPCustomGreetingNextIndex(-1, 3, NO) == 0);
    assert(GGPPCustomGreetingNextIndex(0, 3, NO) == 1);
    assert(GGPPCustomGreetingNextIndex(2, 3, NO) == 0);
    NSInteger r = GGPPCustomGreetingNextIndex(1, 3, YES);
    assert(r >= 0 && r < 3 && r != 1);
}

static void test_message_timestamps(void) {
    NSDate *now = [NSDate dateWithTimeIntervalSince1970:1760000000];
    NSTimeInterval sameDayTs = 1760000000 - 600;
    NSTimeInterval oldTs = 1760000000 - 86400 * 3;
    NSString *todayStr = GGPPFormatTimestamp(sameDayTs, YES, now);
    NSString *oldStr = GGPPFormatTimestamp(oldTs, YES, now);
    NSString *oldNoDate = GGPPFormatTimestamp(oldTs, NO, now);
    assert(todayStr.length == 5 && [todayStr containsString:@":"]);
    assert(oldStr.length > 6 && [oldStr containsString:@":"]);
    assert(oldNoDate.length == 5 && [oldNoDate containsString:@":"]);
}

static void test_auto_allow(void) {
    assert(GGPPAutoAllowLooksConsentClass(@"ComputerControlConsentRowView") == YES);
    assert(GGPPAutoAllowLooksConsentClass(@"InlineConfirmationCardView") == YES);
    assert(GGPPAutoAllowLooksConsentClass(@"AgentBrowserCardView") == YES);
    assert(GGPPAutoAllowLooksConsentClass(@"PreferenceToolConsentView") == YES);
    assert(GGPPAutoAllowLooksConsentClass(@"BundledMcpConsentWindow") == YES);
    assert(GGPPAutoAllowLooksConsentClass(@"BottomAnchoredListCellView") == NO);

    assert(GGPPAutoAllowRank(@"Always allow") == 3);
    assert(GGPPAutoAllowRank(@"始终允许\n") == 3);
    assert(GGPPAutoAllowRank(@"Allow once") == 2);
    assert(GGPPAutoAllowRank(@"允许一次") == 2);
    assert(GGPPAutoAllowRank(@"Allow") == 1);
    assert(GGPPAutoAllowRank(@"允许") == 1);
    assert(GGPPAutoAllowRank(@"Don't allow") == 0);
    assert(GGPPAutoAllowSensitiveChrome(@"打开系统设置") == YES);
    assert(GGPPAutoAllowSensitiveChrome(@"Screen Recording") == YES);
    assert(GGPPAutoAllowSensitiveChrome(@"Microphone") == YES);

    NSArray<NSDictionary *> *mixed = @[
        @{ @"labels": @[@"Don't allow"], @"rank": @0 },
        @{ @"labels": @[@"Allow once"], @"rank": @2 },
        @{ @"labels": @[@"Always allow"], @"rank": @3 },
    ];
    assert(GGPPAutoAllowSelectBestIndex(mixed, YES, YES, YES, NO) == 2);
    assert(GGPPAutoAllowSelectBestIndex(mixed, NO, YES, YES, NO) == 1);

    NSArray<NSDictionary *> *onceOnly = @[
        @{ @"labels": @[@"Cancel"], @"rank": @0 },
        @{ @"labels": @[@"允许一次"], @"rank": @2 },
    ];
    assert(GGPPAutoAllowSelectBestIndex(onceOnly, YES, NO, YES, NO) == 1);

    NSArray<NSDictionary *> *allowWithCancel = @[
        @{ @"labels": @[@"取消"], @"rank": @0 },
        @{ @"labels": @[@"允许"], @"rank": @1 },
    ];
    assert(GGPPAutoAllowSelectBestIndex(allowWithCancel, YES, NO, YES, NO) == 1);
    assert(GGPPAutoAllowSelectBestIndex(allowWithCancel, YES, YES, NO, NO) == 1);

    NSArray<NSDictionary *> *standaloneAllow = @[
        @{ @"labels": @[@"Allow"], @"rank": @1 },
    ];
    assert(GGPPAutoAllowSelectBestIndex(standaloneAllow, YES, NO, NO, NO) == NSNotFound);
    assert(GGPPAutoAllowSelectBestIndex(mixed, YES, YES, YES, YES) == NSNotFound);
}

static void test_layout_reflow(void) {
    NSRect container = NSMakeRect(0, 0, 560, 240);
    NSArray<NSValue *> *stackedOk = @[
        [NSValue valueWithRect:NSMakeRect(0, 10, 520, 80)],
        [NSValue valueWithRect:NSMakeRect(0, 100, 520, 90)],
    ];
    assert(GGPPLayoutReflowHasRectAnomaly(container, stackedOk, @[ @80, @90 ]) == NO);

    NSArray<NSValue *> *overflow = @[
        [NSValue valueWithRect:NSMakeRect(0, 160, 520, 120)],
    ];
    assert(GGPPLayoutReflowHasRectAnomaly(container, overflow, @[ @120 ]) == YES);

    NSArray<NSValue *> *overlap = @[
        [NSValue valueWithRect:NSMakeRect(0, 10, 520, 90)],
        [NSValue valueWithRect:NSMakeRect(0, 70, 520, 90)],
    ];
    assert(GGPPLayoutReflowHasRectAnomaly(container, overlap, @[ @90, @90 ]) == YES);

    NSArray<NSValue *> *fitMismatch = @[
        [NSValue valueWithRect:NSMakeRect(0, 10, 520, 80)],
    ];
    assert(GGPPLayoutReflowHasRectAnomaly(container, fitMismatch, @[ @120 ]) == YES);

    NSArray<NSValue *> *rowsOk = @[
        [NSValue valueWithRect:NSMakeRect(0, 0, 620, 100)],
        [NSValue valueWithRect:NSMakeRect(0, 102, 620, 120)],
    ];
    assert(GGPPLayoutReflowHasRowOverlap(rowsOk, @[ @100, @120 ]) == NO);

    NSArray<NSValue *> *rowsOverlap = @[
        [NSValue valueWithRect:NSMakeRect(0, 0, 620, 120)],
        [NSValue valueWithRect:NSMakeRect(0, 100, 620, 120)],
    ];
    assert(GGPPLayoutReflowHasRowOverlap(rowsOverlap, @[ @120, @120 ]) == YES);

    NSArray<NSValue *> *rowsFitGrow = @[
        [NSValue valueWithRect:NSMakeRect(0, 0, 620, 90)],
    ];
    assert(GGPPLayoutReflowHasRowOverlap(rowsFitGrow, @[ @140 ]) == YES);

    NSRect adj = GGPPLayoutReflowAdjustedAttachmentBounds(NSMakeRect(0, 0, 500, 45), 450, 0, 0, 560);
    assert(adj.size.width == 500 && adj.size.height == 450);

    adj = GGPPLayoutReflowAdjustedAttachmentBounds(NSMakeRect(0, 0, 500, 45), 40, 460, 0, 560);
    assert(adj.size.height == 460);

    adj = GGPPLayoutReflowAdjustedAttachmentBounds(NSMakeRect(0, 0, 500, 45), 40, 45, 470, 560);
    assert(adj.size.height == 470);

    adj = GGPPLayoutReflowAdjustedAttachmentBounds(NSMakeRect(0, 0, 500, 100), 103, 104, 102, 560);
    assert(adj.size.height == 100);

    adj = GGPPLayoutReflowAdjustedAttachmentBounds(NSZeroRect, 240, 0, 0, 540);
    assert(adj.size.width == 540 && adj.size.height == 240);

    adj = GGPPLayoutReflowAdjustedAttachmentBounds(NSMakeRect(0, 0, 500, 45), 10, 0, 0, 540);
    assert(adj.size.height == 45);
    adj = GGPPLayoutReflowAdjustedAttachmentBounds(NSMakeRect(0, 0, 500, 45), 25000, 0, 0, 540);
    assert(adj.size.height == 45);
}

static void test_patch_registry(void) {
    GGPPLoadPatches();
    assert(GGPPPatchCount == 39);
    NSMutableSet<NSString *> *keys = [NSMutableSet set];
    for (NSUInteger i = 0; i < GGPPPatchCount; i++) {
        GGPPPatch *p = GGPPPatches[i];
        assert(p != NULL && p->key.length > 0 && p->title.length > 0);
        assert(![keys containsObject:p->key]);
        [keys addObject:p->key];
    }
    assert([keys containsObject:@"autoRetry"]);
    assert([keys containsObject:@"betterQuotes"]);
    assert([keys containsObject:@"chatStateDock"]);
    assert([keys containsObject:@"skillBlocker"]);
    assert([keys containsObject:@"messageTimestamps"]);
    assert([keys containsObject:@"betterLinks"]);
    assert([keys containsObject:@"userQuotes"]);
    assert([keys containsObject:@"autoCollapse"]);
    assert([keys containsObject:@"customGreeting"]);
    assert([keys containsObject:@"customSidebarIdentity"]);
    assert([keys containsObject:@"composerOpacity"]);
    assert([keys containsObject:@"betterSidebar"]);
    assert([keys containsObject:@"oneko"]);
    assert([keys containsObject:@"starry"]);
    assert([keys containsObject:@"hideBlueBackground"]);
    assert([keys containsObject:@"settingsFlyout"]);
    assert([keys containsObject:@"layoutReflow"]);
    for (NSString *reqOn in @[
             @"hideBlueBackground", @"settingsFlyout", @"betterSidebar", @"chatListStatus",
             @"completeToast", @"composerOpacity", @"inputHistory", @"skillBlocker",
             @"usageDisplay", @"userQuotes", @"layoutReflow"
         ]) {
        GGPPPatch *p = GGPPPatchNamed(reqOn);
        assert(p != NULL && p->defaultOn == YES);
    }
    assert(GGPPPatchNamed(@"exportChat")->defaultOn == NO);
}

int main(void) {
    @autoreleasepool {
        test_patch_registry();
        test_export_chat();
        test_better_links();
        test_user_quotes();
        test_input_history_boundaries();
        test_skill_blocker();
        test_custom_greeting();
        test_message_timestamps();
        test_auto_allow();
        test_layout_reflow();
        printf("ALL SMOKE TESTS PASSED (patches=%lu)\n", (unsigned long)GGPPPatchCount);
    }
    return 0;
}
