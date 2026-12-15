#import "StdPatch.h"

static NSString *GGPPExportSanitizeFilename(NSString *title) {
    NSCharacterSet *bad = [NSCharacterSet characterSetWithCharactersInString:@"<>:\"/\\|?*\r\n\t"];
    NSArray<NSString *> *parts = [(title ?: @"") componentsSeparatedByCharactersInSet:bad];
    NSString *joined = [[parts componentsJoinedByString:@""] stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    while ([joined containsString:@"  "]) {
        joined = [joined stringByReplacingOccurrencesOfString:@"  " withString:@" "];
    }
    joined = [joined stringByReplacingOccurrencesOfString:@" " withString:@"-"];
    return joined.length ? joined : @"chat";
}

static NSString *GGPPExportEscapeHTML(NSString *raw) {
    if (!raw.length) {
        return @"";
    }
    NSMutableString *out = [raw mutableCopy];
    [out replaceOccurrencesOfString:@"&" withString:@"&amp;" options:0 range:NSMakeRange(0, out.length)];
    [out replaceOccurrencesOfString:@"<" withString:@"&lt;" options:0 range:NSMakeRange(0, out.length)];
    [out replaceOccurrencesOfString:@">" withString:@"&gt;" options:0 range:NSMakeRange(0, out.length)];
    [out replaceOccurrencesOfString:@"\"" withString:@"&quot;" options:0 range:NSMakeRange(0, out.length)];
    [out replaceOccurrencesOfString:@"'" withString:@"&#39;" options:0 range:NSMakeRange(0, out.length)];
    return out;
}

NSString *GGPPExportRenderMarkdown(NSString *title, NSArray<NSDictionary *> *turns) {
    NSString *heading = title.length ? title : @"Untitled Chat";
    NSMutableArray<NSString *> *lines = [NSMutableArray arrayWithObjects:[NSString stringWithFormat:@"# %@", heading], @"", nil];
    for (NSDictionary *t in turns) {
        BOOL isUser = [t[@"role"] isEqualToString:@"user"] || [t[@"isUser"] boolValue];
        NSString *who = isUser ? @"You" : @"Gemini";
        NSString *text = [t[@"text"] description] ?: @"";
        [lines addObject:[NSString stringWithFormat:@"## %@", who]];
        [lines addObject:@""];
        [lines addObject:text];
        [lines addObject:@""];
        [lines addObject:@"---"];
        [lines addObject:@""];
    }
    return [lines componentsJoinedByString:@"\n"];
}

NSString *GGPPExportRenderPlainText(NSString *title, NSArray<NSDictionary *> *turns) {
    NSString *heading = title.length ? title : @"Untitled Chat";
    NSMutableString *bar = [NSMutableString string];
    for (NSUInteger i = 0; i < heading.length; i++) {
        [bar appendString:@"="];
    }
    NSMutableString *sep = [NSMutableString string];
    for (NSUInteger i = 0; i < 40; i++) {
        [sep appendString:@"-"];
    }
    NSMutableArray<NSString *> *lines = [NSMutableArray arrayWithObjects:heading, bar, @"", nil];
    for (NSDictionary *t in turns) {
        BOOL isUser = [t[@"role"] isEqualToString:@"user"] || [t[@"isUser"] boolValue];
        NSString *who = isUser ? @"You" : @"Gemini";
        NSString *text = [t[@"text"] description] ?: @"";
        [lines addObject:who];
        [lines addObject:@""];
        [lines addObject:text];
        [lines addObject:@""];
        [lines addObject:sep];
        [lines addObject:@""];
    }
    return [lines componentsJoinedByString:@"\n"];
}

NSString *GGPPExportRenderJSON(NSString *title, NSArray<NSDictionary *> *turns) {
    NSISO8601DateFormatter *iso = [[NSISO8601DateFormatter alloc] init];
    NSMutableArray<NSDictionary *> *msgs = [NSMutableArray arrayWithCapacity:turns.count];
    for (NSDictionary *t in turns) {
        BOOL isUser = [t[@"role"] isEqualToString:@"user"] || [t[@"isUser"] boolValue];
        [msgs addObject:@{
            @"id": [t[@"id"] description] ?: @"",
            @"role": isUser ? @"user" : @"model",
            @"text": [t[@"text"] description] ?: @""
        }];
    }
    NSDictionary *payload = @{
        @"title": title.length ? title : @"Untitled Chat",
        @"source": @"Gemini.app",
        @"exportedAt": [iso stringFromDate:[NSDate date]],
        @"messages": msgs
    };
    NSError *err = nil;
    NSData *data = [NSJSONSerialization dataWithJSONObject:payload
                                                   options:NSJSONWritingPrettyPrinted | NSJSONWritingSortedKeys
                                                     error:&err];
    if (!data || err) {
        return @"{}";
    }
    return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] ?: @"{}";
}

NSString *GGPPExportRenderHTML(NSString *title, NSArray<NSDictionary *> *turns) {
    NSString *heading = title.length ? title : @"Untitled Chat";
    NSMutableString *body = [NSMutableString string];
    for (NSDictionary *t in turns) {
        BOOL isUser = [t[@"role"] isEqualToString:@"user"] || [t[@"isUser"] boolValue];
        NSString *roleClass = isUser ? @"user" : @"model";
        NSString *who = isUser ? @"You" : @"Gemini";
        NSString *textHtml = [GGPPExportEscapeHTML([t[@"text"] description] ?: @"") stringByReplacingOccurrencesOfString:@"\n" withString:@"<br>"];
        [body appendFormat:@"<div class=\"m %@\"><div class=\"who\">%@</div><div>%@</div></div>",
                           roleClass,
                           who,
                           textHtml];
    }
    return [NSString stringWithFormat:
            @"<!DOCTYPE html><html><head><meta charset=\"utf-8\"><title>%@</title><style>"
             "body{font-family:system-ui,sans-serif;max-width:50rem;margin:0 auto;padding:0 1rem;background:#131314;color:#e3e3e3;line-height:1.55}"
             ".m{margin:1.5rem 0;padding:1rem;border-radius:.75rem;border:1px solid #2a2a2a}.user{background:#1e1f20}.model{background:#131314}"
             ".who{font-weight:600;color:#aaa;margin-bottom:.5rem}"
             "</style></head><body><h1>%@</h1>%@</body></html>",
            GGPPExportEscapeHTML(heading),
            GGPPExportEscapeHTML(heading),
            body];
}

void GGPPExportChatDialog(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        GGPPPatch *patch = GGPPPatchNamed(@"exportChat");
        if (patch && !GGPPEffectiveOn(patch)) {
            GGPPShowFloatingToast(@"ExportChat is disabled", @"Enable ExportChat in GG++ settings first.", 3.0, NO, nil);
            return;
        }
        NSWindow *window = GGPPFrontGeminiWindow();
        NSArray<NSDictionary *> *turns = GGPPTranscriptMessages(window);
        if (!turns.count) {
            GGPPShowFloatingToast(@"Nothing to export", @"Open a conversation first.", 3.5, NO, nil);
            return;
        }
        NSString *title = (window.title.length && ![window.title isEqualToString:@"Gemini"]) ? window.title : @"Untitled Chat";

        NSAlert *alert = [[NSAlert alloc] init];
        alert.messageText = @"Export conversation";
        alert.informativeText = [NSString stringWithFormat:@"Export %lu visible messages from \"%@\".", (unsigned long)turns.count, title];
        [alert addButtonWithTitle:@"Markdown (.md)"];
        [alert addButtonWithTitle:@"JSON (.json)"];
        [alert addButtonWithTitle:@"Plain Text (.txt)"];
        [alert addButtonWithTitle:@"HTML (.html)"];
        [alert addButtonWithTitle:@"Cancel"];

        NSModalResponse resp = [alert runModal];
        NSString *ext = nil;
        NSString *content = nil;
        if (resp == NSAlertFirstButtonReturn) {
            ext = @"md";
            content = GGPPExportRenderMarkdown(title, turns);
        } else if (resp == NSAlertSecondButtonReturn) {
            ext = @"json";
            content = GGPPExportRenderJSON(title, turns);
        } else if (resp == NSAlertThirdButtonReturn) {
            ext = @"txt";
            content = GGPPExportRenderPlainText(title, turns);
        } else if (resp == NSAlertThirdButtonReturn + 1) {
            ext = @"html";
            content = GGPPExportRenderHTML(title, turns);
        } else {
            return;
        }

        NSSavePanel *panel = [NSSavePanel savePanel];
        panel.nameFieldStringValue = [NSString stringWithFormat:@"%@.%@", GGPPExportSanitizeFilename(title), ext];
        panel.canCreateDirectories = YES;
        if ([panel runModal] != NSModalResponseOK || !panel.URL) {
            return;
        }
        NSError *error = nil;
        if (![content writeToURL:panel.URL atomically:YES encoding:NSUTF8StringEncoding error:&error]) {
            GGPPShowFloatingToast(@"Export failed", error.localizedDescription ?: @"Unable to write file.", 4.0, NO, nil);
            return;
        }
        [[NSWorkspace sharedWorkspace] activateFileViewerSelectingURLs:@[ panel.URL ]];
        GGPPShowFloatingToast(@"Conversation exported", panel.URL.lastPathComponent ?: @"", 3.5, NO, nil);
        GGPPLog(@"ExportChat saved=%@ turns=%lu", panel.URL.path, (unsigned long)turns.count);
    });
}

GGPP_PATCH(GGPPExportChatPatch) {
    .key = @"exportChat",
    .defaultOn = NO,
    .order = 46,
    .title = @"ExportChat",
    .detail = @"Export the open conversation as Markdown, JSON, Plain Text or HTML (⌘⇧E).",
    .section = @"Chats",
    .symbol = @"square.and.arrow.down",
};
