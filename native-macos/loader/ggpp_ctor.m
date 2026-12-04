#import "StdPatch.h"
#import <ApplicationServices/ApplicationServices.h>
#include <mach-o/dyld.h>
#include <dlfcn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <stdatomic.h>

static BOOL GGPPClaimMainGemini(void) {
    char path[4096];
    uint32_t size = sizeof(path);
    if (_NSGetExecutablePath(path, &size) != 0) {
        return NO;
    }
    char resolved[4096];
    const char *image = realpath(path, resolved) ? resolved : path;
    FILE *fp = fopen("/tmp/ggpp-ctor.log", "a");
    if (fp) {
        fprintf(fp, "pid=%d nsexec=%s\n", getpid(), image);
        fclose(fp);
    }
    const char *base = strrchr(image, '/');
    base = base ? base + 1 : image;
    if (strcmp(base, "Gemini") != 0) {
        return NO;
    }
    if (strstr(image, "/Contents/MacOS/Gemini") == NULL) {
        return NO;
    }
    if (strstr(image, "GeminiAppLauncher") != NULL) {
        return NO;
    }
    if (strstr(image, "/Applications/Gemini.app/") != NULL) {
        return NO;
    }
    if (strstr(image, "/Library/Application Support/GGPP/Gemini") == NULL) {
        return NO;
    }
    return YES;
}

static void GGPPCtorLog(const char *msg) {
    FILE *fp = fopen("/tmp/ggpp-ctor.log", "a");
    if (!fp) {
        return;
    }
    fprintf(fp, "pid=%d exe=%s %s\n", getpid(), _dyld_get_image_name(0) ?: "?", msg);
    fclose(fp);
}

static _Atomic BOOL GGPPTickQueued;
static BOOL GGPPTickRunning;

static void GGPPHostTick(void) {
    if (![NSThread isMainThread]) {
        bool expected = false;
        if (!atomic_compare_exchange_strong(&GGPPTickQueued, &expected, true)) {
            return;
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            atomic_store(&GGPPTickQueued, false);
            GGPPHostTick();
        });
        return;
    }
    if (GGPPTickRunning) {
        return;
    }
    GGPPTickRunning = YES;
    GGPPBeginWorkBudget();
    @autoreleasepool {
        static NSTimeInterval lastBeat;
        NSTimeInterval now = CACurrentMediaTime();
        if (lastBeat <= 0 || now - lastBeat > 8.0) {
            lastBeat = now;
            GGPPLog(@"HostTick");
        }
        GGPPPunchSidebarFooters();
        if (!GGPPBusyInput()) {
            GGPPChromeScan();
            GGPPBeginWorkBudget();
            GGPPApplyPatches();
        }
    }
    GGPPTickRunning = NO;
}

static void GGPPStart(void) {
    unsetenv("DYLD_INSERT_LIBRARIES");
    Dl_info info;
    const char *claimed = _dyld_get_image_name(0) ?: "?";
    if (dladdr((const void *)GGPPStart, &info) && info.dli_fname) {
        claimed = info.dli_fname;
    }
    GGPPLog(@"loaded pid=%d dylib=%s exe=%s", getpid(), claimed, _dyld_get_image_name(0) ?: "?");
    GGPPLoadPatches();
    GGPPInstallPatches();
    dispatch_async(dispatch_get_main_queue(), ^{
        GGPPStartHost();
        GGPPHostTick();
    });
    dispatch_queue_t queue = dispatch_get_global_queue(QOS_CLASS_UTILITY, 0);
    static dispatch_source_t timer;
    timer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, queue);
    dispatch_source_set_timer(timer,
                              dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.8 * NSEC_PER_SEC)),
                              (int64_t)(1.2 * NSEC_PER_SEC),
                              (int64_t)(0.15 * NSEC_PER_SEC));
    dispatch_source_set_event_handler(timer, ^{
        GGPPHostTick();
    });
    dispatch_resume(timer);
    dispatch_async(dispatch_get_main_queue(), ^{
        NSDictionary *opts = @{(__bridge NSString *)kAXTrustedCheckOptionPrompt: @YES};
        bool trusted = AXIsProcessTrustedWithOptions((__bridge CFDictionaryRef)opts);
        GGPPLog(@"AX trusted=%d (main)", trusted);
    });
}

__attribute__((constructor))
static void ggpp_constructor(void) {
    GGPPCtorLog("constructor");
    if (!GGPPClaimMainGemini()) {
        GGPPCtorLog("skip-not-copy-gemini");
        return;
    }
    /* Weak Frameworks + DYLD_INSERT sidecar both construct. One host only. */
    if (getenv("GGPP_HOST_STARTED")) {
        GGPPCtorLog("skip-already-started");
        return;
    }
    setenv("GGPP_HOST_STARTED", "1", 1);
    GGPPCtorLog("claimed");
    @autoreleasepool {
        GGPPStart();
    }
    GGPPCtorLog("started");
}
