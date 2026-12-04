#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <mach-o/loader.h>
#include <mach-o/fat.h>

static uint32_t align8(uint32_t n) {
    return (n + 7u) & ~7u;
}

static int already_has(const uint8_t *buf, uint32_t ncmds, uint32_t sizeofcmds, const char *install_name) {
    const char *base = strrchr(install_name, '/');
    base = base ? base + 1 : install_name;
    const uint8_t *p = buf + sizeof(struct mach_header_64);
    const uint8_t *end = buf + sizeof(struct mach_header_64) + sizeofcmds;
    for (uint32_t i = 0; i < ncmds && p + 8 <= end; i++) {
        uint32_t cmd, cmdsize;
        memcpy(&cmd, p, 4);
        memcpy(&cmdsize, p + 4, 4);
        if (cmdsize < 8 || p + cmdsize > end) {
            break;
        }
        if (cmd == LC_LOAD_DYLIB || cmd == LC_LOAD_WEAK_DYLIB || cmd == LC_LOAD_UPWARD_DYLIB || cmd == LC_REEXPORT_DYLIB) {
            if (cmdsize >= sizeof(struct dylib_command)) {
                uint32_t nameoff;
                memcpy(&nameoff, p + 8, 4);
                if (nameoff < cmdsize) {
                    const char *name = (const char *)(p + nameoff);
                    size_t max = cmdsize - nameoff;
                    if (strnlen(name, max) < max) {
                        if (strcmp(name, install_name) == 0) {
                            return 1;
                        }
                        const char *nb = strrchr(name, '/');
                        nb = nb ? nb + 1 : name;
                        if (strcmp(nb, base) == 0) {
                            return 1;
                        }
                    }
                }
            }
        }
        p += cmdsize;
    }
    return 0;
}

static uint32_t first_section_offset(const uint8_t *buf, uint32_t ncmds, uint32_t sizeofcmds) {
    const uint8_t *p = buf + sizeof(struct mach_header_64);
    const uint8_t *end = buf + sizeof(struct mach_header_64) + sizeofcmds;
    uint32_t first = 0xffffffffu;
    for (uint32_t i = 0; i < ncmds && p + 8 <= end; i++) {
        uint32_t cmd, cmdsize;
        memcpy(&cmd, p, 4);
        memcpy(&cmdsize, p + 4, 4);
        if (cmd == LC_SEGMENT_64 && cmdsize >= sizeof(struct segment_command_64)) {
            struct segment_command_64 seg;
            memcpy(&seg, p, sizeof(seg));
            const uint8_t *sp = p + sizeof(struct segment_command_64);
            for (uint32_t s = 0; s < seg.nsects; s++) {
                struct section_64 sect;
                memcpy(&sect, sp, sizeof(sect));
                if (sect.offset > 0 && sect.offset < first) {
                    first = sect.offset;
                }
                sp += sizeof(struct section_64);
            }
        }
        p += cmdsize;
    }
    return first;
}

int main(int argc, char **argv) {
    if (argc != 3) {
        fprintf(stderr, "usage: add_weak_dylib <mach-o> <install-name>\n");
        return 2;
    }
    const char *path = argv[1];
    const char *install_name = argv[2];
    FILE *fp = fopen(path, "rb+");
    if (!fp) {
        perror(path);
        return 1;
    }
    if (fseek(fp, 0, SEEK_END) != 0) {
        perror("seek");
        fclose(fp);
        return 1;
    }
    long sz = ftell(fp);
    if (sz < (long)sizeof(struct mach_header_64)) {
        fprintf(stderr, "file too small\n");
        fclose(fp);
        return 1;
    }
    rewind(fp);
    uint8_t *buf = malloc((size_t)sz);
    if (!buf || fread(buf, 1, (size_t)sz, fp) != (size_t)sz) {
        fprintf(stderr, "read failed\n");
        free(buf);
        fclose(fp);
        return 1;
    }
    uint32_t magic;
    memcpy(&magic, buf, 4);
    if (magic == FAT_MAGIC || magic == FAT_CIGAM) {
        fprintf(stderr, "fat binaries are not supported\n");
        free(buf);
        fclose(fp);
        return 1;
    }
    if (magic != MH_MAGIC_64) {
        fprintf(stderr, "not a thin MH_MAGIC_64 mach-o (got 0x%x)\n", magic);
        free(buf);
        fclose(fp);
        return 1;
    }
    struct mach_header_64 mh;
    memcpy(&mh, buf, sizeof(mh));
    if (mh.cputype != CPU_TYPE_ARM64) {
        fprintf(stderr, "only arm64 is supported (cputype %d)\n", mh.cputype);
        free(buf);
        fclose(fp);
        return 1;
    }
    if (already_has(buf, mh.ncmds, mh.sizeofcmds, install_name)) {
        fprintf(stdout, "already present: %s\n", install_name);
        free(buf);
        fclose(fp);
        return 0;
    }
    uint32_t name_len = (uint32_t)strlen(install_name) + 1;
    uint32_t cmdsize = align8((uint32_t)sizeof(struct dylib_command) + name_len);
    uint32_t cmds_end = (uint32_t)sizeof(struct mach_header_64) + mh.sizeofcmds;
    uint32_t first = first_section_offset(buf, mh.ncmds, mh.sizeofcmds);
    if (first == 0xffffffffu || first < cmds_end) {
        fprintf(stderr, "cannot locate section padding\n");
        free(buf);
        fclose(fp);
        return 1;
    }
    uint32_t pad = first - cmds_end;
    if (cmdsize > pad) {
        fprintf(stderr, "not enough load-command padding (%u bytes, need %u)\n", pad, cmdsize);
        free(buf);
        fclose(fp);
        return 1;
    }
    uint8_t *cmd = buf + cmds_end;
    memset(cmd, 0, cmdsize);
    struct dylib_command dc;
    memset(&dc, 0, sizeof(dc));
    dc.cmd = LC_LOAD_WEAK_DYLIB;
    dc.cmdsize = cmdsize;
    dc.dylib.name.offset = (uint32_t)sizeof(struct dylib_command);
    dc.dylib.timestamp = 0;
    dc.dylib.current_version = 0x10000;
    dc.dylib.compatibility_version = 0x10000;
    memcpy(cmd, &dc, sizeof(dc));
    memcpy(cmd + sizeof(struct dylib_command), install_name, name_len);
    mh.ncmds += 1;
    mh.sizeofcmds += cmdsize;
    memcpy(buf, &mh, sizeof(mh));
    rewind(fp);
    if (fwrite(buf, 1, (size_t)sz, fp) != (size_t)sz) {
        fprintf(stderr, "write failed: %s\n", strerror(errno));
        free(buf);
        fclose(fp);
        return 1;
    }
    fclose(fp);
    free(buf);
    fprintf(stdout, "added LC_LOAD_WEAK_DYLIB %s (cmdsize %u, padding left %u)\n",
            install_name, cmdsize, pad - cmdsize);
    return 0;
}
