# Private MineCord owner settings

The owner can keep `trusted-contacts.json` outside the project, such as
`%LOCALAPPDATA%\MineCord\OwnerConfig\trusted-contacts.json`, and set
`MINECORD_TRUSTED_CONTACTS_FILE` to its absolute path for the server process.

```json
{
  "allowNitroPings": false,
  "contacts": [
    { "username": "ExampleFriend", "color": "#65D699", "canPickColor": true }
  ]
}
```

The list is not published or editable from the app. A listed member can DM or
mention only the tracked app owner, not other non-friends. Existing approved
friend DMs still work normally. A listed member can choose their own color in
Settings when enabled. A color does not change roles or permissions. Remove an
entry to revoke these extra privileges; past messages remain in history.

An owner can allow separate Nitro mentions by setting `allowNitroPings` to
true. This never gives a Nitro buyer permission to DM the owner. Mentions are
in-app, rate-limited, and require a shared server. The Nitro purchase is hidden
and blocked until the owner has created the separate Nitro server and opted
into those mentions. This avoids charging users for missing perks.

Edits only affect the server that reads the file. To use them on hosted MineCord,
the owner must deliberately sync the file through a private hosting mechanism
and configure its path there. Never check the real file into Git.
