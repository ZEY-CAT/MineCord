#ifndef RUNNER_BROWSER_AUTH_H_
#define RUNNER_BROWSER_AUTH_H_

#include <flutter/binary_messenger.h>
#include <flutter/encodable_value.h>
#include <flutter/method_channel.h>
#include <windows.h>

#include <string_view>

namespace browser_auth {

// Called before Flutter initialization. The helper process always exits;
// invalid or cold callbacks never launch a sign-in window.
bool ForwardActivation(std::string_view url);
bool IsRegisteredForThisExecutable();

class BrowserAuth final {
 public:
  BrowserAuth(flutter::BinaryMessenger* messenger, HWND owner);
  ~BrowserAuth();
  BrowserAuth(const BrowserAuth&) = delete;
  BrowserAuth& operator=(const BrowserAuth&) = delete;

  bool HandleCopyData(const COPYDATASTRUCT* data);

 private:
  HWND owner_;
  flutter::MethodChannel<flutter::EncodableValue> channel_;
};

}  // namespace browser_auth

#endif  // RUNNER_BROWSER_AUTH_H_
