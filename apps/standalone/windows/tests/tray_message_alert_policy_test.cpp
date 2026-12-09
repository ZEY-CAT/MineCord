#include "../runner/tray_message_alert_policy.h"

using tray_message_alert_policy::CanPost;
static_assert(!CanPost(true, false, false, 1, 0));
static_assert(CanPost(true, true, false, 1, 0));  // Windows minimized
static_assert(CanPost(false, false, false, 1, 0));  // hidden to tray
static_assert(!CanPost(false, false, true, 1, 0));
static_assert(!CanPost(false, false, false, 10999, 1000));
static_assert(CanPost(false, false, false, 11000, 1000));
static_assert(!CanPost(false, false, false, 999, 1000));

int main() {}
