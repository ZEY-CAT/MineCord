# Backend state-write benchmark

A full state write used to scan the current user list once for every wallet,
inventory row group, and commerce receipt. Its CPU cost grew with both the
number of users and the number of commerce rows. Membership now uses one
transaction-local account-ID set. The database schema, full-state snapshot,
normalized rows and all durable commit rules are unchanged.

Use the following on Node.js 24 with separate baseline and candidate
checkouts. The benchmark creates a throwaway SQLite file outside the repository,
warms up three commits, times the requested writes, and verifies the projected
row counts. It doesn't use the running server, production configuration, data
or credentials.

```sh
node scripts/benchmark-database-projection.js /path/to/baseline 1000 12
node scripts/benchmark-database-projection.js /path/to/candidate 1000 12
```

The fixture uses eight receipts, a wallet and an inventory item per account.
Repeat in reverse order to check for runtime and filesystem variance. At tiny
account counts expect no meaningful difference. A large fixture isolates the
algorithm's scaling, not MineCord's real user count or network latency.

Message sends already use a narrower transaction for their normalized rows
and acknowledge only after commit. They still serialize the whole app state
snapshot, and on Postgres check the previous snapshot before writing. This
optimization neither changes nor measures that fast path. The Postgres
adapter and hosted database were not benchmarked.
