#pragma once
#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#import <objc/runtime.h>
#import <os/lock.h>

typedef enum {
    GGPPSettingNone = 0,
    GGPPSettingBool,
    GGPPSettingNumber,
    GGPPSettingString
} GGPPSettingKind;

typedef struct {
    GGPPSettingKind kind;
    __unsafe_unretained NSString *key;
    BOOL defaultBool;
    double defaultNumber, min, max;
    __unsafe_unretained NSString *defaultString;
} GGPPSetting;

#define GGPPSettingList(...) ((const GGPPSetting[]){__VA_ARGS__, {0}})

typedef struct GGPPPatch GGPPPatch;
struct GGPPPatch {
    __unsafe_unretained NSString *key;
    BOOL defaultOn;
    int order;
    __unsafe_unretained NSString *title;
    __unsafe_unretained NSString *detail;
    __unsafe_unretained NSString *section;
    __unsafe_unretained NSString *symbol;
    const char *const *classes;
    __unsafe_unretained NSString *coveredBy;
    const GGPPSetting *settings;
    BOOL (*hides)(NSView *view);
    BOOL (*hidesLabel)(NSString *label, NSString *role, NSString *ident);
    void (*install)(void);
    void (*apply)(GGPPPatch *patch);
    void (*relayout)(void);
    NSString *(*verify)(GGPPPatch *patch);
    BOOL on;
    BOOL unavailable;
};

#define GGPPClasses(...) ((const char *const []){__VA_ARGS__, NULL})

#define GGPP_PATCH(name)                                                                                                 \
    GGPPPatch name;                                                                                                      \
    __attribute__((used, section("__DATA,__ggpatches"))) static GGPPPatch *const name##Entry = &name;                    \
    GGPPPatch name =

extern GGPPPatch *const *GGPPPatches;
extern NSUInteger GGPPPatchCount;

GGPPPatch *GGPPPatchNamed(NSString *key);
void GGPPLoadPatches(void);
void GGPPInstallPatches(void);
void GGPPApplyPatches(void);
BOOL GGPPBusyInput(void);
void GGPPNoteScrollActivity(void);
void GGPPClearScrollActivity(void);
BOOL GGPPIsPeriodicApply(void);
void GGPPSetInsideSendEvent(BOOL inside);
void GGPPBeginWorkBudget(void);
BOOL GGPPWorkExpired(void);
NSTimeInterval GGPPWorkDeadline(void);
void GGPPSetPatch(GGPPPatch *patch, BOOL on, BOOL save);
BOOL GGPPEffectiveOn(GGPPPatch *patch);
BOOL GGPPSavedOn(GGPPPatch *patch);
BOOL GGPPBoolSetting(GGPPPatch *patch, NSString *key, BOOL fallback);
void GGPPSetBoolSetting(GGPPPatch *patch, NSString *key, BOOL value);
NSString *GGPPStringSetting(GGPPPatch *patch, NSString *key, NSString *fallback);
void GGPPSetStringSetting(GGPPPatch *patch, NSString *key, NSString *value);
double GGPPNumberSetting(GGPPPatch *patch, NSString *key, double fallback);
void GGPPSetNumberSetting(GGPPPatch *patch, NSString *key, double value);
NSUserDefaults *GGPPDefaults(void);
NSString *GGPPSupportPath(NSString *name);
void GGPPLog(NSString *fmt, ...) NS_FORMAT_FUNCTION(1, 2);
NSString *GGPPLogDir(void);

void GGPPHook(const char *className, SEL sel, IMP replacement);
IMP GGPPOriginalIMP(id object, SEL sel, IMP replacement);

NSArray<NSView *> *GGPPFindViews(BOOL (^match)(NSView *view));
BOOL GGPPHasLabel(NSView *view, NSString *needle);
BOOL GGPPLabelInList(NSString *label, NSArray<NSString *> *needles);
NSArray<NSString *> *GGPPElementLabels(id element);
NSString *GGPPViewAxIdent(NSView *view);
BOOL GGPPTitleLooksNewChat(NSString *title);
NSWindow *GGPPFrontGeminiWindow(void);
NSArray<NSWindow *> *GGPPGeminiWindows(void);
BOOL GGPPIsWebContent(id element);
void GGPPCopyViewTree(void);
void GGPPPunchSidebarFooters(void);
void GGPPApplyHides(void);
void GGPPHideView(NSView *view);
BOOL GGPPViewIsComposerBranch(NSView *view);
BOOL GGPPViewContainsComposer(NSView *view);
void GGPPCoverChromeSlotAbove(NSView *host, NSView *relative, NSRect slotInHost, NSString *reason);
BOOL GGPPViewKeepHidden(NSView *view);
void GGPPMarkMicLayerHidden(CALayer *layer);
void GGPPMarkMicGlyphLayerHidden(CALayer *layer, NSView *micView);
void GGPPClearMicLayerHidden(CALayer *layer);
BOOL GGPPLayerKeepMicHidden(CALayer *layer);
BOOL GGPPLayerMatchesMarkedMicGlyph(CALayer *layer);
void GGPPPunchHolesInHost(NSView *host, NSArray<NSValue *> *holes);
NSView *GGPPFindCellGraphicsHost(NSView *leaf);
void GGPPInstallInsertHooks(void);
void GGPPChromeNoteInserted(NSView *view);
void GGPPShowHost(void);
void GGPPStartHost(void);
void GGPPHostSetUsageTitle(NSString *title);
id GGPPHostWebView(void);
NSMenu *GGPPBuildSettingsFlyoutMenu(void);
void GGPPHostRefreshMenus(void);
void GGPPHostSyncSidebarButton(void);
void GGPPInstallQA(void);
void GGPPActivateGemini(void);
void GGPPNotifyGemini(NSString *title, NSString *info);
BOOL GGPPPressView(id element);
void GGPPShowInputHistory(void);

BOOL GGPPAutoAllowLooksConsentClass(NSString *name);
BOOL GGPPAutoAllowSensitiveChrome(NSString *text);
NSInteger GGPPAutoAllowRank(NSString *text);
NSInteger GGPPAutoAllowSelectBestIndex(NSArray<NSDictionary *> *candidates,
                                       BOOL always,
                                       BOOL inConsentContainer,
                                       BOOL hasDenyOrCancelSibling,
                                       BOOL hasSensitiveChrome);

BOOL GGPPLayoutReflowHasRectAnomaly(NSRect containerBounds,
                                    NSArray<NSValue *> *subRects,
                                    NSArray<NSNumber *> *fittingHeights);
BOOL GGPPLayoutReflowHasRowOverlap(NSArray<NSValue *> *rowRects,
                                   NSArray<NSNumber *> *fittingHeights);
NSRect GGPPLayoutReflowAdjustedAttachmentBounds(NSRect origBounds,
                                                CGFloat viewH,
                                                CGFloat fitH,
                                                CGFloat maxChildY,
                                                CGFloat proposedW);

BOOL GGPPViewIsInGGPPWindow(NSView *view);
BOOL GGPPIsComposerTextView(NSTextView *tv);
NSTextView *GGPPFindComposerTextView(NSWindow *window);
BOOL GGPPSetComposerText(NSTextView *tv, NSString *text);
BOOL GGPPWindowIsGenerating(NSWindow *window);
BOOL GGPPWindowHasErrorBanner(NSWindow *window);
void GGPPShowFloatingToast(NSString *title, NSString *body, double duration, BOOL sticky, dispatch_block_t onClick);
void GGPPHideFloatingToast(void);

/* Implemented by feature patches and exposed for menus / cross-patch wiring */
NSArray<NSDictionary *> *GGPPTranscriptMessages(NSWindow *window);
void GGPPShowStarredMessages(void);
void GGPPExportChatDialog(void);
void GGPPQuoteCurrentSelection(void);
void GGPPToggleSidebar(void);

void GGPPChromeScan(void);
void GGPPChromeForceScan(void);
void GGPPChromeRestoreDictation(void);
BOOL GGPPWindowIsTaskMode(NSWindow *window);
BOOL GGPPWindowHasTranscript(NSWindow *window);
NSArray<NSView *> *GGPPFindBottomAnchoredScrollers(NSWindow *window);
NSView *GGPPModelView(NSWindow *window);
BOOL GGPPPreferTaskPatchOn(void);
BOOL GGPPPreferTaskIsSettled(void);
BOOL GGPPPreferTaskHomeNeedsSwitch(void);

#define GGPPCallOriginal(hook, self, ...) \
    ((__typeof__(&hook))GGPPOriginalIMP(self, _cmd, (IMP)hook))(self, _cmd, ##__VA_ARGS__)
