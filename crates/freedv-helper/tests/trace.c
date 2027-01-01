/* trace <log> <program> [args]: run a program and write down what it asks of Linux.
   Before its first write to stdout a line for each file it opens and each socket; from then on a
   line for every system call that is not on the short list below. Exits as the program does. */
#include <elf.h>
#include <errno.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ptrace.h>
#include <sys/syscall.h>
#include <sys/wait.h>
#include <unistd.h>

static int opens(long nr) {
#ifdef SYS_open
    if (nr == SYS_open) return 1;
#endif
    return nr == SYS_openat;
}

/* Reading, writing, waiting, memory, and a thread starting and ending. */
static int harmless(long nr) {
    static const long list[] = {
        SYS_read, SYS_write, SYS_writev, SYS_futex, SYS_mmap, SYS_munmap, SYS_mprotect, SYS_brk,
        SYS_madvise, SYS_mremap, SYS_exit, SYS_exit_group, SYS_sched_yield, SYS_clock_gettime,
        SYS_clock_nanosleep, SYS_rt_sigaction, SYS_rt_sigprocmask, SYS_sigaltstack, SYS_gettid,
        SYS_set_robust_list, SYS_prctl, SYS_restart_syscall, SYS_getrandom, SYS_sched_getaffinity,
#ifdef SYS_rseq
        SYS_rseq,
#endif
    };
    for (unsigned i = 0; i < sizeof list / sizeof *list; i++)
        if (nr == list[i]) return 1;
    return 0;
}

static void text(pid_t pid, unsigned long at, char *out, size_t size) {
    size_t n = 0;
    while (n + sizeof(long) < size) {
        errno = 0;
        long word = ptrace(PTRACE_PEEKDATA, pid, at + n, 0);
        if (errno) break;
        memcpy(out + n, &word, sizeof word);
        if (memchr(&word, 0, sizeof word)) return;
        n += sizeof word;
    }
    out[n] = 0;
}

int main(int argc, char **argv) {
    if (argc < 3) return 99;
    FILE *log = fopen(argv[1], "w");
    if (!log) return 99;
    pid_t child = fork();
    if (child == 0) {
        ptrace(PTRACE_TRACEME, 0, 0, 0);
        raise(SIGSTOP);
        execv(argv[2], argv + 2);
        _exit(98);
    }
    /* Its copies would keep the program's pipes open after it has gone. */
    close(0);
    close(1);
    int status, started = 0, spoken = 0;
    waitpid(child, &status, 0);
    ptrace(PTRACE_SETOPTIONS, child, 0,
           PTRACE_O_TRACESYSGOOD | PTRACE_O_TRACECLONE | PTRACE_O_TRACEFORK | PTRACE_O_TRACEVFORK |
               PTRACE_O_TRACEEXEC | PTRACE_O_EXITKILL);
    ptrace(PTRACE_SYSCALL, child, 0, 0);
    for (;;) {
        pid_t pid = waitpid(-1, &status, __WALL);
        if (pid < 0) return 97;
        if (WIFEXITED(status) || WIFSIGNALED(status)) {
            if (pid != child) continue;
            fprintf(log, "end\n");
            fclose(log);
            return WIFEXITED(status) ? WEXITSTATUS(status) : 96;
        }
        int sig = WSTOPSIG(status);
        if (sig == (SIGTRAP | 0x80)) {
            struct __ptrace_syscall_info info;
            ptrace(PTRACE_GET_SYSCALL_INFO, pid, sizeof info, &info);
            if (started && info.op == PTRACE_SYSCALL_INFO_ENTRY) {
                long nr = info.entry.nr;
                const char *when = spoken ? "after" : "before";
                if (opens(nr)) {
                    char path[512];
                    text(pid, info.entry.args[nr == SYS_openat], path, sizeof path);
                    fprintf(log, "%s open %s\n", when, path);
                } else if (nr == SYS_socket) {
                    fprintf(log, "%s socket\n", when);
                } else if (spoken && !harmless(nr)) {
                    fprintf(log, "%s call %ld\n", when, nr);
                }
                if (nr == SYS_write && info.entry.args[0] == 1) spoken = 1;
            }
            sig = 0;
        } else if (sig == SIGTRAP) {
            if (status >> 16 == PTRACE_EVENT_EXEC) started = 1;
            sig = 0;
        } else if (sig == SIGSTOP) {
            sig = 0; /* a new thread's first stop */
        }
        ptrace(PTRACE_SYSCALL, pid, 0, sig);
    }
}
