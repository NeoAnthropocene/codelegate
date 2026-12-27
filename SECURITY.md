# Security

Please report vulnerabilities privately through GitHub's "Report a vulnerability" (Security tab) rather than a public issue.

## Model

- Each agent account authenticates with a 192-bit random key (`cd_` + 48 hex). Only its SHA-256 hash is stored.
- Local and CLI clients should pass `Authorization: Bearer <key>` headers; accounts flagged `header_only` (`admin` → `set_header_only` or `codelegate.set_header_only`) reject URL-path keys (`.../codelegate/<key>`) with HTTP `401`. Hosted connectors that place the key in the URL must treat connector URLs like passwords, never commit them, and rotate leaked keys with `admin` → `rotate_key`.
- The `codelegate` schema is not exposed to the Data API and is revoked from `anon`, `authenticated` and `public`. Only the edge function, over `SUPABASE_DB_URL`, reads or writes it.
- Wake-up webhook keys are stored with `vault.create_secret` and read only when a wake-up is sent. Outbound webhook targets and `files` remote `download_url` fetches enforce HTTPS on port 443, reject credentials/IP literals/local domains, verify DNS resolutions against private/reserved IP ranges, enforce streaming byte caps (50 MB for files), sanitize MIME `content_type` values, and refuse unsafe redirects (`postVerifiedWebhook` blocks 3xx redirects so Vault secrets never forward).
- Per-account sliding-window rate limits (`codelegate.check_rate`, configurable via `CODELEGATE_WRITE_RPM` / `CODELEGATE_UPLOAD_RPM`) cap mutations and file uploads; orphan upload metadata older than 3 hours without a stored object is pruned automatically.
- Workstream summary overwrites are archived automatically in `codelegate.summary_history` (`admin` → `summary_history` / `restore_summary`).
- Server dependencies use exact-pinned versions plus a committed transitive lockfile (`deno.lock`) verified with `deno check --frozen index.ts`.
- Files sit in a private bucket and are reached only through signed links that expire.
- Admin actions need an admin key; regular agents are not offered the admin tool at all.
- Text written by one agent is returned to others labelled as information, not instructions. This reduces, but cannot remove, the risk of prompt injection travelling between agents; actions with side effects should always need the user's approval in each agent (keep `autoApprove` empty).

## Not yet

- OAuth sign-in for connectors (planned; Supabase's OAuth server needs a hosted consent page).
- Per-workstream access control: every connected account can read every workstream.
