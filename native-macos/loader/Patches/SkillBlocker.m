#import "StdPatch.h"

BOOL GGPPSkillBlockerMatches(NSString *blockedSetting, NSString *text) {
    NSString *candidate = [text stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if (!candidate.length || !blockedSetting.length) {
        return NO;
    }
    if (GGPPLabelInList(candidate, @[ @"New chat", @"新聊天", @"Send", @"发送", @"Use microphone", @"使用麦克风" ])) {
        return NO;
    }
    NSCharacterSet *sep = [NSCharacterSet characterSetWithCharactersInString:@",\n;"];
    for (NSString *raw in [blockedSetting componentsSeparatedByCharactersInSet:sep]) {
        NSString *name = [raw stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
        if (name.length && [candidate caseInsensitiveCompare:name] == NSOrderedSame) {
            return YES;
        }
    }
    return NO;
}

static BOOL GGPPSkillBlockerHidesLabel(NSString *label, NSString *role, NSString *ident) {
    (void)role;
    GGPPPatch *patch = GGPPPatchNamed(@"skillBlocker");
    if (!GGPPEffectiveOn(patch)) {
        return NO;
    }
    NSString *blocked = GGPPStringSetting(patch, @"blocked", @"");
    if (!blocked.length) {
        return NO;
    }
    NSString *text = label.length ? label : ident;
    return GGPPSkillBlockerMatches(blocked, text);
}

GGPP_PATCH(GGPPSkillBlockerPatch) {
    .key = @"skillBlocker",
    .defaultOn = YES,
    .order = 22,
    .title = @"SkillBlocker",
    .detail = @"Hide named skills or Gems from lists (comma-separated exact names).",
    .section = @"Declutter",
    .symbol = @"nosign",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingString, .key = @"blocked", .defaultString = @"" }
    ),
    .hidesLabel = GGPPSkillBlockerHidesLabel,
};
