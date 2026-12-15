#import "StdPatch.h"

static void GGPPCustomInstructionsKeyDown(NSTextView *self, SEL _cmd, NSEvent *event) {
    GGPPPatch *patch = GGPPPatchNamed(@"customInstructions");
    if (GGPPEffectiveOn(patch) && GGPPIsComposerTextView(self) && !self.hasMarkedText) {
        NSEventModifierFlags mods = event.modifierFlags & NSEventModifierFlagDeviceIndependentFlagsMask;
        BOOL plainEnter = (mods & (NSEventModifierFlagShift | NSEventModifierFlagCommand | NSEventModifierFlagControl | NSEventModifierFlagOption)) == 0;
        NSString *chars = event.charactersIgnoringModifiers ?: @"";
        unichar key = chars.length ? [chars characterAtIndex:0] : 0;
        if (plainEnter && (key == 0x0d || key == NSEnterCharacter || key == NSCarriageReturnCharacter)) {
            NSString *prompt = [GGPPStringSetting(patch, @"prompt", @"") stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
            if (prompt.length) {
                NSString *scope = GGPPStringSetting(patch, @"scope", @"first");
                BOOL every = [scope isEqualToString:@"every"];
                BOOL hasTranscript = self.window ? GGPPWindowHasTranscript(self.window) : NO;
                if (every || !hasTranscript) {
                    NSString *current = [self.string stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
                    if (current.length && ![current hasPrefix:prompt]) {
                        NSString *combined = [NSString stringWithFormat:@"%@\n\n---\n\n%@", prompt, current];
                        GGPPSetComposerText(self, combined);
                    }
                }
            }
        }
    }
    GGPPCallOriginal(GGPPCustomInstructionsKeyDown, self, event);
}

static void GGPPCustomInstructionsInstall(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        GGPPHook("NSTextView", @selector(keyDown:), (IMP)GGPPCustomInstructionsKeyDown);
    });
}

static NSString *GGPPCustomInstructionsVerify(GGPPPatch *patch) {
    NSString *prompt = [GGPPStringSetting(patch, @"prompt", @"") stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if (!prompt.length) {
        return @"no prompt set";
    }
    NSString *scope = GGPPStringSetting(patch, @"scope", @"first");
    return [scope isEqualToString:@"every"] ? @"ready (every)" : @"ready (first)";
}

GGPP_PATCH(GGPPCustomInstructionsPatch) {
    .key = @"customInstructions",
    .defaultOn = NO,
    .order = 43,
    .title = @"CustomInstructions",
    .detail = @"Prepend your instruction preset on send (scope: first or every).",
    .section = @"Composer",
    .symbol = @"text.badge.plus",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingString, .key = @"prompt", .defaultString = @"" },
        { .kind = GGPPSettingString, .key = @"scope", .defaultString = @"first" }
    ),
    .install = GGPPCustomInstructionsInstall,
    .verify = GGPPCustomInstructionsVerify,
};
