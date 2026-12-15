#import "StdPatch.h"
#import <objc/message.h>

static NSMapTable<NSView *, NSNumber *> *GGPPLayoutReflowRowTimes;
static NSMapTable<NSView *, NSNumber *> *GGPPLayoutReflowRowY;
static NSInteger GGPPLayoutReflowTotalCount;
static NSTimeInterval GGPPLayoutReflowLastPeriodicScan;

static const void *GGPPLayoutReflowObservedKey = &GGPPLayoutReflowObservedKey;
static const void *GGPPLayoutReflowPrevYKey = &GGPPLayoutReflowPrevYKey;
static const void *GGPPLayoutReflowScrollUpKey = &GGPPLayoutReflowScrollUpKey;
static const void *GGPPLayoutReflowTokenKey = &GGPPLayoutReflowTokenKey;
static const void *GGPPLayoutReflowProviderLoadedKey = &GGPPLayoutReflowProviderLoadedKey;

static IMP GGPPLayoutReflowOrigLoadView;
static IMP GGPPLayoutReflowOrigAttachmentBounds;
static NSInteger GGPPLayoutReflowSwizzleBumps;
static NSTimeInterval GGPPLayoutReflowLastBumpLog;
static NSTimeInterval GGPPLayoutReflowLastEmptyTvDump;

static void GGPPLayoutReflowEnsureMaps(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        GGPPLayoutReflowRowTimes = [NSMapTable weakToStrongObjectsMapTable];
        GGPPLayoutReflowRowY = [NSMapTable weakToStrongObjectsMapTable];
    });
}

BOOL GGPPLayoutReflowHasRectAnomaly(NSRect containerBounds,
                                    NSArray<NSValue *> *subRects,
                                    NSArray<NSNumber *> *fittingHeights) {
    if (subRects.count == 0 || containerBounds.size.height <= 0.0) {
        return NO;
    }
    NSMutableArray<NSValue *> *validRects = [NSMutableArray arrayWithCapacity:subRects.count];
    for (NSUInteger i = 0; i < subRects.count; i++) {
        NSRect r = subRects[i].rectValue;
        if (r.size.width < 24.0 || r.size.height < 12.0) {
            continue;
        }
        if (NSMaxY(r) > containerBounds.size.height + 6.0) {
            return YES;
        }
        if (fittingHeights && i < fittingHeights.count) {
            double fitH = fittingHeights[i].doubleValue;
            if (fitH > 0.0 && fabs(fitH - r.size.height) > 6.0) {
                return YES;
            }
        }
        for (NSValue *prevVal in validRects) {
            NSRect inter = NSIntersectionRect(r, prevVal.rectValue);
            if (!NSIsEmptyRect(inter) && inter.size.width > 24.0 && inter.size.height > 4.0) {
                return YES;
            }
        }
        [validRects addObject:[NSValue valueWithRect:r]];
    }
    return NO;
}

BOOL GGPPLayoutReflowHasRowOverlap(NSArray<NSValue *> *rowRects,
                                   NSArray<NSNumber *> *fittingHeights) {
    if (rowRects.count == 0) {
        return NO;
    }
    for (NSUInteger i = 0; i < rowRects.count; i++) {
        NSRect r1 = rowRects[i].rectValue;
        if (r1.size.height <= 0.0) {
            continue;
        }
        if (fittingHeights && i < fittingHeights.count) {
            double fitH = fittingHeights[i].doubleValue;
            if (fitH > 0.0 && fitH > r1.size.height + 6.0) {
                return YES;
            }
        }
        for (NSUInteger j = i + 1; j < rowRects.count; j++) {
            NSRect r2 = rowRects[j].rectValue;
            if (r2.size.height <= 0.0) {
                continue;
            }
            CGFloat top = MAX(NSMinY(r1), NSMinY(r2));
            CGFloat bot = MIN(NSMaxY(r1), NSMaxY(r2));
            if ((bot - top) > 2.0) {
                return YES;
            }
        }
    }
    return NO;
}

NSRect GGPPLayoutReflowAdjustedAttachmentBounds(NSRect origBounds,
                                                CGFloat viewH,
                                                CGFloat fitH,
                                                CGFloat maxChildY,
                                                CGFloat proposedW) {
    CGFloat desiredH = MAX(viewH, MAX(fitH, maxChildY));
    if (desiredH > 12.0 && desiredH < 20000.0 && desiredH > origBounds.size.height + 4.0) {
        origBounds.size.height = desiredH;
        if (origBounds.size.width <= 0.0 && proposedW > 0.0) {
            origBounds.size.width = proposedW;
        }
    }
    return origBounds;
}

static CGFloat GGPPLayoutReflowMeasureAttachmentView(NSView *v, CGFloat *viewHOut, CGFloat *fitHOut) {
    CGFloat viewH = 0.0;
    CGFloat fitH = 0.0;
    CGFloat maxChildY = 0.0;
    if (!v) {
        if (viewHOut) *viewHOut = 0.0;
        if (fitHOut) *fitHOut = 0.0;
        return 0.0;
    }
    viewH = v.frame.size.height;
    @try {
        fitH = v.fittingSize.height;
    } @catch (__unused NSException *ex) {
        fitH = 0.0;
    }
    for (NSView *c in v.subviews) {
        if (!c || c.hidden || [c.identifier hasPrefix:@"GGPP."]) {
            continue;
        }
        CGFloat childH = NSMaxY(c.frame);
        @try {
            CGFloat cFit = c.fittingSize.height;
            if (cFit > childH) {
                childH = cFit;
            }
        } @catch (__unused NSException *ex) {
        }
        if (childH > maxChildY) {
            maxChildY = childH;
        }
    }
    if (viewHOut) *viewHOut = viewH;
    if (fitHOut) *fitHOut = fitH;
    return maxChildY;
}

static void GGPPLayoutReflowHookedLoadView(id self, SEL _cmd) {
    if (GGPPLayoutReflowOrigLoadView) {
        ((void (*)(id, SEL))GGPPLayoutReflowOrigLoadView)(self, _cmd);
    }
    if (self) {
        objc_setAssociatedObject(self, GGPPLayoutReflowProviderLoadedKey, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
}

static NSRect GGPPLayoutReflowHookedAttachmentBounds(id self,
                                                     SEL _cmd,
                                                     NSDictionary *attributes,
                                                     id<NSTextLocation> location,
                                                     NSTextContainer *textContainer,
                                                     NSRect proposedLineFragment,
                                                     NSPoint position) {
    NSRect orig = NSZeroRect;
    if (GGPPLayoutReflowOrigAttachmentBounds) {
        orig = ((NSRect (*)(id, SEL, NSDictionary *, id<NSTextLocation>, NSTextContainer *, NSRect, NSPoint))
                GGPPLayoutReflowOrigAttachmentBounds)(self, _cmd, attributes, location, textContainer, proposedLineFragment, position);
    }
    static BOOL inBoundsSwizzle = NO;
    if (inBoundsSwizzle || !GGPPEffectiveOn(GGPPPatchNamed(@"layoutReflow"))) {
        return orig;
    }
    if (![objc_getAssociatedObject(self, GGPPLayoutReflowProviderLoadedKey) boolValue]) {
        return orig;
    }
    inBoundsSwizzle = YES;
    NSRect result = orig;
    @try {
        NSTextAttachmentViewProvider *prov = (NSTextAttachmentViewProvider *)self;
        NSView *v = prov.view;
        if (v) {
            CGFloat viewH = 0.0;
            CGFloat fitH = 0.0;
            CGFloat maxChildY = GGPPLayoutReflowMeasureAttachmentView(v, &viewH, &fitH);
            NSRect adj = GGPPLayoutReflowAdjustedAttachmentBounds(orig, viewH, fitH, maxChildY, proposedLineFragment.size.width);
            if (adj.size.height > orig.size.height + 1.0) {
                GGPPLayoutReflowSwizzleBumps += 1;
                NSTimeInterval now = CACurrentMediaTime();
                if (GGPPLayoutReflowSwizzleBumps <= 10 || (now - GGPPLayoutReflowLastBumpLog) >= 1.0) {
                    GGPPLayoutReflowLastBumpLog = now;
                    GGPPLog(@"layoutReflow swizzle bump origH=%.1f -> adjH=%.1f view=%@",
                            orig.size.height, adj.size.height, NSStringFromClass(v.class));
                }
            }
            result = adj;
        }
    } @catch (__unused NSException *ex) {
        result = orig;
    }
    inBoundsSwizzle = NO;
    return result;
}

static Class GGPPLayoutReflowFindProviderClass(void) {
    Class cls = NSClassFromString(@"_TtC117googlemac_Janus_MacApplication_Components_Chat_ChatMessageTree_MessageContainer_AttachmentProvider_AttachmentProvider27BlockAttachmentViewProvider");
    if (cls) {
        return cls;
    }
    unsigned int count = 0;
    Class *classes = objc_copyClassList(&count);
    if (!classes) {
        return Nil;
    }
    for (unsigned int i = 0; i < count; i++) {
        const char *cname = class_getName(classes[i]);
        if (cname && strstr(cname, "BlockAttachmentViewProvider") != NULL) {
            NSString *nameStr = [NSString stringWithUTF8String:cname];
            if ([nameStr hasSuffix:@"BlockAttachmentViewProvider"]) {
                cls = classes[i];
                break;
            }
        }
    }
    free(classes);
    return cls;
}

static void GGPPLayoutReflowInstallSwizzle(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        Class cls = GGPPLayoutReflowFindProviderClass();
        if (!cls) {
            GGPPLog(@"layoutReflow swizzle: BlockAttachmentViewProvider class not found");
            return;
        }
        SEL loadSel = @selector(loadView);
        Method loadInherited = class_getInstanceMethod(cls, loadSel);
        if (loadInherited) {
            class_addMethod(cls, loadSel, method_getImplementation(loadInherited), method_getTypeEncoding(loadInherited));
            Method loadOwn = class_getInstanceMethod(cls, loadSel);
            GGPPLayoutReflowOrigLoadView = method_setImplementation(loadOwn, (IMP)GGPPLayoutReflowHookedLoadView);
        }
        SEL boundsSel = @selector(attachmentBoundsForAttributes:location:textContainer:proposedLineFragment:position:);
        Method boundsInherited = class_getInstanceMethod(cls, boundsSel);
        if (boundsInherited) {
            class_addMethod(cls, boundsSel, method_getImplementation(boundsInherited), method_getTypeEncoding(boundsInherited));
            Method boundsOwn = class_getInstanceMethod(cls, boundsSel);
            GGPPLayoutReflowOrigAttachmentBounds = method_setImplementation(boundsOwn, (IMP)GGPPLayoutReflowHookedAttachmentBounds);
        }
        GGPPLog(@"layoutReflow swizzle installed on %@ (loadView=%d bounds=%d)",
                NSStringFromClass(cls),
                GGPPLayoutReflowOrigLoadView != NULL ? 1 : 0,
                GGPPLayoutReflowOrigAttachmentBounds != NULL ? 1 : 0);
    });
}

static BOOL GGPPLayoutReflowIsAttachmentTextView(NSView *view) {
    if (![view isKindOfClass:[NSTextView class]]) {
        return NO;
    }
    NSTextView *tv = (NSTextView *)view;
    if (tv.isEditable || GGPPViewIsInGGPPWindow(tv) || GGPPIsWebContent(tv)) {
        return NO;
    }
    if (tv.hiddenOrHasHiddenAncestor || tv.alphaValue <= 0.05) {
        return NO;
    }
    NSString *cls = NSStringFromClass(tv.class);
    if ([cls containsString:@"AttachmentTextView"] || [cls containsString:@"UnifiedMessageTextView"]) {
        return YES;
    }
    return tv.bounds.size.width >= 120.0 && (tv.subviews.count > 0 || (tv.textStorage && tv.textStorage.length > 0));
}

static void GGPPLayoutReflowCollectAttachmentData(NSTextView *tv,
                                                   NSMutableArray<NSView *> *viewsOut,
                                                   NSMutableArray<NSValue *> *rectsOut,
                                                   NSMutableArray<NSNumber *> *fitHeightsOut,
                                                   BOOL forceLayout) {
    for (NSView *sub in tv.subviews) {
        if (!sub || sub.hidden || sub.alphaValue <= 0.05) {
            continue;
        }
        NSString *cls = NSStringFromClass(sub.class);
        if ([cls hasPrefix:@"_NSText"] || [sub.identifier hasPrefix:@"GGPP."]) {
            continue;
        }
        NSRect frame = sub.frame;
        if (frame.size.width < 24.0 || frame.size.height < 12.0) {
            continue;
        }
        if (forceLayout) {
            @try {
                [sub invalidateIntrinsicContentSize];
                [sub layoutSubtreeIfNeeded];
                frame = sub.frame;
            } @catch (__unused NSException *ex) {
            }
        }
        double fitH = 0.0;
        @try {
            fitH = sub.fittingSize.height;
        } @catch (__unused NSException *ex) {
            fitH = 0.0;
        }
        if (viewsOut) {
            [viewsOut addObject:sub];
        }
        if (rectsOut) {
            [rectsOut addObject:[NSValue valueWithRect:frame]];
        }
        if (fitHeightsOut) {
            [fitHeightsOut addObject:@(fitH)];
        }
    }
}

static void GGPPLayoutReflowCollectAttachmentSubRects(NSTextView *tv,
                                                     NSMutableArray<NSValue *> *rects,
                                                     NSMutableArray<NSNumber *> *fitHeights) {
    GGPPLayoutReflowCollectAttachmentData(tv, nil, rects, fitHeights, NO);
}

static NSUInteger GGPPLayoutReflowMatchSubRectIndex(NSArray<NSValue *> *subRects,
                                                    CGFloat targetY,
                                                    NSUInteger fallbackIdx) {
    if (subRects.count == 0) {
        return NSNotFound;
    }
    NSUInteger bestIdx = NSNotFound;
    CGFloat bestDist = CGFLOAT_MAX;
    for (NSUInteger i = 0; i < subRects.count; i++) {
        CGFloat d = fabs(NSMinY(subRects[i].rectValue) - targetY);
        if (d < bestDist) {
            bestDist = d;
            bestIdx = i;
        }
    }
    if (bestDist > 80.0 && fallbackIdx < subRects.count) {
        return fallbackIdx;
    }
    return bestIdx;
}

static BOOL GGPPLayoutReflowHasTextKit1Overlap(NSTextView *tv,
                                               NSArray<NSValue *> *subRects,
                                               NSArray<NSNumber *> *fitHeights) {
    if (subRects.count == 0 || !tv.layoutManager || !tv.textStorage || tv.textStorage.length == 0) {
        return NO;
    }
    NSLayoutManager *lm = tv.layoutManager;
    NSTextStorage *storage = tv.textStorage;
    NSPoint origin = tv.textContainerOrigin;
    __block BOOL overlap = NO;
    __block NSUInteger attIdx = 0;
    @try {
        [storage enumerateAttribute:NSAttachmentAttributeName
                            inRange:NSMakeRange(0, storage.length)
                            options:0
                         usingBlock:^(id value, NSRange range, BOOL *stop) {
            if (![value isKindOfClass:[NSTextAttachment class]]) {
                return;
            }
            if (lm.numberOfGlyphs == 0) {
                return;
            }
            NSRange gRange = [lm glyphRangeForCharacterRange:range actualCharacterRange:NULL];
            if (gRange.location == NSNotFound || gRange.location >= lm.numberOfGlyphs) {
                attIdx += 1;
                return;
            }
            NSRect lineRect = [lm lineFragmentRectForGlyphAtIndex:gRange.location effectiveRange:NULL];
            NSUInteger mIdx = GGPPLayoutReflowMatchSubRectIndex(subRects, lineRect.origin.y + origin.y, attIdx);
            attIdx += 1;
            if (mIdx == NSNotFound) {
                return;
            }
            NSRect sRect = subRects[mIdx].rectValue;
            double fitH = (fitHeights && mIdx < fitHeights.count) ? fitHeights[mIdx].doubleValue : 0.0;
            double actualH = MAX(sRect.size.height, fitH);
            if (lineRect.size.height > 0.0 && actualH > lineRect.size.height + 6.0) {
                overlap = YES;
                *stop = YES;
            }
        }];
    } @catch (__unused NSException *ex) {
        overlap = NO;
    }
    return overlap;
}

static BOOL GGPPLayoutReflowHasTextKit2Overlap(NSTextView *tv, NSArray<NSValue *> *subRects) {
    if (![tv respondsToSelector:@selector(textLayoutManager)] || !tv.textLayoutManager) {
        return NO;
    }
    NSTextLayoutManager *tlm = tv.textLayoutManager;
    id<NSTextLocation> startLoc = tlm.documentRange ? tlm.documentRange.location : nil;
    if (!startLoc) {
        return NO;
    }
    __block BOOL overlap = NO;
    __block NSInteger seen = 0;
    @try {
        [tlm enumerateTextLayoutFragmentsFromLocation:startLoc
                                              options:0
                                           usingBlock:^BOOL(NSTextLayoutFragment *frag) {
            seen += 1;
            if (seen > 256) {
                return NO;
            }
            NSRect fRect = frag.layoutFragmentFrame;
            if (frag.textAttachmentViewProviders.count > 0) {
                for (NSTextAttachmentViewProvider *prov in frag.textAttachmentViewProviders) {
                    NSView *pv = prov.view;
                    if (!pv) {
                        continue;
                    }
                    CGFloat vh = 0.0;
                    CGFloat fh = 0.0;
                    CGFloat maxChildY = GGPPLayoutReflowMeasureAttachmentView(pv, &vh, &fh);
                    CGFloat actualH = MAX(vh, MAX(fh, maxChildY));
                    if (actualH > 12.0 && fRect.size.height > 0.0 && actualH > fRect.size.height + 6.0) {
                        overlap = YES;
                        return NO;
                    }
                }
                return YES;
            }
            if (fRect.size.height <= 4.0 || fRect.size.width <= 12.0) {
                return YES;
            }
            for (NSValue *subVal in subRects) {
                NSRect inter = NSIntersectionRect(fRect, subVal.rectValue);
                if (!NSIsEmptyRect(inter) && inter.size.width > 24.0 && inter.size.height > 6.0) {
                    overlap = YES;
                    return NO;
                }
            }
            return YES;
        }];
    } @catch (__unused NSException *ex) {
        overlap = NO;
    }
    return overlap;
}

static void GGPPLayoutReflowHandleTK2Fragment(NSTextLayoutFragment *frag,
                                            CGFloat proposedWidth,
                                            NSInteger *provCountOut,
                                            NSInteger *boundsFixedOut) {
    for (NSTextAttachmentViewProvider *prov in frag.textAttachmentViewProviders) {
        if (provCountOut) {
            *provCountOut += 1;
        }
        objc_setAssociatedObject(prov, GGPPLayoutReflowProviderLoadedKey, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        NSView *pView = prov.view;
        if (!pView) {
            continue;
        }
        [pView invalidateIntrinsicContentSize];
        [pView layoutSubtreeIfNeeded];
        CGFloat viewH = 0.0;
        CGFloat fitH = 0.0;
        CGFloat maxChildY = GGPPLayoutReflowMeasureAttachmentView(pView, &viewH, &fitH);
        NSTextAttachment *att = prov.textAttachment;
        if (att && (!prov.tracksTextAttachmentViewBounds || att.bounds.size.height > 0.0)) {
            NSRect ab = att.bounds;
            NSRect adj = GGPPLayoutReflowAdjustedAttachmentBounds(ab, viewH, fitH, maxChildY, proposedWidth);
            if (adj.size.height > ab.size.height + 1.0 || adj.size.width != ab.size.width) {
                att.bounds = adj;
                if (boundsFixedOut) {
                    *boundsFixedOut += 1;
                }
            }
        }
    }
}

static void GGPPLayoutReflowSingleTextView(NSTextView *tv,
                                           NSView *stopAnc,
                                           NSInteger *tlmCountOut,
                                           NSInteger *lmCountOut,
                                           NSInteger *provCountOut,
                                           NSInteger *boundsFixedOut) {
    @try {
        if ([tv respondsToSelector:@selector(textLayoutManager)] && tv.textLayoutManager) {
            NSTextLayoutManager *tlm = tv.textLayoutManager;
            if (tlmCountOut) {
                *tlmCountOut += 1;
            }
            for (NSView *sub in tv.subviews) {
                if (!sub || sub.hidden || [sub.identifier hasPrefix:@"GGPP."]) {
                    continue;
                }
                NSString *scls = NSStringFromClass(sub.class);
                if ([scls hasPrefix:@"_NSText"]) {
                    continue;
                }
                [sub invalidateIntrinsicContentSize];
                [sub layoutSubtreeIfNeeded];
            }
            if (tlm.documentRange) {
                CGFloat tvW = tv.bounds.size.width;
                __block NSInteger localProvs = 0;
                if (tlm.documentRange.location) {
                    __block NSInteger fragSeen = 0;
                    [tlm enumerateTextLayoutFragmentsFromLocation:tlm.documentRange.location
                                                          options:NSTextLayoutFragmentEnumerationOptionsEnsuresLayout
                                                       usingBlock:^BOOL(NSTextLayoutFragment *frag) {
                        fragSeen += 1;
                        if (fragSeen > 512) {
                            return NO;
                        }
                        GGPPLayoutReflowHandleTK2Fragment(frag, tvW, &localProvs, boundsFixedOut);
                        return YES;
                    }];
                }
                if (localProvs == 0 &&
                    [tlm respondsToSelector:@selector(textViewportLayoutController)] &&
                    tlm.textViewportLayoutController &&
                    tlm.textViewportLayoutController.viewportRange &&
                    tlm.textViewportLayoutController.viewportRange.location) {
                    __block NSInteger vpSeen = 0;
                    [tlm enumerateTextLayoutFragmentsFromLocation:tlm.textViewportLayoutController.viewportRange.location
                                                          options:NSTextLayoutFragmentEnumerationOptionsEnsuresLayout
                                                       usingBlock:^BOOL(NSTextLayoutFragment *frag) {
                        vpSeen += 1;
                        if (vpSeen > 256) {
                            return NO;
                        }
                        GGPPLayoutReflowHandleTK2Fragment(frag, tvW, &localProvs, boundsFixedOut);
                        return YES;
                    }];
                }
                if (provCountOut) {
                    *provCountOut += localProvs;
                }
                [tlm invalidateLayoutForRange:tlm.documentRange];
                [tlm ensureLayoutForRange:tlm.documentRange];
                if ([tlm respondsToSelector:@selector(textViewportLayoutController)] &&
                    tlm.textViewportLayoutController) {
                    [tlm.textViewportLayoutController layoutViewport];
                }
                SEL pubSel = NSSelectorFromString(@"publishPendingOrigins:");
                if ([tv respondsToSelector:pubSel]) {
                    ((void (*)(id, SEL, id))objc_msgSend)(tv, pubSel, nil);
                }
            }
        } else if (tv.layoutManager && tv.textContainer && tv.textStorage && tv.textStorage.length > 0) {
            NSLayoutManager *lm = tv.layoutManager;
            NSTextStorage *storage = tv.textStorage;
            if (lmCountOut) {
                *lmCountOut += 1;
            }
            NSMutableArray<NSView *> *attViews = [NSMutableArray array];
            NSMutableArray<NSValue *> *attRects = [NSMutableArray array];
            NSMutableArray<NSNumber *> *attFitHeights = [NSMutableArray array];
            GGPPLayoutReflowCollectAttachmentData(tv, attViews, attRects, attFitHeights, YES);

            NSPoint origin = tv.textContainerOrigin;
            NSMutableArray<NSValue *> *editedRanges = [NSMutableArray array];
            __block NSUInteger attIdx = 0;
            [storage enumerateAttribute:NSAttachmentAttributeName
                                inRange:NSMakeRange(0, storage.length)
                                options:0
                             usingBlock:^(id value, NSRange range, __unused BOOL *stop) {
                if (![value isKindOfClass:[NSTextAttachment class]]) {
                    return;
                }
                NSTextAttachment *att = (NSTextAttachment *)value;
                if (provCountOut) {
                    *provCountOut += 1;
                }
                NSRect lineRect = NSZeroRect;
                if (lm.numberOfGlyphs > 0) {
                    NSRange gRange = [lm glyphRangeForCharacterRange:range actualCharacterRange:NULL];
                    if (gRange.location != NSNotFound && gRange.location < lm.numberOfGlyphs) {
                        lineRect = [lm lineFragmentRectForGlyphAtIndex:gRange.location effectiveRange:NULL];
                    }
                }
                NSUInteger mIdx = GGPPLayoutReflowMatchSubRectIndex(attRects, lineRect.origin.y + origin.y, attIdx);
                attIdx += 1;
                if (mIdx == NSNotFound) {
                    return;
                }
                NSRect sRect = attRects[mIdx].rectValue;
                double fitH = attFitHeights[mIdx].doubleValue;
                NSRect ab = att.bounds;
                NSRect adj = GGPPLayoutReflowAdjustedAttachmentBounds(ab, sRect.size.height, fitH, 0.0, sRect.size.width);
                if (adj.size.height > ab.size.height + 1.0 ||
                    (lineRect.size.height > 0.0 && adj.size.height > lineRect.size.height + 4.0)) {
                    att.bounds = adj;
                    [editedRanges addObject:[NSValue valueWithRange:range]];
                    if (boundsFixedOut) {
                        *boundsFixedOut += 1;
                    }
                }
            }];

            if (editedRanges.count > 0) {
                [storage beginEditing];
                for (NSValue *rVal in editedRanges) {
                    [storage edited:NSTextStorageEditedAttributes range:rVal.rangeValue changeInLength:0];
                }
                [storage endEditing];
            }

            NSRange full = NSMakeRange(0, storage.length);
            [lm invalidateGlyphsForCharacterRange:full changeInLength:0 actualCharacterRange:NULL];
            [lm invalidateLayoutForCharacterRange:full actualCharacterRange:NULL];
            [lm ensureLayoutForTextContainer:tv.textContainer];
            (void)[lm usedRectForTextContainer:tv.textContainer];
            [lm invalidateDisplayForCharacterRange:full];
        }
        [tv invalidateIntrinsicContentSize];
        tv.needsLayout = YES;
        [tv layoutSubtreeIfNeeded];
        [tv setNeedsDisplay:YES];

        NSView *anc = tv.superview;
        for (NSInteger hop = 0; hop < 8 && anc && anc != stopAnc; hop++, anc = anc.superview) {
            NSString *cls = NSStringFromClass(anc.class);
            if ([cls containsString:@"NSHostingView"] ||
                [cls containsString:@"BottomAnchoredListCell"] ||
                [cls containsString:@"AppKitPlatformViewHost"]) {
                [anc invalidateIntrinsicContentSize];
                anc.needsLayout = YES;
            }
        }
    } @catch (__unused NSException *ex) {
    }
}

static NSArray<NSTextView *> *GGPPLayoutReflowCollectTextViews(NSView *root, NSTimeInterval deadline) {
    NSMutableArray<NSTextView *> *found = [NSMutableArray array];
    if (!root) {
        return found;
    }
    NSMutableArray<NSView *> *stack = [NSMutableArray arrayWithObject:root];
    NSInteger visited = 0;
    while (stack.count && visited < 4000 && CACurrentMediaTime() < deadline) {
        NSView *v = stack.lastObject;
        [stack removeLastObject];
        visited += 1;
        if (!v || v.hidden || [v.identifier hasPrefix:@"GGPP."]) {
            continue;
        }
        if (GGPPLayoutReflowIsAttachmentTextView(v)) {
            [found addObject:(NSTextView *)v];
            continue;
        }
        NSArray<NSView *> *subs = [v.subviews copy];
        for (NSInteger i = (NSInteger)subs.count - 1; i >= 0; i--) {
            [stack addObject:subs[(NSUInteger)i]];
        }
    }
    return found;
}

static BOOL GGPPLayoutReflowRowHasCellOverflow(NSTableRowView *rv) {
    for (NSView *child in rv.subviews) {
        if (!child || child.hidden || [child.identifier hasPrefix:@"GGPP."]) {
            continue;
        }
        NSString *cls = NSStringFromClass(child.class);
        if (![cls containsString:@"BottomAnchoredListCell"] && ![cls containsString:@"NSHostingView"]) {
            continue;
        }
        if (NSMaxY(child.frame) > rv.bounds.size.height + 6.0) {
            return YES;
        }
        @try {
            CGFloat fitH = child.fittingSize.height;
            if (fitH > 0.0 && fitH > rv.bounds.size.height + 6.0) {
                return YES;
            }
        } @catch (__unused NSException *ex) {
        }
    }
    return NO;
}

static void GGPPLayoutReflowRowSubviews(NSTableRowView *rv,
                                        NSTableView *table,
                                        NSTimeInterval deadline,
                                        NSInteger *tvCountOut,
                                        NSInteger *tlmCountOut,
                                        NSInteger *lmCountOut,
                                        NSInteger *provCountOut,
                                        NSInteger *boundsFixedOut) {
    NSArray<NSTextView *> *tvs = GGPPLayoutReflowCollectTextViews(rv, deadline);
    for (NSTextView *tv in tvs) {
        if (tvCountOut) {
            *tvCountOut += 1;
        }
        GGPPLayoutReflowSingleTextView(tv, table, tlmCountOut, lmCountOut, provCountOut, boundsFixedOut);
    }
    for (NSView *child in rv.subviews) {
        if (!child || child.hidden || [child.identifier hasPrefix:@"GGPP."]) {
            continue;
        }
        NSString *cls = NSStringFromClass(child.class);
        if ([cls containsString:@"BottomAnchoredListCell"] || [cls containsString:@"NSHostingView"]) {
            [child invalidateIntrinsicContentSize];
            child.needsLayout = YES;
        }
    }
}

static void GGPPLayoutReflowScroller(NSScrollView *sv,
                                     NSWindow *window,
                                     BOOL fromScrollUp,
                                     BOOL forceAll) {
    if (!sv || !window || !sv.window || sv.hiddenOrHasHiddenAncestor) {
        return;
    }
    NSString *title = window.title ?: @"";
    if ([title isEqualToString:@"GG++"] || [title hasPrefix:@"GG++ "]) {
        return;
    }
    GGPPLayoutReflowEnsureMaps();
    NSTimeInterval now = CACurrentMediaTime();
    NSTimeInterval cooldown = forceAll ? 1.0 : (fromScrollUp ? 2.0 : 5.0);
    NSTimeInterval deadline = now + 0.014;

    NSTableView *table = [sv.documentView isKindOfClass:[NSTableView class]]
        ? (NSTableView *)sv.documentView
        : nil;
    if (!table) {
        if (sv.bounds.size.width >= window.frame.size.width * 0.90) {
            return;
        }
        NSInteger fixed = 0;
        NSInteger tlmCount = 0;
        NSInteger lmCount = 0;
        NSInteger provCount = 0;
        NSInteger boundsFixed = 0;
        for (NSTextView *tv in GGPPLayoutReflowCollectTextViews(sv.documentView ?: sv, deadline)) {
            NSNumber *prevAt = [GGPPLayoutReflowRowTimes objectForKey:tv];
            if (prevAt && (now - prevAt.doubleValue) < cooldown) {
                continue;
            }
            NSMutableArray<NSValue *> *rects = [NSMutableArray array];
            NSMutableArray<NSNumber *> *fitHeights = [NSMutableArray array];
            GGPPLayoutReflowCollectAttachmentSubRects(tv, rects, fitHeights);
            if (forceAll ||
                GGPPLayoutReflowHasRectAnomaly(tv.bounds, rects, fitHeights) ||
                GGPPLayoutReflowHasTextKit2Overlap(tv, rects) ||
                GGPPLayoutReflowHasTextKit1Overlap(tv, rects, fitHeights)) {
                GGPPLayoutReflowSingleTextView(tv, sv, &tlmCount, &lmCount, &provCount, &boundsFixed);
                [GGPPLayoutReflowRowTimes setObject:@(now) forKey:tv];
                fixed += 1;
            }
        }
        if (fixed > 0) {
            GGPPLayoutReflowTotalCount += fixed;
            GGPPLog(@"layoutReflow tvs=%ld tlm=%ld lm=%ld provs=%ld boundsFixed=%ld scrollUp=%d force=%d (no table)",
                    (long)fixed, (long)tlmCount, (long)lmCount, (long)provCount, (long)boundsFixed,
                    fromScrollUp ? 1 : 0, forceAll ? 1 : 0);
        }
        return;
    }

    NSInteger totalRows = table.numberOfRows;
    if (totalRows <= 0) {
        return;
    }
    NSRange vis = [table rowsInRect:table.visibleRect];
    if (vis.length == 0 || vis.location >= (NSUInteger)totalRows) {
        vis = NSMakeRange(0, (NSUInteger)totalRows);
    } else if (NSMaxRange(vis) > (NSUInteger)totalRows) {
        vis.length = (NSUInteger)totalRows - vis.location;
    }

    NSMutableArray<NSNumber *> *rowIndexes = [NSMutableArray arrayWithCapacity:vis.length];
    NSMutableArray<NSTableRowView *> *rowViews = [NSMutableArray arrayWithCapacity:vis.length];
    NSMutableArray<NSValue *> *rowRects = [NSMutableArray arrayWithCapacity:vis.length];
    for (NSUInteger row = vis.location; row < NSMaxRange(vis); row++) {
        NSTableRowView *rv = [table rowViewAtRow:(NSInteger)row makeIfNecessary:NO];
        if (!rv || rv.hidden) {
            continue;
        }
        [rowIndexes addObject:@(row)];
        [rowViews addObject:rv];
        [rowRects addObject:[NSValue valueWithRect:rv.frame]];
    }
    if (rowViews.count == 0) {
        return;
    }

    BOOL tableRowOverlap = GGPPLayoutReflowHasRowOverlap(rowRects, nil);
    NSMutableIndexSet *dirtyRows = [NSMutableIndexSet indexSet];
    NSMutableArray<NSTableRowView *> *dirtyViews = [NSMutableArray array];

    for (NSUInteger i = 0; i < rowViews.count && CACurrentMediaTime() < deadline; i++) {
        NSUInteger row = rowIndexes[i].unsignedIntegerValue;
        NSTableRowView *rv = rowViews[i];
        NSRect rFrame = rv.frame;
        NSNumber *prevAt = [GGPPLayoutReflowRowTimes objectForKey:rv];
        NSNumber *prevY = [GGPPLayoutReflowRowY objectForKey:rv];
        BOOL recycledOrMoved = (!prevY || fabs(rFrame.origin.y - prevY.doubleValue) > 20.0);
        BOOL cooledDown = (!prevAt || (now - prevAt.doubleValue) >= cooldown);

        if (!cooledDown && !tableRowOverlap && !(fromScrollUp && recycledOrMoved)) {
            continue;
        }

        BOOL rowDirty = forceAll || tableRowOverlap || (fromScrollUp && (!prevAt || recycledOrMoved));
        if (!rowDirty && GGPPLayoutReflowRowHasCellOverflow(rv)) {
            rowDirty = YES;
        }
        if (!rowDirty) {
            for (NSTextView *tv in GGPPLayoutReflowCollectTextViews(rv, deadline)) {
                NSMutableArray<NSValue *> *rects = [NSMutableArray array];
                NSMutableArray<NSNumber *> *fitHeights = [NSMutableArray array];
                GGPPLayoutReflowCollectAttachmentSubRects(tv, rects, fitHeights);
                if (GGPPLayoutReflowHasRectAnomaly(tv.bounds, rects, fitHeights) ||
                    GGPPLayoutReflowHasTextKit2Overlap(tv, rects) ||
                    GGPPLayoutReflowHasTextKit1Overlap(tv, rects, fitHeights)) {
                    rowDirty = YES;
                    break;
                }
            }
        }
        if (rowDirty) {
            [dirtyRows addIndex:row];
            [dirtyViews addObject:rv];
        }
    }

    if (dirtyRows.count == 0) {
        return;
    }

    NSInteger tvCount = 0;
    NSInteger tlmCount = 0;
    NSInteger lmCount = 0;
    NSInteger provCount = 0;
    NSInteger boundsFixed = 0;
    NSTimeInterval reflowDeadline = CACurrentMediaTime() + 0.025;
    for (NSTableRowView *rv in dirtyViews) {
        GGPPLayoutReflowRowSubviews(rv, table, reflowDeadline, &tvCount, &tlmCount, &lmCount, &provCount, &boundsFixed);
        [GGPPLayoutReflowRowTimes setObject:@(now) forKey:rv];
        [GGPPLayoutReflowRowY setObject:@(rv.frame.origin.y) forKey:rv];
    }

    if (dirtyViews.count > 0 && tvCount == 0 && (now - GGPPLayoutReflowLastEmptyTvDump) >= 5.0) {
        GGPPLayoutReflowLastEmptyTvDump = now;
        NSTableRowView *sampleRow = dirtyViews[0];
        NSMutableArray<NSString *> *subNames = [NSMutableArray array];
        for (NSView *sub in sampleRow.subviews) {
            [subNames addObject:NSStringFromClass(sub.class)];
            if (subNames.count >= 4) {
                break;
            }
        }
        GGPPLog(@"layoutReflow empty tvs row=%@ subs=%@",
                NSStringFromClass(sampleRow.class),
                [subNames componentsJoinedByString:@","]);
    }

    [NSAnimationContext runAnimationGroup:^(NSAnimationContext *ctx) {
        ctx.duration = 0.0;
        ctx.allowsImplicitAnimation = NO;
        [table noteHeightOfRowsWithIndexesChanged:dirtyRows];
        table.needsLayout = YES;
    } completionHandler:nil];

    GGPPLayoutReflowTotalCount += (NSInteger)dirtyRows.count;
    GGPPLog(@"layoutReflow rows=%lu tvs=%ld tlm=%ld lm=%ld provs=%ld boundsFixed=%ld swizzleBumps=%ld scrollUp=%d force=%d",
            (unsigned long)dirtyRows.count,
            (long)tvCount,
            (long)tlmCount,
            (long)lmCount,
            (long)provCount,
            (long)boundsFixed,
            (long)GGPPLayoutReflowSwizzleBumps,
            fromScrollUp ? 1 : 0,
            forceAll ? 1 : 0);

    if (fromScrollUp) {
        __weak NSScrollView *weakSV = sv;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.35 * NSEC_PER_SEC)),
                       dispatch_get_main_queue(), ^{
            NSScrollView *s = weakSV;
            if (!s || !s.window) {
                return;
            }
            GGPPPatch *patch = GGPPPatchNamed(@"layoutReflow");
            if (!GGPPEffectiveOn(patch) || GGPPBusyInput()) {
                return;
            }
            GGPPLayoutReflowScroller(s, s.window, NO, NO);
        });
    }
}

static void GGPPLayoutReflowScheduleSettle(NSScrollView *sv, double delaySec) {
    if (!sv) {
        return;
    }
    NSInteger nextToken = [objc_getAssociatedObject(sv, GGPPLayoutReflowTokenKey) integerValue] + 1;
    objc_setAssociatedObject(sv, GGPPLayoutReflowTokenKey, @(nextToken), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    __weak NSScrollView *weakSV = sv;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(delaySec * NSEC_PER_SEC)),
                   dispatch_get_main_queue(), ^{
        NSScrollView *strongSV = weakSV;
        if (!strongSV || !strongSV.window) {
            return;
        }
        if ([objc_getAssociatedObject(strongSV, GGPPLayoutReflowTokenKey) integerValue] != nextToken) {
            return;
        }
        GGPPPatch *patch = GGPPPatchNamed(@"layoutReflow");
        if (!GGPPEffectiveOn(patch)) {
            return;
        }
        if (GGPPBusyInput()) {
            GGPPLayoutReflowScheduleSettle(strongSV, 0.15);
            return;
        }
        BOOL scrollUp = [objc_getAssociatedObject(strongSV, GGPPLayoutReflowScrollUpKey) boolValue];
        objc_setAssociatedObject(strongSV, GGPPLayoutReflowScrollUpKey, @NO, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        GGPPLayoutReflowScroller(strongSV, strongSV.window, scrollUp, NO);
    });
}

static void GGPPLayoutReflowEnsureObserver(NSScrollView *sv) {
    if (!sv || !sv.contentView) {
        return;
    }
    if ([objc_getAssociatedObject(sv, GGPPLayoutReflowObservedKey) boolValue]) {
        return;
    }
    objc_setAssociatedObject(sv, GGPPLayoutReflowObservedKey, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    sv.contentView.postsBoundsChangedNotifications = YES;
    objc_setAssociatedObject(sv, GGPPLayoutReflowPrevYKey, @(sv.contentView.bounds.origin.y), OBJC_ASSOCIATION_RETAIN_NONATOMIC);

    __weak NSScrollView *weakSV = sv;
    [[NSNotificationCenter defaultCenter] addObserverForName:NSViewBoundsDidChangeNotification
                                                      object:sv.contentView
                                                       queue:[NSOperationQueue mainQueue]
                                                  usingBlock:^(__unused NSNotification *note) {
        NSScrollView *s = weakSV;
        if (!s || !s.contentView) {
            return;
        }
        CGFloat curY = s.contentView.bounds.origin.y;
        NSNumber *prevNum = objc_getAssociatedObject(s, GGPPLayoutReflowPrevYKey);
        CGFloat prevY = prevNum ? prevNum.doubleValue : curY;
        objc_setAssociatedObject(s, GGPPLayoutReflowPrevYKey, @(curY), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        BOOL flipped = s.documentView ? s.documentView.isFlipped : YES;
        BOOL up = flipped ? (curY < prevY - 1.0) : (curY > prevY + 1.0);
        if (up) {
            objc_setAssociatedObject(s, GGPPLayoutReflowScrollUpKey, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        }
        GGPPLayoutReflowScheduleSettle(s, 0.14);
    }];

    [[NSNotificationCenter defaultCenter] addObserverForName:NSScrollViewDidEndLiveScrollNotification
                                                      object:sv
                                                       queue:[NSOperationQueue mainQueue]
                                                  usingBlock:^(__unused NSNotification *note) {
        NSScrollView *s = weakSV;
        if (!s) {
            return;
        }
        GGPPLayoutReflowScheduleSettle(s, 0.06);
    }];
}

static void GGPPLayoutReflowWindow(NSWindow *window, BOOL forceAll) {
    if (!window || !window.contentView) {
        return;
    }
    for (NSView *scView in GGPPFindBottomAnchoredScrollers(window)) {
        if (![scView isKindOfClass:[NSScrollView class]]) {
            continue;
        }
        NSScrollView *sv = (NSScrollView *)scView;
        GGPPLayoutReflowEnsureObserver(sv);
        GGPPLayoutReflowScroller(sv, window, NO, forceAll);
    }
}

static void GGPPLayoutReflowApply(GGPPPatch *patch) {
    static BOOL generating;
    static BOOL initialized;
    if (!GGPPEffectiveOn(patch)) {
        generating = NO;
        initialized = NO;
        return;
    }
    GGPPLayoutReflowInstallSwizzle();

    NSWindow *window = GGPPFrontGeminiWindow();
    if (!window) {
        return;
    }
    for (NSView *scView in GGPPFindBottomAnchoredScrollers(window)) {
        if ([scView isKindOfClass:[NSScrollView class]]) {
            GGPPLayoutReflowEnsureObserver((NSScrollView *)scView);
        }
    }

    BOOL nowGen = GGPPWindowIsGenerating(window);
    BOOL ended = initialized && generating && !nowGen;
    generating = nowGen;
    initialized = YES;

    if (ended && GGPPBoolSetting(patch, @"onStreamEnd", YES)) {
        __weak NSWindow *weakWin = window;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.20 * NSEC_PER_SEC)),
                       dispatch_get_main_queue(), ^{
            NSWindow *w = weakWin;
            if (w && GGPPEffectiveOn(patch)) {
                GGPPLayoutReflowWindow(w, YES);
            }
        });
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.85 * NSEC_PER_SEC)),
                       dispatch_get_main_queue(), ^{
            NSWindow *w = weakWin;
            if (w && GGPPEffectiveOn(patch)) {
                GGPPLayoutReflowWindow(w, NO);
            }
        });
        return;
    }

    NSTimeInterval now = CACurrentMediaTime();
    if (GGPPBoolSetting(patch, @"detectOverlap", YES) &&
        !nowGen &&
        !GGPPBusyInput() &&
        (now - GGPPLayoutReflowLastPeriodicScan) >= 3.0) {
        GGPPLayoutReflowLastPeriodicScan = now;
        GGPPLayoutReflowWindow(window, NO);
    }
}

static NSString *GGPPLayoutReflowVerify(GGPPPatch *patch) {
    (void)patch;
    if (GGPPLayoutReflowTotalCount > 0) {
        return [NSString stringWithFormat:@"reflowed %ld", (long)GGPPLayoutReflowTotalCount];
    }
    return @"ready";
}

GGPP_PATCH(GGPPLayoutReflowPatch) {
    .key = @"layoutReflow",
    .defaultOn = YES,
    .order = 58,
    .title = @"LayoutReflow",
    .detail = @"Auto-reflow TextKit 2 attachments and transcript row heights after streaming or when embedded blocks overlap.",
    .section = @"Messages",
    .symbol = @"arrow.triangle.2.circlepath",
    .settings = GGPPSettingList(
        { .kind = GGPPSettingBool, .key = @"onStreamEnd", .defaultBool = YES },
        { .kind = GGPPSettingBool, .key = @"detectOverlap", .defaultBool = YES }
    ),
    .apply = GGPPLayoutReflowApply,
    .verify = GGPPLayoutReflowVerify,
};
