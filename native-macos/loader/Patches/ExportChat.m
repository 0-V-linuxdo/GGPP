#import "StdPatch.h"

void GGPPExportChat(void) {
    NSString *dump = GGPPDumpViewTree();
    NSString *path = GGPPSupportPath(@"export-chat.txt");
    NSError *error = nil;
    BOOL ok = [dump writeToFile:path atomically:YES encoding:NSUTF8StringEncoding error:&error];
    if (!ok) {
        GGPPLog(@"ExportChat write failed path=%@ error=%@", path, error);
        return;
    }
    [[NSWorkspace sharedWorkspace] activateFileViewerSelectingURLs:@[ [NSURL fileURLWithPath:path] ]];
    GGPPLog(@"ExportChat path=%@", path);
}

GGPP_PATCH(GGPPExportChatPatch) {
    .key = @"exportChat",
    .defaultOn = YES,
    .order = 46,
    .title = @"ExportChat",
    .detail = @"Dump the current Gemini view tree to export-chat.txt.",
    .section = @"Chats",
    .symbol = @"square.and.arrow.down",
};
