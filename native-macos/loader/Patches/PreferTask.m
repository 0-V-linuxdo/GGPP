#import "StdPatch.h"

static void GGPPPreferTaskApply(GGPPPatch *patch) {
    (void)patch;
}

GGPP_PATCH(GGPPPreferTaskPatch) {
    .key = @"preferTask",
    .defaultOn = YES,
    .order = 11,
    .title = @"PreferTask",
    .detail = @"Select Task mode on the new-chat home screen.",
    .section = @"Composer",
    .symbol = @"checkmark.circle",
    .apply = GGPPPreferTaskApply,
};
