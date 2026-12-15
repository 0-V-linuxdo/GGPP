#import <AppKit/AppKit.h>
#import <Foundation/Foundation.h>
#include <stdio.h>

@interface GGPPWatchDelegate : NSObject
@property(nonatomic, assign) NSTimeInterval lastHandoff;
@property(nonatomic, assign) pid_t lastPid;
@end

@implementation GGPPWatchDelegate

- (void)runOpenWithArgs:(NSArray<NSString *> *)args {
    NSTask *task = [[NSTask alloc] init];
    task.executableURL = [NSURL fileURLWithPath:@"/usr/bin/open"];
    task.arguments = args;
    NSError *err = nil;
    if (![task launchAndReturnError:&err]) {
        fprintf(stderr, "ggpp-watch: /usr/bin/open failed: %s\n",
                err.localizedDescription.UTF8String ?: "unknown");
        fflush(stderr);
    }
}

- (void)applicationDidLaunch:(NSNotification *)note {
    NSRunningApplication *app = note.userInfo[NSWorkspaceApplicationKey];
    if (![app isKindOfClass:[NSRunningApplication class]]) {
        return;
    }
    NSString *bid = app.bundleIdentifier ?: @"";
    NSString *bpath = app.bundleURL.path ?: @"";
    if (![bid isEqualToString:@"com.google.GeminiMacOS"] ||
        ![bpath isEqualToString:@"/Applications/Gemini.app"]) {
        return;
    }

    NSString *home = NSHomeDirectory();
    NSString *optOutPath = [home stringByAppendingPathComponent:@".ggpp-no-redirect"];
    NSFileManager *fm = [NSFileManager defaultManager];
    if ([fm fileExistsAtPath:optOutPath]) {
        fprintf(stderr, "ggpp-watch: opt-out file present, skipping redirect for pid=%d\n",
                app.processIdentifier);
        fflush(stderr);
        return;
    }

    NSString *copyPath = [home stringByAppendingPathComponent:@"Library/Application Support/GGPP/Gemini++.app"];
    NSString *launcherPath = [home stringByAppendingPathComponent:@"Applications/GG++.app"];
    if (![fm fileExistsAtPath:copyPath]) {
        fprintf(stderr, "ggpp-watch: Gemini++.app missing at %s, skipping redirect\n",
                copyPath.UTF8String);
        fflush(stderr);
        return;
    }

    NSTimeInterval now = [NSDate timeIntervalSinceReferenceDate];
    if (app.processIdentifier == self.lastPid && (now - self.lastHandoff) < 1.5) {
        return;
    }
    self.lastPid = app.processIdentifier;
    self.lastHandoff = now;

    NSRunningApplication *existingCopy = nil;
    for (NSRunningApplication *cand in [NSWorkspace sharedWorkspace].runningApplications) {
        if ([cand.bundleURL.path isEqualToString:copyPath] && !cand.isTerminated) {
            existingCopy = cand;
            break;
        }
    }

    pid_t origPid = app.processIdentifier;
    fprintf(stderr, "ggpp-watch: handoff /Applications/Gemini.app (pid=%d) -> Gemini++.app (existing=%d)\n",
            origPid, existingCopy ? existingCopy.processIdentifier : 0);
    fflush(stderr);

    [app terminate];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(800 * NSEC_PER_MSEC)),
                   dispatch_get_main_queue(), ^{
        if (!app.isTerminated) {
            fprintf(stderr, "ggpp-watch: forceTerminating /Applications/Gemini.app (pid=%d)\n", origPid);
            fflush(stderr);
            [app forceTerminate];
        }
    });

    if (existingCopy) {
        [existingCopy activateWithOptions:0];
        [self runOpenWithArgs:@[ copyPath ]];
    } else {
        NSString *target = [fm fileExistsAtPath:launcherPath] ? launcherPath : copyPath;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(150 * NSEC_PER_MSEC)),
                       dispatch_get_main_queue(), ^{
            [self runOpenWithArgs:@[ @"-n", target ]];
        });
    }
}

@end

int main(void) {
    @autoreleasepool {
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];

        GGPPWatchDelegate *delegate = [[GGPPWatchDelegate alloc] init];
        NSNotificationCenter *wnc = [NSWorkspace sharedWorkspace].notificationCenter;
        [wnc addObserver:delegate
                selector:@selector(applicationDidLaunch:)
                    name:NSWorkspaceDidLaunchApplicationNotification
                  object:nil];

        fprintf(stderr, "ggpp-watch: ready (pid=%d)\n", getpid());
        fflush(stderr);

        [[NSRunLoop mainRunLoop] run];
    }
    return 0;
}
