#import "StdPatch.h"
#import <ApplicationServices/ApplicationServices.h>
#include <stdatomic.h>
#include <dlfcn.h>
#include <mach-o/getsect.h>
#include <mach-o/ldsyms.h>
#include <stdarg.h>
#include <string.h>
#include <sys/time.h>
#include <time.h>
#include <unistd.h>
#include <math.h>

static const NSTimeInterval GGPPWorkBudget = 0.016;
static _Atomic BOOL GGPPInsideSendEvent;
static _Atomic double GGPPLastScrollAt;
static NSTimeInterval GGPPWorkUntil;

void GGPPSetInsideSendEvent(BOOL inside) {
    atomic_store(&GGPPInsideSendEvent, inside);
}

void GGPPNoteScrollActivity(void) {
    atomic_store(&GGPPLastScrollAt, CACurrentMediaTime());
}

void GGPPClearScrollActivity(void) {
    atomic_store(&GGPPLastScrollAt, 0.0);
}

BOOL GGPPBusyInput(void) {
    if (atomic_load(&GGPPInsideSendEvent)) {
        return YES;
    }
    double lastScroll = atomic_load(&GGPPLastScrollAt);
    if (lastScroll > 0.0 && (CACurrentMediaTime() - lastScroll) < 0.35) {
        return YES;
    }
    if ([NSEvent pressedMouseButtons] != 0) {
        return YES;
    }
    NSEvent *event = NSApp.currentEvent;
    if (!event) {
        return NO;
    }
    NSTimeInterval age = NSProcessInfo.processInfo.systemUptime - event.timestamp;
    if (age > 0.12) {
        return NO;
    }
    switch (event.type) {
        case NSEventTypeLeftMouseDown:
        case NSEventTypeRightMouseDown:
        case NSEventTypeOtherMouseDown:
        case NSEventTypeLeftMouseDragged:
        case NSEventTypeRightMouseDragged:
        case NSEventTypeOtherMouseDragged:
        case NSEventTypeKeyDown:
        case NSEventTypeScrollWheel:
            return YES;
        default:
            return NO;
    }
}

void GGPPBeginWorkBudget(void) {
    GGPPWorkUntil = CACurrentMediaTime() + GGPPWorkBudget;
}

BOOL GGPPWorkExpired(void) {
    return GGPPWorkUntil > 0.0 && CACurrentMediaTime() >= GGPPWorkUntil;
}

NSTimeInterval GGPPWorkDeadline(void) {
    if (GGPPWorkUntil <= 0.0) {
        return CACurrentMediaTime() + GGPPWorkBudget;
    }
    return GGPPWorkUntil;
}

static NSString *const kGGPPDomain = @"local.ggpp.patches";
static NSString *const kGGPPLegacyNoDictation = @"GGPPNoDictation";
static NSString *const kGGPPLegacyPreferTask = @"GGPPPreferTask";

static NSRect GGPPViewWindowRect(NSView *view);
static BOOL GGPPViewLooksComposerChrome(NSView *view);
static BOOL GGPPWindowRectCoversLeftStrip(NSRect win);

GGPPPatch *const *GGPPPatches;
NSUInteger GGPPPatchCount;

NSString *GGPPLogDir(void) {
    return [NSHomeDirectory() stringByAppendingPathComponent:@"Library/Logs/GGPP"];
}

void GGPPLog(NSString *fmt, ...) {
    static NSFileHandle *handle;
    static dispatch_queue_t logQueue;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        logQueue = dispatch_queue_create("local.ggpp.log",
                                         dispatch_queue_attr_make_with_qos_class(DISPATCH_QUEUE_SERIAL, QOS_CLASS_UTILITY, 0));
        NSString *dir = GGPPLogDir();
        [[NSFileManager defaultManager] createDirectoryAtPath:dir withIntermediateDirectories:YES attributes:nil error:nil];
        NSString *path = [dir stringByAppendingPathComponent:@"loader.log"];
        if (![[NSFileManager defaultManager] fileExistsAtPath:path]) {
            [@"" writeToFile:path atomically:YES encoding:NSUTF8StringEncoding error:nil];
        }
        handle = [NSFileHandle fileHandleForWritingAtPath:path];
        [handle seekToEndOfFile];
    });
    va_list args;
    va_start(args, fmt);
    NSString *body = [[NSString alloc] initWithFormat:fmt arguments:args];
    va_end(args);
    struct timeval tv;
    gettimeofday(&tv, NULL);
    dispatch_async(logQueue, ^{
        if (!handle) {
            return;
        }
        struct tm tmNow;
        localtime_r(&tv.tv_sec, &tmNow);
        char ts[32];
        snprintf(ts, sizeof(ts), "%04d-%02d-%02d %02d:%02d:%02d.%03d",
                 tmNow.tm_year + 1900, tmNow.tm_mon + 1, tmNow.tm_mday,
                 tmNow.tm_hour, tmNow.tm_min, tmNow.tm_sec, (int)(tv.tv_usec / 1000));
        NSString *line = [NSString stringWithFormat:@"%s [GG++] %@\n", ts, body];
        NSData *data = [line dataUsingEncoding:NSUTF8StringEncoding];
        if (data.length) {
            @try {
                [handle writeData:data];
            } @catch (__unused NSException *ex) {
            }
        }
    });
}

NSUserDefaults *GGPPDefaults(void) {
    static NSUserDefaults *defaults;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        defaults = [[NSUserDefaults alloc] initWithSuiteName:kGGPPDomain];
        NSUserDefaults *std = [NSUserDefaults standardUserDefaults];
        if ([defaults objectForKey:@"noDictation"] == nil && [std objectForKey:kGGPPLegacyNoDictation] != nil) {
            [defaults setBool:[std boolForKey:kGGPPLegacyNoDictation] forKey:@"noDictation"];
        }
        if ([defaults objectForKey:@"preferTask"] == nil && [std objectForKey:kGGPPLegacyPreferTask] != nil) {
            [defaults setBool:[std boolForKey:kGGPPLegacyPreferTask] forKey:@"preferTask"];
        }
    });
    return defaults;
}

NSString *GGPPSupportPath(NSString *name) {
    NSString *root = [NSHomeDirectory() stringByAppendingPathComponent:@"Library/Application Support/GGPP"];
    [[NSFileManager defaultManager] createDirectoryAtPath:root withIntermediateDirectories:YES attributes:nil error:nil];
    return name.length ? [root stringByAppendingPathComponent:name] : root;
}

static NSString *GGPPOnKey(GGPPPatch *patch) {
    return patch->key;
}

static const GGPPSetting *GGPPFindSetting(GGPPPatch *patch, NSString *key) {
    if (!patch || !patch->settings || !key) {
        return NULL;
    }
    for (const GGPPSetting *s = patch->settings; s->kind != GGPPSettingNone; s++) {
        if ([s->key isEqualToString:key]) {
            return s;
        }
    }
    return NULL;
}

static NSString *GGPPSettingKey(GGPPPatch *patch, NSString *key) {
    return [NSString stringWithFormat:@"%@.%@", patch->key, key];
}

BOOL GGPPBoolSetting(GGPPPatch *patch, NSString *key, BOOL fallback) {
    const GGPPSetting *s = GGPPFindSetting(patch, key);
    if (s && s->kind == GGPPSettingBool) {
        fallback = s->defaultBool;
    }
    NSNumber *value = [GGPPDefaults() objectForKey:GGPPSettingKey(patch, key)];
    return value ? value.boolValue : fallback;
}

void GGPPSetBoolSetting(GGPPPatch *patch, NSString *key, BOOL value) {
    [GGPPDefaults() setBool:value forKey:GGPPSettingKey(patch, key)];
    [GGPPDefaults() synchronize];
}

NSString *GGPPStringSetting(GGPPPatch *patch, NSString *key, NSString *fallback) {
    const GGPPSetting *s = GGPPFindSetting(patch, key);
    if (s && s->kind == GGPPSettingString && s->defaultString) {
        fallback = s->defaultString;
    }
    NSString *value = [GGPPDefaults() stringForKey:GGPPSettingKey(patch, key)];
    return value ?: fallback;
}

void GGPPSetStringSetting(GGPPPatch *patch, NSString *key, NSString *value) {
    [GGPPDefaults() setObject:value ?: @"" forKey:GGPPSettingKey(patch, key)];
    [GGPPDefaults() synchronize];
}

double GGPPNumberSetting(GGPPPatch *patch, NSString *key, double fallback) {
    const GGPPSetting *s = GGPPFindSetting(patch, key);
    if (s && s->kind == GGPPSettingNumber) {
        fallback = s->defaultNumber;
    }
    NSNumber *value = [GGPPDefaults() objectForKey:GGPPSettingKey(patch, key)];
    return value ? value.doubleValue : fallback;
}

void GGPPSetNumberSetting(GGPPPatch *patch, NSString *key, double value) {
    [GGPPDefaults() setDouble:value forKey:GGPPSettingKey(patch, key)];
    [GGPPDefaults() synchronize];
}

static BOOL GGPPClassesPresent(GGPPPatch *patch) {
    if (!patch->classes) {
        return YES;
    }
    for (const char *const *name = patch->classes; *name; name++) {
        if (!objc_getClass(*name)) {
            return NO;
        }
    }
    return YES;
}

GGPPPatch *GGPPPatchNamed(NSString *key) {
    for (NSUInteger i = 0; i < GGPPPatchCount; i++) {
        if ([GGPPPatches[i]->key isEqualToString:key]) {
            return GGPPPatches[i];
        }
    }
    return NULL;
}

BOOL GGPPSavedOn(GGPPPatch *patch) {
    NSNumber *value = [GGPPDefaults() objectForKey:GGPPOnKey(patch)];
    return value ? value.boolValue : patch->defaultOn;
}

BOOL GGPPEffectiveOn(GGPPPatch *patch) {
    return patch && patch->on && !patch->unavailable;
}

void GGPPSetPatch(GGPPPatch *patch, BOOL on, BOOL save) {
    if (!patch) {
        return;
    }
    patch->on = on;
    if (save) {
        [GGPPDefaults() setBool:on forKey:GGPPOnKey(patch)];
        [GGPPDefaults() synchronize];
    }
    if (patch->apply) {
        patch->apply(patch);
    }
    GGPPApplyHides();
    GGPPLog(@"patch %@ %@", patch->key, on ? @"on" : @"off");
}

static int GGPPPatchPtrCmp(const void *a, const void *b) {
    GGPPPatch *left = *(GGPPPatch *const *)a;
    GGPPPatch *right = *(GGPPPatch *const *)b;
    if (left->order != right->order) {
        return left->order - right->order;
    }
    return (int)[left->key compare:right->key];
}

void GGPPLoadPatches(void) {
    unsigned long size = 0;
    uint8_t *start = getsectiondata(&_mh_dylib_header, "__DATA", "__ggpatches", &size);
    if (!start || size < sizeof(GGPPPatch *)) {
        GGPPLog(@"no __DATA,__ggpatches section");
        GGPPPatches = NULL;
        GGPPPatchCount = 0;
        return;
    }
    NSUInteger count = size / sizeof(GGPPPatch *);
    GGPPPatch **list = malloc(count * sizeof(GGPPPatch *));
    memcpy(list, start, size);
    qsort(list, count, sizeof(GGPPPatch *), GGPPPatchPtrCmp);
    GGPPPatches = (GGPPPatch *const *)list;
    GGPPPatchCount = count;
    for (NSUInteger i = 0; i < count; i++) {
        GGPPPatch *patch = list[i];
        patch->unavailable = !GGPPClassesPresent(patch);
        patch->on = GGPPSavedOn(patch);
        if (patch->coveredBy && [patch->coveredBy isEqualToString:@"native"]) {
            patch->unavailable = YES;
        }
        GGPPLog(@"load %@ on=%d unavailable=%d", patch->key, patch->on, patch->unavailable);
    }
}

void GGPPInstallPatches(void) {
    GGPPInstallInsertHooks();
    for (NSUInteger i = 0; i < GGPPPatchCount; i++) {
        GGPPPatch *patch = (GGPPPatch *)GGPPPatches[i];
        if (patch->install) {
            patch->install();
        }
    }
}

static BOOL GGPPApplyRunning;

BOOL GGPPIsPeriodicApply(void) {
    return GGPPApplyRunning;
}

void GGPPApplyPatches(void) {
    if (![NSThread isMainThread]) {
        dispatch_async(dispatch_get_main_queue(), ^{
            GGPPApplyPatches();
        });
        return;
    }
    if (GGPPApplyRunning) {
        return;
    }
    if (GGPPBusyInput() || GGPPWorkExpired()) {
        return;
    }
    GGPPApplyRunning = YES;
    @autoreleasepool {
        BOOL highBudget = NO;
        for (NSUInteger i = 0; i < GGPPPatchCount; i++) {
            GGPPPatch *patch = (GGPPPatch *)GGPPPatches[i];
            if (patch->order >= 50 || [patch->key isEqualToString:@"autoAllow"]) {
                if (!highBudget || [patch->key isEqualToString:@"autoAllow"]) {
                    GGPPBeginWorkBudget();
                    if (patch->order >= 50) {
                        highBudget = YES;
                    }
                } else if (GGPPWorkExpired()) {
                    GGPPBeginWorkBudget();
                }
            } else if (GGPPWorkExpired()) {
                continue;
            }
            if (patch->apply) {
                patch->apply(patch);
            }
            if (patch->relayout) {
                patch->relayout();
            }
        }
        if (!GGPPBusyInput()) {
            GGPPBeginWorkBudget();
            GGPPApplyHides();
        }
    }
    GGPPApplyRunning = NO;
}

static NSHashTable<NSView *> *GGPPHiddenByHides;
static NSHashTable<NSView *> *GGPPMaskedByHides;
static NSHashTable<NSView *> *GGPPChromeCovers;
static NSHashTable<NSView *> *GGPPShareLayerHosts;
static NSHashTable<CALayer *> *GGPPHiddenIdentityLayers;
static NSMapTable<CALayer *, NSView *> *GGPPIdentityFadeHosts;
static const void *GGPPIdentityKeepHiddenKey = &GGPPIdentityKeepHiddenKey;
static const void *GGPPIdentityKeepMaskedKey = &GGPPIdentityKeepMaskedKey;
static const void *GGPPIdentityMaskKeepKey = &GGPPIdentityMaskKeepKey;
static const void *GGPPMicKeepHiddenKey = &GGPPMicKeepHiddenKey;
static const void *GGPPIdentityContentsRectKey = &GGPPIdentityContentsRectKey;

@interface GGPPChromeCover : NSView
@end

@interface GGPPIdentityCover : NSView
@end
@implementation GGPPIdentityCover
- (NSView *)hitTest:(NSPoint)point {
    (void)point;
    return nil;
}
@end

@implementation GGPPChromeCover
- (BOOL)acceptsFirstResponder {
    return NO;
}
- (BOOL)acceptsFirstMouse:(NSEvent *)event {
    (void)event;
    return YES;
}
- (NSView *)hitTest:(NSPoint)point {
    NSPoint local = [self convertPoint:point fromView:self.superview];
    return NSPointInRect(local, self.bounds) ? self : nil;
}
- (void)mouseDown:(NSEvent *)event {
    (void)event;
}
- (void)mouseUp:(NSEvent *)event {
    (void)event;
}
- (void)rightMouseDown:(NSEvent *)event {
    (void)event;
}
@end

static void GGPPEnsureHideSet(void) {
    if (!GGPPHiddenByHides) {
        GGPPHiddenByHides = [NSHashTable weakObjectsHashTable];
    }
    if (!GGPPMaskedByHides) {
        GGPPMaskedByHides = [NSHashTable weakObjectsHashTable];
    }
    if (!GGPPChromeCovers) {
        GGPPChromeCovers = [NSHashTable weakObjectsHashTable];
    }
    if (!GGPPShareLayerHosts) {
        GGPPShareLayerHosts = [NSHashTable weakObjectsHashTable];
    }
    if (!GGPPHiddenIdentityLayers) {
        GGPPHiddenIdentityLayers = [NSHashTable weakObjectsHashTable];
    }
    if (!GGPPIdentityFadeHosts) {
        GGPPIdentityFadeHosts = [NSMapTable weakToWeakObjectsMapTable];
    }
}

static BOOL GGPPIsTightChrome(NSView *view) {
    if (!view) {
        return NO;
    }
    NSSize size = view.bounds.size;
    return size.width > 0.0 && size.height > 0.0 && size.width <= 48.0 && size.height <= 48.0;
}

static BOOL GGPPIsLargeContainer(NSView *view) {
    if (!view) {
        return NO;
    }
    NSSize size = view.bounds.size;
    return (size.width > 96.0 && size.height > 48.0) || size.width > 900.0 || size.height > 80.0;
}

static BOOL GGPPViewLooksDisclaimerStrip(NSView *view) {
    if (!view) {
        return NO;
    }
    NSSize size = view.bounds.size;
    return size.height >= 12.0 && size.height <= 28.0 &&
           size.width >= 80.0 && size.width <= 900.0;
}

static BOOL GGPPClassLooksComposer(NSString *name, NSString *ident) {
    if ([name containsString:@"RichInput"] ||
        [name containsString:@"RichNSTextView"] ||
        [name containsString:@"RichTextScrollView"] ||
        [name containsString:@"ChatInput"]) {
        return YES;
    }
    return [ident containsString:@"chat-input"] ||
           [ident containsString:@"composer"];
}

BOOL GGPPViewIsComposerBranch(NSView *view) {
    for (NSView *cur = view; cur; cur = cur.superview) {
        NSString *ident = cur.identifier ?: @"";
        if ([ident hasPrefix:@"GGPP."]) {
            continue;
        }
        if (GGPPClassLooksComposer(NSStringFromClass(cur.class), ident)) {
            return YES;
        }
        if ([cur isKindOfClass:[NSTextView class]] && ((NSTextView *)cur).isEditable) {
            return YES;
        }
        if (GGPPViewLooksComposerChrome(cur)) {
            return YES;
        }
    }
    return NO;
}

BOOL GGPPViewContainsComposer(NSView *view) {
    if (!view) {
        return NO;
    }
    if (GGPPViewIsComposerBranch(view) || GGPPViewLooksComposerChrome(view)) {
        return YES;
    }
    NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:view];
    NSInteger visits = 0;
    while (stack.count && visits < 48) {
        NSView *cur = stack.lastObject;
        [stack removeLastObject];
        visits += 1;
        NSString *ident = cur.identifier ?: @"";
        if (GGPPClassLooksComposer(NSStringFromClass(cur.class), ident)) {
            return YES;
        }
        if ([cur isKindOfClass:[NSTextView class]] && ((NSTextView *)cur).isEditable) {
            return YES;
        }
        if (GGPPViewLooksComposerChrome(cur)) {
            return YES;
        }
        [stack addObjectsFromArray:cur.subviews];
    }
    return NO;
}

static BOOL GGPPLooksGlassOrHosting(NSView *view) {
    if (!view) {
        return NO;
    }
    NSString *name = NSStringFromClass(view.class);
    return [name containsString:@"NSGlassEffectView"] ||
           [name containsString:@"NSHostingView"] ||
           [name containsString:@"NSCoreHostingView"] ||
           [name containsString:@"ContentHolderView"];
}

static void GGPPRestoreStrayIdentityLayers(void);

static void GGPPStripComposerCovers(void) {
    GGPPEnsureHideSet();
    NSArray<NSView *> *covers = GGPPFindViews(^BOOL(NSView *view) {
        NSString *ident = view.identifier ?: @"";
        return [ident hasPrefix:@"GGPP.ChromeCover.disclaimer"] ||
               [ident hasPrefix:@"GGPP.ChromeCover.chrome slot"];
    });
    for (NSView *cover in covers) {
        NSView *host = cover.superview;
        NSString *hostName = NSStringFromClass(host.class);
        BOOL theme = [hostName containsString:@"NSThemeFrame"] ||
                     [hostName containsString:@"NSNextStepFrame"];
        if (theme || GGPPViewIsComposerBranch(host) || GGPPViewContainsComposer(host) ||
            GGPPViewLooksComposerChrome(host)) {
            [cover removeFromSuperview];
            [GGPPChromeCovers removeObject:cover];
        }
    }
    GGPPRestoreStrayIdentityLayers();
}

static BOOL GGPPIsChromePillGraphics(NSView *view) {
    if (!view) {
        return NO;
    }
    NSString *name = NSStringFromClass(view.class);
    if (![name containsString:@"_NSGraphicsView"] &&
        ![name containsString:@"ToolbarPill"]) {
        return NO;
    }
    NSSize size = view.bounds.size;
    return size.width >= 48.0 && size.width <= 160.0 &&
           size.height >= 24.0 && size.height <= 56.0;
}

static void GGPPClearLayerMask(NSView *view) {
    if (view.layer.mask) {
        view.layer.mask = nil;
    }
}

static NSColor *GGPPUsableChromeColor(NSColor *color) {
    if (!color) {
        return nil;
    }
    NSColor *rgb = [color colorUsingColorSpace:NSColorSpace.sRGBColorSpace] ?: color;
    CGFloat r = 0, g = 0, b = 0, a = 1;
    @try {
        [rgb getRed:&r green:&g blue:&b alpha:&a];
    } @catch (__unused NSException *ex) {
        return nil;
    }
    if (a < 0.4) {
        return nil;
    }
    CGFloat lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (lum < 0.08 || lum > 0.96) {
        return nil;
    }
    CGFloat chroma = MAX(r, MAX(g, b)) - MIN(r, MIN(g, b));
    if (chroma > 0.18) {
        return nil;
    }
    return [NSColor colorWithCalibratedRed:r green:g blue:b alpha:1.0];
}

static NSColor *GGPPViewPixel(NSView *view, NSPoint point) {
    if (!view || !NSPointInRect(point, view.bounds)) {
        return nil;
    }
    NSRect sample = NSMakeRect(floor(point.x), floor(point.y), 1, 1);
    NSBitmapImageRep *rep = [view bitmapImageRepForCachingDisplayInRect:sample];
    if (!rep) {
        return nil;
    }
    [view cacheDisplayInRect:sample toBitmapImageRep:rep];
    return GGPPUsableChromeColor([rep colorAtX:0 y:0]);
}

static NSColor *GGPPRawPixel(NSView *view, NSPoint point) {
    if (!view || !NSPointInRect(point, view.bounds)) {
        return nil;
    }
    NSRect sample = NSMakeRect(floor(point.x), floor(point.y), 1, 1);
    NSBitmapImageRep *rep = [view bitmapImageRepForCachingDisplayInRect:sample];
    if (!rep) {
        return nil;
    }
    [view cacheDisplayInRect:sample toBitmapImageRep:rep];
    NSColor *color = [rep colorAtX:0 y:0];
    if (!color) {
        return nil;
    }
    NSColor *rgb = [color colorUsingColorSpace:NSColorSpace.sRGBColorSpace] ?: color;
    CGFloat r = 0, g = 0, b = 0, a = 1;
    @try {
        [rgb getRed:&r green:&g blue:&b alpha:&a];
    } @catch (__unused NSException *ex) {
        return nil;
    }
    if (a < 0.4) {
        return nil;
    }
    return [NSColor colorWithCalibratedRed:r green:g blue:b alpha:1.0];
}

static NSColor *GGPPColorFromCGImage(CGImageRef image) {
    if (!image) {
        return nil;
    }
    size_t width = CGImageGetWidth(image);
    size_t height = CGImageGetHeight(image);
    if (width == 0 || height == 0) {
        return nil;
    }
    size_t capW = width > 4 ? 4 : width;
    size_t capH = height > 4 ? 4 : height;
    size_t count = capW * capH;
    unsigned char *pixels = calloc(count, 4);
    if (!pixels) {
        return nil;
    }
    CGColorSpaceRef space = CGColorSpaceCreateDeviceRGB();
    CGContextRef ctx = CGBitmapContextCreate(pixels,
                                             capW,
                                             capH,
                                             8,
                                             capW * 4,
                                             space,
                                             kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big);
    CGColorSpaceRelease(space);
    if (!ctx) {
        free(pixels);
        return nil;
    }
    CGContextSetBlendMode(ctx, kCGBlendModeCopy);
    CGContextDrawImage(ctx, CGRectMake(0, 0, (CGFloat)capW, (CGFloat)capH), image);
    CGContextRelease(ctx);
    NSInteger rSum = 0, gSum = 0, bSum = 0, n = 0;
    for (size_t i = 0; i < count; i++) {
        unsigned char a = pixels[i * 4 + 3];
        if (a < 102) {
            continue;
        }
        rSum += pixels[i * 4 + 0];
        gSum += pixels[i * 4 + 1];
        bSum += pixels[i * 4 + 2];
        n += 1;
    }
    free(pixels);
    if (n == 0) {
        return nil;
    }
    CGFloat r = (CGFloat)rSum / (255.0 * (CGFloat)n);
    CGFloat g = (CGFloat)gSum / (255.0 * (CGFloat)n);
    CGFloat b = (CGFloat)bSum / (255.0 * (CGFloat)n);
    CGFloat lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (lum < 0.02) {
        return nil;
    }
    return [NSColor colorWithCalibratedRed:r green:g blue:b alpha:1.0];
}

static NSColor *GGPPCapturedWindowPixel(NSWindow *window, NSPoint windowPoint) {
    if (!window || window.windowNumber <= 0) {
        return nil;
    }
    static NSInteger lastWid;
    static NSInteger lastX;
    static NSInteger lastY;
    static NSTimeInterval lastAt;
    static NSColor *lastColor;
    NSInteger wid = window.windowNumber;
    NSInteger qx = (NSInteger)floor(windowPoint.x + 0.5);
    NSInteger qy = (NSInteger)floor(windowPoint.y + 0.5);
    NSTimeInterval now = CACurrentMediaTime();
    if (lastColor && lastWid == wid && lastX == qx && lastY == qy && (now - lastAt) < 0.80) {
        return lastColor;
    }
    NSScreen *primary = NSScreen.screens.firstObject;
    if (!primary) {
        return nil;
    }
    NSRect sample = NSMakeRect(windowPoint.x, windowPoint.y, 2.0, 2.0);
    NSRect screen = [window convertRectToScreen:sample];
    if (NSIsEmptyRect(screen)) {
        return nil;
    }
    CGFloat cgY = NSMaxY(primary.frame) - NSMaxY(screen);
    CGRect capture = CGRectMake(NSMinX(screen), cgY, NSWidth(screen), NSHeight(screen));
    typedef CGImageRef (*GGPPWindowImageFn)(CGRect, CGWindowListOption, CGWindowID, CGWindowImageOption);
    static GGPPWindowImageFn windowImage;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        windowImage = (GGPPWindowImageFn)dlsym(RTLD_DEFAULT, "CGWindowListCreateImage");
    });
    if (!windowImage) {
        return nil;
    }
    CGImageRef image = windowImage(capture,
                                   kCGWindowListOptionIncludingWindow,
                                   (CGWindowID)wid,
                                   kCGWindowImageBoundsIgnoreFraming);
    NSColor *color = GGPPColorFromCGImage(image);
    if (image) {
        CGImageRelease(image);
    }
    if (!color) {
        return nil;
    }
    lastWid = wid;
    lastX = qx;
    lastY = qy;
    lastAt = now;
    lastColor = color;
    return color;
}

static BOOL GGPPHostLooksDark(NSView *host) {
    if (!host) {
        return YES;
    }
    NSAppearance *appearance = host.effectiveAppearance ?: host.window.effectiveAppearance;
    NSString *name = appearance.name ?: @"";
    if ([name localizedCaseInsensitiveContainsString:@"dark"]) {
        return YES;
    }
    @try {
        NSAppearanceName match = [appearance bestMatchFromAppearancesWithNames:@[NSAppearanceNameDarkAqua, NSAppearanceNameAqua]];
        return [match isEqualToString:NSAppearanceNameDarkAqua];
    } @catch (__unused NSException *ex) {
        return YES;
    }
}

static BOOL GGPPChromeFillMatchesHost(NSView *host, NSColor *fill) {
    if (!host || !fill) {
        return NO;
    }
    NSColor *rgb = [fill colorUsingColorSpace:NSColorSpace.sRGBColorSpace] ?: fill;
    CGFloat r = 0, g = 0, b = 0, a = 1;
    @try {
        [rgb getRed:&r green:&g blue:&b alpha:&a];
    } @catch (__unused NSException *ex) {
        return NO;
    }
    CGFloat luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (GGPPHostLooksDark(host)) {
        return luma <= 0.28;
    }
    return luma >= 0.62;
}

static NSColor *GGPPChromeFill(NSView *host, NSRect slot) {
    if (!host) {
        return nil;
    }
    NSString *hostName = NSStringFromClass(host.class);
    if ([hostName containsString:@"NSThemeFrame"] || [hostName containsString:@"NSNextStepFrame"]) {
        NSPoint probes[] = {
            NSMakePoint(MAX(2.0, NSMinX(slot) - 24.0), NSMidY(slot)),
            NSMakePoint(MAX(2.0, NSMinX(slot) - 8.0), NSMidY(slot)),
            NSMakePoint(MAX(2.0, NSMinX(host.bounds) + 120.0), NSMidY(slot)),
        };
        for (size_t i = 0; i < sizeof(probes) / sizeof(probes[0]); i++) {
            NSColor *fill = GGPPViewPixel(host, probes[i]);
            if (!fill) {
                continue;
            }
            NSColor *rgb = [fill colorUsingColorSpace:NSColorSpace.sRGBColorSpace] ?: fill;
            CGFloat r = 0, g = 0, b = 0, a = 1;
            @try {
                [rgb getRed:&r green:&g blue:&b alpha:&a];
            } @catch (__unused NSException *ex) {
                continue;
            }
            if (a >= 0.4) {
                return [NSColor colorWithCalibratedRed:r green:g blue:b alpha:1.0];
            }
        }
        return nil;
    }
    NSRect bounds = host.bounds;
    NSPoint probes[] = {
        NSMakePoint(MIN(NSMaxX(bounds) - 2.0, NSMaxX(slot) + 8.0), MAX(1.0, NSMinY(slot) + 1.0)),
        NSMakePoint(MIN(NSMaxX(bounds) - 2.0, NSMaxX(slot) + 8.0), NSMidY(slot)),
        NSMakePoint(MAX(1.0, NSMinX(slot) - 6.0), NSMidY(slot)),
        NSMakePoint(MAX(1.0, NSMinX(slot) - 18.0), NSMidY(slot)),
        NSMakePoint(MAX(1.0, NSMinX(bounds) + 2.0), MAX(1.0, NSMinY(bounds) + 1.0)),
        NSMakePoint(MAX(1.0, NSMidX(bounds)), MAX(1.0, NSMinY(bounds) + 1.0)),
    };
    for (size_t i = 0; i < sizeof(probes) / sizeof(probes[0]); i++) {
        NSColor *fill = GGPPViewPixel(host, probes[i]);
        if (fill && GGPPChromeFillMatchesHost(host, fill)) {
            return fill;
        }
    }
    if (host.window.backgroundColor) {
        NSColor *windowFill = GGPPUsableChromeColor(host.window.backgroundColor);
        if (windowFill && GGPPChromeFillMatchesHost(host, windowFill)) {
            return windowFill;
        }
    }
    return nil;
}

static NSView *GGPPStableCoverHost(NSView *view, BOOL sidebar) {
    NSView *current = view;
    while (current) {
        NSString *name = NSStringFromClass(current.class);
        if (sidebar && [name containsString:@"NSSplitViewItemViewWrapper"]) {
            return current;
        }
        current = current.superview;
    }
    return view;
}

static void GGPPRemoveChromeCoverIdent(NSView *host, NSString *ident) {
    if (!host || ident.length == 0) {
        return;
    }
    GGPPEnsureHideSet();
    for (NSView *sub in [host.subviews copy]) {
        if (![sub.identifier isEqualToString:ident]) {
            continue;
        }
        [sub removeFromSuperview];
        [GGPPChromeCovers removeObject:sub];
    }
}

static void GGPPRemoveShareCoverLeftovers(NSView *keepHost, NSString *ident) {
    if (!keepHost || ident.length == 0) {
        return;
    }
    NSView *theme = keepHost.window.contentView.superview;
    if (theme && theme != keepHost) {
        GGPPRemoveChromeCoverIdent(theme, ident);
    }
    NSView *cur = keepHost.superview;
    for (NSInteger hop = 0; hop < 10 && cur; hop++, cur = cur.superview) {
        GGPPRemoveChromeCoverIdent(cur, ident);
        NSString *name = NSStringFromClass(cur.class);
        if ([name containsString:@"NSThemeFrame"] || [name containsString:@"NSNextStepFrame"]) {
            break;
        }
    }
}

static NSWindow *GGPPShareShield;
static NSInteger GGPPShareShieldParentNumber;
static NSRect GGPPShareShieldPlacedFrame;

@interface GGPPShareShieldWindow : NSPanel
@end
@implementation GGPPShareShieldWindow
- (BOOL)canBecomeKeyWindow {
    return NO;
}
- (BOOL)canBecomeMainWindow {
    return NO;
}
@end

static void GGPPPlaceShareShield(NSWindow *parent, NSView *fromView, NSRect localSlot, NSColor *fill) {
    if (!parent || !fromView || !fill) {
        return;
    }
    NSRect winRect = [fromView convertRect:localSlot toView:nil];
    if (NSIsEmptyRect(winRect) || winRect.size.width < 8.0 || winRect.size.height < 8.0) {
        return;
    }
    NSRect screen = NSIntegralRect([parent convertRectToScreen:winRect]);
    if (!GGPPShareShield) {
        GGPPShareShield = [[GGPPShareShieldWindow alloc] initWithContentRect:screen
                                                                   styleMask:(NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel)
                                                                     backing:NSBackingStoreBuffered
                                                                       defer:NO];
        NSPanel *panel = (NSPanel *)GGPPShareShield;
        panel.floatingPanel = YES;
        panel.becomesKeyOnlyIfNeeded = YES;
        panel.worksWhenModal = YES;
        GGPPShareShield.opaque = YES;
        GGPPShareShield.hasShadow = NO;
        GGPPShareShield.releasedWhenClosed = NO;
        GGPPShareShield.hidesOnDeactivate = NO;
        GGPPShareShield.animationBehavior = NSWindowAnimationBehaviorNone;
        GGPPShareShield.excludedFromWindowsMenu = YES;
        GGPPShareShield.ignoresMouseEvents = YES;
        GGPPShareShield.level = NSFloatingWindowLevel;
        GGPPShareShield.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces |
                                             NSWindowCollectionBehaviorTransient |
                                             NSWindowCollectionBehaviorFullScreenAuxiliary |
                                             NSWindowCollectionBehaviorIgnoresCycle;
        if ([GGPPShareShield respondsToSelector:@selector(setAccessibilityElement:)]) {
            [(id)GGPPShareShield setAccessibilityElement:NO];
        }
    }
    if (GGPPShareShield.parentWindow) {
        [GGPPShareShield.parentWindow removeChildWindow:GGPPShareShield];
    }
    GGPPShareShield.backgroundColor = fill;
    GGPPShareShield.alphaValue = 1.0;
    GGPPShareShield.level = NSFloatingWindowLevel;
    GGPPShareShield.appearance = parent.effectiveAppearance ?: GGPPShareShield.appearance;
    BOOL frameChanged = (fabs(NSMinX(GGPPShareShield.frame) - NSMinX(screen)) >= 1.0 ||
                         fabs(NSMinY(GGPPShareShield.frame) - NSMinY(screen)) >= 1.0 ||
                         fabs(NSWidth(GGPPShareShield.frame) - NSWidth(screen)) >= 1.0 ||
                         fabs(NSHeight(GGPPShareShield.frame) - NSHeight(screen)) >= 1.0);
    if (frameChanged) {
        [GGPPShareShield setFrame:screen display:NO];
    }
    if (parent.isVisible) {
        BOOL placedChanged = (fabs(NSMinX(GGPPShareShieldPlacedFrame) - NSMinX(screen)) >= 1.0 ||
                              fabs(NSMinY(GGPPShareShieldPlacedFrame) - NSMinY(screen)) >= 1.0 ||
                              fabs(NSWidth(GGPPShareShieldPlacedFrame) - NSWidth(screen)) >= 1.0 ||
                              fabs(NSHeight(GGPPShareShieldPlacedFrame) - NSHeight(screen)) >= 1.0);
        BOOL needOrder = !GGPPShareShield.isVisible ||
                         frameChanged ||
                         GGPPShareShieldParentNumber != parent.windowNumber ||
                         placedChanged;
        if (needOrder) {
            [GGPPShareShield orderWindow:NSWindowAbove relativeTo:parent.windowNumber];
            GGPPShareShieldParentNumber = parent.windowNumber;
            GGPPShareShieldPlacedFrame = screen;
        }
    } else if (GGPPShareShield.isVisible) {
        [GGPPShareShield orderOut:nil];
        GGPPShareShieldParentNumber = 0;
        GGPPShareShieldPlacedFrame = NSZeroRect;
    }
    static NSInteger shieldLogs;
    if (shieldLogs < 8) {
        shieldLogs += 1;
        GGPPLog(@"cover share shield %@ fill=%@ key=%d ordered=%d",
                NSStringFromRect(screen),
                fill,
                GGPPShareShield.isKeyWindow,
                GGPPShareShield.isVisible);
    }
}

static void GGPPPlaceChromeCover(NSView *paintHost, NSRect slot, NSString *reason, BOOL sidebar, NSView *above) {
    if (!paintHost) {
        return;
    }
    GGPPEnsureHideSet();
    /* Never clear an identity/footer clip to place a chrome cover. */
    NSString *ident = [NSString stringWithFormat:@"GGPP.ChromeCover.%@", reason ?: @"slot"];
    BOOL share = [reason isEqualToString:@"share"];
    NSView *host = paintHost;
    if (!share && !sidebar && [reason isEqualToString:@"chrome slot"] && paintHost.window) {
        NSRect probe = NSIntersectionRect(slot, paintHost.bounds);
        NSRect winSlot = [paintHost convertRect:probe toView:nil];
        if (!NSIsEmptyRect(winSlot) &&
            NSMinX(winSlot) >= 200.0 &&
            NSMinY(winSlot) >= paintHost.window.frame.size.height - 90.0 &&
            probe.size.width <= 56.0 && probe.size.height <= 56.0) {
            return;
        }
    }
    if (sidebar || !share) {
        host = GGPPStableCoverHost(paintHost, sidebar) ?: paintHost;
    }
    NSString *hostName = NSStringFromClass(host.class);
    if ((share || [reason isEqualToString:@"chrome slot"]) &&
        ([hostName containsString:@"NSThemeFrame"] || [hostName containsString:@"NSNextStepFrame"])) {
        return;
    }
    NSRect local = NSIntersectionRect(slot, paintHost.bounds);
    NSRect coverRect = NSIsEmptyRect(local) ? NSZeroRect : [host convertRect:local fromView:paintHost];
    NSRect winRect = NSIsEmptyRect(coverRect) ? NSZeroRect : [host convertRect:coverRect toView:nil];
    BOOL identityBand = !share &&
                        !NSIsEmptyRect(winRect) &&
                        NSMinX(winRect) <= 280.0 &&
                        NSMinY(winRect) <= 160.0 &&
                        coverRect.size.height <= 110.0;
    BOOL composerHost = GGPPViewIsComposerBranch(paintHost) ||
                        GGPPViewContainsComposer(paintHost) ||
                        GGPPViewIsComposerBranch(host) ||
                        GGPPViewContainsComposer(host) ||
                        GGPPViewLooksComposerChrome(paintHost) ||
                        GGPPViewLooksComposerChrome(host);
    BOOL contentColumn = !share &&
                         paintHost.window &&
                         !NSIsEmptyRect(winRect) &&
                         NSMinX(winRect) >= 232.0 &&
                         NSMinY(winRect) < paintHost.window.frame.size.height - 90.0;
    if (identityBand ||
        contentColumn ||
        [reason containsString:@"identity"] ||
        [reason isEqualToString:@"disclaimer"] ||
        (composerHost && (!share || coverRect.size.width > 48.0 || coverRect.size.height > 48.0))) {
        /* Glass sidebar / composer: never paint a sampled/black bar. */
        GGPPRemoveChromeCoverIdent(paintHost, ident);
        if (host != paintHost) {
            GGPPRemoveChromeCoverIdent(host, ident);
        }
        return;
    }
    BOOL tiny = NSIsEmptyRect(local) || local.size.width < 8.0 || local.size.height < 8.0 ||
                NSIsEmptyRect(coverRect) || coverRect.size.width < 8.0 || coverRect.size.height < 8.0;
    BOOL huge = coverRect.size.height > 120.0 ||
                coverRect.size.height > host.bounds.size.height * 0.45;
    if (!sidebar && ![reason isEqualToString:@"disclaimer"] &&
        coverRect.size.width > host.bounds.size.width * 0.45) {
        huge = YES;
    }
    if (share) {
        huge = coverRect.size.width > 48.0 || coverRect.size.height > 48.0;
    }
    if (tiny || huge) {
        GGPPRemoveChromeCoverIdent(paintHost, ident);
        if (host != paintHost) {
            GGPPRemoveChromeCoverIdent(host, ident);
        }
        return;
    }
    NSColor *fill = nil;
    if (sidebar) {
        NSRect sample = NSMakeRect(8.0, MAX(1.0, NSMidY(coverRect) - 1.0), 12.0, 2.0);
        fill = GGPPChromeFill(host, sample);
    } else if (share && host.window) {
        NSView *theme = host.window.contentView.superview ?: host.window.contentView;
        NSRect hostWin = [host convertRect:host.bounds toView:nil];
        NSPoint winProbes[] = {
            NSMakePoint(MAX(2.0, NSMinX(hostWin) - 80.0), NSMidY(hostWin)),
            NSMakePoint(MAX(2.0, NSMinX(hostWin) - 140.0), NSMidY(hostWin)),
            NSMakePoint(MAX(2.0, NSMinX(hostWin) - 40.0), NSMidY(hostWin)),
        };
        NSColor *best = nil;
        CGFloat bestLum = -1.0;
        for (size_t i = 0; i < sizeof(winProbes) / sizeof(winProbes[0]); i++) {
            NSColor *probe = GGPPCapturedWindowPixel(host.window, winProbes[i]);
            if (!probe) {
                NSPoint local = [theme convertPoint:winProbes[i] fromView:nil];
                probe = GGPPRawPixel(theme, local);
            }
            if (!probe) {
                continue;
            }
            NSColor *rgb = [probe colorUsingColorSpace:NSColorSpace.sRGBColorSpace] ?: probe;
            CGFloat r = 0, g = 0, b = 0, a = 1;
            @try {
                [rgb getRed:&r green:&g blue:&b alpha:&a];
            } @catch (__unused NSException *ex) {
                continue;
            }
            CGFloat lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            if (lum > bestLum) {
                best = probe;
                bestLum = lum;
            }
        }
        fill = best;
        if (!fill && host.window.contentView) {
            NSRect cb = host.window.contentView.bounds;
            fill = GGPPCapturedWindowPixel(host.window,
                                           NSMakePoint(MAX(2.0, cb.size.width * 0.62),
                                                       MAX(2.0, cb.size.height * 0.55)));
            if (!fill) {
                fill = GGPPRawPixel(host.window.contentView,
                                    NSMakePoint(MAX(2.0, cb.size.width * 0.62),
                                                MAX(2.0, cb.size.height * 0.55)));
            }
        }
        if (!fill) {
            fill = GGPPHostLooksDark(host)
                ? [NSColor colorWithCalibratedWhite:0.11 alpha:1.0]
                : [NSColor colorWithCalibratedWhite:0.96 alpha:1.0];
        }
        if (fill && GGPPHostLooksDark(host)) {
            NSColor *rgb = [fill colorUsingColorSpace:NSColorSpace.sRGBColorSpace] ?: fill;
            CGFloat r = 0, g = 0, b = 0, a = 1;
            @try {
                [rgb getRed:&r green:&g blue:&b alpha:&a];
            } @catch (__unused NSException *ex) {
                r = g = b = 0;
            }
            CGFloat lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            if (lum < 0.11) {
                fill = [NSColor colorWithCalibratedWhite:0.11 alpha:1.0];
            }
        }
    } else {
        fill = GGPPChromeFill(host, coverRect);
    }
    if (!fill) {
        GGPPRemoveChromeCoverIdent(paintHost, ident);
        if (host != paintHost) {
            GGPPRemoveChromeCoverIdent(host, ident);
        }
        return;
    }
    if (share) {
        GGPPRemoveShareCoverLeftovers(host, ident);
    }
    GGPPChromeCover *cover = nil;
    for (NSView *sub in [host.subviews copy]) {
        if ([sub.identifier isEqualToString:ident] && [sub isKindOfClass:[GGPPChromeCover class]]) {
            cover = (GGPPChromeCover *)sub;
            break;
        }
    }
    if (!cover) {
        cover = [[GGPPChromeCover alloc] initWithFrame:coverRect];
        cover.identifier = ident;
        cover.wantsLayer = YES;
        cover.layer.name = ident;
    } else if (!NSEqualRects(cover.frame, coverRect)) {
        cover.frame = coverRect;
    }
    cover.wantsLayer = YES;
    NSView *relative = (above && above != cover && above.superview == host) ? above : nil;
    [host addSubview:cover positioned:NSWindowAbove relativeTo:relative];
    if (share) {
        [host addSubview:cover];
        cover.layer.zPosition = 100000.0;
        NSString *paintName = NSStringFromClass(host.class);
        if ([paintName containsString:@"_NSGraphicsView"]) {
            host.wantsLayer = YES;
            CGFloat cut = 36.0;
            if (coverRect.size.width >= 24.0 && coverRect.size.width <= 40.0) {
                cut = MAX(32.0, MIN(40.0, NSMaxX(coverRect)));
            }
            if (host.bounds.size.width - cut < 48.0) {
                cut = MAX(0.0, host.bounds.size.width - 64.0);
            }
            CAShapeLayer *mask = nil;
            if ([host.layer.mask isKindOfClass:[CAShapeLayer class]] &&
                [host.layer.mask.name isEqualToString:@"GGPP.ShareClip"]) {
                mask = (CAShapeLayer *)host.layer.mask;
            } else {
                mask = [CAShapeLayer layer];
                mask.name = @"GGPP.ShareClip";
            }
            mask.frame = host.bounds;
            CGMutablePathRef path = CGPathCreateMutable();
            CGRect keep = CGRectMake(cut,
                                     0.0,
                                     MAX(8.0, host.bounds.size.width - cut),
                                     host.bounds.size.height);
            CGPathAddRect(path, NULL, keep);
            mask.path = path;
            CGPathRelease(path);
            mask.fillColor = [NSColor blackColor].CGColor;
            host.layer.mask = mask;
            if (GGPPShareShield && GGPPShareShield.isVisible) {
                [GGPPShareShield orderOut:nil];
                GGPPShareShieldParentNumber = 0;
                GGPPShareShieldPlacedFrame = NSZeroRect;
            }
            cover.layer.backgroundColor = [NSColor clearColor].CGColor;
            static NSInteger shareClipLogs;
            if (shareClipLogs < 8) {
                shareClipLogs += 1;
                GGPPLog(@"cover share clip cut=%.1f keep=%@ host=%@ bounds=%@",
                        cut,
                        NSStringFromRect(NSMakeRect(keep.origin.x, keep.origin.y, keep.size.width, keep.size.height)),
                        paintName,
                        NSStringFromRect(host.bounds));
            }
        } else {
            cover.layer.backgroundColor = fill.CGColor;
        }
    } else {
        cover.layer.zPosition = 1000.0;
        cover.layer.backgroundColor = fill.CGColor;
    }
    [GGPPChromeCovers addObject:cover];
    static NSInteger coverLogs;
    static NSInteger shareCoverLogs;
    BOOL shouldLog = share ? (shareCoverLogs < 8) : (coverLogs < 8);
    if (shouldLog) {
        if (share) {
            shareCoverLogs += 1;
        } else {
            coverLogs += 1;
        }
        GGPPLog(@"cover %@ %@ in %@ bounds=%@ above=%@",
                reason ?: @"slot",
                NSStringFromRect(coverRect),
                NSStringFromClass(host.class),
                NSStringFromRect(host.bounds),
                relative ? NSStringFromClass(relative.class) : @"-");
    }
}


void GGPPCoverChromeSlotAbove(NSView *host, NSView *relative, NSRect slotInHost, NSString *reason) {
    GGPPPlaceChromeCover(host, slotInHost, reason ?: @"share", NO, relative);
}

static NSRect GGPPViewWindowRect(NSView *view) {
    if (!view) {
        return NSZeroRect;
    }
    return [view convertRect:view.bounds toView:nil];
}

static BOOL GGPPWindowRectCoversLeftStrip(NSRect win) {
    return win.origin.x <= 40.0 && NSMaxX(win) >= 80.0;
}

static BOOL GGPPViewLooksComposerChrome(NSView *view) {
    if (!view || !view.window || [view.identifier hasPrefix:@"GGPP."]) {
        return NO;
    }
    NSRect win = GGPPViewWindowRect(view);
    NSSize size = view.bounds.size;
    if (NSMinX(win) < 232.0 ||
        size.width < 280.0 || size.width > 1400.0 ||
        size.height < 16.0 || size.height > 360.0) {
        return NO;
    }
    if (NSMinY(win) >= view.window.frame.size.height - 90.0) {
        return NO;
    }
    NSString *name = NSStringFromClass(view.class);
    NSString *ident = view.identifier ?: @"";
    BOOL classOk = [name containsString:@"NSHostingView"] ||
                   [name containsString:@"NSCoreHostingView"] ||
                   [name containsString:@"NSGlassEffectView"] ||
                   [name containsString:@"BottomAnchoredListCell"] ||
                   [name containsString:@"ChatInput"] ||
                   [name containsString:@"RichInput"];
    if (!classOk && !GGPPClassLooksComposer(name, ident)) {
        return NO;
    }
    NSResponder *fr = view.window.firstResponder;
    if ([fr isKindOfClass:[NSView class]]) {
        for (NSView *node = (NSView *)fr; node; node = node.superview) {
            if (node == view) {
                return YES;
            }
        }
    }
    if (GGPPClassLooksComposer(name, ident)) {
        return YES;
    }
    for (NSString *label in GGPPElementLabels(view)) {
        if ([label containsString:@"分配任务"] ||
            [label containsString:@"描述任务"] ||
            [label containsString:@"问问 Gemini"] ||
            [label containsString:@"询问 Gemini"] ||
            [label containsString:@"Ask Gemini"] ||
            [label containsString:@"输入 @"] ||
            [label containsString:@"输入@"]) {
            return YES;
        }
    }
    return NO;
}

static BOOL GGPPLayerIsDescendant(CALayer *layer, CALayer *ancestor) {
    if (!layer || !ancestor) {
        return NO;
    }
    for (CALayer *cur = layer; cur; cur = cur.superlayer) {
        if (cur == ancestor) {
            return YES;
        }
    }
    return NO;
}

static NSRect GGPPLayerWindowRect(NSView *host, CALayer *layer) {
    if (!host || !layer || !host.layer || !GGPPLayerIsDescendant(layer, host.layer)) {
        return NSZeroRect;
    }
    CGRect frame = [layer convertRect:layer.bounds toLayer:host.layer];
    NSRect inHost = NSMakeRect(frame.origin.x, frame.origin.y,
                               CGRectGetWidth(frame), CGRectGetHeight(frame));
    return [host convertRect:inHost toView:nil];
}

static NSView *GGPPViewForLayer(CALayer *layer) {
    for (CALayer *cur = layer; cur; cur = cur.superlayer) {
        if ([cur.delegate isKindOfClass:[NSView class]]) {
            return (NSView *)cur.delegate;
        }
    }
    return nil;
}

static BOOL GGPPHostLooksComposer(NSView *host) {
    if (!host) {
        return NO;
    }
    NSSize size = host.bounds.size;
    /* 160–320 × ≥400 left rail is the sidebar, never the composer. */
    if (size.width >= 160.0 && size.width <= 320.0 && size.height >= 400.0 &&
        GGPPWindowRectCoversLeftStrip(GGPPViewWindowRect(host))) {
        return NO;
    }
    return GGPPViewIsComposerBranch(host) ||
           GGPPViewContainsComposer(host) ||
           GGPPViewLooksComposerChrome(host);
}

static BOOL GGPPIdentityHidePlan(void) {
    return GGPPEffectiveOn(GGPPPatchNamed(@"streamerMode")) ||
           (GGPPPatchNamed(@"noSidebarIdentity") &&
            GGPPEffectiveOn(GGPPPatchNamed(@"noSidebarIdentity")) &&
            GGPPBoolSetting(GGPPPatchNamed(@"noSidebarIdentity"), @"hidePlan", NO));
}

static BOOL GGPPIdentityLayerInNameSlot(NSView *host, CALayer *layer) {
    if (!host || !layer || !host.layer || !GGPPLayerIsDescendant(layer, host.layer)) {
        return NO;
    }
    if (GGPPHostLooksComposer(host)) {
        return NO;
    }
    NSRect hostWin = GGPPViewWindowRect(host);
    if (!GGPPWindowRectCoversLeftStrip(hostWin)) {
        return NO;
    }
    CGRect frame = [layer convertRect:layer.bounds toLayer:host.layer];
    CGFloat x = CGRectGetMinX(frame);
    CGFloat y = CGRectGetMinY(frame);
    CGFloat w = CGRectGetWidth(frame);
    CGFloat h = CGRectGetHeight(frame);
    if (x < 40.0 || x >= 140.0 || h < 8.0 || h > 40.0 || w < 12.0 || w > 200.0) {
        return NO;
    }
    if (x < 48.0 && w <= 56.0 && h >= 22.0 && fabs(w - h) <= 10.0) {
        return NO;
    }
    CGFloat hostH = host.bounds.size.height;
    BOOL hidePlan = GGPPIdentityHidePlan();
    CGFloat slotH = hidePlan ? 56.0 : 20.0;
    CGFloat nameY = host.isFlipped ? MAX(0.0, hostH - (hidePlan ? 56.0 : 40.0))
                                   : (hidePlan ? 0.0 : 18.0);
    BOOL inNameBand = (y + h >= nameY - 4.0) && (y <= nameY + slotH + 4.0);
    if (hostH > 120.0 && !inNameBand) {
        return NO;
    }
    return YES;
}

static BOOL GGPPShouldMaskSidebarIdentityFooter(NSView *view) {
    if (!view) {
        return NO;
    }
    GGPPPatch *patch = GGPPPatchNamed(@"noSidebarIdentity");
    BOOL hideName = patch && GGPPEffectiveOn(patch) && GGPPBoolSetting(patch, @"hideName", YES);
    BOOL streamer = GGPPEffectiveOn(GGPPPatchNamed(@"streamerMode"));
    GGPPPatch *custom = GGPPPatchNamed(@"customSidebarIdentity");
    BOOL customName = custom && GGPPEffectiveOn(custom) &&
                      [GGPPStringSetting(custom, @"displayName", @"") stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]].length > 0;
    if (!hideName && !streamer && !customName) {
        return NO;
    }
    NSString *name = NSStringFromClass(view.class);
    if (![name containsString:@"FocusRingView"] && ![name containsString:@"KeyViewProxy"]) {
        return NO;
    }
    NSSize size = view.bounds.size;
    if (size.width < 160.0 || size.width > 320.0) {
        return NO;
    }
    if (size.height < 36.0 || size.height > 80.0) {
        return NO;
    }
    NSRect win = GGPPViewWindowRect(view);
    return GGPPWindowRectCoversLeftStrip(win) && win.origin.y <= 160.0;
}

static BOOL GGPPLooksSidebarPaintHost(NSView *view) {
    if (!view) {
        return NO;
    }
    NSString *name = NSStringFromClass(view.class);
    NSSize size = view.bounds.size;
    if (size.width < 160.0 || size.width > 320.0) {
        return NO;
    }
    if (!([name containsString:@"ContentHolderView"] ||
          [name containsString:@"NSHostingView"] ||
          [name containsString:@"NSCoreHostingView"] ||
          [name containsString:@"NSGlassEffectView"])) {
        return NO;
    }
    NSRect win = GGPPViewWindowRect(view);
    if (win.origin.x <= 1.0 && win.origin.y <= 1.0 && size.height < 400.0) {
        return NO;
    }
    if (!GGPPWindowRectCoversLeftStrip(win)) {
        return NO;
    }
    if (size.height < 400.0 &&
        ![name containsString:@"ContentHolderView"] &&
        ![name containsString:@"NSGlassEffectView"]) {
        return NO;
    }
    return YES;
}

static BOOL GGPPLooksSidebarRail(NSView *view) {
    if (!view) {
        return NO;
    }
    NSSize size = view.bounds.size;
    if (size.width < 160.0 || size.width > 320.0 || size.height < 400.0) {
        return NO;
    }
    if (!GGPPWindowRectCoversLeftStrip(GGPPViewWindowRect(view))) {
        return NO;
    }
    NSString *name = NSStringFromClass(view.class);
    return [name containsString:@"NSGlassEffectView"] ||
           [name containsString:@"ContentHolderView"] ||
           [name containsString:@"NSHostingView"] ||
           [name containsString:@"NSCoreHostingView"];
}

static void GGPPLogStreamerCandidate(NSView *view) {
    static NSInteger logs;
    if (logs >= 8 || !view) {
        return;
    }
    NSString *name = NSStringFromClass(view.class);
    if (![name containsString:@"Glass"] &&
        ![name containsString:@"Hosting"] &&
        ![name containsString:@"KeyViewProxy"] &&
        ![name containsString:@"FocusRing"] &&
        ![name containsString:@"ContentHolder"]) {
        return;
    }
    logs += 1;
    NSRect win = GGPPViewWindowRect(view);
    GGPPLog(@"streamer punch cand %@ frame=%@ bounds=%@ win=%@ rail=%d footer=%d",
            name,
            NSStringFromRect(view.frame),
            NSStringFromRect(view.bounds),
            NSStringFromRect(win),
            GGPPLooksSidebarRail(view) ? 1 : 0,
            GGPPShouldMaskSidebarIdentityFooter(view) ? 1 : 0);
}

static NSView *GGPPSidebarIdentityPaintHost(NSView *footer) {
    NSView *current = footer;
    NSView *best = nil;
    for (NSInteger hops = 0; hops < 16 && current; hops++, current = current.superview) {
        NSString *name = NSStringFromClass(current.class);
        if ([name containsString:@"NSSplitViewItemViewWrapper"]) {
            break;
        }
        if (GGPPLooksSidebarPaintHost(current)) {
            best = current;
            if ([name containsString:@"NSGlassEffectView"]) {
                break;
            }
        }
    }
    return best;
}

static BOOL GGPPLooksSidebarGlass(NSView *view) {
    if (!view) {
        return NO;
    }
    NSString *name = NSStringFromClass(view.class);
    return [name containsString:@"NSGlassEffectView"] ||
           [name containsString:@"ContentHolder"];
}

static void GGPPMarkHidden(NSView *view);

static void GGPPRemoveIdentityCover(NSView *host) {
    if (!host) {
        return;
    }
    NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:host];
    while (stack.count) {
        NSView *view = stack.lastObject;
        [stack removeLastObject];
        for (NSView *sub in [view.subviews copy]) {
            NSString *ident = sub.identifier ?: @"";
            if ([ident isEqualToString:@"GGPP.StreamerIdentityCover"] ||
                [ident isEqualToString:@"GGPP.ChromeCover.sidebar identity"] ||
                [ident hasPrefix:@"GGPP.IdentityCover"] ||
                [sub isKindOfClass:[GGPPIdentityCover class]]) {
                [sub removeFromSuperview];
                [GGPPChromeCovers removeObject:sub];
                continue;
            }
            [stack addObject:sub];
        }
    }
}

static BOOL GGPPIdentityRectLooksAvatar(NSRect rect) {
    CGFloat w = rect.size.width;
    CGFloat h = rect.size.height;
    if (!(w >= 22.0 && w <= 56.0 && h >= 22.0 && h <= 56.0 && fabs(w - h) <= 10.0)) {
        return NO;
    }
    /* W is left of the name; Pro is a similar square to the right. */
    return NSMinX(rect) < 48.0 || NSMinX(rect) >= 140.0;
}

static BOOL GGPPIdentityRectLooksText(NSRect rect) {
    CGFloat w = rect.size.width;
    CGFloat h = rect.size.height;
    if (w < 12.0 || w > 280.0 || h < 8.0 || h > 56.0) {
        return NO;
    }
    /* A full-width strip that still covers the W must be recursed, not hidden. */
    if (NSMinX(rect) < 40.0 && w > 80.0 && h >= 20.0) {
        return NO;
    }
    if (h <= 28.0) {
        return YES;
    }
    return w > h + 4.0;
}

static CFMutableSetRef GGPPMarkedHiddenLayerSet;
static os_unfair_lock GGPPMarkedLayerLock = OS_UNFAIR_LOCK_INIT;

static void GGPPAddMarkedLayer(CALayer *layer) {
    if (!layer) {
        return;
    }
    os_unfair_lock_lock(&GGPPMarkedLayerLock);
    if (!GGPPMarkedHiddenLayerSet) {
        GGPPMarkedHiddenLayerSet = CFSetCreateMutable(kCFAllocatorDefault, 0, NULL);
    }
    CFSetAddValue(GGPPMarkedHiddenLayerSet, (__bridge const void *)layer);
    os_unfair_lock_unlock(&GGPPMarkedLayerLock);
}

static void GGPPRemoveMarkedLayer(CALayer *layer) {
    if (!layer) {
        return;
    }
    os_unfair_lock_lock(&GGPPMarkedLayerLock);
    if (GGPPMarkedHiddenLayerSet) {
        CFSetRemoveValue(GGPPMarkedHiddenLayerSet, (__bridge const void *)layer);
    }
    os_unfair_lock_unlock(&GGPPMarkedLayerLock);
}

static BOOL GGPPLayerInMarkedSet(CALayer *layer) {
    if (!layer) {
        return NO;
    }
    os_unfair_lock_lock(&GGPPMarkedLayerLock);
    BOOL hit = GGPPMarkedHiddenLayerSet &&
               CFSetContainsValue(GGPPMarkedHiddenLayerSet, (__bridge const void *)layer);
    os_unfair_lock_unlock(&GGPPMarkedLayerLock);
    return hit;
}

static BOOL GGPPLayerKeepIdentityHidden(CALayer *layer) {
    return layer && [objc_getAssociatedObject(layer, GGPPIdentityKeepHiddenKey) boolValue];
}

static BOOL GGPPLayerKeepIdentityMasked(CALayer *layer) {
    return layer && [objc_getAssociatedObject(layer, GGPPIdentityKeepMaskedKey) boolValue];
}

static void GGPPInstallIdentityLayerHooks(void);
static BOOL GGPPLayerIsMicControl(CALayer *layer);
static BOOL GGPPLayerIsComposerTextGlyph(CALayer *layer, NSView *host);

static NSMapTable<CALayer *, NSView *> *GGPPMicGlyphOwners(void) {
    static NSMapTable<CALayer *, NSView *> *table;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        table = [NSMapTable weakToWeakObjectsMapTable];
    });
    return table;
}

BOOL GGPPLayerKeepMicHidden(CALayer *layer) {
    return layer && [objc_getAssociatedObject(layer, GGPPMicKeepHiddenKey) boolValue];
}

static NSString *GGPPMicOwnerIdent(NSView *owner) {
    if (!owner) {
        return @"";
    }
    NSString *ident = owner.identifier ?: @"";
    @try {
        if ([owner respondsToSelector:@selector(accessibilityIdentifier)]) {
            NSString *ax = [owner accessibilityIdentifier];
            if (ax.length) {
                ident = ax;
            }
        }
    } @catch (__unused NSException *ex) {
    }
    return ident;
}

static BOOL GGPPMicIdentIsPrimary(NSString *ident) {
    return [ident isEqualToString:@"mic_button"] ||
           [ident isEqualToString:@"tab_stop_mic_button"];
}

BOOL GGPPLayerMatchesMarkedMicGlyph(CALayer *layer) {
    if (!layer || [layer.name hasPrefix:@"GGPP."]) {
        return NO;
    }
    CGSize sz = layer.bounds.size;
    if (sz.width < 4.0 || sz.height < 4.0 || sz.width > 42.0 || sz.height > 42.0) {
        return NO;
    }
    NSView *owner = [GGPPMicGlyphOwners() objectForKey:layer];
    if (!owner || !owner.window) {
        return NO;
    }
    NSString *ident = GGPPMicOwnerIdent(owner);
    NSString *cls = NSStringFromClass(owner.class);
    BOOL looksMic = GGPPMicIdentIsPrimary(ident) ||
                    (![ident containsString:@"send"] &&
                     owner.bounds.size.width <= 48.0 &&
                     owner.bounds.size.height <= 48.0 &&
                     ([cls containsString:@"StaticTooltip"] || [cls containsString:@"LumiKey"]));
    if (!looksMic) {
        return NO;
    }
    NSView *live = GGPPViewForLayer(layer);
    if ((live || sz.width > 36.0 || sz.height > 36.0 || sz.width > sz.height + 2.0) &&
        GGPPLayerIsComposerTextGlyph(layer, live)) {
        return NO;
    }
    NSString *liveIdent = live.identifier ?: @"";
    if ([liveIdent containsString:@"send_button"] || [liveIdent containsString:@"send-button"]) {
        return NO;
    }
    return YES;
}

void GGPPMarkMicGlyphLayerHidden(CALayer *layer, NSView *micView) {
    if (!layer || !micView || [layer.name hasPrefix:@"GGPP."]) {
        return;
    }
    NSView *live = GGPPViewForLayer(layer);
    if (GGPPLayerIsComposerTextGlyph(layer, live)) {
        return;
    }
    NSString *liveIdent = live.identifier ?: @"";
    if ([liveIdent containsString:@"send_button"] || [liveIdent containsString:@"send-button"]) {
        return;
    }
    GGPPInstallIdentityLayerHooks();
    NSView *existing = [GGPPMicGlyphOwners() objectForKey:layer];
    BOOL keepExisting = existing && existing.window &&
                        GGPPMicIdentIsPrimary(GGPPMicOwnerIdent(existing)) &&
                        !GGPPMicIdentIsPrimary(GGPPMicOwnerIdent(micView));
    if (!keepExisting) {
        [GGPPMicGlyphOwners() setObject:micView forKey:layer];
    }
    objc_setAssociatedObject(layer, GGPPMicKeepHiddenKey, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    GGPPAddMarkedLayer(layer);
}

void GGPPMarkMicLayerHidden(CALayer *layer) {
    if (!layer || [layer.name hasPrefix:@"GGPP."]) {
        return;
    }
    NSView *live = GGPPViewForLayer(layer);
    if (GGPPLayerIsComposerTextGlyph(layer, live) || !GGPPLayerIsMicControl(layer)) {
        return;
    }
    GGPPInstallIdentityLayerHooks();
    objc_setAssociatedObject(layer, GGPPMicKeepHiddenKey, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    GGPPAddMarkedLayer(layer);
}

void GGPPClearMicLayerHidden(CALayer *layer) {
    if (!layer) {
        return;
    }
    [GGPPMicGlyphOwners() removeObjectForKey:layer];
    objc_setAssociatedObject(layer, GGPPMicKeepHiddenKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    if (!GGPPLayerKeepIdentityHidden(layer) && !GGPPLayerKeepIdentityMasked(layer)) {
        GGPPRemoveMarkedLayer(layer);
    }
}

static CGFloat GGPPIdentityPlanKeepHeight(CGFloat hostH) {
    if (hostH <= 16.5) {
        return 0.0;
    }
    return (hostH >= 20.0) ? 11.0 : 0.0;
}

static void GGPPApplyIdentityNameMask(CALayer *layer, NSView *host) {
    if (!layer || !host || !host.layer || !GGPPLayerIsDescendant(layer, host.layer)) {
        return;
    }
    NSRect win = GGPPLayerWindowRect(host, layer);
    CGRect hostFrame = [layer convertRect:layer.bounds toLayer:host.layer];
    NSNumber *stored = objc_getAssociatedObject(layer, GGPPIdentityMaskKeepKey);
    CGFloat keep = stored ? stored.doubleValue : GGPPIdentityPlanKeepHeight(MAX(NSHeight(win), CGRectGetHeight(hostFrame)));
    if (keep < 8.0) {
        return;
    }
    /* CALayer y=0 is the visual bottom unless geometryFlipped.
     * convertRect through a flipped NSHostingView inverts that band. */
    CGFloat w = CGRectGetWidth(layer.bounds);
    CGFloat h = CGRectGetHeight(layer.bounds);
    CGFloat keepH = MIN(keep, h);
    /* SwiftUI CGDrawingLayer keeps y=0 at the visual top even when
     * geometryFlipped is NO. Name is the top band; Pro is the bottom. */
    CGRect layerKeep = CGRectMake(0.0, h - keepH, w, keepH);
    CALayer *mask = layer.mask;
    if (![mask.name isEqualToString:@"GGPP.IdentityGlyphMask"]) {
        mask = [CALayer layer];
        mask.name = @"GGPP.IdentityGlyphMask";
        layer.mask = mask;
    }
    mask.backgroundColor = CGColorGetConstantColor(kCGColorWhite);
    mask.frame = layerKeep;
    if (!objc_getAssociatedObject(layer, GGPPIdentityContentsRectKey)) {
        objc_setAssociatedObject(layer, GGPPIdentityContentsRectKey,
                                 [NSValue valueWithRect:NSRectFromCGRect(layer.contentsRect)],
                                 OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
    /* contentsRect origin is bottom-left. Pro is the visual bottom band. */
    CGFloat frac = keepH / MAX(h, 1.0);
    layer.contentsRect = CGRectMake(0.0, 0.0, 1.0, frac);
    objc_setAssociatedObject(layer, GGPPIdentityMaskKeepKey, @(keep), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    static NSInteger keepLogs;
    if (keepLogs < 8) {
        keepLogs += 1;
        GGPPLog(@"identity mask geom win=%@ keepWin y=%.1f layerKeep=%@ flipped=%d/%d",
                NSStringFromRect(win),
                NSMinY(win),
                NSStringFromRect(NSRectFromCGRect(layerKeep)),
                host.isFlipped ? 1 : 0,
                layer.geometryFlipped ? 1 : 0);
    }
}

static BOOL GGPPLayerWindowIsSidebarName(CALayer *layer, NSView *host) {
    if (!layer || !host || !host.layer || !host.window ||
        !GGPPLayerIsDescendant(layer, host.layer)) {
        return NO;
    }
    NSRect win = GGPPLayerWindowRect(host, layer);
    if (NSIsEmptyRect(win)) {
        return NO;
    }
    /* Main-column composer glyphs sit well right of the 230pt rail. */
    if (NSMinX(win) >= 160.0 || NSMaxX(win) <= 40.0) {
        return NO;
    }
    if (win.size.height < 8.0 || win.size.height > 40.0 ||
        win.size.width < 12.0 || win.size.width > 200.0) {
        return NO;
    }
    CGFloat winH = host.window.frame.size.height;
    if (NSMinY(win) > 90.0 && NSMinY(win) < winH - 90.0) {
        return NO;
    }
    return GGPPIdentityLayerInNameSlot(host, layer);
}

static BOOL GGPPViewIdentLooksMic(NSView *view) {
    if (!view || GGPPIsWebContent(view)) {
        return NO;
    }
    /* CALayer setHidden/setOpacity must not call AX. WKWebView SIGSEGVs. */
    NSString *ident = view.identifier ?: @"";
    return [ident isEqualToString:@"mic_button"] ||
           [ident isEqualToString:@"tab_stop_mic_button"];
}

static BOOL GGPPLayerIsMicControl(CALayer *layer) {
    NSView *view = GGPPViewForLayer(layer);
    if (GGPPIsWebContent(view)) {
        return NO;
    }
    for (NSView *current = view; current; current = current.superview) {
        if (GGPPIsWebContent(current)) {
            return NO;
        }
        if (GGPPViewIdentLooksMic(current)) {
            return YES;
        }
        NSString *ident = current.identifier ?: @"";
        if ([ident containsString:@"send_button"] || [ident containsString:@"send-button"]) {
            return NO;
        }
        NSSize size = current.bounds.size;
        if (size.width > 80.0 || size.height > 80.0) {
            break;
        }
    }
    return NO;
}

static NSView *GGPPNearestComposerHost(NSView *view) {
    for (NSView *cur = view; cur; cur = cur.superview) {
        if (GGPPHostLooksComposer(cur)) {
            return cur;
        }
    }
    return nil;
}

static BOOL GGPPLayerIsComposerTextGlyph(CALayer *layer, NSView *host) {
    if (!layer || GGPPLayerIsMicControl(layer)) {
        return NO;
    }
    if (GGPPLayerWindowIsSidebarName(layer, host)) {
        return NO;
    }
    CGFloat w = CGRectGetWidth(layer.bounds);
    CGFloat h = CGRectGetHeight(layer.bounds);
    BOOL textShaped = (w > 36.0) || (h > 0.0 && w > h + 2.0);
    BOOL drawing = [NSStringFromClass(layer.class) containsString:@"CGDrawingLayer"];
    BOOL squareGlyph = (w >= 8.0 && w <= 36.0 && h >= 8.0 && h <= 36.0 && fabs(w - h) <= 8.0);
    NSView *composer = GGPPNearestComposerHost(host);
    NSView *space = composer ?: host;
    NSRect win = space ? GGPPLayerWindowRect(space, layer) : NSZeroRect;
    if (NSIsEmptyRect(win) && host && host != space) {
        win = GGPPLayerWindowRect(host, layer);
    }
    if (composer) {
        NSRect hostWin = GGPPViewWindowRect(composer);
        if (NSIsEmptyRect(win) && host && host != composer) {
            NSSize hs = host.bounds.size;
            if (hs.width <= 48.0 && hs.height <= 48.0) {
                win = GGPPViewWindowRect(host);
            }
        }
        /* Right cluster is model/mic/send. Square CJK lives on the left. */
        if (!NSIsEmptyRect(win) && !NSIsEmptyRect(hostWin) &&
            NSMaxX(win) < NSMaxX(hostWin) - 132.0) {
            return YES;
        }
        return textShaped;
    }
    if (!textShaped) {
        if (!(drawing && squareGlyph && !NSIsEmptyRect(win) && NSMinX(win) >= 160.0)) {
            return NO;
        }
    }
    if (!NSIsEmptyRect(win) && NSMinX(win) >= 160.0) {
        return YES;
    }
    return host == nil && textShaped;
}

static BOOL GGPPClearStrayIdentityLayer(CALayer *layer) {
    if (!layer) {
        return NO;
    }
    GGPPEnsureHideSet();
    NSView *live = GGPPViewForLayer(layer);
    NSView *fadeHost = [GGPPIdentityFadeHosts objectForKey:layer];
    BOOL composerText = GGPPLayerIsComposerTextGlyph(layer, live) ||
                        GGPPLayerIsComposerTextGlyph(layer, fadeHost);
    if (!composerText &&
        (GGPPLayerWindowIsSidebarName(layer, live) ||
         (!live && GGPPLayerWindowIsSidebarName(layer, fadeHost)))) {
        return NO;
    }
    if (composerText) {
        GGPPClearMicLayerHidden(layer);
    }
    objc_setAssociatedObject(layer, GGPPIdentityKeepHiddenKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    objc_setAssociatedObject(layer, GGPPIdentityKeepMaskedKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    objc_setAssociatedObject(layer, GGPPIdentityMaskKeepKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    NSValue *contentsRect = objc_getAssociatedObject(layer, GGPPIdentityContentsRectKey);
    if (contentsRect) {
        layer.contentsRect = NSRectToCGRect(contentsRect.rectValue);
        objc_setAssociatedObject(layer, GGPPIdentityContentsRectKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
    [GGPPIdentityFadeHosts removeObjectForKey:layer];
    if ([layer.mask.name isEqualToString:@"GGPP.IdentityGlyphMask"]) {
        layer.mask = nil;
    }
    if (!GGPPLayerKeepMicHidden(layer)) {
        GGPPRemoveMarkedLayer(layer);
    }
    return YES;
}

static void GGPPRestoreStrayIdentityLayers(void) {
    GGPPEnsureHideSet();
    for (CALayer *layer in GGPPHiddenIdentityLayers.allObjects) {
        if (!GGPPClearStrayIdentityLayer(layer)) {
            continue;
        }
        [CATransaction begin];
        [CATransaction setDisableActions:YES];
        layer.opacity = 1;
        layer.hidden = NO;
        [CATransaction commit];
        [GGPPHiddenIdentityLayers removeObject:layer];
    }
}

static void GGPPIdentityLayerSetHidden(CALayer *self, SEL sel, BOOL hidden) {
    IMP orig = GGPPOriginalIMP(self, sel, (IMP)GGPPIdentityLayerSetHidden);
    if (!GGPPLayerInMarkedSet(self)) {
        if (orig) {
            ((void (*)(id, SEL, BOOL))orig)(self, sel, hidden);
        }
        return;
    }
    BOOL wasMic = GGPPLayerKeepMicHidden(self);
    BOOL wasIdent = GGPPLayerKeepIdentityHidden(self) || GGPPLayerKeepIdentityMasked(self);
    if (!wasMic && !wasIdent) {
        GGPPRemoveMarkedLayer(self);
        if (orig) {
            ((void (*)(id, SEL, BOOL))orig)(self, sel, hidden);
        }
        return;
    }
    NSView *live = GGPPViewForLayer(self);
    NSView *fadeHost = [GGPPIdentityFadeHosts objectForKey:self];
    BOOL composerText = GGPPLayerIsComposerTextGlyph(self, live) ||
                        GGPPLayerIsComposerTextGlyph(self, fadeHost);
    if (composerText) {
        GGPPClearMicLayerHidden(self);
        GGPPClearStrayIdentityLayer(self);
        if (wasMic || wasIdent) {
            hidden = NO;
        }
    } else if (wasMic) {
        NSString *ident = live.identifier ?: @"";
        if ([ident containsString:@"send_button"] || [ident containsString:@"send-button"] ||
            (!GGPPLayerIsMicControl(self) && !GGPPLayerMatchesMarkedMicGlyph(self))) {
            GGPPClearMicLayerHidden(self);
        } else {
            hidden = YES;
        }
    } else if (wasIdent && !GGPPClearStrayIdentityLayer(self)) {
        hidden = YES;
    }
    if (orig) {
        ((void (*)(id, SEL, BOOL))orig)(self, sel, hidden);
    }
}

static void GGPPIdentityLayerSetOpacity(CALayer *self, SEL sel, float opacity) {
    IMP orig = GGPPOriginalIMP(self, sel, (IMP)GGPPIdentityLayerSetOpacity);
    if (!GGPPLayerInMarkedSet(self)) {
        if (orig) {
            ((void (*)(id, SEL, float))orig)(self, sel, opacity);
        }
        return;
    }
    BOOL wasMic = GGPPLayerKeepMicHidden(self);
    BOOL wasIdent = GGPPLayerKeepIdentityHidden(self) || GGPPLayerKeepIdentityMasked(self);
    if (!wasMic && !wasIdent) {
        GGPPRemoveMarkedLayer(self);
        if (orig) {
            ((void (*)(id, SEL, float))orig)(self, sel, opacity);
        }
        return;
    }
    NSView *live = GGPPViewForLayer(self);
    NSView *fadeHost = [GGPPIdentityFadeHosts objectForKey:self];
    BOOL composerText = GGPPLayerIsComposerTextGlyph(self, live) ||
                        GGPPLayerIsComposerTextGlyph(self, fadeHost);
    if (composerText) {
        GGPPClearMicLayerHidden(self);
        GGPPClearStrayIdentityLayer(self);
        if (wasMic || wasIdent) {
            opacity = 1;
        }
    } else if (wasMic) {
        NSString *ident = live.identifier ?: @"";
        if ([ident containsString:@"send_button"] || [ident containsString:@"send-button"] ||
            (!GGPPLayerIsMicControl(self) && !GGPPLayerMatchesMarkedMicGlyph(self))) {
            GGPPClearMicLayerHidden(self);
        } else {
            opacity = 0;
        }
    } else if (wasIdent && !GGPPClearStrayIdentityLayer(self)) {
        opacity = 0;
    }
    if (orig) {
        ((void (*)(id, SEL, float))orig)(self, sel, opacity);
    }
}

static void GGPPInstallIdentityLayerHooks(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        GGPPHook("CALayer", @selector(setHidden:), (IMP)GGPPIdentityLayerSetHidden);
        GGPPHook("CALayer", @selector(setOpacity:), (IMP)GGPPIdentityLayerSetOpacity);
    });
}

static void GGPPFadeIdentityLayerInHost(CALayer *layer, NSView *host) {
    if (!layer || !host || [layer.name hasPrefix:@"GGPP."]) {
        return;
    }
    if (!GGPPLayerWindowIsSidebarName(layer, host)) {
        return;
    }
    NSView *live = GGPPViewForLayer(layer);
    if ((live && GGPPHostLooksComposer(live)) || GGPPLayerIsComposerTextGlyph(layer, live)) {
        return;
    }
    GGPPInstallIdentityLayerHooks();
    GGPPEnsureHideSet();
    [GGPPIdentityFadeHosts setObject:host forKey:layer];
    [GGPPHiddenIdentityLayers addObject:layer];
    /* SwiftUI CGDrawingLayer ignores CALayer.mask and contentsRect, so a
     * Pro keep-band leaves name glyphs. Full-fade the shared 83×25 layer. */
    objc_setAssociatedObject(layer, GGPPIdentityKeepMaskedKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    objc_setAssociatedObject(layer, GGPPIdentityMaskKeepKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    NSValue *contentsRect = objc_getAssociatedObject(layer, GGPPIdentityContentsRectKey);
    if (contentsRect) {
        layer.contentsRect = NSRectToCGRect(contentsRect.rectValue);
        objc_setAssociatedObject(layer, GGPPIdentityContentsRectKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
    if ([layer.mask.name isEqualToString:@"GGPP.IdentityGlyphMask"]) {
        layer.mask = nil;
    }
    objc_setAssociatedObject(layer, GGPPIdentityKeepHiddenKey, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    GGPPAddMarkedLayer(layer);
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    layer.opacity = 0;
    layer.hidden = YES;
    [CATransaction commit];
}

static void GGPPFadeIdentityLayer(CALayer *layer) {
    GGPPFadeIdentityLayerInHost(layer, GGPPViewForLayer(layer));
}

static void GGPPLogIdentityLayers(NSView *host, NSRect slot) {
    static NSInteger dumps;
    if (dumps >= 3 || !host.layer) {
        return;
    }
    dumps += 1;
    NSMutableArray<NSString *> *lines = [NSMutableArray array];
    NSMutableArray<CALayer *> *stack = [NSMutableArray arrayWithObject:host.layer];
    NSInteger visited = 0;
    while (stack.count && visited < 80) {
        CALayer *layer = stack.lastObject;
        [stack removeLastObject];
        visited += 1;
        CGRect frame = [layer convertRect:layer.bounds toLayer:host.layer];
        NSRect layerRect = NSMakeRect(frame.origin.x, frame.origin.y,
                                      CGRectGetWidth(frame), CGRectGetHeight(frame));
        BOOL hits = !NSIsEmptyRect(NSIntersectionRect(layerRect, NSInsetRect(slot, -8.0, -8.0)));
        if (hits || visited < 8) {
            [lines addObject:[NSString stringWithFormat:@"%@ %@ hid=%d op=%.2f contents=%d sub=%lu",
                              layer.name.length ? layer.name : NSStringFromClass(layer.class),
                              NSStringFromRect(layerRect),
                              layer.hidden ? 1 : 0,
                              layer.opacity,
                              layer.contents ? 1 : 0,
                              (unsigned long)layer.sublayers.count]];
        }
        if (layer.sublayers.count) {
            [stack addObjectsFromArray:layer.sublayers];
        }
    }
    GGPPLog(@"identity layers host=%@ slot=%@ count=%ld\n%@",
            NSStringFromClass(host.class),
            NSStringFromRect(slot),
            (long)lines.count,
            [lines componentsJoinedByString:@" | "]);
}

static BOOL GGPPHideIdentityLayersInHost(NSView *host, NSRect slot) {
    if (!host || !host.layer) {
        return NO;
    }
    if (GGPPHostLooksComposer(host)) {
        return NO;
    }
    GGPPLogIdentityLayers(host, slot);
    BOOL hid = NO;
    NSMutableArray<CALayer *> *stack = [NSMutableArray arrayWithObject:host.layer];
    while (stack.count) {
        CALayer *layer = stack.lastObject;
        [stack removeLastObject];
        if ([layer.name hasPrefix:@"GGPP."] || !GGPPLayerIsDescendant(layer, host.layer)) {
            continue;
        }
        CGRect frame = [layer convertRect:layer.bounds toLayer:host.layer];
        NSRect layerRect = NSMakeRect(frame.origin.x, frame.origin.y,
                                      CGRectGetWidth(frame), CGRectGetHeight(frame));
        if (GGPPIdentityRectLooksAvatar(layerRect)) {
            if (layer.sublayers.count) {
                [stack addObjectsFromArray:layer.sublayers];
            }
            continue;
        }
        if (!GGPPIdentityLayerInNameSlot(host, layer) ||
            NSMinX(layerRect) >= 140.0) {
            /* Root 230×1034 fails InNameSlot (w>200). Still walk children
             * so the {{52,994},{83,25}} name CGDrawingLayer is visited. */
            if (layer.sublayers.count &&
                (layerRect.size.width > 40.0 || layerRect.size.height > 24.0)) {
                [stack addObjectsFromArray:layer.sublayers];
            }
            continue;
        }
        if (NSIsEmptyRect(NSIntersectionRect(layerRect, slot)) &&
            !NSContainsRect(layerRect, slot)) {
            if (layer.sublayers.count &&
                (layerRect.size.width > 40.0 || layerRect.size.height > 24.0 ||
                 NSContainsRect(layerRect, slot))) {
                [stack addObjectsFromArray:layer.sublayers];
            }
            continue;
        }
        CGFloat w = layerRect.size.width;
        CGFloat h = layerRect.size.height;
        CGFloat midX = NSMidX(layerRect);
        CGFloat midY = NSMidY(layerRect);
        BOOL midInSlot = NSPointInRect(NSMakePoint(midX, midY), slot);
        BOOL nameBand = midX >= 48.0 && NSMinX(layerRect) >= 40.0 &&
                        h >= 10.0 && h <= 36.0 && w >= 48.0 && w <= 180.0 &&
                        NSIntersectsRect(layerRect, slot);
        BOOL wideStrip = NSMinX(layerRect) < 40.0 && w > 80.0 && h >= 20.0;
        if (w > 220.0 || h > 80.0 || wideStrip) {
            if (layer.sublayers.count) {
                [stack addObjectsFromArray:layer.sublayers];
            }
            continue;
        }
        NSString *layerClass = NSStringFromClass(layer.class);
        CGFloat hostH = host.bounds.size.height;
        BOOL hidePlan = GGPPIdentityHidePlan();
        BOOL proBand = host.isFlipped ? (NSMinY(layerRect) >= hostH - 18.0)
                                      : (NSMaxY(layerRect) <= 18.0);
        if (!hidePlan && proBand && h <= 16.0) {
            if (layer.sublayers.count) {
                [stack addObjectsFromArray:layer.sublayers];
            }
            continue;
        }
        BOOL nameLine = host.isFlipped ? (NSMinY(layerRect) >= hostH - 56.0 &&
                                          NSMinY(layerRect) <= hostH - 18.0)
                                       : (NSMinY(layerRect) >= 8.0 &&
                                          NSMinY(layerRect) <= 32.0);
        BOOL nameDrawing = [layerClass containsString:@"CGDrawingLayer"] &&
                           w >= 48.0 && w <= 180.0 &&
                           h >= 10.0 && h <= 36.0 &&
                           NSMinX(layerRect) >= 48.0 && NSMinX(layerRect) < 140.0 &&
                           nameLine;
        if ((GGPPIdentityRectLooksText(layerRect) && midInSlot) || nameBand || nameDrawing) {
            [CATransaction begin];
            [CATransaction setDisableActions:YES];
            GGPPFadeIdentityLayerInHost(layer, host);
            [CATransaction commit];
            hid = YES;
            continue;
        }
        if (layer.sublayers.count) {
            [stack addObjectsFromArray:layer.sublayers];
        }
    }
    return hid;
}

static void GGPPHideIdentityLeaves(NSView *view, NSView *space, NSRect slot, NSInteger depth) {
    if (!view || depth > 12) {
        return;
    }
    for (NSView *sub in [view.subviews copy]) {
        if ([sub.identifier hasPrefix:@"GGPP."]) {
            continue;
        }
        NSRect rect = [space convertRect:sub.bounds fromView:sub];
        if (NSIsEmptyRect(NSIntersectionRect(rect, slot)) && !NSContainsRect(rect, slot)) {
            continue;
        }
        if (GGPPLooksSidebarGlass(sub) || GGPPLooksSidebarRail(sub) ||
            GGPPShouldMaskSidebarIdentityFooter(sub)) {
            GGPPHideIdentityLeaves(sub, space, slot, depth + 1);
            GGPPHideIdentityLayersInHost(sub, [sub convertRect:slot fromView:space]);
            continue;
        }
        if (GGPPIdentityRectLooksAvatar(rect)) {
            continue;
        }
        BOOL midInSlot = NSPointInRect(NSMakePoint(NSMidX(rect), NSMidY(rect)), slot);
        if (midInSlot && GGPPIdentityRectLooksText(rect) &&
            !GGPPViewIsComposerBranch(sub) && !GGPPHostLooksComposer(sub)) {
            GGPPMarkHidden(sub);
            GGPPHideIdentityLayersInHost(sub, sub.bounds);
        } else {
            GGPPHideIdentityLeaves(sub, space, slot, depth + 1);
        }
    }
}

static const void *GGPPPunchHolesKey = &GGPPPunchHolesKey;

static BOOL GGPPPunchHoleNear(NSRect left, NSRect right) {
    return fabs(NSMidX(left) - NSMidX(right)) < 4.0 &&
           fabs(NSMidY(left) - NSMidY(right)) < 4.0;
}

static void GGPPCompactPunchHoles(NSMutableArray<NSValue *> *stored) {
    BOOL changed = YES;
    while (changed && stored.count > 1) {
        changed = NO;
        for (NSInteger i = 0; i < (NSInteger)stored.count; i++) {
            for (NSInteger j = i + 1; j < (NSInteger)stored.count; j++) {
                NSRect left = stored[i].rectValue;
                NSRect right = stored[j].rectValue;
                if (!NSIntersectsRect(NSInsetRect(left, -1.0, -1.0), right) &&
                    !GGPPPunchHoleNear(left, right)) {
                    continue;
                }
                stored[i] = [NSValue valueWithRect:NSUnionRect(left, right)];
                [stored removeObjectAtIndex:j];
                changed = YES;
                break;
            }
            if (changed) {
                break;
            }
        }
    }
}

static void GGPPRebuildPunchMask(NSView *host) {
    if (!host) {
        return;
    }
    NSArray<NSValue *> *holes = objc_getAssociatedObject(host, GGPPPunchHolesKey);
    if (holes.count == 0) {
        return;
    }
    NSString *punchName = NSStringFromClass(host.class);
    if (GGPPLooksGlassOrHosting(host) ||
        GGPPLooksSidebarGlass(host) ||
        GGPPLooksSidebarRail(host) ||
        GGPPHostLooksComposer(host) ||
        [punchName containsString:@"NSThemeFrame"] ||
        [punchName containsString:@"NSNextStepFrame"]) {
        return;
    }
    GGPPEnsureHideSet();
    host.wantsLayer = YES;
    CAShapeLayer *mask = [CAShapeLayer layer];
    mask.frame = host.bounds;
    CGMutablePathRef path = CGPathCreateMutable();
    CGPathAddRect(path, NULL, host.bounds);
    NSMutableArray<NSString *> *slotParts = [NSMutableArray array];
    for (NSValue *value in holes) {
        NSRect hole = NSIntersectionRect(value.rectValue, host.bounds);
        if (NSIsEmptyRect(hole) || hole.size.width < 8.0 || hole.size.height < 8.0) {
            continue;
        }
        CGPathAddRect(path, NULL, hole);
        [slotParts addObject:NSStringFromRect(hole)];
    }
    mask.fillRule = kCAFillRuleEvenOdd;
    mask.path = path;
    CGPathRelease(path);
    host.layer.mask = mask;
    [GGPPMaskedByHides addObject:host];
    static NSInteger logs;
    if (logs < 8) {
        logs += 1;
        GGPPLog(@"punch host=%@ holes=%ld bounds=%@ slots=%@",
                NSStringFromClass(host.class),
                (long)holes.count,
                NSStringFromRect(host.bounds),
                [slotParts componentsJoinedByString:@"|"]);
    }
}

void GGPPPunchHolesInHost(NSView *host, NSArray<NSValue *> *holes) {
    if (!host || holes.count == 0 || [host.identifier hasPrefix:@"GGPP."]) {
        return;
    }
    NSString *punchHostName = NSStringFromClass(host.class);
    if (GGPPLooksSidebarGlass(host) || GGPPLooksSidebarRail(host) ||
        GGPPLooksGlassOrHosting(host) ||
        GGPPHostLooksComposer(host) ||
        [punchHostName containsString:@"NSThemeFrame"] ||
        [punchHostName containsString:@"NSNextStepFrame"] ||
        (GGPPLooksSidebarPaintHost(host) &&
         GGPPWindowRectCoversLeftStrip(GGPPViewWindowRect(host)))) {
        return;
    }
    NSMutableArray<NSValue *> *stored = objc_getAssociatedObject(host, GGPPPunchHolesKey);
    if (!stored) {
        stored = [NSMutableArray array];
        objc_setAssociatedObject(host, GGPPPunchHolesKey, stored, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
    for (NSValue *value in holes) {
        NSRect hole = NSIntersectionRect(value.rectValue, host.bounds);
        if (NSIsEmptyRect(hole) || hole.size.width < 8.0 || hole.size.height < 8.0) {
            continue;
        }
        if (hole.size.height > 64.0 || hole.size.width > 220.0) {
            continue;
        }
        BOOL merged = NO;
        for (NSInteger i = 0; i < (NSInteger)stored.count; i++) {
            NSRect oldHole = stored[i].rectValue;
            if (GGPPPunchHoleNear(oldHole, hole) ||
                NSIntersectsRect(NSInsetRect(oldHole, -1.0, -1.0), hole)) {
                stored[i] = [NSValue valueWithRect:NSUnionRect(oldHole, hole)];
                merged = YES;
                break;
            }
        }
        if (!merged) {
            [stored addObject:[NSValue valueWithRect:hole]];
        }
    }
    if (stored.count == 0) {
        return;
    }
    GGPPCompactPunchHoles(stored);
    GGPPRebuildPunchMask(host);
}

NSView *GGPPFindCellGraphicsHost(NSView *leaf) {
    if (!leaf || GGPPViewIsComposerBranch(leaf)) {
        return nil;
    }
    NSView *hosting = nil;
    NSView *current = leaf;
    for (NSInteger hop = 0; hop < 8 && current; hop++, current = current.superview) {
        NSString *name = NSStringFromClass(current.class);
        if (GGPPViewIsComposerBranch(current) || GGPPViewContainsComposer(current)) {
            return nil;
        }
        if ([name containsString:@"BottomAnchoredListCell"] ||
            [name containsString:@"NSTableRowView"] ||
            [name containsString:@"ScrollView"] ||
            [name containsString:@"ClipView"]) {
            continue;
        }
        NSSize size = current.bounds.size;
        if (size.height < 80.0 || size.height > 280.0 ||
            size.width < 500.0 || size.width > 900.0) {
            continue;
        }
        if ([name containsString:@"_NSGraphicsView"]) {
            return current;
        }
        if (!hosting && [name containsString:@"NSHostingView"]) {
            hosting = current;
        }
    }
    return hosting;
}

static void GGPPClearIdentityHostMask(NSView *host) {
    if (!host) {
        return;
    }
    if (GGPPHostLooksComposer(host) ||
        GGPPLooksSidebarGlass(host) ||
        GGPPShouldMaskSidebarIdentityFooter(host)) {
        if (host.layer.mask) {
            GGPPClearLayerMask(host);
        }
        return;
    }
    NSArray *holes = objc_getAssociatedObject(host, GGPPPunchHolesKey);
    if (holes.count) {
        return;
    }
    if (host.layer.mask) {
        GGPPClearLayerMask(host);
    }
}

static void GGPPCoverIdentitySlot(NSView *host, NSRect slot) {
    if (!host || [host.identifier hasPrefix:@"GGPP."] || GGPPHostLooksComposer(host)) {
        return;
    }
    GGPPEnsureHideSet();
    GGPPRemoveIdentityCover(host);
    NSRect hole = NSIntersectionRect(slot, host.bounds);
    if (NSIsEmptyRect(hole) || hole.size.width < 8.0 || hole.size.height < 8.0) {
        return;
    }
    /* Mic-style: hide name/email layers and leaves. Never even-odd-punch
       glass/hosting (black hole) and never paint an opaque identity bar. */
    GGPPClearIdentityHostMask(host);
    NSRect fat = hole;
    fat.origin.y -= 4.0;
    fat.size.height += 6.0;
    fat = NSIntersectionRect(fat, host.bounds);
    if (NSIsEmptyRect(fat) || fat.size.height < hole.size.height) {
        fat = hole;
    }
    GGPPHideIdentityLeaves(host, host, fat, 0);
    GGPPHideIdentityLayersInHost(host, fat);
    static NSInteger logs;
    if (logs < 8) {
        logs += 1;
        GGPPLog(@"identity layer-hide host=%@ hole=%@",
                NSStringFromClass(host.class),
                NSStringFromRect(hole));
    }
}

static void GGPPPunchSlotInView(NSView *host, NSRect slot) {
    GGPPCoverIdentitySlot(host, slot);
}

static void GGPPPunchSidebarRailBottom(NSView *rail) {
    if (!rail) {
        return;
    }
    NSRect bounds = rail.bounds;
    BOOL hidePlan = GGPPIdentityHidePlan();
    CGFloat slotH = hidePlan ? 56.0 : 20.0;
    slotH = MIN(slotH, MAX(18.0, bounds.size.height));
    CGFloat y = rail.isFlipped ? MAX(0.0, bounds.size.height - (hidePlan ? 56.0 : 40.0))
                               : (hidePlan ? 0.0 : 18.0);
    CGFloat maxX = hidePlan ? (bounds.size.width - 8.0) : MIN(bounds.size.width - 80.0, 140.0);
    NSRect slot = NSMakeRect(48.0, y, MAX(8.0, maxX - 48.0), slotH);
    GGPPPunchSlotInView(rail, slot);
    NSView *parent = rail.superview;
    for (NSView *sib in parent ? [parent.subviews copy] : @[]) {
        if (sib == rail) {
            continue;
        }
        if (GGPPLooksSidebarPaintHost(sib) || GGPPLooksSidebarRail(sib)) {
            GGPPPunchSlotInView(sib, [sib convertRect:slot fromView:rail]);
        }
    }
    static NSInteger logs;
    if (logs < 6) {
        logs += 1;
        GGPPLog(@"streamer identity cover rail=%@ flipped=%d bounds=%@ slot=%@",
                NSStringFromClass(rail.class),
                rail.isFlipped ? 1 : 0,
                NSStringFromRect(bounds),
                NSStringFromRect(slot));
    }
}

static void GGPPMaskSidebarIdentityFooter(NSView *view) {
    if (!view) {
        return;
    }
    BOOL hidePlan = GGPPIdentityHidePlan();
    NSRect bounds = view.bounds;
    CGFloat rightPad = hidePlan ? 8.0 : 80.0;
    CGFloat maxX = hidePlan ? (bounds.size.width - rightPad) : MIN(bounds.size.width - rightPad, 140.0);
    CGFloat width = MAX(8.0, maxX - 48.0);
    CGFloat slotH = hidePlan ? bounds.size.height : 20.0;
    CGFloat nameY = hidePlan ? 0.0 : (view.isFlipped ? 8.0 : MAX(0.0, bounds.size.height - 40.0));
    NSRect slot = NSMakeRect(48.0, nameY, width, slotH);
    NSView *glass = nil;
    NSView *current = view;
    for (NSInteger hops = 0; hops < 16 && current; hops++, current = current.superview) {
        NSString *name = NSStringFromClass(current.class);
        if ([name containsString:@"NSSplitViewItemViewWrapper"]) {
            break;
        }
        if (GGPPLooksSidebarPaintHost(current)) {
            GGPPPunchSlotInView(current, [current convertRect:slot fromView:view]);
            if ([name containsString:@"NSGlassEffectView"]) {
                glass = current;
                break;
            }
        }
    }
    if (glass) {
        for (NSView *sub in [glass.subviews copy]) {
            if (GGPPLooksSidebarPaintHost(sub) || GGPPLooksSidebarRail(sub)) {
                GGPPPunchSlotInView(sub, [sub convertRect:slot fromView:view]);
            }
        }
    }
    NSView *parent = view.superview;
    for (NSView *sib in parent ? [parent.subviews copy] : @[]) {
        if (sib == view) {
            continue;
        }
        if (GGPPLooksSidebarPaintHost(sib) || GGPPLooksSidebarRail(sib)) {
            GGPPPunchSlotInView(sib, [sib convertRect:slot fromView:view]);
        }
    }
    static NSInteger logs;
    if (logs < 6) {
        logs += 1;
        GGPPLog(@"streamer identity cover footer=%@ frame=%@ slot=%@ glass=%@",
                NSStringFromClass(view.class),
                NSStringFromRect(view.frame),
                NSStringFromRect(slot),
                glass ? NSStringFromClass(glass.class) : @"-");
    }
}

static BOOL GGPPIsDisclaimerText(NSString *text) {
    return GGPPLabelInList(text, @[
        @"Gemini is AI and can make mistakes",
        @"Gemini 是 AI",
        @"可能会出错",
        @"Gemini 是一款 AI",
        @"未必正确无误",
        @"Gemini isn’t human",
        @"Gemini isn't human",
        @"Gemini 并非真人"
    ]);
}

static NSView *GGPPDisclaimerStripHost(NSView *start) {
    NSView *current = start;
    NSInteger hops = 0;
    while (current && hops < 12) {
        if (GGPPViewIsComposerBranch(current) || GGPPViewContainsComposer(current)) {
            current = current.superview;
            hops += 1;
            continue;
        }
        NSString *name = NSStringFromClass(current.class);
        CGFloat height = current.bounds.size.height;
        CGFloat width = current.bounds.size.width;
        BOOL classOk = [name containsString:@"ChatFooter"];
        if (classOk && height >= 12.0 && height <= 36.0 && width >= 80.0) {
            return current;
        }
        current = current.superview;
        hops += 1;
    }
    return nil;
}

static void GGPPCoverDisclaimerFromAX(NSView *anchor, id child) {
    GGPPPatch *patch = GGPPPatchNamed(@"cleaner");
    if (!anchor || !child || !patch || !GGPPEffectiveOn(patch) ||
        !GGPPBoolSetting(patch, @"hideDisclaimer", YES)) {
        return;
    }
    BOOL match = NO;
    for (NSString *label in GGPPElementLabels(child)) {
        if (GGPPIsDisclaimerText(label)) {
            match = YES;
            break;
        }
    }
    if (!match) {
        return;
    }
    NSView *leaf = [child isKindOfClass:[NSView class]] ? (NSView *)child : anchor;
    if (!leaf ||
        GGPPViewIsComposerBranch(leaf) ||
        GGPPViewContainsComposer(leaf) ||
        leaf.bounds.size.height > 36.0 ||
        leaf.bounds.size.width < 80.0) {
        leaf = GGPPDisclaimerStripHost(anchor);
    }
    if (!leaf ||
        GGPPViewIsComposerBranch(leaf) ||
        GGPPViewContainsComposer(leaf) ||
        leaf.bounds.size.height > 36.0) {
        return;
    }
    static NSInteger logs;
    if (logs < 8) {
        logs += 1;
        GGPPLog(@"cleaner disclaimer hide %@ bounds=%@",
                NSStringFromClass(leaf.class),
                NSStringFromRect(leaf.bounds));
    }
    GGPPHideView(leaf);
}

static void GGPPMaskSlotInView(NSView *host, NSRect slot) {
    if (!host) {
        return;
    }
    NSRect bounds = host.bounds;
    NSRect hole = NSIntersectionRect(slot, bounds);
    if (NSIsEmptyRect(hole) || hole.size.width < 8.0 || hole.size.height < 8.0) {
        return;
    }
    if (hole.size.width > bounds.size.width * 0.45) {
        GGPPPlaceChromeCover(host, NSZeroRect, @"chrome slot", NO, nil);
        return;
    }
    GGPPPlaceChromeCover(host, hole, @"chrome slot", NO, nil);
}

static void GGPPMarkHidden(NSView *view);

static void GGPPHideOverlappingFocusRing(NSView *owner, NSRect leafInOwner) {
    if (!owner) {
        return;
    }
    for (NSView *sib in owner.subviews) {
        NSString *name = NSStringFromClass(sib.class);
        if (![name containsString:@"FocusRingView"] || !GGPPIsTightChrome(sib)) {
            continue;
        }
        if (!NSIntersectsRect(sib.frame, NSInsetRect(leafInOwner, -6.0, -6.0))) {
            continue;
        }
        if ([sib.identifier hasPrefix:@"GGPP."]) {
            continue;
        }
        GGPPMarkHidden(sib);
    }
}

static BOOL GGPPLeafIsTitlebarChrome(NSView *leaf) {
    if (!leaf.window) {
        return NO;
    }
    NSSize size = leaf.bounds.size;
    if (size.width < 20.0 || size.width > 48.0 ||
        size.height < 20.0 || size.height > 48.0) {
        return NO;
    }
    NSRect win = [leaf convertRect:leaf.bounds toView:nil];
    return NSMinX(win) >= 200.0 &&
           NSMinY(win) >= leaf.window.frame.size.height - 90.0;
}

static void GGPPMaskSlotInChromeGraphics(NSView *leaf) {
    if (!leaf) {
        return;
    }
    NSRect leafRect = leaf.bounds;
    if (leafRect.size.width < 8.0 || leafRect.size.height < 8.0) {
        return;
    }
    NSView *parent = leaf.superview;
    if (parent) {
        GGPPHideOverlappingFocusRing(parent, [parent convertRect:leafRect fromView:leaf]);
        NSView *grand = parent.superview;
        if (grand) {
            GGPPHideOverlappingFocusRing(grand, [grand convertRect:leafRect fromView:leaf]);
        }
    }
    if (GGPPLeafIsTitlebarChrome(leaf) ||
        GGPPViewIsComposerBranch(leaf) ||
        GGPPViewContainsComposer(leaf) ||
        GGPPViewLooksComposerChrome(leaf)) {
        return;
    }
    NSView *current = leaf.superview;
    for (NSInteger hop = 0; hop < 8 && current; hop++, current = current.superview) {
        if (GGPPViewIsComposerBranch(current) ||
            GGPPViewContainsComposer(current) ||
            GGPPViewLooksComposerChrome(current)) {
            return;
        }
        NSString *hostName = NSStringFromClass(current.class);
        NSSize hostSize = current.bounds.size;
        BOOL tightBar = hostSize.height >= 16.0 && hostSize.height <= 56.0 &&
                        hostSize.width >= 48.0 && hostSize.width <= 280.0;
        BOOL hostBar = tightBar &&
                       ([hostName containsString:@"NSHostingView"] ||
                        [hostName containsString:@"NSCoreHostingView"] ||
                        [hostName containsString:@"PlatformViewHost"] ||
                        [hostName containsString:@"StaticTooltip"]);
        if (!GGPPIsChromePillGraphics(current) && !hostBar) {
            continue;
        }
        NSRect hostWin = GGPPViewWindowRect(current);
        if (current.window &&
            NSMinX(hostWin) >= 232.0 &&
            NSMinY(hostWin) < current.window.frame.size.height - 90.0) {
            continue;
        }
        NSRect slot = NSInsetRect([current convertRect:leafRect fromView:leaf], -2.0, -2.0);
        GGPPMaskSlotInView(current, slot);
    }
}

static const void *GGPPKeepHiddenKey = &GGPPKeepHiddenKey;

static void GGPPMarkHidden(NSView *view) {
    if (!view || [view.identifier hasPrefix:@"GGPP."]) {
        return;
    }
    if (GGPPViewIsComposerBranch(view) ||
        GGPPViewLooksComposerChrome(view) ||
        ([view isKindOfClass:[NSTextView class]] && ((NSTextView *)view).isEditable)) {
        return;
    }
    GGPPEnsureHideSet();
    [GGPPHiddenByHides addObject:view];
    objc_setAssociatedObject(view, GGPPKeepHiddenKey, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    view.hidden = YES;
    view.alphaValue = 0;
    if (!GGPPLooksGlassOrHosting(view) &&
        view.bounds.size.width <= 80.0 &&
        view.bounds.size.height <= 80.0) {
        view.wantsLayer = YES;
    }
    if (view.layer) {
        view.layer.opacity = 0;
        view.layer.hidden = YES;
    }
}

BOOL GGPPViewKeepHidden(NSView *view) {
    return view && [objc_getAssociatedObject(view, GGPPKeepHiddenKey) boolValue];
}

void GGPPHideView(NSView *view) {
    if (!view) {
        return;
    }
    NSString *hideName = NSStringFromClass(view.class);
    NSString *hideIdent = view.identifier ?: @"";
    BOOL selfComposer = GGPPClassLooksComposer(hideName, hideIdent) ||
                        GGPPViewLooksComposerChrome(view) ||
                        GGPPViewIsComposerBranch(view) ||
                        ([view isKindOfClass:[NSTextView class]] && ((NSTextView *)view).isEditable);
    /* Home-pill glyphs live in a ~20pt SwiftUI row. Never hide any
     * composer branch, including short rows that used to slip through. */
    if (selfComposer) {
        return;
    }
    GGPPEnsureHideSet();
    NSView *leaf = view;
    NSView *current = view;
    for (NSInteger hop = 0; hop < 4 && current; hop++) {
        if ([current.identifier hasPrefix:@"GGPP."]) {
            break;
        }
        GGPPMarkHidden(current);
        NSView *parent = current.superview;
        if (!parent || !GGPPIsTightChrome(current) || !GGPPIsTightChrome(parent)) {
            break;
        }
        if (GGPPHostLooksComposer(parent) ||
            GGPPViewLooksComposerChrome(parent) ||
            GGPPViewIsComposerBranch(parent)) {
            break;
        }
        NSString *name = NSStringFromClass(parent.class);
        if ([name containsString:@"FocusRingView"] || [name containsString:@"KeyViewProxy"]) {
            if (parent.bounds.size.width > 48.0 || parent.bounds.size.height > 48.0) {
                break;
            }
        }
        if ([name containsString:@"PlatformViewHost"] ||
            [name containsString:@"FocusRingView"] ||
            [name containsString:@"StaticTooltip"] ||
            [name containsString:@"RemoteView"]) {
            current = parent;
            continue;
        }
        break;
    }
    NSView *host = leaf.superview;
    for (NSInteger hop = 0; hop < 3 && host; hop++, host = host.superview) {
        if ([host.identifier hasPrefix:@"GGPP."]) {
            break;
        }
        NSString *name = NSStringFromClass(host.class);
        if (![name containsString:@"PlatformViewHost"] &&
            ![name containsString:@"NSHostingView"] &&
            ![name containsString:@"StaticTooltip"] &&
            ![name containsString:@"FocusRingView"] &&
            ![name containsString:@"RemoteView"]) {
            continue;
        }
        if (GGPPHostLooksComposer(host) ||
            GGPPViewLooksComposerChrome(host) ||
            GGPPViewIsComposerBranch(host)) {
            break;
        }
        NSString *hostIdent = host.identifier ?: @"";
        if ([hostIdent containsString:@"send_button"] ||
            [hostIdent containsString:@"send-button"] ||
            [hostIdent containsString:@"mic_button"] ||
            [hostIdent containsString:@"model_selector"] ||
            [hostIdent containsString:@"chat-input-mode"]) {
            break;
        }
        NSSize size = host.bounds.size;
        NSSize leafSize = leaf.bounds.size;
        CGFloat maxW = MAX(48.0, leafSize.width + 24.0);
        CGFloat maxH = MAX(48.0, leafSize.height + 24.0);
        if (size.width <= maxW && size.height <= maxH) {
            GGPPMarkHidden(host);
        }
        break;
    }
    GGPPMaskSlotInChromeGraphics(leaf);
}

static void GGPPWalkHides(NSView *view, NSMutableSet<NSValue *> *seen, NSInteger depth, NSTimeInterval deadline) {
    if (!view || depth > 32 || seen.count > 4000 || CACurrentMediaTime() >= deadline) {
        return;
    }
    NSValue *key = [NSValue valueWithNonretainedObject:view];
    if ([seen containsObject:key]) {
        return;
    }
    [seen addObject:key];
    if (GGPPIsWebContent(view) || [view.identifier hasPrefix:@"GGPP."]) {
        return;
    }
    NSString *viewCls = NSStringFromClass(view.class);
    if ([viewCls containsString:@"LinkAccessibleTextView"] ||
        [viewCls containsString:@"AccessibleMarkdown"] ||
        [viewCls containsString:@"UnifiedMessageTextView"] ||
        [viewCls containsString:@"AttachmentTextView"] ||
        [viewCls containsString:@"AppKitTextInteractionView"] ||
        [viewCls containsString:@"_NSTextViewportElementView"] ||
        [viewCls containsString:@"_NSTextContentView"] ||
        [viewCls containsString:@"_NSTextRenderingSurfacesGroupView"]) {
        return;
    }
    NSArray<NSString *> *labels = GGPPElementLabels(view);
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
    NSString *role = @"";
    @try {
        if ([view respondsToSelector:@selector(accessibilityRole)]) {
            id r = [view accessibilityRole];
            if ([r isKindOfClass:[NSString class]]) {
                role = r;
            }
        }
    } @catch (__unused NSException *ex) {
    }
    BOOL hideView = NO;
    BOOL hideLabel = NO;
    for (NSUInteger i = 0; i < GGPPPatchCount && !hideView; i++) {
        GGPPPatch *patch = (GGPPPatch *)GGPPPatches[i];
        if (!GGPPEffectiveOn(patch)) {
            continue;
        }
        if (patch->hides && patch->hides(view)) {
            hideView = YES;
        }
        if (!hideView && patch->hidesLabel) {
            if (patch->hidesLabel(ident, role, ident)) {
                hideLabel = YES;
            }
            for (NSString *label in labels) {
                if (patch->hidesLabel(label, role, ident)) {
                    hideLabel = YES;
                    break;
                }
            }
        }
    }
    NSRect win = GGPPViewWindowRect(view);
    NSSize size = view.bounds.size;
    BOOL hideIdentity = (GGPPEffectiveOn(GGPPPatchNamed(@"streamerMode")) ||
                         (GGPPPatchNamed(@"noSidebarIdentity") &&
                          GGPPEffectiveOn(GGPPPatchNamed(@"noSidebarIdentity")) &&
                          GGPPBoolSetting(GGPPPatchNamed(@"noSidebarIdentity"), @"hideName", YES)));
    BOOL avatarish = size.width >= 22.0 && size.width <= 56.0 &&
                     size.height >= 22.0 && size.height <= 56.0 &&
                     fabs(size.width - size.height) <= 10.0 &&
                     win.origin.x < 48.0;
    BOOL hidePlan = GGPPIdentityHidePlan();
    BOOL identityText = hideIdentity && !avatarish &&
                        !GGPPHostLooksComposer(view) &&
                        win.origin.x >= 48.0 && win.origin.x < 140.0 &&
                        win.origin.y <= 80.0 &&
                        size.height >= 8.0 && size.height <= 32.0 &&
                        size.width >= 16.0 && size.width <= 180.0;
    /* Pro sits under the name in the last ~18pt, often 11×24. Do not
     * MarkHidden that caption unless hidePlan/StreamerMode. */
    if (identityText && !hidePlan &&
        size.height <= 16.0 && size.width <= 64.0 && win.origin.y <= 24.0) {
        identityText = NO;
    }
    BOOL identityLeaf = identityText ||
                        (hideLabel && hideIdentity && !avatarish &&
                         !GGPPHostLooksComposer(view) &&
                         win.origin.x >= 48.0 && win.origin.x < 140.0 &&
                         win.origin.y <= 80.0 &&
                         size.height <= 32.0 && size.width <= 180.0);
    if (GGPPShouldMaskSidebarIdentityFooter(view)) {
        /* Footer hosts the W avatar. Never hide the whole KeyViewProxy/FocusRing. */
        GGPPMaskSidebarIdentityFooter(view);
    } else if (identityLeaf) {
        GGPPMarkHidden(view);
    } else if (hideView || (hideLabel && !GGPPIsLargeContainer(view))) {
        GGPPHideView(view);
        if (hideLabel && GGPPViewLooksDisclaimerStrip(view) &&
            view.superview && GGPPViewLooksDisclaimerStrip(view.superview)) {
            GGPPHideView(view.superview);
        }
    }
    NSArray<NSView *> *subs = [view.subviews copy];
    NSString *axIdent = ident;
    if ([axIdent hasPrefix:@"sidebar.conversation"]) {
        return;
    }
    NSMutableArray<NSView *> *chrome = [NSMutableArray array];
    NSMutableArray<NSView *> *sidebarish = [NSMutableArray array];
    NSMutableArray<NSView *> *rest = [NSMutableArray array];
    CGFloat windowH = view.window ? view.window.frame.size.height : 0.0;
    for (NSView *sub in subs) {
        NSSize size = sub.bounds.size;
        NSRect win = GGPPViewWindowRect(sub);
        NSString *subName = NSStringFromClass(sub.class);
        BOOL sidebarCol = size.width >= 160.0 && size.width <= 320.0 &&
                          size.height >= 400.0 && win.origin.x <= 40.0;
        BOOL topChrome = [subName containsString:@"Titlebar"] ||
                         [subName containsString:@"Toolbar"] ||
                         [subName containsString:@"NSToolbar"] ||
                         (windowH > 0.0 && NSMaxY(win) >= windowH - 88.0 &&
                          size.height <= 88.0 && win.origin.x > 120.0);
        if (sidebarCol) {
            [sidebarish addObject:sub];
        } else if (topChrome) {
            [chrome addObject:sub];
        } else {
            [rest addObject:sub];
        }
    }
    for (NSView *sub in chrome) {
        GGPPWalkHides(sub, seen, depth + 1, deadline);
    }
    for (NSView *sub in rest) {
        GGPPWalkHides(sub, seen, depth + 1, deadline);
    }
    for (NSView *sub in sidebarish) {
        GGPPWalkHides(sub, seen, depth + 1, deadline);
    }
    if (GGPPBusyInput() || CACurrentMediaTime() >= deadline) {
        return;
    }
    NSString *walkCls = NSStringFromClass(view.class);
    BOOL probeAx = (subs.count == 0) ||
                   GGPPViewLooksDisclaimerStrip(view) ||
                   [walkCls containsString:@"ChatFooter"];
    if (!probeAx) {
        return;
    }
    @try {
        if ([view respondsToSelector:@selector(accessibilityChildren)]) {
            NSArray *ax = [view accessibilityChildren];
            if ([ax isKindOfClass:[NSArray class]]) {
                for (id child in ax) {
                    if (CACurrentMediaTime() >= deadline) {
                        break;
                    }
                    if ([child isKindOfClass:[NSView class]]) {
                        GGPPWalkHides(child, seen, depth + 1, deadline);
                    } else {
                        GGPPCoverDisclaimerFromAX(view, child);
                    }
                }
            }
        }
    } @catch (__unused NSException *ex) {
    }
}

static void GGPPHideNameDrawingLayers(NSView *host) {
    NSRect win = GGPPViewWindowRect(host);
    if (!host.layer ||
        GGPPHostLooksComposer(host) ||
        !GGPPWindowRectCoversLeftStrip(win) ||
        (win.origin.x <= 1.0 && win.origin.y <= 1.0 && host.bounds.size.height < 400.0) ||
        !(GGPPLooksSidebarRail(host) ||
          GGPPLooksSidebarPaintHost(host) ||
          GGPPShouldMaskSidebarIdentityFooter(host))) {
        return;
    }
    NSMutableArray<CALayer *> *stack = [NSMutableArray arrayWithObject:host.layer];
    NSInteger visits = 0;
    while (stack.count && visits < 120) {
        CALayer *layer = stack.lastObject;
        [stack removeLastObject];
        visits += 1;
        if ([layer.name hasPrefix:@"GGPP."] || !GGPPLayerIsDescendant(layer, host.layer)) {
            continue;
        }
        CGRect frame = [layer convertRect:layer.bounds toLayer:host.layer];
        CGFloat w = CGRectGetWidth(frame);
        CGFloat h = CGRectGetHeight(frame);
        CGFloat x = CGRectGetMinX(frame);
        CGFloat y = CGRectGetMinY(frame);
        CGFloat hostH = host.bounds.size.height;
        /* Name sits ~40pt from the footer bottom; Pro sits in the last ~18pt. */
        BOOL hidePlan = GGPPIdentityHidePlan();
        BOOL proBand = host.isFlipped ? (y >= hostH - 18.0) : (y + h <= 18.0);
        BOOL nameLine = host.isFlipped ? (y >= hostH - 56.0 && y <= hostH - 18.0)
                                       : (y >= 8.0 && y <= 32.0);
        BOOL nameDrawing = [NSStringFromClass(layer.class) containsString:@"CGDrawingLayer"] &&
                           w >= 48.0 && w <= 180.0 &&
                           h >= 10.0 && h <= 36.0 &&
                           x >= 48.0 && x < 140.0 &&
                           nameLine;
        if (!hidePlan && proBand && h <= 16.0) {
            if (layer.sublayers.count && (w > 40.0 || h > 24.0 || visits < 8)) {
                [stack addObjectsFromArray:layer.sublayers];
            }
            continue;
        }
        if (nameDrawing) {
            GGPPFadeIdentityLayerInHost(layer, host);
            continue;
        }
        if (layer.sublayers.count && (w > 40.0 || h > 24.0 || visits < 8)) {
            [stack addObjectsFromArray:layer.sublayers];
        }
    }
}

static void GGPPIdentityTick(void) {
    static BOOL running;
    if (running || GGPPBusyInput()) {
        return;
    }
    BOOL streamer = GGPPEffectiveOn(GGPPPatchNamed(@"streamerMode"));
    GGPPPatch *ident = GGPPPatchNamed(@"noSidebarIdentity");
    BOOL hideName = ident && GGPPEffectiveOn(ident) && GGPPBoolSetting(ident, @"hideName", YES);
    GGPPPatch *custom = GGPPPatchNamed(@"customSidebarIdentity");
    BOOL customName = custom && GGPPEffectiveOn(custom) &&
                      [GGPPStringSetting(custom, @"displayName", @"") stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]].length > 0;
    if (!streamer && !hideName && !customName && GGPPHiddenIdentityLayers.count == 0) {
        return;
    }
    running = YES;
    GGPPRestoreStrayIdentityLayers();
    if (!streamer && !hideName && !customName) {
        running = NO;
        return;
    }
    for (NSWindow *window in GGPPGeminiWindows()) {
        NSView *root = window.contentView;
        if (!root) {
            continue;
        }
        NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:root];
        NSInteger visits = 0;
        while (stack.count && visits < 80) {
            NSView *view = stack.lastObject;
            [stack removeLastObject];
            visits += 1;
            if (GGPPLooksSidebarRail(view) || GGPPLooksSidebarPaintHost(view) ||
                GGPPShouldMaskSidebarIdentityFooter(view)) {
                GGPPHideNameDrawingLayers(view);
            }
            NSSize size = view.bounds.size;
            if (size.width <= 360.0 || GGPPLooksSidebarRail(view) || visits < 6) {
                [stack addObjectsFromArray:view.subviews];
            }
        }
    }
    running = NO;
}

static void GGPPStartIdentityTimer(void) {
    static dispatch_source_t timer;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        timer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, dispatch_get_main_queue());
        dispatch_source_set_timer(timer,
                                  dispatch_time(DISPATCH_TIME_NOW, 0),
                                  (uint64_t)(1.5 * NSEC_PER_SEC),
                                  (uint64_t)(250.0 * NSEC_PER_MSEC));
        dispatch_source_set_event_handler(timer, ^{
            GGPPIdentityTick();
        });
        dispatch_resume(timer);
    });
}

void GGPPPunchSidebarFooters(void) {
    GGPPStartIdentityTimer();
    BOOL streamer = GGPPEffectiveOn(GGPPPatchNamed(@"streamerMode"));
    GGPPPatch *ident = GGPPPatchNamed(@"noSidebarIdentity");
    BOOL hideName = ident && GGPPEffectiveOn(ident) && GGPPBoolSetting(ident, @"hideName", YES);
    GGPPPatch *custom = GGPPPatchNamed(@"customSidebarIdentity");
    BOOL customName = custom && GGPPEffectiveOn(custom) &&
                      [GGPPStringSetting(custom, @"displayName", @"") stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]].length > 0;
    if (!streamer && !hideName && !customName) {
        return;
    }
    NSMutableSet<NSValue *> *seen = [NSMutableSet set];
    __block NSInteger rails = 0;
    __block NSInteger footers = 0;
    NSTimeInterval deadline = GGPPWorkDeadline();
    void (^__block walk)(NSView *, NSInteger) = ^(NSView *view, NSInteger depth) {
        if (!view || depth > 28 || seen.count > 2500 || CACurrentMediaTime() >= deadline) {
            return;
        }
        NSValue *key = [NSValue valueWithNonretainedObject:view];
        if ([seen containsObject:key]) {
            return;
        }
        [seen addObject:key];
        if (GGPPIsWebContent(view) || [view.identifier hasPrefix:@"GGPP."]) {
            return;
        }
        GGPPLogStreamerCandidate(view);
        if (GGPPLooksSidebarRail(view)) {
            GGPPPunchSidebarRailBottom(view);
            rails += 1;
        }
        if (GGPPShouldMaskSidebarIdentityFooter(view)) {
            GGPPMaskSidebarIdentityFooter(view);
            footers += 1;
            return;
        }
        if (rails > 0 && footers > 0) {
            return;
        }
        NSString *name = NSStringFromClass(view.class);
        BOOL split = [name containsString:@"Split"] ||
                     [name containsString:@"NSThemeFrame"] ||
                     [name containsString:@"NSNextStepFrame"] ||
                     [name containsString:@"NSTitlebar"] ||
                     [name containsString:@"NSWindow"];
        BOOL wide = view.bounds.size.width > 400.0 && view.bounds.size.height > 120.0;
        NSArray<NSView *> *subs = [view.subviews copy];
        NSMutableArray<NSView *> *narrow = [NSMutableArray array];
        NSMutableArray<NSView *> *leftWide = [NSMutableArray array];
        NSMutableArray<NSView *> *rest = [NSMutableArray array];
        for (NSView *sub in subs) {
            BOOL sidebarW = sub.bounds.size.width <= 360.0 || GGPPLooksSidebarRail(sub);
            BOOL leftHost = GGPPWindowRectCoversLeftStrip(GGPPViewWindowRect(sub));
            if (sidebarW) {
                [narrow addObject:sub];
            } else if (leftHost) {
                [leftWide addObject:sub];
            } else {
                [rest addObject:sub];
            }
        }
        for (NSView *sub in narrow) {
            walk(sub, depth + 1);
            if (rails > 0 && footers > 0) {
                return;
            }
        }
        for (NSView *sub in leftWide) {
            walk(sub, depth + 1);
            if (rails > 0 && footers > 0) {
                return;
            }
        }
        if (wide && !split && depth > 2 && rails > 0 && footers > 0) {
            return;
        }
        for (NSView *sub in rest) {
            walk(sub, depth + 1);
            if (rails > 0 && footers > 0) {
                return;
            }
        }
    };
    NSArray<NSWindow *> *windows = GGPPGeminiWindows();
    for (NSWindow *window in windows) {
        NSView *root = window.contentView;
        while (root.superview) {
            root = root.superview;
        }
        GGPPRemoveIdentityCover(root ?: window.contentView);
        walk(root ?: window.contentView, 0);
    }
    static NSInteger logs;
    NSInteger windowCount = (NSInteger)windows.count;
    NSInteger seenCount = (NSInteger)seen.count;
    if (logs < 12) {
        logs += 1;
        GGPPLog(@"streamer identity start windows=%lu seen=%lu rails=%ld footers=%ld",
                (unsigned long)windowCount,
                (unsigned long)seenCount,
                (long)rails,
                (long)footers);
    }
}

void GGPPApplyHides(void) {
    if (![NSThread isMainThread]) {
        dispatch_async(dispatch_get_main_queue(), ^{
            GGPPApplyHides();
        });
        return;
    }
    GGPPEnsureHideSet();
    if (GGPPBusyInput()) {
        GGPPStripComposerCovers();
        GGPPRestoreStrayIdentityLayers();
        return;
    }
    if (GGPPWorkExpired()) {
        GGPPBeginWorkBudget();
    }
    NSHashTable<NSView *> *previous = GGPPHiddenByHides;
    NSHashTable<NSView *> *next = [NSHashTable weakObjectsHashTable];
    NSHashTable<NSView *> *previousMasked = GGPPMaskedByHides;
    NSHashTable<NSView *> *nextMasked = [NSHashTable weakObjectsHashTable];
    NSHashTable<NSView *> *previousCovers = GGPPChromeCovers;
    NSHashTable<NSView *> *nextCovers = [NSHashTable weakObjectsHashTable];
    NSHashTable<CALayer *> *previousIdentity = GGPPHiddenIdentityLayers;
    NSHashTable<CALayer *> *nextIdentity = [NSHashTable weakObjectsHashTable];
    GGPPHiddenByHides = next;
    GGPPMaskedByHides = nextMasked;
    GGPPChromeCovers = nextCovers;
    GGPPHiddenIdentityLayers = nextIdentity;
    NSMutableSet<NSValue *> *seen = [NSMutableSet set];
    for (NSWindow *window in GGPPGeminiWindows()) {
        NSTimeInterval deadline = GGPPWorkDeadline();
        GGPPWalkHides(window.contentView, seen, 0, deadline);
        if (CACurrentMediaTime() >= deadline) {
            break;
        }
    }
    for (NSView *view in previous.allObjects) {
        if ([next containsObject:view] || [view.identifier hasPrefix:@"GGPP."]) {
            continue;
        }
        if ([objc_getAssociatedObject(view, GGPPKeepHiddenKey) boolValue]) {
            GGPPHideView(view);
            continue;
        }
        view.hidden = NO;
        view.alphaValue = 1;
        if (view.layer) {
            view.layer.opacity = 1;
            view.layer.hidden = NO;
        }
    }
    for (NSView *view in previousMasked.allObjects) {
        if ([nextMasked containsObject:view]) {
            continue;
        }
        NSArray<NSValue *> *holes = objc_getAssociatedObject(view, GGPPPunchHolesKey);
        if (holes.count) {
            GGPPRebuildPunchMask(view);
            continue;
        }
        GGPPClearLayerMask(view);
    }
    for (NSView *cover in previousCovers.allObjects) {
        if ([nextCovers containsObject:cover]) {
            continue;
        }
        [cover removeFromSuperview];
    }
    GGPPHiddenByHides = next;
    GGPPMaskedByHides = nextMasked;
    GGPPChromeCovers = nextCovers;
    GGPPHiddenIdentityLayers = nextIdentity;
    GGPPBeginWorkBudget();
    GGPPPunchSidebarFooters();
    for (CALayer *layer in previousIdentity.allObjects) {
        if ([nextIdentity containsObject:layer]) {
            continue;
        }
        if (!GGPPClearStrayIdentityLayer(layer)) {
            [nextIdentity addObject:layer];
            continue;
        }
        [CATransaction begin];
        [CATransaction setDisableActions:YES];
        layer.opacity = 1;
        layer.hidden = NO;
        [CATransaction commit];
    }
}

static BOOL GGPPViewHasDisclaimerLabel(NSView *view) {
    if (!view) {
        return NO;
    }
    for (NSString *label in GGPPElementLabels(view)) {
        if (GGPPIsDisclaimerText(label)) {
            return YES;
        }
    }
    return NO;
}

static void GGPPHideInsertedTree(NSView *view, NSInteger depth) {
    if (!view || depth > 8) {
        return;
    }
    if (GGPPIsWebContent(view) || [view.identifier hasPrefix:@"GGPP."]) {
        return;
    }
    NSString *cls = NSStringFromClass(view.class);
    if ([cls containsString:@"RichNSTextView"] ||
        [cls containsString:@"RichInput"] ||
        [cls containsString:@"NSClipView"] ||
        [cls containsString:@"NSScrollView"]) {
        if (depth == 0) {
            for (NSView *sub in [view.subviews copy]) {
                GGPPHideInsertedTree(sub, depth + 1);
            }
        }
        return;
    }
    NSSize size = view.bounds.size;
    BOOL unnamed = size.width < 1.0 || size.height < 1.0;
    BOOL messageText = [cls containsString:@"LinkAccessibleTextView"] ||
                       [cls containsString:@"AccessibleMarkdown"] ||
                       [cls containsString:@"UnifiedMessageTextView"] ||
                       [cls containsString:@"AttachmentTextView"];
    BOOL strip = !messageText && GGPPViewLooksDisclaimerStrip(view);
    BOOL hasDisclaimer = GGPPViewHasDisclaimerLabel(view);
    BOOL hide = hasDisclaimer && !GGPPIsLargeContainer(view) && strip;
    if (hide) {
        GGPPHideView(view);
        if (view.superview && GGPPViewLooksDisclaimerStrip(view.superview)) {
            GGPPHideView(view.superview);
        }
        static NSInteger logs;
        if (logs < 8) {
            logs += 1;
            GGPPLog(@"cleaner insert hide %@ bounds=%@", cls, NSStringFromRect(view.bounds));
        }
    }
    if (depth == 0 || strip || (unnamed && !messageText)) {
        for (NSView *sub in [view.subviews copy]) {
            GGPPHideInsertedTree(sub, depth + 1);
        }
    }
}

static void GGPPHideInsertedView(NSView *view) {
    if (!view) {
        return;
    }
    GGPPEnsureHideSet();
    GGPPHideInsertedTree(view, 0);
}

static BOOL GGPPInsertBusy;

static BOOL GGPPInsertLooksHot(NSView *view) {
    if (!view) {
        return NO;
    }
    NSString *ident = view.identifier ?: @"";
    if ([ident isEqualToString:@"mic_button"] ||
        [ident isEqualToString:@"tab_stop_mic_button"]) {
        return YES;
    }
    NSString *cls = NSStringFromClass(view.class);
    if ([cls containsString:@"LumiKey"]) {
        return YES;
    }
    if ([cls containsString:@"LinkAccessibleTextView"] ||
        [cls containsString:@"AccessibleMarkdown"] ||
        [cls containsString:@"UnifiedMessageTextView"] ||
        [cls containsString:@"AttachmentTextView"]) {
        return NO;
    }
    NSSize size = view.bounds.size;
    BOOL strip = size.height >= 12.0 && size.height <= 28.0 &&
                 size.width >= 80.0 && size.width <= 900.0;
    BOOL mic = size.width >= 8.0 && size.height >= 8.0 &&
               size.width <= 36.0 && size.height <= 36.0 &&
               fabs(size.width - size.height) <= 8.0;
    return strip || mic;
}

static BOOL GGPPViewIsInsideVirtualizedList(NSView *view) {
    NSInteger hops = 0;
    for (NSView *cur = view; cur && hops < 16; cur = cur.superview, hops++) {
        NSString *ident = cur.identifier ?: @"";
        if ([ident isEqualToString:@"tab_zone_sidebar"] ||
            [ident hasPrefix:@"sidebar.conversation"]) {
            return YES;
        }
        NSString *cls = NSStringFromClass(cur.class);
        if ([cls containsString:@"RichInput"] ||
            [cls containsString:@"ChatInput"] ||
            [cls containsString:@"ChatFooter"]) {
            return NO;
        }
        if ([cls containsString:@"BottomAnchoredListCell"] ||
            [cls containsString:@"_NSTextViewport"] ||
            [cls containsString:@"_NSTextContentView"] ||
            [cls containsString:@"NSTableRowView"]) {
            return YES;
        }
    }
    return NO;
}

static void GGPPNoteInsertedIfHot(NSView *view) {
    if (!view || GGPPInsertBusy || [view.identifier hasPrefix:@"GGPP."]) {
        return;
    }
    NSString *ident = view.identifier ?: @"";
    BOOL micIdent = [ident isEqualToString:@"mic_button"] ||
                    [ident isEqualToString:@"tab_stop_mic_button"];
    if (!micIdent) {
        if (GGPPViewIsInsideVirtualizedList(view) || !GGPPInsertLooksHot(view)) {
            return;
        }
    }
    GGPPInsertBusy = YES;
    if (micIdent || !GGPPBusyInput()) {
        GGPPHideInsertedView(view);
        GGPPChromeNoteInserted(view);
    }
    GGPPInsertBusy = NO;
}

static void GGPPViewDidAddSubview(NSView *self, SEL _cmd, NSView *subview) {
    IMP original = GGPPOriginalIMP(self, _cmd, (IMP)GGPPViewDidAddSubview);
    if (original) {
        ((void (*)(id, SEL, NSView *))original)(self, _cmd, subview);
    }
    if ([self.identifier hasPrefix:@"GGPP."]) {
        return;
    }
    GGPPNoteInsertedIfHot(subview);
}

static void GGPPViewDidMoveToWindow(NSView *self, SEL _cmd) {
    IMP original = GGPPOriginalIMP(self, _cmd, (IMP)GGPPViewDidMoveToWindow);
    if (original) {
        ((void (*)(id, SEL))original)(self, _cmd);
    }
    if (!self.window) {
        return;
    }
    GGPPNoteInsertedIfHot(self);
}

void GGPPInstallInsertHooks(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        GGPPHook("NSView", @selector(didAddSubview:), (IMP)GGPPViewDidAddSubview);
        GGPPHook("NSView", @selector(viewDidMoveToWindow), (IMP)GGPPViewDidMoveToWindow);
    });
}

BOOL GGPPIsWebContent(id element) {
    NSString *name = NSStringFromClass([element class]);
    return [name containsString:@"WKWebView"] || [name containsString:@"WebHTML"] || [name containsString:@"WebView"];
}

static void GGPPAddLabel(NSMutableArray<NSString *> *labels, id value) {
    if ([value isKindOfClass:[NSString class]] && [(NSString *)value length] > 0) {
        [labels addObject:value];
    }
}

NSArray<NSString *> *GGPPElementLabels(id element) {
    NSMutableArray<NSString *> *labels = [NSMutableArray array];
    @try {
        if ([element isKindOfClass:[NSButton class]]) {
            NSButton *button = element;
            GGPPAddLabel(labels, button.title);
            GGPPAddLabel(labels, button.alternateTitle);
            if (button.attributedTitle.length > 0) {
                GGPPAddLabel(labels, button.attributedTitle.string);
            }
        }
        if ([element isKindOfClass:[NSView class]]) {
            NSView *view = element;
            GGPPAddLabel(labels, view.toolTip);
            GGPPAddLabel(labels, view.identifier);
        }
        if ([element respondsToSelector:@selector(accessibilityLabel)]) {
            GGPPAddLabel(labels, [element accessibilityLabel]);
        }
        if ([element respondsToSelector:@selector(accessibilityHelp)]) {
            GGPPAddLabel(labels, [element accessibilityHelp]);
        }
        if ([element respondsToSelector:@selector(accessibilityIdentifier)]) {
            GGPPAddLabel(labels, [element accessibilityIdentifier]);
        }
        if ([element respondsToSelector:@selector(accessibilityTitle)]) {
            GGPPAddLabel(labels, [element accessibilityTitle]);
        }
        if ([element respondsToSelector:@selector(accessibilityValue)]) {
            id value = [element accessibilityValue];
            if ([value isKindOfClass:[NSString class]]) {
                GGPPAddLabel(labels, value);
            }
        }
    } @catch (__unused NSException *ex) {
    }
    return labels;
}

BOOL GGPPLabelInList(NSString *label, NSArray<NSString *> *needles) {
    if (label.length == 0) {
        return NO;
    }
    for (NSString *needle in needles) {
        if ([label isEqualToString:needle] ||
            [label hasPrefix:[needle stringByAppendingString:@" "]] ||
            [label hasPrefix:[needle stringByAppendingString:@"("]] ||
            [label localizedCaseInsensitiveContainsString:needle]) {
            return YES;
        }
    }
    return NO;
}

BOOL GGPPHasLabel(NSView *view, NSString *needle) {
    if (!view || needle.length == 0) {
        return NO;
    }
    return GGPPLabelInList(view.identifier, @[ needle ]) || GGPPLabelInList([GGPPElementLabels(view) componentsJoinedByString:@"\n"], @[ needle ]);
}

NSArray<NSWindow *> *GGPPGeminiWindows(void) {
    NSMutableArray<NSWindow *> *windows = [NSMutableArray array];
    for (NSWindow *window in [NSApp windows]) {
        NSString *title = window.title ?: @"";
        if ([title isEqualToString:@"GG++"] || [title hasPrefix:@"GG++ "]) {
            continue;
        }
        [windows addObject:window];
    }
    return windows;
}

NSWindow *GGPPFrontGeminiWindow(void) {
    for (NSWindow *window in GGPPGeminiWindows()) {
        if (window.isKeyWindow || window.isMainWindow) {
            return window;
        }
    }
    return GGPPGeminiWindows().firstObject;
}

NSArray<NSView *> *GGPPFindViews(BOOL (^match)(NSView *view)) {
    NSMutableArray<NSView *> *found = [NSMutableArray array];
    NSMutableSet<NSValue *> *seen = [NSMutableSet set];
    NSTimeInterval deadline = (!GGPPApplyRunning && GGPPWorkExpired())
        ? (CACurrentMediaTime() + 0.04)
        : GGPPWorkDeadline();
    void (^__block walk)(NSView *, NSInteger) = ^(NSView *view, NSInteger depth) {
        if (!view || depth > 32 || seen.count > 5000 || CACurrentMediaTime() >= deadline) {
            return;
        }
        NSValue *key = [NSValue valueWithNonretainedObject:view];
        if ([seen containsObject:key]) {
            return;
        }
        [seen addObject:key];
        if (match(view)) {
            [found addObject:view];
        }
        for (NSView *sub in [view.subviews copy]) {
            walk(sub, depth + 1);
        }
    };
    for (NSWindow *window in GGPPGeminiWindows()) {
        /* Stay on contentView. Climbing to NSThemeFrame burns the 16ms/5000
         * budget in titlebar/sidebar before Counting's transcript scroller. */
        walk(window.contentView, 0);
    }
    return found;
}

typedef struct {
    IMP replacement;
    IMP original;
} GGPPHookPair;

static CFMutableDictionaryRef GGPPHookMap(void) {
    static CFMutableDictionaryRef map;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        map = CFDictionaryCreateMutable(NULL, 0, NULL, NULL);
    });
    return map;
}

void GGPPHook(const char *className, SEL sel, IMP replacement) {
    if (!className || !sel || !replacement) {
        return;
    }
    Class cls = objc_getClass(className);
    if (!cls) {
        GGPPLog(@"hook missing class %s", className);
        return;
    }
    Method method = class_getInstanceMethod(cls, sel);
    if (!method) {
        method = class_getClassMethod(cls, sel);
    }
    if (!method) {
        GGPPLog(@"hook missing %s %s", className, sel_getName(sel));
        return;
    }
    IMP original = method_setImplementation(method, replacement);
    GGPPHookPair *pair = malloc(sizeof(*pair));
    pair->replacement = replacement;
    pair->original = original;
    CFDictionarySetValue(GGPPHookMap(), replacement, pair);
    GGPPLog(@"hooked %s %s", className, sel_getName(sel));
}

IMP GGPPOriginalIMP(id object, SEL sel, IMP replacement) {
    (void)object;
    (void)sel;
    GGPPHookPair *pair = (GGPPHookPair *)CFDictionaryGetValue(GGPPHookMap(), replacement);
    return pair ? pair->original : NULL;
}

static NSString *GGPPDumpView(NSView *view, NSInteger depth, NSMutableSet<NSValue *> *seen) {
    if (!view || depth > 24) {
        return @"";
    }
    NSValue *key = [NSValue valueWithNonretainedObject:view];
    if ([seen containsObject:key]) {
        return @"";
    }
    [seen addObject:key];
    NSMutableString *line = [NSMutableString string];
    for (NSInteger i = 0; i < depth; i++) {
        [line appendString:@"  "];
    }
    NSArray<NSString *> *labels = GGPPElementLabels(view);
    NSString *ident = @"";
    @try {
        if ([view respondsToSelector:@selector(accessibilityIdentifier)]) {
            ident = [view accessibilityIdentifier] ?: @"";
        }
    } @catch (__unused NSException *ex) {
    }
    [line appendFormat:@"%@ frame=%@ hidden=%d ident=%@ labels=%@\n",
     NSStringFromClass([view class]),
     NSStringFromRect(view.frame),
     view.hidden,
     ident,
     [labels componentsJoinedByString:@" | "]];
    NSMutableString *out = [NSMutableString stringWithString:line];
    for (NSView *sub in view.subviews) {
        [out appendString:GGPPDumpView(sub, depth + 1, seen)];
    }
    return out;
}

static NSString *GGPPDumpViewTree(void) {
    NSMutableString *out = [NSMutableString string];
    NSDateFormatter *fmt = [[NSDateFormatter alloc] init];
    fmt.dateFormat = @"yyyy-MM-dd HH:mm:ss";
    [out appendFormat:@"GG++ view tree %@\n", [fmt stringFromDate:[NSDate date]]];
    for (NSWindow *window in GGPPGeminiWindows()) {
        [out appendFormat:@"window title=%@ frame=%@ key=%d\n",
         window.title ?: @"", NSStringFromRect(window.frame), window.isKeyWindow];
        NSMutableSet<NSValue *> *seen = [NSMutableSet set];
        NSView *root = window.contentView;
        while (root.superview) {
            root = root.superview;
        }
        [out appendString:GGPPDumpView(root ?: window.contentView, 1, seen)];
    }
    return out;
}

void GGPPCopyViewTree(void) {
    NSString *dump = GGPPDumpViewTree();
    NSString *path = GGPPSupportPath(@"views.txt");
    [dump writeToFile:path atomically:YES encoding:NSUTF8StringEncoding error:nil];
    NSPasteboard *board = [NSPasteboard generalPasteboard];
    [board clearContents];
    [board setString:dump forType:NSPasteboardTypeString];
    GGPPLog(@"copied view tree bytes=%lu path=%@", (unsigned long)dump.length, path);
}


static BOOL GGPPPostClickAtWindowPoint(NSWindow *window, NSPoint winPoint) {
    if (!window || !window.isVisible) {
        return NO;
    }
    NSString *title = window.title ?: @"";
    if ([title isEqualToString:@"GG++"] || [title hasPrefix:@"GG++ "]) {
        return NO;
    }
    NSTimeInterval now = CACurrentMediaTime();
    NSEvent *down = [NSEvent mouseEventWithType:NSEventTypeLeftMouseDown
                                       location:winPoint
                                  modifierFlags:0
                                      timestamp:now
                                   windowNumber:window.windowNumber
                                        context:nil
                                    eventNumber:0
                                     clickCount:1
                                       pressure:1.0];
    NSEvent *up = [NSEvent mouseEventWithType:NSEventTypeLeftMouseUp
                                     location:winPoint
                                modifierFlags:0
                                    timestamp:now + 0.02
                                 windowNumber:window.windowNumber
                                      context:nil
                                  eventNumber:0
                                   clickCount:1
                                     pressure:0.0];
    if (!down || !up) {
        return NO;
    }
    [NSApp postEvent:down atStart:NO];
    [NSApp postEvent:up atStart:NO];
    return YES;
}

BOOL GGPPPressView(id element) {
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
    @try {
        if ([element respondsToSelector:@selector(performClick:)]) {
            [(id)element performClick:nil];
            return YES;
        }
    } @catch (__unused NSException *ex) {
    }
    if (![element isKindOfClass:[NSView class]]) {
        @try {
            if (![element respondsToSelector:@selector(accessibilityFrame)]) {
                return NO;
            }
            NSRect screenRect = [element accessibilityFrame];
            if (screenRect.size.width <= 1.0 || screenRect.size.height <= 1.0) {
                return NO;
            }
            NSPoint center = NSMakePoint(NSMidX(screenRect), NSMidY(screenRect));
            NSWindow *targetWindow = nil;
            for (NSWindow *candidate in GGPPGeminiWindows()) {
                if (!candidate.isVisible) {
                    continue;
                }
                if ([candidate respondsToSelector:@selector(attachedSheet)] &&
                    candidate.attachedSheet &&
                    candidate.attachedSheet.isVisible &&
                    NSPointInRect(center, candidate.attachedSheet.frame)) {
                    targetWindow = candidate.attachedSheet;
                    break;
                }
                if (NSPointInRect(center, candidate.frame)) {
                    targetWindow = candidate;
                    break;
                }
            }
            if (!targetWindow) {
                return NO;
            }
            NSPoint winPoint = [targetWindow convertPointFromScreen:center];
            return GGPPPostClickAtWindowPoint(targetWindow, winPoint);
        } @catch (__unused NSException *ex) {
            return NO;
        }
    }
    NSView *view = (NSView *)element;
    NSWindow *window = view.window;
    if (!window || view.hiddenOrHasHiddenAncestor) {
        return NO;
    }
    NSRect vis = view.visibleRect;
    if (NSIsEmptyRect(vis) || vis.size.width <= 1.0 || vis.size.height <= 1.0) {
        return NO;
    }
    NSPoint local = NSMakePoint(NSMidX(vis), NSMidY(vis));
    NSPoint winPoint = [view convertPoint:local toView:nil];
    return GGPPPostClickAtWindowPoint(window, winPoint);
}

void GGPPActivateGemini(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        [NSApp activateIgnoringOtherApps:YES];
        NSWindow *window = GGPPFrontGeminiWindow();
        if (window) {
            [window makeKeyAndOrderFront:nil];
        }
    });
}

@interface GGPPNoteDelegate : NSObject <NSUserNotificationCenterDelegate>
@end

@implementation GGPPNoteDelegate
- (BOOL)userNotificationCenter:(NSUserNotificationCenter *)center
     shouldPresentNotification:(NSUserNotification *)notification {
    (void)center;
    (void)notification;
    return YES;
}

- (void)userNotificationCenter:(NSUserNotificationCenter *)center
       didActivateNotification:(NSUserNotification *)notification {
    (void)center;
    (void)notification;
    GGPPActivateGemini();
}
@end

void GGPPNotifyGemini(NSString *title, NSString *info) {
    static GGPPNoteDelegate *delegate;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        delegate = [[GGPPNoteDelegate alloc] init];
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
        [NSUserNotificationCenter defaultUserNotificationCenter].delegate = delegate;
#pragma clang diagnostic pop
    });
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
    NSUserNotification *note = [[NSUserNotification alloc] init];
    note.title = title.length ? title : @"Gemini";
    note.informativeText = info ?: @"";
    note.soundName = nil;
    note.hasActionButton = YES;
    note.actionButtonTitle = @"Show";
    [[NSUserNotificationCenter defaultUserNotificationCenter] deliverNotification:note];
#pragma clang diagnostic pop
}

BOOL GGPPViewIsInGGPPWindow(NSView *view) {
    NSString *title = view.window.title ?: @"";
    return [title isEqualToString:@"GG++"] || [title hasPrefix:@"GG++ "];
}

BOOL GGPPIsComposerTextView(NSTextView *tv) {
    if (!tv || ![tv isKindOfClass:[NSTextView class]] || !tv.isEditable) {
        return NO;
    }
    if (GGPPViewIsInGGPPWindow(tv)) {
        return NO;
    }
    NSString *cls = NSStringFromClass(tv.class);
    return [cls containsString:@"RichNSTextView"] || GGPPViewIsComposerBranch(tv);
}

NSTextView *GGPPFindComposerTextView(NSWindow *window) {
    NSWindow *target = window ?: GGPPFrontGeminiWindow();
    if (!target || !target.contentView) {
        return nil;
    }
    NSResponder *fr = target.firstResponder;
    if ([fr isKindOfClass:[NSTextView class]] && GGPPIsComposerTextView((NSTextView *)fr)) {
        return (NSTextView *)fr;
    }
    __block NSTextView *rich = nil;
    __block NSTextView *fallback = nil;
    NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:target.contentView];
    NSInteger visits = 0;
    while (stack.count && visits < 4000) {
        NSView *v = stack.lastObject;
        [stack removeLastObject];
        visits += 1;
        if (!v || v.hidden || [v.identifier hasPrefix:@"GGPP."] || GGPPIsWebContent(v)) {
            continue;
        }
        if ([v isKindOfClass:[NSTextView class]]) {
            NSTextView *tv = (NSTextView *)v;
            if (tv.isEditable) {
                NSString *cls = NSStringFromClass(tv.class);
                if ([cls containsString:@"RichNSTextView"]) {
                    rich = tv;
                    break;
                }
                if (!fallback && GGPPViewIsComposerBranch(tv)) {
                    fallback = tv;
                }
            }
        }
        [stack addObjectsFromArray:v.subviews];
    }
    return rich ?: fallback;
}

BOOL GGPPSetComposerText(NSTextView *tv, NSString *text) {
    if (!tv || ![tv isKindOfClass:[NSTextView class]] || !tv.isEditable) {
        return NO;
    }
    NSString *replacement = text ?: @"";
    NSRange all = NSMakeRange(0, tv.string.length);
    if ([tv shouldChangeTextInRange:all replacementString:replacement]) {
        [tv replaceCharactersInRange:all withString:replacement];
        [tv didChangeText];
    } else {
        tv.string = replacement;
        [tv didChangeText];
    }
    [tv setSelectedRange:NSMakeRange(tv.string.length, 0)];
    return YES;
}

static BOOL GGPPViewLooksStopControl(NSView *view) {
    if (!view || view.hidden || view.alphaValue < 0.05 ||
        view.bounds.size.width < 10.0 || view.bounds.size.height < 10.0) {
        return NO;
    }
    if (GGPPViewIsInGGPPWindow(view) || [view.identifier hasPrefix:@"GGPP."]) {
        return NO;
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
    if ([ident containsString:@"stop_generating"] ||
        [ident containsString:@"stop-button"] ||
        [ident containsString:@"chatInput.stop"]) {
        return YES;
    }
    NSSize sz = view.bounds.size;
    if (sz.width > 72.0 || sz.height > 72.0) {
        return NO;
    }
    for (NSString *label in GGPPElementLabels(view)) {
        if ([label localizedCaseInsensitiveContainsString:@"Stop generating"] ||
            [label containsString:@"停止生成"]) {
            return YES;
        }
        if (([label isEqualToString:@"Stop"] || [label isEqualToString:@"停止"]) &&
            (GGPPViewIsComposerBranch(view) || [ident containsString:@"stop"])) {
            return YES;
        }
    }
    return NO;
}

BOOL GGPPWindowIsGenerating(NSWindow *window) {
    NSWindow *target = window ?: GGPPFrontGeminiWindow();
    if (!target || !target.contentView) {
        return NO;
    }
    NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:target.contentView];
    NSInteger visits = 0;
    while (stack.count && visits < 4000) {
        NSView *v = stack.lastObject;
        [stack removeLastObject];
        visits += 1;
        if (!v || v.hidden || v.alphaValue < 0.05 || [v.identifier hasPrefix:@"GGPP."]) {
            continue;
        }
        if ([v.identifier isEqualToString:@"tab_zone_sidebar"] ||
            [v.identifier hasPrefix:@"sidebar.conversation"]) {
            continue;
        }
        NSString *vCls = NSStringFromClass(v.class);
        if ([vCls containsString:@"BottomAnchoredListCell"] ||
            [vCls containsString:@"_NSTextContentView"]) {
            continue;
        }
        if (GGPPViewLooksStopControl(v)) {
            return YES;
        }
        [stack addObjectsFromArray:v.subviews];
    }
    return NO;
}

BOOL GGPPWindowHasErrorBanner(NSWindow *window) {
    NSWindow *target = window ?: GGPPFrontGeminiWindow();
    if (!target || !target.contentView) {
        return NO;
    }
    NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:target.contentView];
    NSInteger visits = 0;
    while (stack.count && visits < 4000) {
        NSView *v = stack.lastObject;
        [stack removeLastObject];
        visits += 1;
        if (!v || v.hidden || v.alphaValue < 0.05 || [v.identifier hasPrefix:@"GGPP."] || GGPPIsWebContent(v)) {
            continue;
        }
        NSString *cls = NSStringFromClass(v.class);
        if (([cls containsString:@"ChatFailedTurnBannerView"] || [cls containsString:@"FailedTurnBanner"]) &&
            v.bounds.size.height > 10.0) {
            return YES;
        }
        [stack addObjectsFromArray:v.subviews];
    }
    return NO;
}

@interface GGPPToastPanel : NSPanel
@end

@implementation GGPPToastPanel
- (BOOL)canBecomeKeyWindow {
    return NO;
}
- (BOOL)canBecomeMainWindow {
    return NO;
}
@end

@interface GGPPToastCloseButton : NSButton
@property(nonatomic, strong) NSTrackingArea *hoverArea;
@end

@implementation GGPPToastCloseButton
- (void)updateTrackingAreas {
    [super updateTrackingAreas];
    if (self.hoverArea) {
        [self removeTrackingArea:self.hoverArea];
    }
    self.hoverArea = [[NSTrackingArea alloc] initWithRect:self.bounds
                                                  options:NSTrackingMouseEnteredAndExited | NSTrackingActiveAlways | NSTrackingInVisibleRect
                                                    owner:self
                                                 userInfo:nil];
    [self addTrackingArea:self.hoverArea];
}
- (void)mouseEntered:(NSEvent *)event {
    (void)event;
    self.alphaValue = 1.0;
}
- (void)mouseExited:(NSEvent *)event {
    (void)event;
    self.alphaValue = 0.70;
}
@end

@interface GGPPToastController : NSObject
@property(nonatomic, strong) GGPPToastPanel *panel;
@property(nonatomic, strong) NSView *cardView;
@property(nonatomic, strong) NSTextField *titleField;
@property(nonatomic, strong) NSTextField *bodyField;
@property(nonatomic, strong) GGPPToastCloseButton *closeBtn;
@property(nonatomic, strong) NSTimer *timer;
@property(nonatomic, strong) NSTrackingArea *trackingArea;
@property(nonatomic, copy) dispatch_block_t onClick;
@property(nonatomic, assign) double remaining;
@property(nonatomic, assign) NSTimeInterval startedAt;
@property(nonatomic, assign) BOOL sticky;
@end

@implementation GGPPToastController

+ (instancetype)shared {
    static GGPPToastController *shared;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        shared = [[GGPPToastController alloc] init];
    });
    return shared;
}

- (void)ensurePanel {
    if (self.panel) {
        return;
    }
    NSRect frame = NSMakeRect(0, 0, 356, 68);
    GGPPToastPanel *panel = [[GGPPToastPanel alloc] initWithContentRect:frame
                                                              styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel
                                                                backing:NSBackingStoreBuffered
                                                                  defer:NO];
    panel.title = @"GG++ Toast";
    panel.opaque = NO;
    panel.backgroundColor = [NSColor clearColor];
    panel.level = NSFloatingWindowLevel;
    panel.hasShadow = YES;
    panel.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorTransient;

    NSView *bg = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, 356, 68)];
    bg.wantsLayer = YES;
    bg.layer.cornerRadius = 12.0;
    bg.layer.masksToBounds = YES;
    bg.layer.borderWidth = 0.0;
    bg.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;

    NSTextField *titleField = [NSTextField labelWithString:@""];
    titleField.font = [NSFont systemFontOfSize:14.0 weight:NSFontWeightMedium];
    titleField.lineBreakMode = NSLineBreakByTruncatingTail;
    titleField.frame = NSMakeRect(16, 36, 304, 18);
    [bg addSubview:titleField];

    NSTextField *bodyField = [NSTextField labelWithString:@""];
    bodyField.font = [NSFont systemFontOfSize:13.0 weight:NSFontWeightRegular];
    bodyField.lineBreakMode = NSLineBreakByTruncatingTail;
    bodyField.frame = NSMakeRect(16, 14, 304, 18);
    [bg addSubview:bodyField];

    NSButton *bodyBtn = [[NSButton alloc] initWithFrame:NSMakeRect(0, 0, 322, 68)];
    bodyBtn.title = @"";
    bodyBtn.bordered = NO;
    bodyBtn.transparent = YES;
    bodyBtn.target = self;
    bodyBtn.action = @selector(handleBodyClick:);
    [bg addSubview:bodyBtn];

    GGPPToastCloseButton *closeBtn = [GGPPToastCloseButton buttonWithTitle:@"×" target:self action:@selector(dismiss)];
    closeBtn.bordered = NO;
    closeBtn.buttonType = NSButtonTypeMomentaryChange;
    closeBtn.bezelStyle = NSBezelStyleShadowlessSquare;
    closeBtn.focusRingType = NSFocusRingTypeNone;
    closeBtn.font = [NSFont systemFontOfSize:15.0 weight:NSFontWeightMedium];
    closeBtn.alphaValue = 0.70;
    closeBtn.frame = NSMakeRect(322, 36, 24, 22);
    [bg addSubview:closeBtn];

    NSTrackingArea *area = [[NSTrackingArea alloc] initWithRect:bg.bounds
                                                        options:NSTrackingMouseEnteredAndExited | NSTrackingActiveAlways | NSTrackingInVisibleRect
                                                          owner:self
                                                       userInfo:nil];
    [bg addTrackingArea:area];

    panel.contentView = bg;
    self.panel = panel;
    self.cardView = bg;
    self.titleField = titleField;
    self.bodyField = bodyField;
    self.closeBtn = closeBtn;
    self.trackingArea = area;
}

- (void)armTimer {
    [self.timer invalidate];
    self.timer = nil;
    if (self.sticky || self.remaining <= 0) {
        return;
    }
    self.startedAt = CACurrentMediaTime();
    __weak typeof(self) weakSelf = self;
    self.timer = [NSTimer scheduledTimerWithTimeInterval:self.remaining repeats:NO block:^(__unused NSTimer *t) {
        [weakSelf dismiss];
    }];
}

- (void)mouseEntered:(NSEvent *)event {
    (void)event;
    if (self.timer && !self.sticky) {
        [self.timer invalidate];
        self.timer = nil;
        self.remaining = MAX(0.5, self.remaining - (CACurrentMediaTime() - self.startedAt));
    }
}

- (void)mouseExited:(NSEvent *)event {
    (void)event;
    if (self.panel.isVisible && !self.sticky) {
        [self armTimer];
    }
}

- (void)handleBodyClick:(id)sender {
    (void)sender;
    dispatch_block_t cb = self.onClick;
    [self dismiss];
    if (cb) {
        cb();
    }
}

- (void)dismiss {
    [self.timer invalidate];
    self.timer = nil;
    self.onClick = nil;
    [self.panel orderOut:nil];
}

- (void)showTitle:(NSString *)title body:(NSString *)body duration:(double)duration sticky:(BOOL)sticky onClick:(dispatch_block_t)onClick {
    [self ensurePanel];
    self.titleField.stringValue = title.length ? title : @"Gemini";
    self.bodyField.stringValue = body.length ? body : @"Response ready";
    self.onClick = onClick;
    self.sticky = sticky;
    self.remaining = duration > 0 ? duration : 6.0;

    NSWindow *host = GGPPFrontGeminiWindow();
    NSAppearance *app = host.effectiveAppearance ?: NSApp.effectiveAppearance;
    NSAppearanceName best = [app bestMatchFromAppearancesWithNames:@[NSAppearanceNameDarkAqua, NSAppearanceNameAqua]];
    BOOL dark = [best isEqualToString:NSAppearanceNameDarkAqua];
    NSColor *bgColor = dark
        ? [NSColor colorWithSRGBRed:227.0 / 255.0 green:227.0 / 255.0 blue:227.0 / 255.0 alpha:1.0]
        : [NSColor colorWithSRGBRed:31.0 / 255.0 green:31.0 / 255.0 blue:31.0 / 255.0 alpha:1.0];
    NSColor *fgColor = dark
        ? [NSColor colorWithSRGBRed:19.0 / 255.0 green:19.0 / 255.0 blue:20.0 / 255.0 alpha:1.0]
        : [NSColor colorWithSRGBRed:1.0 green:1.0 blue:1.0 alpha:1.0];
    self.cardView.layer.backgroundColor = bgColor.CGColor;
    self.titleField.textColor = fgColor;
    self.bodyField.textColor = [fgColor colorWithAlphaComponent:0.80];
    NSMutableParagraphStyle *ps = [[NSMutableParagraphStyle alloc] init];
    ps.alignment = NSTextAlignmentCenter;
    self.closeBtn.attributedTitle = [[NSAttributedString alloc] initWithString:@"×" attributes:@{
        NSFontAttributeName: [NSFont systemFontOfSize:15.0 weight:NSFontWeightMedium],
        NSForegroundColorAttributeName: fgColor,
        NSParagraphStyleAttributeName: ps,
    }];
    self.closeBtn.alphaValue = 0.70;

    NSRect anchor = (host && host.isVisible) ? host.frame : [NSScreen mainScreen].visibleFrame;
    if (NSIsEmptyRect(anchor)) {
        anchor = NSMakeRect(0, 0, 1280, 800);
    }
    CGFloat w = MIN(356.0, MAX(240.0, anchor.size.width - 32.0));
    CGFloat h = 68.0;
    CGFloat x = NSMaxX(anchor) - w - 16.0;
    CGFloat y = NSMinY(anchor) + 16.0;
    [self.panel setFrame:NSMakeRect(x, y, w, h) display:YES];
    self.panel.alphaValue = 0.0;
    [self.panel orderFrontRegardless];
    [NSAnimationContext runAnimationGroup:^(NSAnimationContext *ctx) {
        ctx.duration = 0.18;
        self.panel.animator.alphaValue = 1.0;
    } completionHandler:nil];
    [self armTimer];
}

@end

void GGPPShowFloatingToast(NSString *title, NSString *body, double duration, BOOL sticky, dispatch_block_t onClick) {
    NSString *t = [title copy];
    NSString *b = [body copy];
    dispatch_block_t cb = [onClick copy];
    if ([NSThread isMainThread]) {
        [[GGPPToastController shared] showTitle:t body:b duration:duration sticky:sticky onClick:cb];
    } else {
        dispatch_async(dispatch_get_main_queue(), ^{
            [[GGPPToastController shared] showTitle:t body:b duration:duration sticky:sticky onClick:cb];
        });
    }
}

void GGPPHideFloatingToast(void) {
    if ([NSThread isMainThread]) {
        [[GGPPToastController shared] dismiss];
    } else {
        dispatch_async(dispatch_get_main_queue(), ^{
            [[GGPPToastController shared] dismiss];
        });
    }
}

NSString *GGPPViewAxIdent(NSView *view) {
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
    return ident;
}

BOOL GGPPTitleLooksNewChat(NSString *title) {
    if (title.length == 0) {
        return NO;
    }
    return [title localizedCaseInsensitiveContainsString:@"New chat"] ||
           [title localizedCaseInsensitiveContainsString:@"新聊天"] ||
           [title localizedCaseInsensitiveContainsString:@"新对话"] ||
           [title containsString:@"发起新对话"];
}
