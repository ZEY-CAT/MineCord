#ifndef RUNNER_MINECRAFT_PRESENCE_CLASSIFIER_H_
#define RUNNER_MINECRAFT_PRESENCE_CLASSIFIER_H_

#include <cstddef>
#include <string_view>

namespace minecraft_presence {

enum class Edition { kNone, kJava, kBedrock };

inline Edition PickEdition(bool completed, bool java, bool bedrock) {
  // Do not guess if both are running, or the scan did not complete.
  if (!completed || java == bedrock) return Edition::kNone;
  return java ? Edition::kJava : Edition::kBedrock;
}

inline wchar_t LowerAscii(wchar_t c) {
  return c >= L'A' && c <= L'Z' ? static_cast<wchar_t>(c + (L'a' - L'A')) : c;
}

inline bool EqualFold(std::wstring_view lhs, std::wstring_view rhs) {
  if (lhs.size() != rhs.size()) return false;
  for (std::size_t i = 0; i < lhs.size(); ++i) {
    if (LowerAscii(lhs[i]) != LowerAscii(rhs[i])) return false;
  }
  return true;
}

inline bool StartsFold(std::wstring_view value, std::wstring_view prefix) {
  return EqualFold(value.substr(0, prefix.size()), prefix);
}

inline bool IsDigits(wchar_t c) {
  return c >= L'0' && c <= L'9';
}

inline bool IsVanillaJavaTitle(std::wstring_view title) {
  constexpr std::wstring_view prefix = L"Minecraft ";
  if (!StartsFold(title, prefix) || title.size() > 128) return false;
  title.remove_prefix(prefix.size());
  std::size_t i = 0;
  std::size_t segments = 0;
  while (i < title.size()) {
    const auto start = i;
    while (i < title.size() && IsDigits(title[i])) ++i;
    if (i == start || i - start > 3 || ++segments > 4) return false;
    if (i == title.size() || title[i] != L'.') break;
    if (++i == title.size()) return false;
  }
  if (segments < 2) return false;
  const auto mode = title.substr(i);
  return mode.empty() || EqualFold(mode, L" - Singleplayer") ||
         EqualFold(mode, L" - Multiplayer (LAN)") ||
         EqualFold(mode, L" - Multiplayer (3rd-party Server)") ||
         EqualFold(mode, L" - Multiplayer (Realms)");
}

inline Edition WindowCandidate(std::wstring_view window_class,
                               std::wstring_view title) {
  if (window_class.empty()) return Edition::kNone;
  if ((EqualFold(window_class, L"GLFW30") || EqualFold(window_class, L"LWJGL")) &&
      IsVanillaJavaTitle(title)) {
    return Edition::kJava;
  }
  // Bedrock's GDK class is not a stable application identifier. Require
  // Windows package identity for the process, and ignore the UWP frame host.
  if (!EqualFold(window_class, L"ApplicationFrameWindow") &&
      (EqualFold(title, L"Minecraft") || EqualFold(title, L"Minecraft for Windows"))) {
    return Edition::kBedrock;
  }
  return Edition::kNone;
}

inline bool IsOfficialJavaRuntime(std::wstring_view image,
                                  std::wstring_view runtime_root) {
  // |runtime_root| is resolved from Known Folders and ends at "runtime\".
  if (runtime_root.empty() || runtime_root.back() != L'\\' ||
      !StartsFold(image, runtime_root)) {
    return false;
  }
  image.remove_prefix(runtime_root.size());
  const auto slash = image.find(L'\\');
  if (slash == std::wstring_view::npos || slash > 48) return false;
  const auto runtime = image.substr(0, slash);
  constexpr std::wstring_view runtime_prefix = L"java-runtime-";
  if (StartsFold(runtime, runtime_prefix)) {
    const auto component = runtime.substr(runtime_prefix.size());
    if (component.empty()) return false;
    for (const auto c : component) {
      if (!(LowerAscii(c) >= L'a' && LowerAscii(c) <= L'z') &&
          !IsDigits(c) && c != L'-') return false;
    }
  } else if (!EqualFold(runtime, L"jre-legacy")) {
    return false;
  }
  image.remove_prefix(slash + 1);
  const auto arch_end = image.find(L'\\');
  if (arch_end == std::wstring_view::npos) return false;
  const auto architecture = image.substr(0, arch_end);
  if (!EqualFold(architecture, L"windows-x64") &&
      !EqualFold(architecture, L"windows-x86") &&
      !EqualFold(architecture, L"windows-arm64")) {
    return false;
  }
  image.remove_prefix(arch_end + 1);
  if (image.size() <= runtime.size() ||
      !EqualFold(image.substr(0, runtime.size()), runtime)) {
    return false;
  }
  image.remove_prefix(runtime.size());
  return EqualFold(image, L"\\bin\\javaw.exe");
}

inline bool IsOfficialBedrock(std::wstring_view image,
                               std::wstring_view package_family) {
  const auto slash = image.rfind(L'\\');
  return slash != std::wstring_view::npos &&
         EqualFold(image.substr(slash + 1), L"Minecraft.Windows.exe") &&
         EqualFold(package_family, L"Microsoft.MinecraftUWP_8wekyb3d8bbwe");
}

}  // namespace minecraft_presence

#endif  // RUNNER_MINECRAFT_PRESENCE_CLASSIFIER_H_
