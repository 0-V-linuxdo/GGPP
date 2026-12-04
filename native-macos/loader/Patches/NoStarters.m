#import "StdPatch.h"

static BOOL GGPPNoStartersHidesLabel(NSString *label, NSString *role, NSString *ident) {
    (void)role;
    NSString *text = label.length ? label : ident;
    if (GGPPLabelInList(text, @[ @"New chat", @"新聊天", @"Send", @"发送" ])) {
        return NO;
    }
    return GGPPLabelInList(text, @[
        @"Suggested", @"Suggestions", @"Try these", @"试试", @"建议",
        @"Starter", @"zero-state", @"prompt-flow", @"intent-card", @"greeting-container"
    ]);
}

GGPP_PATCH(GGPPNoStartersPatch) {
    .key = @"noStarters",
    .defaultOn = YES,
    .order = 20,
    .title = @"NoStarters",
    .detail = @"Hide home suggested prompts and promo cards.",
    .section = @"Declutter",
    .symbol = @"sparkles",
    .hidesLabel = GGPPNoStartersHidesLabel,
};
