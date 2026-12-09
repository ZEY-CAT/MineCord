#ifndef RUNNER_TRAY_MESSAGE_ALERT_POLICY_H_
#define RUNNER_TRAY_MESSAGE_ALERT_POLICY_H_

#include <cstdint>

namespace tray_message_alert_policy {

constexpr std::uint64_t kMinimumIntervalMs = 10000;

constexpr bool CanPost(bool window_visible, bool window_minimized,
                       bool quitting, std::uint64_t now_ms,
                       std::uint64_t last_posted_ms) {
  if (quitting || (window_visible && !window_minimized)) return false;
  return last_posted_ms == 0 ||
         (now_ms >= last_posted_ms &&
          now_ms - last_posted_ms >= kMinimumIntervalMs);
}

}  // namespace tray_message_alert_policy
#endif  // RUNNER_TRAY_MESSAGE_ALERT_POLICY_H_
