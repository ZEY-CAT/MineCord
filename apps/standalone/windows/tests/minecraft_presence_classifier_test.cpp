#include "../runner/minecraft_presence_classifier.h"

#include <cassert>
#include <string>
#include <string_view>

using minecraft_presence::Edition;
using minecraft_presence::IsOfficialBedrock;
using minecraft_presence::IsOfficialJavaRuntime;
using minecraft_presence::PickEdition;
using minecraft_presence::WindowCandidate;

int main() {
  assert(PickEdition(true, true, false) == Edition::kJava);
  assert(PickEdition(true, false, true) == Edition::kBedrock);
  assert(PickEdition(true, true, true) == Edition::kNone);
  assert(PickEdition(true, false, false) == Edition::kNone);
  assert(PickEdition(false, true, false) == Edition::kNone);
  assert(WindowCandidate(L"GLFW30", L"Minecraft 1.21.4") == Edition::kJava);
  assert(WindowCandidate(L"LWJGL", L"Minecraft 1.8.9") == Edition::kJava);
  assert(WindowCandidate(L"GLFW30", L"Minecraft 26.1 - Singleplayer") == Edition::kJava);
  assert(WindowCandidate(L"GLFW30", L"Minecraft 1.21.4 - Multiplayer (LAN)") == Edition::kJava);
  assert(WindowCandidate(L"GLFW30", L"Minecraft 1.21.4 - Multiplayer (3rd-party Server)") == Edition::kJava);
  assert(WindowCandidate(L"Chrome_WidgetWin_1", L"Minecraft 1.21.4") == Edition::kNone);
  assert(WindowCandidate(L"GLFW30", L"Minecraft Launcher") == Edition::kNone);
  assert(WindowCandidate(L"GLFW30", L"Minecraft* 1.21.4") == Edition::kNone);
  assert(WindowCandidate(L"GLFW30", L"Minecraft 1.21.4 - Server Details") == Edition::kNone);
  assert(WindowCandidate(L"GLFW30", L"Minecraft 1.21.4.5.6") == Edition::kNone);
  assert(WindowCandidate(L"GLFW30", L"Minecraft 1.") == Edition::kNone);
  assert(WindowCandidate(L"GLFW30", L"Minecraft 1..21") == Edition::kNone);
  assert(WindowCandidate(L"GLFW30", L"Minecraft 1") == Edition::kNone);
  assert(WindowCandidate(L"GLFW30", L"Minecraft 1234.1") == Edition::kNone);
  assert(WindowCandidate(L"GLFW30", L"Minecraft 26.4-pre1") == Edition::kNone);
  assert(WindowCandidate(L"", L"Minecraft") == Edition::kNone);
  assert(WindowCandidate(L"ApplicationFrameWindow", L"Minecraft") == Edition::kNone);
  assert(WindowCandidate(L"GameWindow", L"Minecraft for Windows") == Edition::kBedrock);
  assert(WindowCandidate(L"GameWindow", L"Minecraft Preview") == Edition::kNone);

  const std::wstring root = L"C:\\Program Files (x86)\\Minecraft Launcher\\runtime\\";
  const std::wstring good = L"java-runtime-delta\\windows-x64\\java-runtime-delta\\bin\\javaw.exe";
  assert(IsOfficialJavaRuntime(root + good, root));
  assert(IsOfficialJavaRuntime(
      L"C:\\PROGRAM FILES (X86)\\MINECRAFT LAUNCHER\\RUNTIME\\JAVA-RUNTIME-DELTA\\WINDOWS-X64\\JAVA-RUNTIME-DELTA\\BIN\\JAVAW.EXE", root));
  assert(!IsOfficialJavaRuntime(root + good + L".tmp", root));
  assert(!IsOfficialJavaRuntime(L"C:\\Users\\Fake\\AppData\\javaw.exe", root));
  assert(!IsOfficialJavaRuntime(L"C:\\Program Files (x86)\\Minecraft LauncherX\\runtime\\" + good, root));
  assert(!IsOfficialJavaRuntime(root + L"..\\" + good, root));
  assert(!IsOfficialJavaRuntime(root + L"java-runtime-delta\\windows-x64\\java-runtime-beta\\bin\\javaw.exe", root));
  assert(!IsOfficialJavaRuntime(root + L"java-runtime-\\windows-x64\\java-runtime-\\bin\\javaw.exe", root));
  assert(!IsOfficialJavaRuntime(root + L"java-runtime-delta\\linux\\java-runtime-delta\\bin\\javaw.exe", root));
  assert(!IsOfficialJavaRuntime(root + good, L""));
  assert(!IsOfficialJavaRuntime(root + good, root.substr(0, root.size() - 1)));

  const std::wstring image = L"C:\\Program Files\\WindowsApps\\Microsoft.MinecraftUWP_1.26.4201.0_x64__8wekyb3d8bbwe\\Minecraft.Windows.exe";
  assert(IsOfficialBedrock(image, L"Microsoft.MinecraftUWP_8wekyb3d8bbwe"));
  assert(!IsOfficialBedrock(image, L""));
  assert(!IsOfficialBedrock(image, L"Microsoft.MinecraftWindowsBeta_8wekyb3d8bbwe"));
  assert(!IsOfficialBedrock(image + L".old", L"Microsoft.MinecraftUWP_8wekyb3d8bbwe"));
  assert(!IsOfficialBedrock(L"ApplicationFrameHost.exe", L"Microsoft.MinecraftUWP_8wekyb3d8bbwe"));
}
