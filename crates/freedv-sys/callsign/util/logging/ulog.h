// Nexus's own file, not FreeDV's. `rade_text.cpp` includes a header of this name for its two log
// calls. Nexus wants neither: they print the decoded call and bit counts. The arguments are not
// evaluated, and none of upstream's has a side effect.
#ifndef NEXUS_RADE_TEXT_NO_LOG
#define NEXUS_RADE_TEXT_NO_LOG

#define log_debug(...) static_cast<void>(0)
#define log_info(...) static_cast<void>(0)

#endif
