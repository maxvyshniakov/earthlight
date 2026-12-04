# eMudhra TLS gate

Run `bun run security:tls` explicitly before network installs or credentialed
operations. This dependency-free live check uses the actual Bun runtime's
`fetch` and `https` clients: a valid npm registry control must succeed and all
12 incident fixtures must fail with a trust-chain rejection. DNS errors,
timeouts and other certificate errors fail closed. Source:
<https://emudhra.we-have-a-problem.com/>.

Bun 1.3.14 accepted the compromised chains, and `SSL_CERT_FILE` and `--cafile`
did not remediate all 12 fixtures. Bun fixed its root store upstream
([oven-sh/bun#46159](https://github.com/oven-sh/bun/pull/46159)); stable 1.4.4
and later pass the gate, and the project now uses 1.4.5. The gate detects unsafe
trust; it does not repair Bun or establish package-manager TLS behavior. Normal
local verification/build commands remain independent of this online check.

After each Bun update, run the check again in each actual execution
environment. Node, package-manager native paths, Git/SSH, downloaded actions,
containers and Cloudflare remote builds have independent trust boundaries and
need their own verification. Existing installed dependencies do not imply that
future downloads are protected. Do not disable certificate verification or
claim that a root-bundle environment variable fixes the pinned Bun runtime.

The consumer-delivery workflow checks Bun before dependency installation and
before the private consumer checkout. Asset publication and deployment package
commands also run the gate first. Direct script invocation can bypass it.

GitHub checkout/setup actions run before repository gates; protecting those
requires runner-level remediation. The Bun gate does not attest Node trust.

## Updating Bun

Vet a new Bun the way the personal site repository's `docs/bun.md` describes:
run `security:tls` with the new binary before it touches the network, then move
`.bun-version`, `package.json` (`engines`, `packageManager`) and the Workers
Builds trigger's `BUN_VERSION` together.
