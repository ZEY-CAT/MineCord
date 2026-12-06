#include "../runner/browser_auth_urls.h"

#include <cassert>
#include <string>

int main() {
  using browser_auth::IsBrowserReturn;
  using browser_auth::IsBrowserStart;
  const std::string state(43, 'S');
  const std::string challenge(42, 'C');
  const std::string code(43, 'Z');
  const auto params = "?native=1&native_client=standalone&client_state=" +
                      state + "&code_challenge=" + challenge + "-";
  const std::string origin = "https://minecord-8vg2.onrender.com/auth/";
  for (const auto provider : {"google", "microsoft", "github"}) {
    assert(IsBrowserStart(origin + provider + params));
  }
  assert(IsBrowserStart(origin + "google?client_state=" + state +
                        "&native_client=standalone&code_challenge=" + code +
                        "&native=1"));
  assert(!IsBrowserStart(origin + "twitter" + params));
  assert(!IsBrowserStart("https://minecord-8vg2.onrender.com.evil/auth/google" +
                         params));
  assert(!IsBrowserStart("http://minecord-8vg2.onrender.com/auth/google" +
                         params));
  assert(!IsBrowserStart("https://minecord-8vg2.onrender.com:443/auth/google" +
                         params));
  assert(!IsBrowserStart("https://user@minecord-8vg2.onrender.com/auth/google" +
                         params));
  assert(!IsBrowserStart(origin + "google" + params + "&native=1"));
  assert(!IsBrowserStart(origin + "google" + params + "#test"));
  assert(!IsBrowserStart(origin + "%67oogle" + params));
  assert(!IsBrowserStart(origin + "google?native=1&native_client=legacy&client_state=" +
                         state + "&code_challenge=" + code));
  assert(!IsBrowserStart(origin + "google?native=1&native_client=standalone&native=1&code_challenge=" +
                         code));

  const std::string callback = "com.onrender.minecord-8vg2://oauth/";
  assert(IsBrowserReturn(callback + "complete?state=" + state + "&code=" + code));
  assert(IsBrowserReturn(callback + "complete?code=" + code + "&state=" + state));
  assert(IsBrowserReturn(callback + "error?state=" + state + "&error=cancelled"));
  assert(!IsBrowserReturn("minecord://oauth/complete?state=" + state + "&code=" + code));
  assert(!IsBrowserReturn(callback + "error?state=" + state + "&error=<html>"));
  assert(!IsBrowserReturn(callback + "error?state=" + state + "&error=cancelled&code=" + code));
  assert(!IsBrowserReturn(callback + "complete?state=" + state + "&code=" + code + "&"));
  assert(!IsBrowserReturn(callback + "wrong?state=" + state + "&code=" + code));
  assert(!IsBrowserReturn(callback + "complete?state=%53" + state.substr(1) + "&code=" + code));
  assert(!IsBrowserReturn(callback + "complete?state=" + state + "&code=" + code + "#fragment"));
  assert(!IsBrowserReturn(callback + "complete?state=" + state + "&code=" + code + std::string(1, '\0')));
}
