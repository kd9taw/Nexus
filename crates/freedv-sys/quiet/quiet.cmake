# Nexus's own file, not FreeDV's. rade_c's CMake reads it after its project() line, because build.rs
# names it in CMAKE_PROJECT_rade_c_INCLUDE. It holds for rade_c's sources only: Opus is built by its
# own configure and make.
add_compile_options(-include "${CMAKE_CURRENT_LIST_DIR}/quiet.h")
