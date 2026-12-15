#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <QuartzCore/QuartzCore.h>
#import <WebKit/WebKit.h>

#import "StdPatch.h"

extern NSString *GGPPExportRenderMarkdown(NSString *title, NSArray<NSDictionary *> *turns);
extern NSString *GGPPExportRenderPlainText(NSString *title, NSArray<NSDictionary *> *turns);
extern NSString *GGPPExportRenderJSON(NSString *title, NSArray<NSDictionary *> *turns);
extern NSString *GGPPExportRenderHTML(NSString *title, NSArray<NSDictionary *> *turns);
extern void GGPPPhoenixQAPreviewOutline(NSView *rail, BOOL show);

static BOOL GGPPQARunning = NO;

static NSString *GGPPQADir(void) {
    NSString *p = GGPPSupportPath(@"qa-report.json");
    return [p stringByDeletingLastPathComponent];
}

static NSString *GGPPQAShotsDir(void) {
    NSString *dir = [GGPPQADir() stringByAppendingPathComponent:@"qa-shots"];
    [[NSFileManager defaultManager] createDirectoryAtPath:dir
                              withIntermediateDirectories:YES
                                               attributes:nil
                                                    error:nil];
    return dir;
}

static void GGPPAfter(double sec, dispatch_block_t block) {
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(sec * NSEC_PER_SEC)),
                   dispatch_get_main_queue(),
                   block);
}

static BOOL GGPPSaveBitmapPNG(NSBitmapImageRep *rep, NSString *path) {
    if (!rep) {
        return NO;
    }
    NSData *png = [rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
    if (!png.length) {
        return NO;
    }
    return [png writeToFile:path atomically:YES];
}

static BOOL GGPPQACaptureWindowView(NSWindow *win, NSRect rectInContent, NSString *filename) {
    if (!win || !win.contentView) {
        return NO;
    }
    NSView *view = win.contentView;
    NSRect rect = NSIsEmptyRect(rectInContent) ? view.bounds : NSIntersectionRect(rectInContent, view.bounds);
    if (rect.size.width < 4 || rect.size.height < 4) {
        return NO;
    }
    [view displayIfNeeded];
    NSBitmapImageRep *rep = [view bitmapImageRepForCachingDisplayInRect:rect];
    if (!rep) {
        return NO;
    }
    [view cacheDisplayInRect:rect toBitmapImageRep:rep];
    NSString *path = [GGPPQAShotsDir() stringByAppendingPathComponent:filename];
    return GGPPSaveBitmapPNG(rep, path);
}

static void GGPPQACaptureHostSnapshot(WKWebView *wv, NSString *filename, void (^done)(BOOL ok)) {
    if (!wv) {
        if (done) done(NO);
        return;
    }
    WKSnapshotConfiguration *cfg = [[WKSnapshotConfiguration alloc] init];
    cfg.rect = wv.bounds;
    [wv takeSnapshotWithConfiguration:cfg completionHandler:^(NSImage *img, NSError *err) {
        (void)err;
        BOOL ok = NO;
        if (img) {
            NSData *tiff = [img TIFFRepresentation];
            NSBitmapImageRep *rep = tiff ? [NSBitmapImageRep imageRepWithData:tiff] : nil;
            if (rep) {
                ok = GGPPSaveBitmapPNG(rep, [GGPPQAShotsDir() stringByAppendingPathComponent:filename]);
            }
        }
        if (done) done(ok);
    }];
}

static void GGPPQACollectAXAndViews(NSView *view, NSInteger depth, NSMutableString *out, NSInteger *count) {
    if (!view || depth > 18 || *count > 800) {
        return;
    }
    *count += 1;
    NSMutableString *indent = [NSMutableString string];
    for (NSInteger i = 0; i < depth; i++) {
        [indent appendString:@"  "];
    }
    NSRect winRect = view.window ? [view convertRect:view.bounds toView:nil] : view.frame;
    NSString *ident = [view respondsToSelector:@selector(accessibilityIdentifier)]
        ? ([view accessibilityIdentifier] ?: @"")
        : @"";
    NSString *label = [view respondsToSelector:@selector(accessibilityLabel)]
        ? ([view accessibilityLabel] ?: @"")
        : @"";
    NSString *title = [view respondsToSelector:@selector(title)]
        ? ([(id)view title] ?: @"")
        : @"";
    NSString *str = @"";
    if ([view isKindOfClass:[NSTextField class]]) {
        str = [(NSTextField *)view stringValue] ?: @"";
    } else if ([view isKindOfClass:[NSTextView class]]) {
        str = [(NSTextView *)view string] ?: @"";
    }
    if (str.length > 50) {
        str = [[str substringToIndex:50] stringByAppendingString:@"..."];
    }
    if (view.hidden || view.alphaValue < 0.99 || ident.length || label.length || title.length || str.length || depth <= 4) {
        [out appendFormat:@"%@%@ frame=%@ hid=%d a=%.2f lay=%d%s%s%s%s\n",
         indent,
         NSStringFromClass(view.class),
         NSStringFromRect(winRect),
         view.hidden ? 1 : 0,
         view.alphaValue,
         view.layer ? 1 : 0,
         ident.length ? [[NSString stringWithFormat:@" id=%@", ident] UTF8String] : "",
         label.length ? [[NSString stringWithFormat:@" lbl=%@", label] UTF8String] : "",
         title.length ? [[NSString stringWithFormat:@" ttl=%@", title] UTF8String] : "",
         str.length ? [[NSString stringWithFormat:@" txt=%@", str] UTF8String] : ""];
    }
    for (NSView *sub in view.subviews) {
        GGPPQACollectAXAndViews(sub, depth + 1, out, count);
    }
}

static NSView *GGPPQAFindViewDirect(NSView *root, BOOL (^match)(NSView *v)) {
    if (!root) return nil;
    if (match(root)) return root;
    for (NSView *sub in root.subviews) {
        NSView *hit = GGPPQAFindViewDirect(sub, match);
        if (hit) return hit;
    }
    return nil;
}

static NSView *GGPPQAFindMicView(NSWindow *win) {
    return GGPPQAFindViewDirect(win.contentView, ^BOOL(NSView *v) {
        NSString *ident = [v respondsToSelector:@selector(accessibilityIdentifier)] ? ([v accessibilityIdentifier] ?: @"") : @"";
        NSString *lbl = [v respondsToSelector:@selector(accessibilityLabel)] ? ([v accessibilityLabel] ?: @"") : @"";
        if ([ident containsString:@"mic_button"] || [ident isEqualToString:@"tab_stop_mic_button"]) {
            return YES;
        }
        if ([lbl isEqualToString:@"Dictate"] || [lbl isEqualToString:@"Stop dictation"] ||
            [lbl containsString:@"Microphone"] || [lbl containsString:@"听写"]) {
            return v.bounds.size.width <= 52 && v.bounds.size.height <= 52;
        }
        return NO;
    });
}

static void GGPPQAWalkLayers(CALayer *layer,
                             CALayer *rootLayer,
                             CGRect targetRootRect,
                             NSInteger depth,
                             NSMutableString *dump,
                             NSInteger *visibleGlyphCount) {
    if (!layer || depth > 40) {
        return;
    }
    if ([layer.name isEqualToString:@"GGPP.NoDictationCover"]) {
        return;
    }
    CGRect r = [layer convertRect:layer.bounds toLayer:rootLayer];
    if (CGRectIntersectsRect(r, targetRootRect)) {
        NSString *cls = NSStringFromClass(layer.class);
        NSString *nm = layer.name ?: @"";
        CGFloat bgAlpha = layer.backgroundColor ? CGColorGetAlpha(layer.backgroundColor) : 0.0;
        BOOL isWrapper = ([cls isEqualToString:@"NSViewBackingLayer"] && layer.contents == nil && bgAlpha < 0.02) ||
                         [nm containsString:@"FocusRing"] ||
                         [nm containsString:@"StaticTooltip"];
        BOOL drawnVisible = !layer.hidden && layer.opacity > 0.01 && !isWrapper &&
            (layer.contents != nil ||
             bgAlpha >= 0.02 ||
             [cls containsString:@"CGDrawingLayer"] ||
             [cls containsString:@"Shape"] ||
             [cls containsString:@"Image"] ||
             [cls containsString:@"Text"]);
        BOOL isLeafSized = (r.size.width >= 6 && r.size.height >= 6 && r.size.width <= 44 && r.size.height <= 44);
        BOOL isRootSelf = (layer == rootLayer);
        if (!isRootSelf && drawnVisible && isLeafSized && !GGPPLayerMatchesMarkedMicGlyph(layer)) {
            if (visibleGlyphCount) *visibleGlyphCount += 1;
        }
        if (dump) {
            id contents = layer.contents;
            NSString *cDesc = contents ? NSStringFromClass([contents class]) : @"-";
            [dump appendFormat:@"  [%ld] %@ rootRect=%@ hid=%d op=%.2f marked=%d contents=%@ bg=%.2f name=%@\n",
             (long)depth,
             cls,
             NSStringFromRect(NSRectFromCGRect(r)),
             layer.hidden ? 1 : 0,
             layer.opacity,
             GGPPLayerMatchesMarkedMicGlyph(layer) ? 1 : 0,
             cDesc,
             bgAlpha,
             nm.length ? nm : @"-"];
        }
    }
    for (CALayer *sub in layer.sublayers) {
        GGPPQAWalkLayers(sub, rootLayer, targetRootRect, depth + 1, dump, visibleGlyphCount);
    }
}

static BOOL GGPPQAClickViewCenter(NSWindow *win, NSView *target) {
    if (!win || !target) return NO;
    NSRect wr = [target convertRect:target.bounds toView:nil];
    NSPoint pt = NSMakePoint(NSMidX(wr), NSMidY(wr));
    NSEvent *down = [NSEvent mouseEventWithType:NSEventTypeLeftMouseDown
                                       location:pt
                                  modifierFlags:0
                                      timestamp:CACurrentMediaTime()
                                   windowNumber:win.windowNumber
                                        context:nil
                                    eventNumber:0
                                     clickCount:1
                                       pressure:1.0];
    NSEvent *up = [NSEvent mouseEventWithType:NSEventTypeLeftMouseUp
                                     location:pt
                                modifierFlags:0
                                    timestamp:CACurrentMediaTime() + 0.02
                                 windowNumber:win.windowNumber
                                      context:nil
                                  eventNumber:0
                                   clickCount:1
                                     pressure:0.0];
    [NSApp postEvent:up atStart:YES];
    [NSApp sendEvent:down];
    return YES;
}

static id GGPPQAFindAXIdentRecursive(id el, NSInteger depth, NSString *prefix) {
    if (!el || depth > 6) return nil;
    @try {
        if ([el respondsToSelector:@selector(accessibilityIdentifier)]) {
            NSString *axId = [el accessibilityIdentifier] ?: @"";
            if ([axId hasPrefix:prefix]) return el;
        }
        if ([el respondsToSelector:@selector(accessibilityChildren)]) {
            for (id c in [el accessibilityChildren]) {
                id hit = GGPPQAFindAXIdentRecursive(c, depth + 1, prefix);
                if (hit) return hit;
            }
        }
    } @catch (__unused NSException *ex) {
    }
    if ([el isKindOfClass:[NSView class]]) {
        for (NSView *sub in ((NSView *)el).subviews) {
            id hit = GGPPQAFindAXIdentRecursive(sub, depth + 1, prefix);
            if (hit) return hit;
        }
    }
    return nil;
}

static void GGPPQACollectAXStrings(id el, NSInteger depth, NSMutableArray<NSString *> *idents, NSMutableArray<NSString *> *labels) {
    if (!el || depth > 6) return;
    @try {
        if ([el respondsToSelector:@selector(accessibilityIdentifier)]) {
            NSString *axId = [el accessibilityIdentifier];
            if (axId.length) [idents addObject:axId];
        }
        for (NSString *l in GGPPElementLabels(el)) {
            if (l.length) [labels addObject:l];
        }
        if ([el respondsToSelector:@selector(accessibilityChildren)]) {
            for (id c in [el accessibilityChildren]) {
                GGPPQACollectAXStrings(c, depth + 1, idents, labels);
            }
        }
    } @catch (__unused NSException *ex) {
    }
    if ([el isKindOfClass:[NSView class]]) {
        for (NSView *sub in ((NSView *)el).subviews) {
            GGPPQACollectAXStrings(sub, depth + 1, idents, labels);
        }
    }
}

static BOOL GGPPQAClickSidebarChat(NSWindow *win, NSMutableString *treeDump, NSInteger skipConvs) {
    if (!win.contentView) return NO;
    @try {
        NSView *outline = GGPPQAFindViewDirect(win.contentView, ^BOOL(NSView *v) {
            return [v isKindOfClass:[NSOutlineView class]];
        });
        if (!outline) {
            [treeDump appendString:@"sidebar outline not found\n"];
            return NO;
        }
        NSMutableArray<NSView *> *rowViews = [NSMutableArray array];
        for (NSView *sub in outline.subviews) {
            if ([sub isKindOfClass:[NSTableRowView class]]) {
                [rowViews addObject:sub];
            }
        }
        [treeDump appendFormat:@"outline NSTableRowView count=%lu\n", (unsigned long)rowViews.count];
        NSInteger seenConvs = 0;
        for (NSUInteger i = 0; i < rowViews.count; i++) {
            NSView *rv = rowViews[i];
            NSRect r = [rv convertRect:rv.bounds toView:win.contentView];
            if (r.size.height < 18 || r.size.height > 72) continue;
            NSMutableArray<NSString *> *idents = [NSMutableArray array];
            NSMutableArray<NSString *> *labels = [NSMutableArray array];
            GGPPQACollectAXStrings(rv, 0, idents, labels);
            BOOL isConv = NO;
            for (NSString *axId in idents) {
                if ([axId hasPrefix:@"sidebar.conversation."]) {
                    isConv = YES;
                    break;
                }
            }
            NSString *joined = [labels componentsJoinedByString:@" "].lowercaseString;
            if (!isConv && ([joined containsString:@"counting"] || [joined containsString:@"voidpp"])) {
                isConv = YES;
            }
            if (isConv && ([joined containsString:@"pinned"] ||
                           [joined containsString:@"needs attention"] ||
                           [joined containsString:@"generating"] ||
                           [joined containsString:@"running"])) {
                continue;
            }
            if (isConv) {
                if (seenConvs < skipConvs) {
                    seenConvs += 1;
                    continue;
                }
                seenConvs += 1;
                NSView *table = rv.superview;
                while (table && ![table isKindOfClass:[NSTableView class]]) {
                    table = table.superview;
                }
                if ([table isKindOfClass:[NSTableView class]]) {
                    NSInteger idx = [(NSTableView *)table rowForView:rv];
                    if (idx >= 0) {
                        [(NSTableView *)table scrollRowToVisible:idx];
                    }
                }
                id axConv = GGPPQAFindAXIdentRecursive(rv, 0, @"sidebar.conversation.");
                BOOL pressed = NO;
                @try {
                    if (axConv && [axConv respondsToSelector:@selector(accessibilityPerformPress)]) {
                        pressed = [axConv accessibilityPerformPress];
                    }
                } @catch (__unused NSException *ex) {
                    pressed = NO;
                }
                [treeDump appendFormat:@"clicking chat row[%lu] idents=%@ labels=%@ axPressed=%d\n",
                 (unsigned long)i,
                 [idents componentsJoinedByString:@","],
                 [labels componentsJoinedByString:@"|"],
                 pressed ? 1 : 0];
                if (!pressed) {
                    GGPPQAClickViewCenter(win, rv);
                }
                return YES;
            }
        }
    } @catch (NSException *ex) {
        [treeDump appendFormat:@"sidebar click exception=%@\n", ex];
    }
    return NO;
}

static NSDictionary *GGPPQASnapshotDefaults(void) {
    CFStringRef domain = CFSTR("local.ggpp.patches");
    CFPreferencesAppSynchronize(domain);
    CFArrayRef keyList = CFPreferencesCopyKeyList(domain, kCFPreferencesCurrentUser, kCFPreferencesAnyHost);
    NSMutableDictionary *snap = [NSMutableDictionary dictionary];
    if (keyList) {
        for (id keyObj in (__bridge NSArray *)keyList) {
            if (![keyObj isKindOfClass:[NSString class]]) continue;
            CFPropertyListRef val = CFPreferencesCopyAppValue((__bridge CFStringRef)keyObj, domain);
            if (val) {
                snap[keyObj] = (__bridge_transfer id)val;
            }
        }
        CFRelease(keyList);
    }
    NSMutableDictionary *savedPatches = [NSMutableDictionary dictionary];
    for (NSUInteger i = 0; i < GGPPPatchCount; i++) {
        GGPPPatch *p = GGPPPatches[i];
        if (p && p->key.length) {
            savedPatches[p->key] = @(p->on ? YES : NO);
        }
    }
    return @{ @"defaults": snap, @"patchOn": savedPatches };
}

static void GGPPQARestoreDefaults(NSDictionary *snap) {
    CFStringRef domain = CFSTR("local.ggpp.patches");
    NSDictionary *defs = snap[@"defaults"];
    NSDictionary *patchOn = snap[@"patchOn"];
    CFArrayRef currKeys = CFPreferencesCopyKeyList(domain, kCFPreferencesCurrentUser, kCFPreferencesAnyHost);
    if (currKeys) {
        for (id keyObj in (__bridge NSArray *)currKeys) {
            if (![keyObj isKindOfClass:[NSString class]]) continue;
            if ([defs objectForKey:keyObj] == nil) {
                CFPreferencesSetAppValue((__bridge CFStringRef)keyObj, NULL, domain);
            }
        }
        CFRelease(currKeys);
    }
    for (NSString *k in defs) {
        CFPreferencesSetAppValue((__bridge CFStringRef)k, (__bridge CFPropertyListRef)defs[k], domain);
    }
    CFPreferencesAppSynchronize(domain);
    [GGPPDefaults() synchronize];
    for (NSUInteger i = 0; i < GGPPPatchCount; i++) {
        GGPPPatch *p = GGPPPatches[i];
        if (!p || !p->key.length) continue;
        NSNumber *saved = patchOn[p->key];
        BOOL on = saved ? saved.boolValue : GGPPSavedOn(p);
        GGPPSetPatch(p, on, NO);
    }
    GGPPApplyPatches();
    GGPPChromeScan();
    GGPPApplyHides();
}

static NSString *GGPPQARunCheck(GGPPPatch *patch, NSMutableDictionary *results, NSWindow *win) {
    (void)results;
    (void)win;
    return patch->verify ? (patch->verify(patch) ?: @"") : @"";
}

static void GGPPQAEvaluateNonTranscriptPatches(NSWindow *win,
                                               NSMutableDictionary *results,
                                               NSMutableString *treeDump) {
    NSTextView *composer = GGPPFindComposerTextView(win);
    NSView *micView = GGPPQAFindMicView(win);
    [treeDump appendFormat:@"\n=== COMPOSER & MIC DIAGNOSTICS ===\ncomposer=%@ mic=%@ taskMode=%d hasTranscript=%d\n",
     composer ? NSStringFromClass(composer.class) : @"(nil)",
     micView ? NSStringFromClass(micView.class) : @"(nil)",
     GGPPWindowIsTaskMode(win) ? 1 : 0,
     GGPPWindowHasTranscript(win) ? 1 : 0];

    if (micView && win.contentView.layer) {
        NSRect micRect = [micView convertRect:micView.bounds toView:win.contentView];
        CGRect target = NSRectToCGRect(NSInsetRect(micRect, -8, -8));
        GGPPPatch *nd = GGPPPatchNamed(@"noDictation");
        if (nd) {
            GGPPSetPatch(nd, YES, NO);
            GGPPChromeForceScan();
            GGPPBeginWorkBudget();
            GGPPApplyHides();
            NSInteger visGlyphsOn = 0;
            NSMutableString *onLayers = [NSMutableString string];
            GGPPQAWalkLayers(win.contentView.layer, win.contentView.layer, target, 0, onLayers, &visGlyphsOn);
            NSRect cropRect = NSInsetRect(micRect, -60, -24);
            GGPPQACaptureWindowView(win, cropRect, @"mic_on.png");

            GGPPSetPatch(nd, NO, NO);
            GGPPBeginWorkBudget();
            GGPPChromeRestoreDictation();
            GGPPApplyHides();
            NSInteger visGlyphsOff = 0;
            NSMutableString *offLayers = [NSMutableString string];
            GGPPQAWalkLayers(win.contentView.layer, win.contentView.layer, target, 0, offLayers, &visGlyphsOff);
            GGPPQACaptureWindowView(win, cropRect, @"mic_off.png");

            [treeDump appendFormat:@"--- Mic layers with NoDictation=ON (unmarked visible leaf layers=%ld) ---\n%@",
             (long)visGlyphsOn, onLayers];
            [treeDump appendFormat:@"--- Mic layers with NoDictation=OFF (unmarked visible leaf layers=%ld) ---\n%@",
             (long)visGlyphsOff, offLayers];

            NSString *ndVerify = nd->verify ? (nd->verify(nd) ?: @"") : @"";
            BOOL pass = (visGlyphsOn == 0);
            results[@"noDictation"] = @{
                @"pass": @(pass),
                @"verify": ndVerify,
                @"detail": [NSString stringWithFormat:@"micRect=%@ visGlyphsOn=%ld visGlyphsOff=%ld",
                            NSStringFromRect(micRect), (long)visGlyphsOn, (long)visGlyphsOff]
            };
            GGPPSetPatch(nd, YES, NO);
            GGPPChromeForceScan();
        }
    } else if (GGPPPatchNamed(@"noDictation")) {
        GGPPPatch *nd = GGPPPatchNamed(@"noDictation");
        GGPPSetPatch(nd, YES, NO);
        GGPPChromeScan();
        results[@"noDictation"] = @{
            @"pass": @NO,
            @"verify": nd->verify ? (nd->verify(nd) ?: @"") : @"",
            @"detail": @"micView not found in front Gemini window"
        };
    }

    // Test every non-transcript patch cleanly with temporary activation
    NSArray<NSString *> *homeKeys = @[
        @"preferTask", @"modelLock", @"betterModeSelect", @"noStarters", @"cleaner",
        @"hideBlueBackground", @"settingsFlyout",
        @"skillBlocker", @"composerOpacity", @"customGreeting", @"noSidebarIdentity",
        @"customSidebarIdentity", @"streamerMode", @"betterSidebar", @"incognito",
        @"usageDisplay", @"customInstructions", @"inputHistory", @"betterQueue",
        @"recentTopics", @"chatListStatus", @"chatStateDock", @"autoAllow",
        @"oneko", @"starry", @"completeToast", @"responseNotification"
    ];

    NSString *origText = composer ? [composer.string copy] : @"";
    for (NSString *key in homeKeys) {
        GGPPPatch *p = GGPPPatchNamed(key);
        if (!p) continue;
        GGPPSetPatch(p, YES, NO);
        if ([key isEqualToString:@"customGreeting"]) {
            GGPPSetStringSetting(p, @"text", @"QA Custom Greeting");
        } else if ([key isEqualToString:@"customSidebarIdentity"]) {
            GGPPSetStringSetting(p, @"name", @"QA User");
        } else if ([key isEqualToString:@"customInstructions"]) {
            GGPPSetStringSetting(p, @"prompt", @"QA prompt prefix");
        } else if ([key isEqualToString:@"skillBlocker"]) {
            GGPPSetStringSetting(p, @"blocked", @"nonexistent-qa-skill");
        }
        if (p->apply) p->apply(p);
    }
    GGPPBeginWorkBudget();
    GGPPChromeScan();
    GGPPBeginWorkBudget();
    GGPPApplyHides();

    for (NSString *key in homeKeys) {
        GGPPPatch *p = GGPPPatchNamed(key);
        if (!p) continue;
        NSString *v = p->verify ? (p->verify(p) ?: @"") : @"";
        BOOL pass = YES;
        NSMutableString *detail = [NSMutableString stringWithFormat:@"verify=%@", v];

        if ([key isEqualToString:@"preferTask"]) {
            pass = GGPPPreferTaskIsSettled() || GGPPWindowIsTaskMode(win) || [v hasPrefix:@"active"] || [v hasPrefix:@"ready"];
            [detail appendFormat:@" settled=%d taskMode=%d needsSwitch=%d",
             GGPPPreferTaskIsSettled() ? 1 : 0, GGPPWindowIsTaskMode(win) ? 1 : 0, GGPPPreferTaskHomeNeedsSwitch() ? 1 : 0];
        } else if ([key isEqualToString:@"modelLock"]) {
            NSView *mv = GGPPModelView(win);
            pass = (mv != nil);
            [detail appendFormat:@" modelView=%@", mv ? NSStringFromClass(mv.class) : @"(nil)"];
        } else if ([key isEqualToString:@"betterModeSelect"]) {
            NSView *mv = GGPPModelView(win);
            pass = (mv != nil) || [v hasPrefix:@"ready"] || [v hasPrefix:@"active"];
            [detail appendFormat:@" modelView=%@", mv ? NSStringFromClass(mv.class) : @"(nil)"];
        } else if ([key isEqualToString:@"hideBlueBackground"]) {
            pass = [v hasPrefix:@"hidden "] || (GGPPWindowHasTranscript(win) && [v hasPrefix:@"clean"]);
        } else if ([key isEqualToString:@"settingsFlyout"]) {
            NSMenu *flyout = GGPPBuildSettingsFlyoutMenu();
            NSMenu *appMenu = nil;
            NSMenu *mainMenu = NSApp.mainMenu;
            for (NSMenuItem *mi in mainMenu.itemArray) {
                NSString *t = mi.title ?: @"";
                NSString *st = mi.submenu.title ?: @"";
                if ([t isEqualToString:@"Gemini"] || [t hasPrefix:@"Gemini"] ||
                    [st isEqualToString:@"Gemini"] || [st hasPrefix:@"Gemini"]) {
                    appMenu = mi.submenu;
                    break;
                }
            }
            if (!appMenu && mainMenu.numberOfItems > 0) {
                appMenu = mainMenu.itemArray[0].submenu;
            }
            NSString *menuCls = appMenu ? NSStringFromClass(appMenu.class) : @"nil";
            id del = appMenu ? appMenu.delegate : nil;
            NSString *delCls = del ? NSStringFromClass([del class]) : @"nil";
            BOOL hasDelNeedsUpdate = del && [del respondsToSelector:@selector(menuNeedsUpdate:)];
            BOOL delegateFirstOpenOk = NO;
            BOOL updateOk = NO;
            if (appMenu) {
                for (NSMenuItem *mi in [appMenu.itemArray copy]) {
                    BOOL isPatches = (mi.action == NSSelectorFromString(@"showWindow")) ||
                                     [mi.title isEqualToString:@"Patches…"] ||
                                     [mi.title isEqualToString:@"Patches"];
                    BOOL isQuick = [mi.representedObject isKindOfClass:[NSString class]] &&
                                   [(NSString *)mi.representedObject isEqualToString:@"GGPP.QuickJump"];
                    if (isPatches || isQuick) {
                        [appMenu removeItem:mi];
                    }
                }
                if (hasDelNeedsUpdate) {
                    [(id<NSMenuDelegate>)del menuNeedsUpdate:appMenu];
                    NSInteger pIdx = -1;
                    NSInteger qIdx = -1;
                    NSInteger idx = 0;
                    for (NSMenuItem *mi in appMenu.itemArray) {
                        if (pIdx < 0 && (mi.action == NSSelectorFromString(@"showWindow") ||
                                         [mi.title isEqualToString:@"Patches…"])) {
                            pIdx = idx;
                        }
                        if (qIdx < 0 &&
                            [mi.representedObject isKindOfClass:[NSString class]] &&
                            [(NSString *)mi.representedObject isEqualToString:@"GGPP.QuickJump"] &&
                            mi.submenu.numberOfItems >= 3) {
                            qIdx = idx;
                        }
                        idx += 1;
                    }
                    delegateFirstOpenOk = (pIdx >= 0 && qIdx == pIdx + 1);
                }
                [appMenu update];
                NSInteger pIdx = -1;
                NSInteger qIdx = -1;
                NSInteger idx = 0;
                for (NSMenuItem *mi in appMenu.itemArray) {
                    if (pIdx < 0 && (mi.action == NSSelectorFromString(@"showWindow") ||
                                     [mi.title isEqualToString:@"Patches…"])) {
                        pIdx = idx;
                    }
                    if (qIdx < 0 &&
                        [mi.representedObject isKindOfClass:[NSString class]] &&
                        [(NSString *)mi.representedObject isEqualToString:@"GGPP.QuickJump"] &&
                        mi.submenu.numberOfItems >= 3) {
                        qIdx = idx;
                    }
                    idx += 1;
                }
                updateOk = (pIdx >= 0 && qIdx == pIdx + 1);
            }
            pass = flyout && flyout.numberOfItems >= 3 && (hasDelNeedsUpdate ? delegateFirstOpenOk : YES) && updateOk;
            [detail appendFormat:@" items=%ld menuCls=%@ delCls=%@ delFirstOpen=%d updateOk=%d",
             (long)(flyout ? flyout.numberOfItems : 0),
             menuCls,
             delCls,
             delegateFirstOpenOk ? 1 : 0,
             updateOk ? 1 : 0];
        } else if ([key isEqualToString:@"completeToast"]) {
            GGPPShowFloatingToast(@"QA Toast", @"Live verification", 0.25, NO, nil);
            pass = YES;
            GGPPHideFloatingToast();
        } else if ([key isEqualToString:@"customInstructions"]) {
            if (composer) {
                BOOL setOk = GGPPSetComposerText(composer, @"QA check");
                [detail appendFormat:@" setComposerOk=%d", setOk ? 1 : 0];
                GGPPSetComposerText(composer, origText ?: @"");
                pass = setOk && p->install != NULL && [v hasPrefix:@"ready"];
            }
        } else if ([key isEqualToString:@"oneko"]) {
            BOOL hasCat = NO;
            for (NSWindow *aw in NSApp.windows) {
                if (([aw.accessibilityIdentifier isEqualToString:@"ggpp_oneko_panel"] ||
                     [aw.title isEqualToString:@"GG++ Oneko"]) &&
                    aw.visible) {
                    hasCat = YES;
                }
            }
            pass = (p->apply != NULL) && hasCat;
            [detail appendFormat:@" catPanel=%d active=%d", hasCat ? 1 : 0, [NSApp isActive] ? 1 : 0];
        } else if ([key isEqualToString:@"betterSidebar"]) {
            NSInteger sidebarScrolls = 0;
            NSInteger slimScrolls = 0;
            NSInteger overlayScrolls = 0;
            CGFloat maxW = 0.0;
            CGFloat maxInsetDelta = 0.0;
            if (win.contentView) {
                NSMutableArray<NSView *> *sStack = [NSMutableArray arrayWithObject:win.contentView];
                NSInteger visits = 0;
                while (sStack.count && visits < 1200) {
                    NSView *svCand = sStack.lastObject;
                    [sStack removeLastObject];
                    visits += 1;
                    if (!svCand || svCand.hidden || [svCand.identifier hasPrefix:@"GGPP."] || GGPPIsWebContent(svCand)) {
                        continue;
                    }
                    NSRect r = [svCand convertRect:svCand.bounds toView:nil];
                    if (svCand != win.contentView && NSMinX(r) > 420.0) {
                        continue;
                    }
                    if ([svCand isKindOfClass:[NSScrollView class]]) {
                        NSScrollView *sv = (NSScrollView *)svCand;
                        if (sv.hasVerticalScroller &&
                            ![sv.documentView isKindOfClass:[NSTextView class]] &&
                            NSMinX(r) <= 48.0 &&
                            sv.bounds.size.width >= 120.0 &&
                            sv.bounds.size.width <= 420.0 &&
                            sv.bounds.size.width < win.frame.size.width * 0.45 &&
                            sv.bounds.size.height >= 200.0) {
                            sidebarScrolls += 1;
                            if ([NSStringFromClass(sv.verticalScroller.class) isEqualToString:@"GGPPSlimSidebarScroller"]) {
                                slimScrolls += 1;
                            }
                            if (sv.scrollerStyle == NSScrollerStyleOverlay) {
                                overlayScrolls += 1;
                            }
                            maxW = MAX(maxW, sv.verticalScroller.frame.size.width);
                            maxInsetDelta = MAX(maxInsetDelta, fabs(sv.bounds.size.width - sv.contentView.frame.size.width));
                        }
                    }
                    [sStack addObjectsFromArray:svCand.subviews];
                }
            }
            pass = (sidebarScrolls == 0) || (slimScrolls == sidebarScrolls && overlayScrolls == sidebarScrolls && maxW <= 9.0 && maxInsetDelta < 1.0);
            [detail appendFormat:@" sidebarScrolls=%ld slim=%ld overlay=%ld maxW=%.1f maxInsetDelta=%.1f",
             (long)sidebarScrolls, (long)slimScrolls, (long)overlayScrolls, maxW, maxInsetDelta];
        } else if ([key isEqualToString:@"autoAllow"]) {
            NSArray<NSDictionary *> *cands = @[
                @{ @"labels": @[@"Don't allow"], @"rank": @0 },
                @{ @"labels": @[@"Allow once"], @"rank": @2 },
                @{ @"labels": @[@"Always allow"], @"rank": @3 }
            ];
            NSArray<NSDictionary *> *onceOnly = @[
                @{ @"labels": @[@"Not now"], @"rank": @0 },
                @{ @"labels": @[@"允许一次"], @"rank": @2 }
            ];
            NSArray<NSDictionary *> *allowCard = @[
                @{ @"labels": @[@"Cancel"], @"rank": @0 },
                @{ @"labels": @[@"Allow"], @"rank": @1 }
            ];
            BOOL okAlways = (GGPPAutoAllowSelectBestIndex(cands, YES, YES, YES, NO) == 2);
            BOOL okNoAlways = (GGPPAutoAllowSelectBestIndex(cands, NO, YES, YES, NO) == 1);
            BOOL okFallbackOnce = (GGPPAutoAllowSelectBestIndex(onceOnly, YES, YES, YES, NO) == 1);
            BOOL okFallbackAllow = (GGPPAutoAllowSelectBestIndex(allowCard, YES, YES, YES, NO) == 1);
            BOOL okRejectStandalone = (GGPPAutoAllowSelectBestIndex(@[@{ @"labels": @[@"Allow"], @"rank": @1 }], YES, NO, NO, NO) == NSNotFound);
            BOOL okRejectSensitive = (GGPPAutoAllowSelectBestIndex(cands, YES, YES, YES, YES) == NSNotFound);
            BOOL okVerify = (v.length > 0 && ![v containsString:@"failed"] && ![v containsString:@"unavailable"]);
            pass = okVerify && okAlways && okNoAlways && okFallbackOnce && okFallbackAllow && okRejectStandalone && okRejectSensitive;
            [detail appendFormat:@" always=%d noAlways=%d once=%d allow=%d standaloneRej=%d tccRej=%d",
             okAlways, okNoAlways, okFallbackOnce, okFallbackAllow, okRejectStandalone, okRejectSensitive];
        } else {
            pass = ![v containsString:@"failed"] && ![v containsString:@"unavailable"];
        }
        if (p->unavailable) {
            pass = NO;
            [detail appendString:@" unavailable=1"];
        }
        (void)GGPPQARunCheck(p, results, win);
        results[key] = @{ @"pass": @(pass), @"verify": v, @"detail": detail };
    }
    // Restore default-OFF patches so chat screenshot reflects truly enabled defaults only
    for (NSString *key in homeKeys) {
        GGPPPatch *p = GGPPPatchNamed(key);
        if (p && !p->defaultOn) {
            GGPPSetPatch(p, NO, NO);
            if (p->apply) p->apply(p);
        }
    }
    for (NSUInteger i = 0; i < GGPPPatchCount; i++) {
        GGPPPatch *p = GGPPPatches[i];
        if (!p || !p->key.length || !p->defaultOn || !p->apply) continue;
        GGPPBeginWorkBudget();
        p->apply(p);
    }
    GGPPBeginWorkBudget();
    GGPPApplyPatches();
    GGPPApplyHides();
}

static void GGPPQAEvaluateTranscriptSubset(NSWindow *win, NSArray<NSString *> *txKeys, NSMutableDictionary *results) {
    BOOL hasTx = GGPPWindowHasTranscript(win);
    GGPPBeginWorkBudget();
    NSArray<NSDictionary *> *msgs = GGPPTranscriptMessages(win);
    for (NSString *key in txKeys) {
        GGPPPatch *p = GGPPPatchNamed(key);
        if (!p) continue;
        GGPPSetPatch(p, YES, NO);
        GGPPBeginWorkBudget();
        if (p->apply) p->apply(p);
    }
    GGPPBeginWorkBudget();
    GGPPApplyHides();

    for (NSString *key in txKeys) {
        GGPPPatch *p = GGPPPatchNamed(key);
        if (!p) continue;
        NSString *v = p->verify ? (p->verify(p) ?: @"") : @"";
        BOOL pass = hasTx;
        NSMutableString *detail = [NSMutableString stringWithFormat:@"hasTx=%d msgs=%lu verify=%@",
                                   hasTx ? 1 : 0, (unsigned long)msgs.count, v];
        if ([key isEqualToString:@"exportChat"]) {
            NSString *md = GGPPExportRenderMarkdown(@"QA Chat", msgs ?: @[]);
            NSString *txt = GGPPExportRenderPlainText(@"QA Chat", msgs ?: @[]);
            NSString *js = GGPPExportRenderJSON(@"QA Chat", msgs ?: @[]);
            NSString *html = GGPPExportRenderHTML(@"QA Chat", msgs ?: @[]);
            pass = (md.length > 0 && txt.length > 0 && js.length > 0 && html.length > 0);
            [detail appendFormat:@" md=%lu json=%lu html=%lu",
             (unsigned long)md.length, (unsigned long)js.length, (unsigned long)html.length];
        } else if ([key isEqualToString:@"betterNavigator"]) {
            NSInteger visibleTicks = 0;
            NSView *rail = GGPPQAFindViewDirect(win.contentView, ^BOOL(NSView *view) {
                return [view.identifier isEqualToString:@"GGPP.Phoenix.Rail"] && !view.hidden;
            });
            if (rail) {
                for (NSView *sub in rail.subviews) {
                    if ([sub.identifier isEqualToString:@"GGPP.Phoenix.Tick"] && !sub.hidden) {
                        visibleTicks += 1;
                    }
                }
            }
            NSInteger nativeNavVis = 0;
            if (win.contentView) {
                NSMutableArray<NSView *> *nStack = [NSMutableArray arrayWithObject:win.contentView];
                while (nStack.count) {
                    NSView *nv = nStack.lastObject;
                    [nStack removeLastObject];
                    if (!nv || nv.hidden || nv.alphaValue < 0.05 || [nv.identifier hasPrefix:@"GGPP."]) {
                        continue;
                    }
                    NSString *nvCls = NSStringFromClass(nv.class);
                    NSString *nvId = nv.identifier ?: @"";
                    NSString *nvAx = @"";
                    if (nv.bounds.size.width <= 80.0 && [nv respondsToSelector:@selector(accessibilityIdentifier)]) {
                        @try {
                            nvAx = [nv accessibilityIdentifier] ?: @"";
                        } @catch (__unused NSException *ex) {
                        }
                    }
                    if ([nvId containsString:@"turnNavigationScrubber"] ||
                        [nvAx containsString:@"turnNavigationScrubber"] ||
                        [nvCls containsString:@"ChatTurnNavigation"] ||
                        [nvCls containsString:@"TurnNavigation"] ||
                        [nvCls containsString:@"ScrubberTrack"]) {
                        nativeNavVis += 1;
                        continue;
                    }
                    for (NSView *sub in nv.subviews) {
                        [nStack addObject:sub];
                    }
                }
            }
            NSInteger tableRows = 0;
            for (NSView *sc in GGPPFindBottomAnchoredScrollers(win)) {
                if ([sc isKindOfClass:[NSScrollView class]]) {
                    NSView *doc = [(NSScrollView *)sc documentView];
                    if ([doc isKindOfClass:[NSTableView class]]) {
                        tableRows = [(NSTableView *)doc numberOfRows];
                        break;
                    }
                }
            }
            CGFloat outlineW = 0.0;
            BOOL outlineHasSlash = NO;
            BOOL outlineShotOk = NO;
            if (rail && visibleTicks >= 2) {
                GGPPPhoenixQAPreviewOutline(rail, YES);
                NSWindow *outlineWin = nil;
                for (NSWindow *cand in [NSApp windows]) {
                    if ([cand.title isEqualToString:@"GG++ Outline"] && cand.isVisible) {
                        outlineWin = cand;
                        break;
                    }
                }
                if (outlineWin && outlineWin.contentView) {
                    outlineW = outlineWin.frame.size.width;
                    for (NSView *sub in outlineWin.contentView.subviews) {
                        if ([sub isKindOfClass:[NSTextField class]]) {
                            NSString *s = [(NSTextField *)sub stringValue] ?: @"";
                            if ([s containsString:@" / "]) {
                                outlineHasSlash = YES;
                                break;
                            }
                        }
                    }
                    outlineShotOk = GGPPQACaptureWindowView(outlineWin, NSZeroRect, @"ggpp_nav_outline.png");
                }
                GGPPPhoenixQAPreviewOutline(rail, NO);
            }
            pass = hasTx && (msgs.count > 0) && (visibleTicks >= 2) && (nativeNavVis == 0) && (fabs(outlineW - 288.0) < 2.0) && outlineHasSlash && outlineShotOk;
            [detail appendFormat:@" visTicks=%ld nativeNavVis=%ld tableRows=%ld outlineW=%.0f slash=%d shot=%d",
             (long)visibleTicks, (long)nativeNavVis, (long)tableRows, outlineW, outlineHasSlash ? 1 : 0, outlineShotOk ? 1 : 0];
        } else if ([key isEqualToString:@"messageStars"]) {
            NSInteger visibleStars = 0;
            NSMutableArray<NSString *> *starRects = [NSMutableArray array];
            NSView *sampleStar = nil;
            if (win.contentView) {
                NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:win.contentView];
                while (stack.count) {
                    NSView *v2 = stack.lastObject;
                    [stack removeLastObject];
                    if ([v2.identifier isEqualToString:@"GGPP.Phoenix.Star"] && !v2.hidden && v2.alphaValue > 0.05) {
                        visibleStars += 1;
                        if (!sampleStar) {
                            sampleStar = v2;
                        }
                        [starRects addObject:NSStringFromRect([v2 convertRect:v2.bounds toView:win.contentView])];
                    }
                    for (NSView *sub in v2.subviews) {
                        [stack addObject:sub];
                    }
                }
            }
            NSScrollView *txScroll = nil;
            for (NSView *sc in GGPPFindBottomAnchoredScrollers(win)) {
                if (![sc isKindOfClass:[NSScrollView class]]) continue;
                NSScrollView *cand = (NSScrollView *)sc;
                if ([cand.contentView isKindOfClass:[NSClipView class]] &&
                    cand.documentView &&
                    cand.documentView.bounds.size.height > cand.contentView.bounds.size.height + 20.0) {
                    txScroll = cand;
                    break;
                }
            }
            BOOL scrollTracked = YES;
            CGFloat actualScroll = 0.0;
            CGFloat starDelta = 0.0;
            double scrollBenchMs = 0.0;
            double avgFrameMs = 0.0;
            BOOL benchPass = YES;
            if (sampleStar && txScroll) {
                NSClipView *clip = txScroll.contentView;
                CGFloat y0 = NSMinY([sampleStar convertRect:sampleStar.bounds toView:win.contentView]);
                NSPoint orig = clip.bounds.origin;
                CGFloat maxY = MAX(0.0, txScroll.documentView.bounds.size.height - clip.bounds.size.height);
                CGFloat targetY = (orig.y >= 60.0) ? (orig.y - 60.0) : MIN(maxY, orig.y + 60.0);
                [clip scrollToPoint:NSMakePoint(orig.x, targetY)];
                [txScroll reflectScrolledClipView:clip];
                actualScroll = clip.bounds.origin.y - orig.y;
                CGFloat y1 = NSMinY([sampleStar convertRect:sampleStar.bounds toView:win.contentView]);
                starDelta = y1 - y0;
                [clip scrollToPoint:orig];
                [txScroll reflectScrolledClipView:clip];
                scrollTracked = (fabs(actualScroll) < 5.0) ? YES : (fabs(fabs(starDelta) - fabs(actualScroll)) < 2.5);
                CFAbsoluteTime t0 = CFAbsoluteTimeGetCurrent();
                for (NSInteger step = 0; step < 30; step++) {
                    CGFloat frac = (step < 15) ? ((CGFloat)(step + 1) / 15.0) : ((CGFloat)(29 - step) / 15.0);
                    CGFloat stepY = orig.y + (targetY - orig.y) * frac;
                    [clip scrollToPoint:NSMakePoint(orig.x, stepY)];
                    [txScroll reflectScrolledClipView:clip];
                }
                [clip scrollToPoint:orig];
                [txScroll reflectScrolledClipView:clip];
                scrollBenchMs = (CFAbsoluteTimeGetCurrent() - t0) * 1000.0;
                avgFrameMs = scrollBenchMs / 30.0;
                benchPass = (avgFrameMs < 2.0);
                GGPPClearScrollActivity();
            }
            pass = hasTx && (msgs.count > 0) && (visibleStars > 0) && scrollTracked && benchPass;
            [detail appendFormat:@" visStars=%ld scrollDelta=%.1f starDelta=%.1f scrollTracked=%d avgScrollStepMs=%.3f rects=%@",
             (long)visibleStars, actualScroll, starDelta, scrollTracked ? 1 : 0, avgFrameMs, [starRects componentsJoinedByString:@","]];
        } else if ([key isEqualToString:@"layoutReflow"]) {
            NSRect box = NSMakeRect(0, 0, 560, 220);
            BOOL okClean = !GGPPLayoutReflowHasRectAnomaly(box, @[
                [NSValue valueWithRect:NSMakeRect(0, 10, 520, 80)],
                [NSValue valueWithRect:NSMakeRect(0, 100, 520, 80)]
            ], @[ @80, @80 ]);
            BOOL okOverlap = GGPPLayoutReflowHasRectAnomaly(box, @[
                [NSValue valueWithRect:NSMakeRect(0, 10, 520, 90)],
                [NSValue valueWithRect:NSMakeRect(0, 70, 520, 90)]
            ], @[ @90, @90 ]);
            BOOL okOverflow = GGPPLayoutReflowHasRectAnomaly(box, @[
                [NSValue valueWithRect:NSMakeRect(0, 160, 520, 100)]
            ], @[ @100 ]);
            BOOL okRowOk = !GGPPLayoutReflowHasRowOverlap(@[
                [NSValue valueWithRect:NSMakeRect(0, 0, 620, 100)],
                [NSValue valueWithRect:NSMakeRect(0, 102, 620, 120)]
            ], @[ @100, @120 ]);
            BOOL okRowBad = GGPPLayoutReflowHasRowOverlap(@[
                [NSValue valueWithRect:NSMakeRect(0, 0, 620, 120)],
                [NSValue valueWithRect:NSMakeRect(0, 100, 620, 120)]
            ], @[ @120, @120 ]);
            BOOL okVerify = ![v containsString:@"failed"] && ![v containsString:@"unavailable"];
            pass = hasTx && okClean && okOverlap && okOverflow && okRowOk && okRowBad && okVerify;
            [detail appendFormat:@" clean=%d overlap=%d overflow=%d rowOk=%d rowBad=%d",
             okClean, okOverlap, okOverflow, okRowOk, okRowBad];
        } else {
            pass = hasTx && ![v containsString:@"failed"] && ![v containsString:@"unavailable"];
        }
        if (p->unavailable) {
            pass = NO;
            [detail appendString:@" unavailable=1"];
        }
        results[key] = @{ @"pass": @(pass), @"verify": v, @"detail": detail };
    }
}

static void GGPPQAWaitTranscript(NSInteger attempt, void (^onDone)(NSWindow * _Nullable win)) {
    NSWindow *w2 = GGPPFrontGeminiWindow();
    GGPPBeginWorkBudget();
    NSUInteger msgCount = (w2 != nil && GGPPWindowHasTranscript(w2)) ? GGPPTranscriptMessages(w2).count : 0;
    BOOL ready = (msgCount >= 2);
    if (ready) {
        GGPPClearScrollActivity();
        GGPPBeginWorkBudget();
        GGPPApplyPatches();
        GGPPAfter(0.3, ^{
            if (onDone) onDone(w2);
        });
        return;
    }
    if (attempt >= 12) {
        if (onDone) onDone(w2);
        return;
    }
    if (w2 != nil && GGPPWindowHasTranscript(w2) && msgCount == 1 && (attempt == 2 || attempt == 5)) {
        for (NSView *sv in GGPPFindBottomAnchoredScrollers(w2)) {
            if ([sv isKindOfClass:[NSScrollView class]]) {
                NSScrollView *scrollView = (NSScrollView *)sv;
                NSClipView *clip = scrollView.contentView;
                NSView *doc = scrollView.documentView;
                if (clip && doc) {
                    NSPoint pt = clip.bounds.origin;
                    pt.y = doc.isFlipped ? MAX(0.0, pt.y - 220.0) : (pt.y + 220.0);
                    [clip scrollToPoint:pt];
                    [scrollView reflectScrolledClipView:clip];
                }
            }
        }
    }
    GGPPAfter(0.5, ^{
        GGPPQAWaitTranscript(attempt + 1, onDone);
    });
}

static void GGPPQAWaitHostMetrics(WKWebView *wv,
                                  NSString *domJS,
                                  NSInteger attempt,
                                  void (^done)(NSDictionary *metrics, NSError *err)) {
    WKWebView *curWV = wv ?: (WKWebView *)GGPPHostWebView();
    if (!curWV) {
        if (attempt < 8) {
            GGPPAfter(0.35, ^{
                GGPPQAWaitHostMetrics(nil, domJS, attempt + 1, done);
            });
            return;
        }
        if (done) done(@{}, nil);
        return;
    }
    [curWV evaluateJavaScript:domJS completionHandler:^(id domRes, NSError *domErr) {
        NSDictionary *domMetrics = @{};
        if ([domRes isKindOfClass:[NSString class]]) {
            NSData *d = [(NSString *)domRes dataUsingEncoding:NSUTF8StringEncoding];
            NSDictionary *parsed = d ? [NSJSONSerialization JSONObjectWithData:d options:0 error:nil] : nil;
            if ([parsed isKindOfClass:[NSDictionary class]]) domMetrics = parsed;
        }
        NSInteger cardCount = [domMetrics[@"cardCount"] integerValue];
        if (cardCount < (NSInteger)GGPPPatchCount && attempt < 8) {
            GGPPAfter(0.35, ^{
                GGPPQAWaitHostMetrics(curWV, domJS, attempt + 1, done);
            });
            return;
        }
        if (done) done(domMetrics, domErr);
    }];
}

static void GGPPRunQA(void) {
    if (GGPPQARunning) {
        return;
    }
    GGPPQARunning = YES;
    GGPPLog(@"QAAcceptance starting");
    NSDictionary *saved = GGPPQASnapshotDefaults();
    [GGPPDefaults() removeObjectForKey:@"host.favorites"];
    [GGPPDefaults() synchronize];
    NSMutableDictionary *report = [NSMutableDictionary dictionary];
    NSMutableDictionary *patchResults = [NSMutableDictionary dictionary];
    NSMutableString *treeDump = [NSMutableString string];

    // Normalize to exact aligned default-ON state before capturing Host UI & gemini_main
    for (NSUInteger i = 0; i < GGPPPatchCount; i++) {
        GGPPPatch *p = GGPPPatches[i];
        if (!p || !p->key.length) continue;
        GGPPSetPatch(p, p->defaultOn ? YES : NO, NO);
    }
    GGPPChromeForceScan();
    for (NSUInteger i = 0; i < GGPPPatchCount; i++) {
        GGPPPatch *p = GGPPPatches[i];
        if (!p || !p->key.length || !p->defaultOn || !p->apply) continue;
        GGPPBeginWorkBudget();
        p->apply(p);
    }
    GGPPBeginWorkBudget();
    GGPPApplyPatches();
    GGPPApplyHides();
    GGPPHostSyncSidebarButton();

    GGPPShowHost();
    GGPPAfter(0.7, ^{
        WKWebView *wv = (WKWebView *)GGPPHostWebView();
        NSString *domJS = @"(function(){try{var p=document.getElementById('pane-plugins'),g=document.querySelector('.ggpp-grid'),cards=document.querySelectorAll('.ggpp-card'),feet=document.querySelectorAll('.ggpp-card-foot'),icons=document.querySelectorAll('.ggpp-card-icon');var cols=g?getComputedStyle(g).gridTemplateColumns.split(' ').filter(Boolean).length:0;var nonAuthor=0;feet.forEach(function(f){if(f.textContent.trim()!=='GG++')nonAuthor++;});var iconSet={};icons.forEach(function(ic){iconSet[ic.innerHTML]=true;});var minH=cards.length?9999:0;cards.forEach(function(c){if(c.offsetHeight<minH)minH=c.offsetHeight;});return JSON.stringify({pluginsW:p?p.offsetWidth:0,hasUsagePill:!!document.getElementById('usage-pill'),hasToolsTab:(!!document.querySelector('[data-tab=\"tools\"]')||!!document.getElementById('pane-tools')),hasModalDone:!!document.getElementById('modal-done'),gridCols:cols,cardCount:cards.length,footCount:feet.length,nonAuthorFootCount:nonAuthor,distinctIcons:Object.keys(iconSet).length,minCardH:minH,scrollOverflow:document.documentElement.scrollWidth>document.documentElement.clientWidth});}catch(e){return JSON.stringify({error:String(e)});}})();";
        GGPPQAWaitHostMetrics(wv, domJS, 0, ^(NSDictionary *domMetrics, NSError *domErr) {
            WKWebView *hostReadyWV = (WKWebView *)GGPPHostWebView() ?: wv;
            BOOL baseUIPass = NO;
            BOOL topbarDragged = NO;
            NSMutableDictionary *hostUIDict = [NSMutableDictionary dictionary];
            if (!hostReadyWV) {
                report[@"hostUI"] = @{ @"pass": @NO, @"detail": @"GGPPHostWebView() is nil" };
            } else {
                NSWindow *hostWin = hostReadyWV.window;
                NSView *dragBar = hostWin ? GGPPQAFindViewDirect(hostWin.contentView, ^BOOL(NSView *v) {
                    return [v.identifier isEqualToString:@"GGPP.HostTopDragView"];
                }) : nil;
                if (hostWin && dragBar) {
                    [hostWin makeKeyAndOrderFront:nil];
                    NSRect beforeFrame = hostWin.frame;
                    NSRect dr = [dragBar convertRect:dragBar.bounds toView:nil];
                    NSPoint p0 = NSMakePoint(NSMidX(dr), NSMidY(dr));
                    NSPoint p1 = NSMakePoint(p0.x + 84.0, p0.y - 36.0);
                    NSEvent *down = [NSEvent mouseEventWithType:NSEventTypeLeftMouseDown
                                                       location:p0
                                                  modifierFlags:0
                                                      timestamp:CACurrentMediaTime()
                                                   windowNumber:hostWin.windowNumber
                                                        context:nil
                                                    eventNumber:0
                                                     clickCount:1
                                                       pressure:1.0];
                    NSEvent *dragEv = [NSEvent mouseEventWithType:NSEventTypeLeftMouseDragged
                                                         location:p1
                                                    modifierFlags:0
                                                        timestamp:CACurrentMediaTime() + 0.01
                                                     windowNumber:hostWin.windowNumber
                                                          context:nil
                                                      eventNumber:0
                                                       clickCount:1
                                                         pressure:1.0];
                    NSEvent *up = [NSEvent mouseEventWithType:NSEventTypeLeftMouseUp
                                                     location:p1
                                                modifierFlags:0
                                                    timestamp:CACurrentMediaTime() + 0.02
                                                 windowNumber:hostWin.windowNumber
                                                      context:nil
                                                  eventNumber:0
                                                   clickCount:1
                                                     pressure:0.0];
                    [NSApp sendEvent:down];
                    [NSApp sendEvent:dragEv];
                    [NSApp sendEvent:up];
                    NSRect movedFrame = hostWin.frame;
                    topbarDragged = (fabs((movedFrame.origin.x - beforeFrame.origin.x) - 84.0) < 2.0 &&
                                     fabs((movedFrame.origin.y - beforeFrame.origin.y) - (-36.0)) < 2.0);
                    [hostWin setFrameOrigin:beforeFrame.origin];
                }
                baseUIPass = (![domMetrics[@"hasUsagePill"] boolValue] &&
                              ![domMetrics[@"hasToolsTab"] boolValue] &&
                              ![domMetrics[@"hasModalDone"] boolValue] &&
                              [domMetrics[@"pluginsW"] integerValue] > 400 &&
                              [domMetrics[@"gridCols"] integerValue] >= 2 &&
                              [domMetrics[@"cardCount"] integerValue] == (NSInteger)GGPPPatchCount &&
                              [domMetrics[@"footCount"] integerValue] == (NSInteger)GGPPPatchCount &&
                              [domMetrics[@"nonAuthorFootCount"] integerValue] == 0 &&
                              [domMetrics[@"distinctIcons"] integerValue] >= 15 &&
                              [domMetrics[@"minCardH"] integerValue] >= 110 &&
                              ![domMetrics[@"scrollOverflow"] boolValue] &&
                              topbarDragged);
                hostUIDict[@"pass"] = @(baseUIPass);
                hostUIDict[@"metrics"] = domMetrics;
                hostUIDict[@"topbarDragged"] = @(topbarDragged);
                hostUIDict[@"error"] = domErr ? domErr.localizedDescription : @"";
                report[@"hostUI"] = hostUIDict;
            }
            GGPPQACaptureHostSnapshot(hostReadyWV, @"ggpp_settings.png", ^(BOOL shotOk) {
                (void)shotOk;
                [hostReadyWV evaluateJavaScript:@"(function(){var c=document.querySelector('.ggpp-card[data-patch-key=\"cleaner\"] button[title=\"Settings\"]');if(c)c.click();return !!document.getElementById('modal-backdrop')&&!document.getElementById('modal-backdrop').hidden;})();"
                     completionHandler:^(id modalOpen, NSError *mErr) {
                    (void)modalOpen; (void)mErr;
                    GGPPAfter(0.25, ^{
                        GGPPQACaptureHostSnapshot(hostReadyWV, @"ggpp_settings_modal.png", ^(BOOL modalShotOk) {
                            (void)modalShotOk;
                            NSString *modalDragJS = @"(function(){try{var h=document.getElementById('modal-head'),c=document.getElementById('modal-card');if(!h||!c)return JSON.stringify({dragged:false});var r0=c.getBoundingClientRect(),hr=h.getBoundingClientRect(),cx=hr.left+hr.width/2,cy=hr.top+hr.height/2;h.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:cx,clientY:cy,button:0,pointerId:1}));window.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:cx+60,clientY:cy+30,button:0,pointerId:1}));window.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,clientX:cx+60,clientY:cy+30,button:0,pointerId:1}));var r1=c.getBoundingClientRect(),dx=r1.left-r0.left,dy=r1.top-r0.top;return JSON.stringify({dragged:(Math.abs(dx-60)<3&&Math.abs(dy-30)<3),dx:dx,dy:dy});}catch(e){return JSON.stringify({dragged:false,error:String(e)});}})();";
                            [hostReadyWV evaluateJavaScript:modalDragJS completionHandler:^(id mdRes, NSError *mdErr) {
                                (void)mdErr;
                                BOOL modalDragged = NO;
                                NSDictionary *mdInfo = @{};
                                if ([mdRes isKindOfClass:[NSString class]]) {
                                    NSData *d = [(NSString *)mdRes dataUsingEncoding:NSUTF8StringEncoding];
                                    NSDictionary *parsed = d ? [NSJSONSerialization JSONObjectWithData:d options:0 error:nil] : nil;
                                    if ([parsed isKindOfClass:[NSDictionary class]]) {
                                        mdInfo = parsed;
                                        modalDragged = [parsed[@"dragged"] boolValue];
                                    }
                                }
                                if (hostReadyWV) {
                                    hostUIDict[@"modalDragged"] = @(modalDragged);
                                    hostUIDict[@"modalDragInfo"] = mdInfo;
                                    hostUIDict[@"pass"] = @(baseUIPass && modalDragged);
                                    report[@"hostUI"] = hostUIDict;
                                }
                                [hostReadyWV evaluateJavaScript:@"var x=document.getElementById('modal-close');if(x)x.click();" completionHandler:nil];
                                BOOL uiPass = hostReadyWV ? [hostUIDict[@"pass"] boolValue] : NO;
                                @try {
                            NSWindow *gemWin = GGPPFrontGeminiWindow();
                            [treeDump appendFormat:@"=== WINDOWS ===\n"];
                            for (NSWindow *w in NSApp.windows) {
                                [treeDump appendFormat:@"win=%@ class=%@ vis=%d frame=%@\n",
                                 w.title ?: @"-", NSStringFromClass(w.class), w.visible ? 1 : 0, NSStringFromRect(w.frame)];
                            }
                            if (gemWin && gemWin.contentView) {
                                [gemWin makeKeyAndOrderFront:nil];
                                [NSApp activateIgnoringOtherApps:YES];
                                GGPPHostSyncSidebarButton();
                                NSView *sidebarBtn = GGPPQAFindViewDirect(gemWin.contentView, ^BOOL(NSView *v) {
                                    return [v.identifier isEqualToString:@"GGPP.SidebarSettingsButton"];
                                });
                                if (sidebarBtn) {
                                    NSRect br = [sidebarBtn convertRect:sidebarBtn.bounds toView:gemWin.contentView];
                                    CGFloat winH = gemWin.contentView.bounds.size.height;
                                    BOOL nearBottom = (br.origin.y >= 4.0 && br.origin.y <= 60.0) ||
                                                      (br.origin.y >= winH - 80.0 && br.origin.y <= winH - 4.0);
                                    BOOL sbPass = !sidebarBtn.hidden &&
                                                  br.origin.x >= 140.0 && br.origin.x <= 220.0 &&
                                                  nearBottom;
                                    // Real click test: close settings, click the button, expect settings to open.
                                    WKWebView *hostWV = (WKWebView *)GGPPHostWebView();
                                    NSWindow *hostWin = hostWV ? hostWV.window : nil;
                                    [hostWin orderOut:nil];
                                    NSRect bwr = [sidebarBtn convertRect:sidebarBtn.bounds toView:nil];
                                    NSPoint bpt = NSMakePoint(NSMidX(bwr), NSMidY(bwr));
                                    NSView *frameView = gemWin.contentView.superview ?: gemWin.contentView;
                                    NSView *hitView = [frameView hitTest:bpt];
                                    NSEvent *cdown = [NSEvent mouseEventWithType:NSEventTypeLeftMouseDown location:bpt modifierFlags:0
                                                                       timestamp:CACurrentMediaTime() windowNumber:gemWin.windowNumber
                                                                         context:nil eventNumber:0 clickCount:1 pressure:1.0];
                                    NSEvent *cup = [NSEvent mouseEventWithType:NSEventTypeLeftMouseUp location:bpt modifierFlags:0
                                                                     timestamp:CACurrentMediaTime() + 0.02 windowNumber:gemWin.windowNumber
                                                                       context:nil eventNumber:0 clickCount:1 pressure:0.0];
                                    [NSApp postEvent:cdown atStart:NO];
                                    [NSApp postEvent:cup atStart:NO];
                                    NSDate *until = [NSDate dateWithTimeIntervalSinceNow:0.8];
                                    while ([until timeIntervalSinceNow] > 0) {
                                        NSEvent *e = [NSApp nextEventMatchingMask:NSEventMaskAny
                                                                        untilDate:[NSDate dateWithTimeIntervalSinceNow:0.05]
                                                                           inMode:NSDefaultRunLoopMode
                                                                          dequeue:YES];
                                        if (e) [NSApp sendEvent:e];
                                        hostWV = (WKWebView *)GGPPHostWebView();
                                        hostWin = hostWV ? hostWV.window : nil;
                                        if (hostWin && hostWin.visible) break;
                                    }
                                    hostWV = (WKWebView *)GGPPHostWebView();
                                    BOOL clickOpened = hostWV && hostWV.window.visible;
                                    [gemWin makeKeyAndOrderFront:nil];
                                    report[@"sidebarEntry"] = @{
                                        @"pass": @(sbPass && clickOpened),
                                        @"hidden": @(sidebarBtn.hidden),
                                        @"rect": NSStringFromRect(br),
                                        @"clickOpened": @(clickOpened),
                                        @"hitView": hitView ? NSStringFromClass(hitView.class) : @"(nil)"
                                    };
                                } else {
                                    report[@"sidebarEntry"] = @{ @"pass": @NO, @"detail": @"GGPP.SidebarSettingsButton not found" };
                                }
                                [treeDump appendString:@"\n=== FRONT GEMINI TREE ===\n"];
                                NSInteger cnt = 0;
                                GGPPQACollectAXAndViews(gemWin.contentView, 0, treeDump, &cnt);
                                GGPPQACaptureWindowView(gemWin, NSZeroRect, @"gemini_main.png");
                                GGPPQAEvaluateNonTranscriptPatches(gemWin, patchResults, treeDump);
                            } else {
                                report[@"sidebarEntry"] = @{ @"pass": @NO, @"detail": @"no front Gemini window" };
                                [treeDump appendString:@"NO FRONT GEMINI WINDOW FOUND\n"];
                            }

                            BOOL wasTask = gemWin && GGPPWindowIsTaskMode(gemWin);
                            NSString *switchIdent = wasTask ? @"tab_stop_chat-input-mode-ask" : @"tab_stop_chat-input-mode-assign";
                            NSView *switchPill = gemWin ? GGPPQAFindViewDirect(gemWin.contentView, ^BOOL(NSView *v) {
                                NSString *ax = [v respondsToSelector:@selector(accessibilityIdentifier)] ? ([v accessibilityIdentifier] ?: @"") : @"";
                                return [ax isEqualToString:switchIdent];
                            }) : nil;
                            if (gemWin && switchPill) {
                                GGPPPatch *nd = GGPPPatchNamed(@"noDictation");
                                if (nd) GGPPSetPatch(nd, YES, NO);
                                GGPPPressView(switchPill);
                                GGPPQAClickViewCenter(gemWin, switchPill);
                            }
                            GGPPAfter(switchPill ? 0.65 : 0.1, ^{
                                @try {
                                if (gemWin && switchPill) {
                                    GGPPChromeForceScan();
                                    GGPPBeginWorkBudget();
                                    GGPPApplyHides();
                                    NSView *mic2 = GGPPQAFindMicView(gemWin);
                                    if (mic2 && gemWin.contentView.layer) {
                                        NSRect micRect2 = [mic2 convertRect:mic2.bounds toView:gemWin.contentView];
                                        CGRect target2 = NSRectToCGRect(NSInsetRect(micRect2, -8, -8));
                                        NSInteger visSwitched = 0;
                                        NSMutableString *swLayers = [NSMutableString string];
                                        GGPPQAWalkLayers(gemWin.contentView.layer, gemWin.contentView.layer, target2, 0, swLayers, &visSwitched);
                                        GGPPQACaptureWindowView(gemWin, NSInsetRect(micRect2, -60, -24), @"mic_switched.png");
                                        [treeDump appendFormat:@"--- Mic layers after mode switch -> %@ (unmarked visible leaf layers=%ld) ---\n%@",
                                         wasTask ? @"Chat" : @"Task", (long)visSwitched, swLayers];
                                        NSDictionary *prevNd = patchResults[@"noDictation"];
                                        BOOL prevPass = prevNd ? [prevNd[@"pass"] boolValue] : YES;
                                        patchResults[@"noDictation"] = @{
                                            @"pass": @(prevPass && visSwitched == 0),
                                            @"verify": prevNd[@"verify"] ?: @"",
                                            @"detail": [NSString stringWithFormat:@"%@; switched(%@) vis=%ld",
                                                        prevNd[@"detail"] ?: @"",
                                                        wasTask ? @"Chat" : @"Task",
                                                        (long)visSwitched]
                                        };
                                    }
                                }
                                BOOL alreadyTx = gemWin && GGPPWindowHasTranscript(gemWin);
                                if (gemWin && !alreadyTx) {
                                    GGPPQAClickSidebarChat(gemWin, treeDump, 0);
                                }
                                GGPPAfter(alreadyTx ? 0.35 : 0.75, ^{
                                    void (^runTxEval)(NSWindow * _Nullable) = ^(NSWindow * _Nullable wTx) {
                                        @try {
                                            if (wTx) {
                                                GGPPQAEvaluateTranscriptSubset(wTx, @[
                                                    @"betterNavigator", @"messageStars", @"noShareLink",
                                                    @"betterQuotes", @"userQuotes"
                                                ], patchResults);
                                                GGPPPatch *ndBot = GGPPPatchNamed(@"noDictation");
                                                if (ndBot) GGPPSetPatch(ndBot, YES, NO);
                                                GGPPChromeForceScan();
                                                GGPPBeginWorkBudget();
                                                GGPPApplyHides();
                                                NSView *botMic = GGPPQAFindMicView(wTx);
                                                if (botMic && wTx.contentView.layer) {
                                                    NSRect botMicRect = [botMic convertRect:botMic.bounds toView:wTx.contentView];
                                                    CGRect botTarget = NSRectToCGRect(NSInsetRect(botMicRect, -8, -8));
                                                    NSInteger visBottom = 0;
                                                    NSMutableString *botLayers = [NSMutableString string];
                                                    GGPPQAWalkLayers(wTx.contentView.layer, wTx.contentView.layer, botTarget, 0, botLayers, &visBottom);
                                                    GGPPQACaptureWindowView(wTx, NSInsetRect(botMicRect, -60, -24), @"mic_bottom.png");
                                                    [treeDump appendFormat:@"--- Mic layers on chat bottom composer (unmarked visible leaf layers=%ld) ---\n%@",
                                                     (long)visBottom, botLayers];
                                                    NSDictionary *prevNd = patchResults[@"noDictation"];
                                                    BOOL prevPass = prevNd ? [prevNd[@"pass"] boolValue] : YES;
                                                    patchResults[@"noDictation"] = @{
                                                        @"pass": @(prevPass && visBottom == 0),
                                                        @"verify": prevNd[@"verify"] ?: @"",
                                                        @"detail": [NSString stringWithFormat:@"%@; bottomMic=%@ vis=%ld",
                                                                    prevNd[@"detail"] ?: @"",
                                                                    NSStringFromRect(botMicRect),
                                                                    (long)visBottom]
                                                    };
                                                } else {
                                                    NSDictionary *prevNd = patchResults[@"noDictation"];
                                                    patchResults[@"noDictation"] = @{
                                                        @"pass": @NO,
                                                        @"verify": prevNd[@"verify"] ?: @"",
                                                        @"detail": [NSString stringWithFormat:@"%@; bottomMic=(nil)", prevNd[@"detail"] ?: @""]
                                                    };
                                                }
                                            }
                                        } @catch (NSException *txEx) {
                                            [treeDump appendFormat:@"tx exception=%@\n", txEx];
                                        }
                                        GGPPAfter(0.45, ^{
                                        @try {
                                            if (wTx) {
                                                GGPPQACaptureWindowView(wTx, NSZeroRect, @"gemini_chat.png");
                                                GGPPQAEvaluateTranscriptSubset(wTx, @[
                                                    @"autoCollapse", @"autoRetry", @"betterLinks",
                                                    @"messageTimestamps", @"exportChat", @"layoutReflow"
                                                ], patchResults);
                                            }
                                        } @catch (NSException *capEx) {
                                            [treeDump appendFormat:@"cap exception=%@\n", capEx];
                                        }
                                        NSUInteger passed = 0;
                                        NSUInteger enabledTotal = 0;
                                        NSUInteger enabledPassed = 0;
                                        for (NSUInteger i = 0; i < GGPPPatchCount; i++) {
                                            GGPPPatch *p = GGPPPatches[i];
                                            if (!p || !p->key.length) continue;
                                            if (!patchResults[p->key]) {
                                                patchResults[p->key] = @{ @"pass": @NO, @"detail": @"not evaluated" };
                                            }
                                            BOOL ok = [patchResults[p->key][@"pass"] boolValue];
                                            if (ok) {
                                                passed += 1;
                                            }
                                            if (p->defaultOn) {
                                                enabledTotal += 1;
                                                if (ok) enabledPassed += 1;
                                            }
                                        }
                                        report[@"totalPatches"] = @(GGPPPatchCount);
                                        report[@"passedPatches"] = @(passed);
                                        report[@"enabledTotal"] = @(enabledTotal);
                                        report[@"enabledPassed"] = @(enabledPassed);
                                        report[@"patches"] = patchResults;

                                        [treeDump writeToFile:[GGPPQADir() stringByAppendingPathComponent:@"qa-tree.txt"]
                                                   atomically:YES
                                                     encoding:NSUTF8StringEncoding
                                                        error:nil];
                                        NSData *rj = [NSJSONSerialization dataWithJSONObject:report
                                                                                     options:NSJSONWritingPrettyPrinted
                                                                                       error:nil];
                                        [rj writeToFile:[GGPPQADir() stringByAppendingPathComponent:@"qa-report.json"]
                                             atomically:YES];

                                        GGPPQARestoreDefaults(saved);
                                        GGPPHostSyncSidebarButton();
                                        WKWebView *endHostWV = (WKWebView *)GGPPHostWebView();
                                        if (endHostWV && endHostWV.window) {
                                            [endHostWV.window orderOut:nil];
                                        }
                                        NSWindow *frontGem = GGPPFrontGeminiWindow();
                                        if (frontGem) {
                                            [frontGem makeKeyAndOrderFront:nil];
                                        }
                                        GGPPLog(@"QAAcceptance finished passed=%lu/%lu uiPass=%d",
                                                (unsigned long)passed, (unsigned long)GGPPPatchCount, uiPass ? 1 : 0);
                                        GGPPQARunning = NO;
                                        });
                                    };
                                    GGPPQAWaitTranscript(0, ^(NSWindow * _Nullable w2) {
                                        BOOL needRetryConv = NO;
                                        @try {
                                            needRetryConv = (w2 && GGPPTranscriptMessages(w2).count < 2 &&
                                                             GGPPQAClickSidebarChat(w2, treeDump, 1));
                                        } @catch (NSException *retryEx) {
                                            [treeDump appendFormat:@"retry exception=%@\n", retryEx];
                                            needRetryConv = NO;
                                        }
                                        if (needRetryConv) {
                                            GGPPAfter(0.75, ^{
                                                GGPPQAWaitTranscript(0, runTxEval);
                                            });
                                        } else {
                                            runTxEval(w2);
                                        }
                                    });
                                 });
                                 } @catch (NSException *midEx) {
                                     [treeDump appendFormat:@"mid exception=%@\n", midEx];
                                     GGPPQARestoreDefaults(saved);
                                     GGPPQARunning = NO;
                                 }
                             });
                             } @catch (NSException *mainEx) {
                                 [treeDump appendFormat:@"main exception=%@\n", mainEx];
                                 GGPPQARestoreDefaults(saved);
                                 GGPPQARunning = NO;
                             }
                            }];
                        });
                    });
                }];
            });
        });
    });
}

void GGPPInstallQA(void) {
    static BOOL installed = NO;
    if (installed) return;
    installed = YES;
    [[NSDistributedNotificationCenter defaultCenter] addObserverForName:@"local.ggpp.qa.run"
                                                                 object:nil
                                                                  queue:[NSOperationQueue mainQueue]
                                                             usingBlock:^(__unused NSNotification *note) {
        dispatch_async(dispatch_get_main_queue(), ^{
            GGPPRunQA();
        });
    }];
}
