# Legacy private-data exposure response

The metadata audit found the legacy path in public `main` and two commits affecting it in locally known history. The deployed branch and candidate tree exclude it. The audit did not inspect the file, and the affected records and duration of access are unknown. Keep incident records and any details about impacted users outside the repository.

1. The repository owner should inventory public branches, tags, forks, pull requests, cached views and older build artifacts. Confirm backups exist in the authorized private location. Ask GitHub Support about restricting access to affected views and references. Public clones and forks may still contain copies.
2. Revoke and rotate any credentials with independent reason to suspect exposure. Identify service credentials by their owner and scope without inspecting the legacy file. For Render, Supabase, OAuth, Metered, and GitHub credentials, install and verify a replacement in the existing service when the provider allows overlap, then revoke the old credential. Prioritize immediately revocable high-risk tokens. Confirm any database credential change preserves strict TLS and uses the existing database.
3. If session or password data may have been exposed, have the account owner decide on a managed session revocation, password reset, and any required user notification. Preserve account records, messages, and the private rollback copy.
4. After owner review, remove the legacy path from the public default branch tip with an ordinary reviewed commit. This reduces exposure at the branch tip and leaves historical references intact. A coordinated rewrite, support escalation and fork cleanup require a separate owner decision. Do not force-push under this task.
5. Before approving a public release, verify the intended source tree and release artifacts exclude private runtime data, added secrets, database backups and signing materials. Keep the current release on hold while exposure is unresolved.

[GitHub guidance on sensitive data removal](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository)
