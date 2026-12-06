#ifndef RUNNER_MINECRAFT_PRESENCE_H_
#define RUNNER_MINECRAFT_PRESENCE_H_

#include <flutter/binary_messenger.h>
#include <flutter/encodable_value.h>
#include <flutter/method_channel.h>

namespace minecraft_presence {

// No startup scan, no timer, no I/O to the network, and no observation exposed
// to Dart other than the edition enum from a single explicit request.
class MinecraftPresence final {
 public:
  explicit MinecraftPresence(flutter::BinaryMessenger* messenger);
  ~MinecraftPresence();
  MinecraftPresence(const MinecraftPresence&) = delete;
  MinecraftPresence& operator=(const MinecraftPresence&) = delete;

 private:
  flutter::MethodChannel<flutter::EncodableValue> channel_;
};

}  // namespace minecraft_presence

#endif  // RUNNER_MINECRAFT_PRESENCE_H_
