#import "StdPatch.h"

@interface GGPPCustomSidebarNameField : NSTextField
@end

@implementation GGPPCustomSidebarNameField
- (NSView *)hitTest:(NSPoint)point {
    (void)point;
    return nil;
}
@end

@interface GGPPCustomSidebarAvatarView : NSImageView
@end

@implementation GGPPCustomSidebarAvatarView
- (NSView *)hitTest:(NSPoint)point {
    (void)point;
    return nil;
}
@end

static void GGPPCustomSidebarRemoveOverlays(void) {
    for (NSWindow *win in GGPPGeminiWindows()) {
        if (!win.contentView) {
            continue;
        }
        for (NSView *sub in [win.contentView.subviews copy]) {
            if ([sub.identifier isEqualToString:@"GGPP.CustomSidebarName"] ||
                [sub.identifier isEqualToString:@"GGPP.CustomSidebarAvatar"]) {
                [sub removeFromSuperview];
            }
        }
    }
}

static NSView *GGPPFindSidebarFooterView(NSWindow *window) {
    if (!window || !window.contentView) {
        return nil;
    }
    NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:window.contentView];
    NSInteger visits = 0;
    while (stack.count && visits < 2500) {
        NSView *v = stack.lastObject;
        [stack removeLastObject];
        visits += 1;
        if (!v || v.hidden || [v.identifier hasPrefix:@"GGPP."] || GGPPIsWebContent(v)) {
            continue;
        }
        NSString *cls = NSStringFromClass(v.class);
        NSSize sz = v.bounds.size;
        if (([cls containsString:@"FocusRingView"] || [cls containsString:@"KeyViewProxy"]) &&
            sz.width >= 160.0 && sz.width <= 320.0 && sz.height >= 36.0 && sz.height <= 80.0) {
            NSRect winRect = [v convertRect:v.bounds toView:nil];
            if (winRect.origin.x <= 40.0 && winRect.origin.y <= 160.0) {
                return v;
            }
        }
        [stack addObjectsFromArray:v.subviews];
    }
    return nil;
}

static void GGPPCustomSidebarApply(GGPPPatch *patch) {
    if (!GGPPEffectiveOn(patch)) {
        GGPPCustomSidebarRemoveOverlays();
        return;
    }
    NSString *displayName = [GGPPStringSetting(patch, @"displayName", @"") stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    NSString *avatarPath = [GGPPStringSetting(patch, @"avatarPath", @"") stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if (!displayName.length && !avatarPath.length) {
        GGPPCustomSidebarRemoveOverlays();
        return;
    }
    NSImage *avatarImg = nil;
    if (avatarPath.length) {
        NSString *expanded = [avatarPath stringByExpandingTildeInPath];
        avatarImg = [[NSImage alloc] initWithContentsOfFile:expanded];
    }
    if (displayName.length) {
        GGPPPunchSidebarFooters();
    }

    for (NSWindow *win in GGPPGeminiWindows()) {
        NSView *host = win.contentView;
        NSView *footer = GGPPFindSidebarFooterView(win);
        if (!host || !footer) {
            continue;
        }
        NSRect footerRect = [footer convertRect:footer.bounds toView:host];
        if (NSIsEmptyRect(footerRect)) {
            continue;
        }

        GGPPCustomSidebarNameField *nameField = nil;
        GGPPCustomSidebarAvatarView *avatarView = nil;
        for (NSView *sub in [host.subviews copy]) {
            if ([sub.identifier isEqualToString:@"GGPP.CustomSidebarName"] && [sub isKindOfClass:[GGPPCustomSidebarNameField class]]) {
                nameField = (GGPPCustomSidebarNameField *)sub;
            } else if ([sub.identifier isEqualToString:@"GGPP.CustomSidebarAvatar"] && [sub isKindOfClass:[GGPPCustomSidebarAvatarView class]]) {
                avatarView = (GGPPCustomSidebarAvatarView *)sub;
            }
        }

        if (displayName.length) {
            if (!nameField) {
                nameField = [[GGPPCustomSidebarNameField alloc] initWithFrame:NSZeroRect];
                nameField.identifier = @"GGPP.CustomSidebarName";
                nameField.editable = NO;
                nameField.selectable = NO;
                nameField.bordered = NO;
                nameField.drawsBackground = NO;
                nameField.font = [NSFont systemFontOfSize:13 weight:NSFontWeightMedium];
                nameField.textColor = [NSColor labelColor];
                nameField.lineBreakMode = NSLineBreakByTruncatingTail;
                [host addSubview:nameField positioned:NSWindowAbove relativeTo:nil];
            }
            nameField.stringValue = displayName;
            CGFloat nameY = host.isFlipped ? (NSMinY(footerRect) + 12.0) : (NSMaxY(footerRect) - 32.0);
            nameField.frame = NSMakeRect(NSMinX(footerRect) + 52.0, nameY, MAX(60.0, footerRect.size.width - 76.0), 20.0);
        } else if (nameField) {
            [nameField removeFromSuperview];
        }

        if (avatarImg) {
            if (!avatarView) {
                avatarView = [[GGPPCustomSidebarAvatarView alloc] initWithFrame:NSZeroRect];
                avatarView.identifier = @"GGPP.CustomSidebarAvatar";
                avatarView.imageScaling = NSImageScaleProportionallyUpOrDown;
                avatarView.wantsLayer = YES;
                avatarView.layer.cornerRadius = 16.0;
                avatarView.layer.masksToBounds = YES;
                [host addSubview:avatarView positioned:NSWindowAbove relativeTo:nil];
            }
            avatarView.image = avatarImg;
            CGFloat avY = NSMidY(footerRect) - 16.0;
            avatarView.frame = NSMakeRect(NSMinX(footerRect) + 12.0, avY, 32.0, 32.0);
        } else if (avatarView) {
            [avatarView removeFromSuperview];
        }
    }
}

GGPP_PATCH(GGPPCustomSidebarIdentityPatch) {
    .key = @"customSidebarIdentity",
    .defaultOn = NO,
    .order = 27,
    .title = @"CustomSidebarIdentity",
    .detail = @"Replace sidebar display name and avatar with local custom values (layer-hide only).",
    .section = @"Appearance",
    .symbol = @"person.crop.circle",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingString, .key = @"displayName", .defaultString = @"" },
        { .kind = GGPPSettingString, .key = @"avatarPath", .defaultString = @"" }
    ),
    .apply = GGPPCustomSidebarApply,
};
