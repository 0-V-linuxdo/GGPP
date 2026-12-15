#import <objc/runtime.h>
#import "StdPatch.h"

static NSHashTable<CALayer *> *GGPPHiddenBlueWashLayers;
static const void *GGPPBlueWashOrigOpacityKey = &GGPPBlueWashOrigOpacityKey;

static BOOL GGPPLayerIsBlueWash(CALayer *layer, CALayer *rootLayer) {
    if (!layer || !rootLayer || layer == rootLayer || [layer.name hasPrefix:@"GGPP."] ||
        [layer.delegate isKindOfClass:[NSView class]]) {
        return NO;
    }
    NSString *cls = NSStringFromClass(layer.class);
    if ([cls containsString:@"NSViewBackingLayer"] ||
        [cls containsString:@"SDFLayer"] ||
        [cls containsString:@"CABackdropLayer"] ||
        [cls containsString:@"CGDrawingLayer"]) {
        return NO;
    }
    CGRect rootRect = [layer convertRect:layer.bounds toLayer:rootLayer];
    CGFloat w = CGRectGetWidth(rootRect);
    CGFloat h = CGRectGetHeight(rootRect);
    if (w < 240.0 || h < 100.0 || CGRectGetMinX(rootRect) < 150.0) {
        return NO;
    }
    if ([cls containsString:@"GradientLayer"]) {
        return YES;
    }
    CALayer *parent = layer.superlayer;
    if (parent != nil &&
        [parent.delegate isKindOfClass:[NSView class]] &&
        [NSStringFromClass([parent.delegate class]) containsString:@"ColumnView"] &&
        layer.sublayers.count > 0) {
        return YES;
    }
    if (!layer.backgroundColor) {
        return NO;
    }
    NSColor *raw = [NSColor colorWithCGColor:layer.backgroundColor];
    NSColor *srgb = [raw colorUsingColorSpace:NSColorSpace.sRGBColorSpace];
    if (!srgb) {
        return NO;
    }
    CGFloat r = 0, g = 0, b = 0, a = 0;
    [srgb getRed:&r green:&g blue:&b alpha:&a];
    return a >= 0.15 && b > 0.20 && b > (r + 0.10) && b > (g + 0.04);
}

static void GGPPHideBlueBackgroundRestore(void) {
    if (!GGPPHiddenBlueWashLayers) {
        return;
    }
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    for (CALayer *layer in GGPPHiddenBlueWashLayers.allObjects) {
        if (layer.superlayer) {
            NSNumber *origOpacity = objc_getAssociatedObject(layer, GGPPBlueWashOrigOpacityKey);
            if (origOpacity) {
                layer.opacity = origOpacity.floatValue;
                objc_setAssociatedObject(layer, GGPPBlueWashOrigOpacityKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
            }
            layer.hidden = NO;
        }
    }
    [CATransaction commit];
    [GGPPHiddenBlueWashLayers removeAllObjects];
}

static void GGPPHideBlueBackgroundApply(GGPPPatch *patch) {
    if (!GGPPEffectiveOn(patch)) {
        GGPPHideBlueBackgroundRestore();
        return;
    }
    if (!GGPPHiddenBlueWashLayers) {
        GGPPHiddenBlueWashLayers = [NSHashTable weakObjectsHashTable];
    }
    for (NSWindow *window in GGPPGeminiWindows()) {
        CALayer *rootLayer = window.contentView.layer;
        if (!rootLayer) {
            continue;
        }
        NSMutableArray<CALayer *> *layers = [NSMutableArray arrayWithObject:rootLayer];
        NSMutableArray<NSNumber *> *depths = [NSMutableArray arrayWithObject:@0];
        NSMutableArray<CALayer *> *toHide = [NSMutableArray array];
        while (layers.count) {
            CALayer *cur = layers.lastObject;
            NSInteger depth = depths.lastObject.integerValue;
            [layers removeLastObject];
            [depths removeLastObject];
            if (cur != rootLayer && GGPPLayerIsBlueWash(cur, rootLayer)) {
                [toHide addObject:cur];
            }
            if (depth >= 14) {
                continue;
            }
            for (CALayer *sub in cur.sublayers) {
                [layers addObject:sub];
                [depths addObject:@(depth + 1)];
            }
        }
        if (toHide.count) {
            [CATransaction begin];
            [CATransaction setDisableActions:YES];
            for (CALayer *hit in toHide) {
                if (!objc_getAssociatedObject(hit, GGPPBlueWashOrigOpacityKey)) {
                    objc_setAssociatedObject(hit, GGPPBlueWashOrigOpacityKey, @(hit.opacity), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
                }
                if (!hit.hidden) {
                    hit.hidden = YES;
                }
                hit.opacity = 0.0f;
                [GGPPHiddenBlueWashLayers addObject:hit];
            }
            [CATransaction commit];
        }
    }
}

static NSString *GGPPHideBlueBackgroundVerify(GGPPPatch *patch) {
    (void)patch;
    NSUInteger count = 0;
    if (GGPPHiddenBlueWashLayers) {
        for (CALayer *layer in GGPPHiddenBlueWashLayers.allObjects) {
            if (layer.superlayer && layer.hidden) {
                count += 1;
            }
        }
    }
    if (count > 0) {
        return [NSString stringWithFormat:@"hidden %lu wash layers", (unsigned long)count];
    }
    return @"clean (0 wash layers)";
}

GGPP_PATCH(GGPPHideBlueBackgroundPatch) {
    .key = @"hideBlueBackground",
    .defaultOn = YES,
    .order = 19,
    .title = @"HideBlueBackground",
    .detail = @"Hide Gemini's decorative blue background wash on home and composer glow.",
    .section = @"Appearance",
    .symbol = @"eye.slash",
    .apply = GGPPHideBlueBackgroundApply,
    .verify = GGPPHideBlueBackgroundVerify,
};
