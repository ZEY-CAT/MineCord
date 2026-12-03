# MineCord channel bots

A user who can manage a server can open **Developer Bots**, select one text
channel and create a bot. Copy the token when it is shown. MineCord stores
only its digest; Rotation replaces the old token and Revoke disables it.

A bot can post a plain-text message only in the assigned channel:

```http
POST /api/bot/messages
Authorization: Bearer YOUR_BOT_TOKEN
Content-Type: application/json

{"serverId":"your-server-id","channelId":"your-channel-id","text":"Build complete"}
```

The post is labeled as a bot, not as the account owner. This first version
cannot read messages, send DMs, add members, manage servers, or use a human
session. If the bot's owner loses permission to manage the server, the token
cannot post. Do not put tokens in source code, shared chat, or URL parameters.

This is separate from signing into other applications with MineCord. That
would need registered apps, verified redirect addresses and a user approval
screen; bot credentials cannot be used for sign-in.
