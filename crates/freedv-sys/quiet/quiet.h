/* Nexus's own file, not FreeDV's. It is read before each of rade_c's sources, which stay as
   upstream published them.

   rade_open() prints two lines, 107 bytes, on stderr each time, with RADE_VERBOSE_0 too. The program
   that uses it opens a modem for every over and every change of frequency, so a pipe that nobody
   reads would fill and hold it up. Everything rade_c prints goes through fprintf(stderr, ...). The
   arguments are not evaluated, and none of upstream's has a side effect. When rade_open() fails it
   still returns NULL. */
#ifndef NEXUS_RADE_QUIET
#define NEXUS_RADE_QUIET

#include <stdio.h>
#define fprintf(...) ((void)0)

#endif
