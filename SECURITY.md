# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| `0.1.x` | Yes |

## Security Architecture Notes

`@adamblansett/drift-sync-conflict-bench` is a zero-dependency, offline simulation library and CLI tool. It does not open network sockets, read external configuration files, execute child processes, or persist telemetry.

## Reporting a Vulnerability

If you discover a security issue (for example, prototype pollution, unsafe CLI argument handling, or build/packaging integrity concerns), please report it privately rather than opening a public issue:

- **GitHub Security Advisories:** Use the **Security -> Advisories -> Report a vulnerability** workflow on [`adamblansett/drift-sync-conflict-bench`](https://github.com/adamblansett/drift-sync-conflict-bench/security).
- Please include reproduction steps, affected version, and expected vs. actual behavior.

We will acknowledge reports promptly and coordinate a fix before public disclosure.
