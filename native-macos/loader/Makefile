CC ?= clang
MIN_OS ?= 15.0
CFLAGS ?= -fobjc-arc -fPIC -arch arm64 -mmacosx-version-min=$(MIN_OS) -Wall -Wextra -Iinclude
LIBS ?= -framework Foundation -framework AppKit -framework ApplicationServices -framework QuartzCore -framework WebKit
SRCS := StdPatch.m Host.m ChromeScan.m ggpp_ctor.m $(wildcard Patches/*.m)

.PHONY: all clean

all: libggpp.dylib

libggpp.dylib: $(SRCS) include/StdPatch.h include/phoenix_transcript_js.h
	$(CC) $(CFLAGS) -shared -o $@ $(SRCS) $(LIBS)
	codesign --force --sign - $@
	file $@
	otool -hv $@ | head -20

clean:
	rm -f libggpp.dylib
