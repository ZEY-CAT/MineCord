# MineCord console navigation preview

This is a local HTML/CSS/JavaScript reference implementation for controller navigation, not a native console package. It does not access a MineCord account, use console SDKs, read console activity, or include any launcher or pairing controls. Every person and message is fixture data.

From the repository root, run `python3 -m http.server 8080 --bind 127.0.0.1` and open `http://127.0.0.1:8080/prototypes/console/`. This server is for local testing only. Do not expose a source checkout publicly.

- Use left/right on the section tabs. Down or A opens the selected directory. Up/down moves among rows. A opens a read-only conversation and B returns focus to the same row. Keyboard arrows, Enter/Space, Escape and ordinary Tab also work.
- When the browser exposes a compatible gamepad, a D-pad or left stick navigates. Disconnecting or hiding the page stops polling; the controller must return to neutral after reconnect. Holding a direction repeats at a bounded rate; holding A/B never repeats.
- Run `node --test tests/console-navigation-preview.test.js`. This tests the public navigation contract and executes the entry-point script against a minimal DOM harness. It does not verify browser gamepad support or physical console behavior.

Native clients can reimplement the controller contract in their own toolkit: use a section index and row index, then switch between `tabs`, `directory` and `thread` panes. Translate platform inputs into the documented navigation actions. Never assume a console SDK exposes the browser Gamepad API.

This preview shares no production data or credentials. Microsoft, Sony, and Nintendo platform access, platform account links, notifications, protected SDKs, hardware tests, and store approval stay separate.
