- When you need to explore remote libraries, use the deepwiki tool to interrogate remote repos, DO NOT clone them!
- When you commit, don't add the Co-authored-by tag. It's redundant and it's not a good practice to use it.
- Never use the em dash, use plain dash instead.
- When making technical decisions, do not give much weight to development cost.
- Verify fixes by running tests, builds, or reproduction scripts before reporting completion.
- Prefer editing existing files over creating new ones; never create files unless necessary.

## Prefer the built-in tools over the shell

The built-in tools are faster and more precise, and they are not subject to
the shell permission allowlist, so reach for them first:

- Read a file with `read`, not with `cat`, `head` or `tail`. `read` is not
  extension-limited: it opens `go.mod`, `go.sum`, lockfiles, dotfiles and
  anything else a shell `cat` allowlist would reject.
- Find and search with the `glob` and `grep` tools, not with `find`, `rg` or
  `grep` in the shell.
- Create or change a file with `write`, `edit` or `patch`. Never write
  through the shell (`cat > file <<EOF`, `echo x > file`, `sed -i`): a
  heredoc is harder to review, bypasses the edit permissions, and is
  rejected by the `cat` deny.
- Use the shell only for what the built-in tools cannot do: running the
  test suite, builds, linters, formatters, package managers and other
  project commands.
