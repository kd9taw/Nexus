// Nexus's own file, not FreeDV's. `rade_text.cpp` includes a header of this name for the lock it
// puts around its short copies: the text to send, the receive callback, and the last text sent.
//
// This one does not spin: it is the standard mutex under the name upstream calls. A thread that
// finds it held may sleep until the copy is done, so do not call `rade_text_*` from a sound
// card's callback; call it from the thread that runs the modem.
#ifndef NEXUS_RADE_TEXT_LOCK
#define NEXUS_RADE_TEXT_LOCK

#include <mutex>

using audio_spin_mutex = std::mutex;

#endif
