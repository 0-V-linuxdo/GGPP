CC ?= clang
MIN_OS ?= 15.0
CFLAGS ?= -fobjc-arc -fPIC -arch arm64 -mmacosx-version-min=$(MIN_OS) -Wall -Wextra -Iinclude
LIBS ?= -framework Foundation -framework AppKit -framework ApplicationServices -framework QuartzCore -framework WebKit
SRCS := StdPatch.m Host.m ChromeScan.m ggpp_ctor.m $(wildcard Patches/*.m)
ifeq ($(QA),1)
SRCS += QAAcceptance.m
CFLAGS += -DGGPP_ENABLE_QA=1
endif
GEN_HEADERS := include/phoenix_transcript_js.h include/settings_host_html.h

.PHONY: all test clean

all: libggpp.dylib

include/phoenix_transcript_js.h: js/phoenix-transcript.js
	python3 -c 'import pathlib, sys; b = pathlib.Path(sys.argv[1]).read_bytes() + b"\0"; rows = [", ".join(f"0x{x:02x}" for x in b[i:i+16]) for i in range(0, len(b), 16)]; pathlib.Path(sys.argv[2]).write_text("#pragma once\nstatic const char GGPPPhoenixJS[] = {\n    " + ",\n    ".join(rows) + "\n};\n")' $< $@

include/settings_host_html.h: js/settings-host.html
	python3 -c 'import pathlib, sys; b = pathlib.Path(sys.argv[1]).read_bytes() + b"\0"; rows = [", ".join(f"0x{x:02x}" for x in b[i:i+16]) for i in range(0, len(b), 16)]; pathlib.Path(sys.argv[2]).write_text("/* Auto-generated from js/settings-host.html */\n#pragma once\nstatic const char GGPPSettingsHostHTML[] = {\n  " + ",\n  ".join(rows) + ",\n};\n")' $< $@

libggpp.dylib: $(SRCS) include/StdPatch.h $(GEN_HEADERS)
	$(CC) $(CFLAGS) -Wl,-install_name,@rpath/libggpp.dylib -shared -o $@ $(SRCS) $(LIBS)
	codesign --force --sign - $@
	file $@
	otool -hv $@ | head -20

test: libggpp.dylib tests/smoke_test.m
	$(CC) $(CFLAGS) -Wl,-rpath,@loader_path/.. tests/smoke_test.m libggpp.dylib -o tests/smoke_test $(LIBS)
	./tests/smoke_test

clean:
	rm -f libggpp.dylib tests/smoke_test $(GEN_HEADERS)
