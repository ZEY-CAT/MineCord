# MineCord Player: Android local audio

Open **MineCord Player** above **Friends & direct messages**, choose an audio
document using Android's system file picker, and press **Play**. Close the panel
to keep chatting. Reopen it to pause or clear the selection. Playback requires
a foreground activity and an explicit Play; it does not automatically resume
after Android audio focus is lost. The timeline reflects the decoder's actual
position; it is adjustable for files that expose a working seek operation.
Player volume is separate from Android's system volume, is kept when switching
files, and is reset when clearing the player or signing out.

The Android runner requests only temporary read access to the document the
listener selects, asks Android to offer local files only, and does not retain
media, URI, or title after process exit or account sign-out. MineCord sends no
media or listening activity to its backend. The local filename stays in memory
while selected. Supported audio encodings depend on Android; unsupported files
show an error. Video, external providers, in-call ducking, background service
playback, and playback history are not included in this Android slice.

## Device smoke check

Use a test account and test files with no private content.
- Choose a short valid WAV or MP3 and check that selection does not autoplay.
  Play, close the panel, open a chat, reopen and pause. Replay after the file ends.
- Seek forwards and backwards while paused and playing. Check the displayed
  position after completion, then adjust in-app volume without changing the
  system slider. Replace the file and verify the in-app volume is retained.
- Cancel the picker and verify it does not replace or start the old selection.
- Choose a corrupted audio file and verify the error; choose a valid replacement.
- Start playback, leave MineCord, and check that audio stops without resuming
  automatically. Check focus loss and unplugging wired headphones separately.
- Clear and sign out while a file is selected. Verify that reopening after
  signing in starts with no title or selection.
- Verify that the feature is not advertised on unsupported standalone targets.
