# Optional Windows preview browser sign-in

No install, startup, or build action changes your Windows protocol associations.
To opt in, extract the full preview ZIP into a folder you control. Open
PowerShell in that folder and run:

```powershell
.\Set-MineCordBrowserSignIn.ps1 -Enable
```

Open or restart **MineCord Preview** to see the browser sign-in choices when
the MineCord server supports them. Keep the preview running while signing in,
choose your provider, and click **Open MineCord** on the browser return page.
A return with no running preview or no active sign-in does not create a new
session. The preview never replaces the older MineCord client's `minecord:`
association.

To opt out, run this from the same folder before moving or deleting it:

```powershell
.\Set-MineCordBrowserSignIn.ps1 -Disable
```

Both commands affect only the current Windows user. If Windows policy blocks
script execution or chooses a different protocol handler, leave its settings
intact and use password sign-in. This is not a production installer or updater.
