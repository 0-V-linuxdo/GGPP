#import "StdPatch.h"

static NSString *GGPPCustomInstructionsVerify(GGPPPatch *patch) {
    (void)patch;
    Class cls = objc_getClass("_TtC60googlemac_Janus_MacApplication_ViewModels_ChatInputViewModel18ChatInputViewModel");
    if (!cls) {
        return @"unavailable";
    }
    return @"class present, send hook not wired";
}

GGPP_PATCH(GGPPCustomInstructionsPatch) {
    .key = @"customInstructions",
    .defaultOn = NO,
    .order = 43,
    .title = @"CustomInstructions",
    .detail = @"Instruction presets. Native send prepend is not wired.",
    .section = @"Composer",
    .symbol = @"text.badge.plus",
    .classes = GGPPClasses("_TtC60googlemac_Janus_MacApplication_ViewModels_ChatInputViewModel18ChatInputViewModel"),
    .settings = GGPPSettingList(
        { .kind = GGPPSettingString, .key = @"prompt", .defaultString = @"" }
    ),
    .verify = GGPPCustomInstructionsVerify,
};
