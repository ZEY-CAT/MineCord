# Optional Windows preview browser sign-in

Extract the entire preview ZIP, then open `minecord_standalone.exe`.
When the server supports preview sign-in, choose **Continue with Google**,
**Continue with Microsoft**, or another provider on the sign-in screen.
Keep the app open and click **Open MineCord** on the browser return page.

No PowerShell setup is needed to sign in. The first provider choice registers
a Windows return link for this user and this extracted copy only. Opening the
app itself makes no registry changes. The preview won't replace an existing
handler or touch the older MineCord app's `minecord:` association.
Late callbacks with no pending sign-in do not create sessions.

To opt out, run this from the same folder before moving or deleting it:

```powershell
.\Set-MineCordBrowserSignIn.ps1 -Disable
```

The cleanup command only affects the current Windows user. If Windows blocks
registration or an existing handler owns the return link, keep Windows
protections enabled and use the web app or password sign-in. This is not a
production installer or updater.
