# Private Nitro free-claim list

Copy [the empty template](../config/examples/nitro-free.example.json) to
`%LOCALAPPDATA%\MineCord\OwnerConfig\nitro-free.json`. Add the exact MineCord
usernames of existing accounts between the brackets, not display names or email
addresses. Use quoted names separated by commas, with no trailing comma. An
empty list gives nobody a free offer.

Example:

```json
{
  "usernames": ["ExampleFriend", "OtherFriend"]
}
```

Set `MINECORD_NITRO_FREE_FILE` to the absolute path of the private file on the
server. Do not put the real list in the repository or public assets. A local
file does not change the hosted app; it needs a separately configured private
file on the host. Updates can take up to three seconds to appear on the server.

After onboarding and once the owner has created the Nitro server, listed
accounts can claim permanent Nitro in the Shop at no cost, with no paid rebate.
Removing a username blocks a future claim, not an already-granted membership.
The separate trusted-contacts configuration still controls extra DM access and
whether Nitro members can ping the owner. Use only usernames of accounts you
have verified: the offer follows the current username until claimed.
