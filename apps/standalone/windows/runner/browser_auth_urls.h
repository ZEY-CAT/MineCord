#ifndef RUNNER_BROWSER_AUTH_URLS_H_
#define RUNNER_BROWSER_AUTH_URLS_H_

#include <array>
#include <cstddef>
#include <string_view>

namespace browser_auth {

inline constexpr char kActivationFlag[] = "--browser-auth-return";
inline constexpr wchar_t kWindowTitle[] = L"MineCord Preview";

inline bool IsToken(std::string_view value) {
  if (value.size() != 43) return false;
  for (const char c : value) {
    if (!(c >= 'A' && c <= 'Z') && !(c >= 'a' && c <= 'z') &&
        !(c >= '0' && c <= '9') && c != '_' && c != '-') {
      return false;
    }
  }
  return true;
}

inline bool IsError(std::string_view value) {
  if (value.empty() || value.size() > 48) return false;
  for (const char c : value) {
    if (!(c >= 'a' && c <= 'z') && c != '_') return false;
  }
  return true;
}

template <std::size_t N>
inline bool ParseExactQuery(std::string_view query,
                            const std::array<std::string_view, N>& keys,
                            std::array<std::string_view, N>* values) {
  // Do not use a URL rewriter or percent-decoder: MineCord only sends literal
  // ASCII field names and base64url tokens. Reject extras and duplicates.
  for (std::size_t field = 0; field < N; ++field) {
    const auto end = query.find('&');
    if ((end == std::string_view::npos) != (field + 1 == N)) return false;
    const auto item = query.substr(0, end);
    const auto equals = item.find('=');
    if (equals == std::string_view::npos || equals + 1 == item.size())
      return false;
    std::size_t index = 0;
    while (index < N && keys[index] != item.substr(0, equals)) ++index;
    if (index == N || !(*values)[index].empty()) return false;
    (*values)[index] = item.substr(equals + 1);
    if (end != std::string_view::npos) query.remove_prefix(end + 1);
  }
  return true;
}

inline bool IsBrowserStart(std::string_view url) {
  constexpr std::string_view origin = "https://minecord-8vg2.onrender.com/auth/";
  if (url.size() > 2048 || url.substr(0, origin.size()) != origin) return false;
  const auto delim = url.find('?', origin.size());
  if (delim == std::string_view::npos) return false;
  const auto provider = url.substr(origin.size(), delim - origin.size());
  if (provider != "google" && provider != "microsoft" && provider != "github")
    return false;
  constexpr std::array<std::string_view, 4> keys = {
      "native", "native_client", "client_state", "code_challenge"};
  std::array<std::string_view, 4> values{};
  return ParseExactQuery(url.substr(delim + 1), keys, &values) &&
         values[0] == "1" && values[1] == "standalone" &&
         IsToken(values[2]) && IsToken(values[3]);
}

inline bool IsMinecraftLink(std::string_view url) {
  constexpr std::string_view prefix =
      "https://minecord-8vg2.onrender.com/auth/minecraft/native-link?ticket=";
  return url.substr(0, prefix.size()) == prefix &&
         IsToken(url.substr(prefix.size()));
}

inline bool IsBrowserReturn(std::string_view url) {
  constexpr std::string_view origin = "com.onrender.minecord-8vg2://oauth/";
  if (url.size() > 2048 || url.substr(0, origin.size()) != origin) return false;
  const auto delim = url.find('?', origin.size());
  if (delim == std::string_view::npos) return false;
  const auto path = url.substr(origin.size(), delim - origin.size());
  if (path != "complete" && path != "error") return false;
  const std::array<std::string_view, 2> keys = {
      "state", path == "complete" ? "code" : "error"};
  std::array<std::string_view, 2> values{};
  return ParseExactQuery(url.substr(delim + 1), keys, &values) &&
         IsToken(values[0]) &&
         (path == "complete" ? IsToken(values[1]) : IsError(values[1]));
}

}  // namespace browser_auth

#endif  // RUNNER_BROWSER_AUTH_URLS_H_
