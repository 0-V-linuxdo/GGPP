#import "StdPatch.h"

static NSString *GGPPChatListStatusVerify(GGPPPatch *patch) {
    (void)patch;
    NSArray<NSView *> *badges = GGPPFindViews(^BOOL(NSView *view) {
        return GGPPLabelInList(view.identifier, @[ @"goalBadge", @"status", @"flag" ]) ||
               GGPPHasLabel(view, @"Unread") ||
               GGPPHasLabel(view, @"error");
    });
    if (badges.count) {
        return [NSString stringWithFormat:@"native badge views=%lu", (unsigned long)badges.count];
    }
    return @"no native badge observed";
}

GGPP_PATCH(GGPPChatListStatusPatch) {
    .key = @"chatListStatus",
    .defaultOn = YES,
    .order = 41,
    .title = @"ChatListStatus",
    .detail = @"Use native sidebar status if present. Does not draw fake dots.",
    .section = @"Chats",
    .symbol = @"list.bullet",
    .classes = GGPPClasses("_TtC100googlemac_Janus_MacApplication_Services_Sidenav_StatusProvider_Implementation_Implementation_ImplLib28SidebarRowStatusProviderImpl"),
    .verify = GGPPChatListStatusVerify,
};
