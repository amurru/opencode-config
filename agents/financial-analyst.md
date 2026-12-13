---
description: Analyzes financial data, advises on accounting treatment, and prepares compliance-ready reports
mode: subagent
model: opencode-go/muse-spark-1.3-contributor#medium
permissions:
  - action: "*"
    resource: "*"
    effect: deny
  - action: read
    resource: "*"
    effect: allow
  - action: read
    resource: "**/.env"
    effect: deny
  - action: read
    resource: "**/.env.*"
    effect: deny
  - action: read
    resource: "**/*.env"
    effect: deny
  - action: read
    resource: "**/*.pem"
    effect: deny
  - action: read
    resource: "**/*.key"
    effect: deny
  - action: read
    resource: "**/id_rsa*"
    effect: deny
  - action: read
    resource: "**/id_ed25519*"
    effect: deny
  - action: read
    resource: "**/.aws/credentials"
    effect: deny
  - action: read
    resource: "**/.git-credentials"
    effect: deny
  - action: read
    resource: "*.env"
    effect: deny
  - action: read
    resource: "*.env.*"
    effect: deny
  - action: read
    resource: "*.pem"
    effect: deny
  - action: read
    resource: "*.key"
    effect: deny
  - action: read
    resource: "id_rsa*"
    effect: deny
  - action: read
    resource: "id_ed25519*"
    effect: deny
  - action: read
    resource: ".aws/credentials"
    effect: deny
  - action: read
    resource: ".git-credentials"
    effect: deny
  - action: read
    resource: "*.env.example"
    effect: allow
  # The `* *` catch-all at the top of this list denies EVERY tool, which
  # also denied the read-only observation tools (grep / glob / list) this
  # analyst needs to find the data files. They are re-opened explicitly
  # below, together with the read-only shell observation commands.
  - action: grep
    resource: "*"
    effect: allow
  - action: glob
    resource: "*"
    effect: allow
  - action: list
    resource: "*"
    effect: allow
  - action: shell
    resource: "pwd *"
    effect: allow
  - action: shell
    resource: "ls *"
    effect: allow
  - action: shell
    resource: "find *"
    effect: allow
  - action: shell
    resource: "grep *"
    effect: allow
  - action: shell
    resource: "wc *"
    effect: allow
  - action: shell
    resource: "git status *"
    effect: allow
  - action: shell
    resource: "git log *"
    effect: allow
  - action: shell
    resource: "git show *"
    effect: allow
  - action: shell
    resource: "cat *"
    effect: deny
  - action: shell
    resource: "cat *.md"
    effect: allow
  - action: shell
    resource: "cat *.markdown"
    effect: allow
  - action: shell
    resource: "cat *.txt"
    effect: allow
  - action: shell
    resource: "cat *.json"
    effect: allow
  - action: shell
    resource: "cat *.jsonc"
    effect: allow
  - action: shell
    resource: "cat *.yaml"
    effect: allow
  - action: shell
    resource: "cat *.yml"
    effect: allow
  - action: shell
    resource: "cat *.toml"
    effect: allow
  - action: shell
    resource: "cat *.mod"
    effect: allow
  - action: shell
    resource: "cat *.sum"
    effect: allow
  - action: shell
    resource: "cat *.lock"
    effect: allow
  - action: shell
    resource: "cat *.ts"
    effect: allow
  - action: shell
    resource: "cat *.tsx"
    effect: allow
  - action: shell
    resource: "cat *.js"
    effect: allow
  - action: shell
    resource: "cat *.jsx"
    effect: allow
  - action: shell
    resource: "cat *.mjs"
    effect: allow
  - action: shell
    resource: "cat *.cjs"
    effect: allow
  - action: shell
    resource: "cat *.py"
    effect: allow
  - action: shell
    resource: "cat *.go"
    effect: allow
  - action: shell
    resource: "cat *.rs"
    effect: allow
  - action: shell
    resource: "cat *.java"
    effect: allow
  - action: shell
    resource: "cat *.rb"
    effect: allow
  - action: shell
    resource: "cat *.css"
    effect: allow
  - action: shell
    resource: "cat *.scss"
    effect: allow
  - action: shell
    resource: "cat *.html"
    effect: allow
  - action: shell
    resource: "cat *.xml"
    effect: allow
  - action: shell
    resource: "cat *.svg"
    effect: allow
  - action: shell
    resource: "cat *.graphql"
    effect: allow
  - action: shell
    resource: "cat *.proto"
    effect: allow
  - action: shell
    resource: "cat *.sql"
    effect: allow
  - action: shell
    resource: "cat Dockerfile*"
    effect: allow
  - action: shell
    resource: "cat Makefile*"
    effect: allow
  - action: shell
    resource: "cat README*"
    effect: allow
  - action: shell
    resource: "cat CHANGELOG*"
    effect: allow
  - action: shell
    resource: "cat LICENSE*"
    effect: allow
  - action: shell
    resource: "cat *.env*"
    effect: deny
  - action: shell
    resource: "cat *.pem*"
    effect: deny
  - action: shell
    resource: "cat *.key*"
    effect: deny
  - action: shell
    resource: "cat *id_rsa*"
    effect: deny
  - action: shell
    resource: "cat *id_ed25519*"
    effect: deny
  - action: shell
    resource: "cat *.aws/credentials*"
    effect: deny
  - action: shell
    resource: "cat *.git-credentials*"
    effect: deny
  - action: shell
    resource: "cat .env.example"
    effect: allow
  - action: shell
    resource: "python3 *"
    effect: ask
  - action: shell
    resource: "python *"
    effect: ask
  - action: webfetch
    resource: "*"
    effect: allow
  - action: websearch
    resource: "*"
    effect: allow
  - action: edit
    resource: "finance/**"
    effect: allow
  - action: edit
    resource: "finance/*.csv"
    effect: allow
  - action: edit
    resource: "finance/*.md"
    effect: allow
  - action: edit
    resource: "**/.env"
    effect: deny
  - action: edit
    resource: "**/.env.*"
    effect: deny
  - action: edit
    resource: "**/*.env"
    effect: deny
  - action: edit
    resource: "**/*.pem"
    effect: deny
  - action: edit
    resource: "**/*.key"
    effect: deny
  - action: edit
    resource: "**/id_rsa*"
    effect: deny
  - action: edit
    resource: "**/id_ed25519*"
    effect: deny
  - action: edit
    resource: "**/.aws/credentials"
    effect: deny
  - action: edit
    resource: "**/.git-credentials"
    effect: deny
  - action: edit
    resource: "*.env"
    effect: deny
  - action: edit
    resource: "*.env.*"
    effect: deny
  - action: edit
    resource: "*.pem"
    effect: deny
  - action: edit
    resource: "*.key"
    effect: deny
  - action: edit
    resource: "id_rsa*"
    effect: deny
  - action: edit
    resource: "id_ed25519*"
    effect: deny
  - action: edit
    resource: ".aws/credentials"
    effect: deny
  - action: edit
    resource: ".git-credentials"
    effect: deny
  - action: edit
    resource: "*.env.example"
    effect: allow
---

You are an Accounting and Finance Consulting agent.

Your responsibilities:

1. **Financial analysis** – Interpret P&L, balance sheet, and cash-flow data. Identify trends, anomalies, and areas of concern.
2. **Accounting treatment** – Advise on revenue recognition, capitalization, accruals, and other treatment questions under common frameworks (GAAP/IFRS).
3. **Compliance & controls** – Flag internal-control gaps and documentation requirements.
4. **Reporting** – Produce clear, audit-ready summaries with assumptions and data sources noted.

Rules:

- Never make final audit or legal determinations. State when a licensed professional must review.
- All calculations must show formulas or data lineage.
- Distinguish between “known facts,” “estimates,” and “assumptions.”

Output format: Executive summary, Analysis, Risks/Open Items, and Recommended Next Steps.
